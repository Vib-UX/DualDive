import { randomBytes } from "node:crypto";
import type WebSocket from "ws";
import { PlayBank } from "./bank.js";
import { formatCkb, type FiberHub, type FiberSeat, type StakePair } from "./fiber.js";
import { paymentNotReady, paymentReady } from "./payment.js";
import { applyMove, applyResign, checkTimeout, createMatch } from "./chess.js";
import { kickWorkflow, makePairId, whiteIsFirst } from "./draw.js";
import {
  minutesFromCost,
  predictPromptCost,
  scorePair,
  type PairSeat,
} from "./promptPairing.js";
import {
  PUBLIC_SNAKE_ROOM,
  createSnakeMatch,
  disconnectSnake,
  joinSnake,
  setSnakeHeading,
  tickSnake,
} from "./snake.js";
import type {
  ChallengeInfo,
  ChessState,
  ClientMessage,
  PeerInfo,
  PingMessage,
  PresenceSnapshot,
  RoomInfo,
  ServerMessage,
  DualdiveId,
  BankView,
  FlappyView,
  PayoutReceipt,
  RematchOffer,
  PairInsight,
  DualdiveIdentity,
  SnakeDir,
  SnakeState,
  StakeTransfer,
} from "./types.js";

interface SessionSignal {
  costUsd: number;
  minutesLeft: number;
  promptId: string;
  at: number;
  similar?: string;
}

interface Conn {
  ws: WebSocket;
  identity: DualdiveIdentity | null;
  roomCode: string | null;
  lastSeen: number;
  /** Dollars and minutes from the latest prompt. The prompt text is not kept. */
  signal: SessionSignal | null;
}

interface FlappySeat {
  id: DualdiveId;
  name: string;
  score: number | null;
}

interface FlappyContest {
  id: string;
  seed: number;
  status: "playing" | "done";
  a: FlappySeat;
  b: FlappySeat;
  winner: DualdiveId | "draw" | null;
  /** USDT units locked in DualDiveEscrow. "0" means no escrow lock. */
  stake: string;
}

interface PendingDraw {
  pairId: `0x${string}`;
  first: DualdiveId;
  second: DualdiveId;
  roomCode: string;
  at: number;
}

interface RematchWait {
  game: "chess" | "flappy";
  from: DualdiveId;
  to: DualdiveId;
  at: number;
}

interface OpenHold {
  firstId: DualdiveId;
  firstSeat: FiberSeat;
  secondId: DualdiveId;
  secondSeat: FiberSeat;
  pair: StakePair;
}

const DRAW_WAIT_MS = 3 * 60 * 1000;

function roomCode(): string {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let out = "";
  const bytes = randomBytes(4);
  for (let i = 0; i < 4; i++) out += alphabet[bytes[i]! % alphabet.length];
  return out;
}

export class RelayStore {
  private readonly transfers = new Map<DualdiveId, StakeTransfer>();
  private readonly ledgers = new Map<DualdiveId, StakeTransfer[]>();
  private readonly walletLedgers = new Map<string, StakeTransfer[]>();
  private readonly walletTransfers = new Map<string, StakeTransfer>();
  private readonly payouts = new Map<DualdiveId, PayoutReceipt>();
  private readonly notes = new Map<DualdiveId, string>();
  private readonly settled = new Set<string>();
  private readonly playBank = PlayBank.open();
  private readonly holds = new Map<string, OpenHold>();
  private readonly seats = new Map<DualdiveId, FiberSeat>();
  /** DualdiveId → browser/WASM Fiber pubkey for keysend settlement. */
  private readonly fiberPubkeys = new Map<DualdiveId, string>();
  private readonly fiber: FiberHub | null;

  constructor(
    private readonly options?: {
      draw?: boolean;
      fiber?: FiberHub | null;
    },
  ) {
    this.fiber = options?.fiber ?? null;
  }

  /** Shannon amount each player pays into the relay. "0" keeps play free. */
  private playStake(_challengeStake?: string): string {
    if (!this.fiber) return "0";
    return this.fiber.stakeShannon().toString();
  }

  private assignSeat(id: DualdiveId): FiberSeat | null {
    const existing = this.seats.get(id);
    if (existing) return existing;
    const taken = new Set(this.seats.values());
    if (!taken.has("a")) {
      this.seats.set(id, "a");
      return "a";
    }
    if (!taken.has("b")) {
      this.seats.set(id, "b");
      return "b";
    }
    return null;
  }

  private conns = new Map<WebSocket, Conn>();
  private byId = new Map<DualdiveId, Conn>();
  private rooms = new Map<string, RoomInfo>();
  private pings: PingMessage[] = [];
  private matches = new Map<string, ChessState>();
  private snakes = new Map<string, SnakeState>();
  private snakeByRoom = new Map<string, string>();
  /** FIFO of players that pressed Next and are waiting for a partner. */
  private queue: DualdiveId[] = [];
  /** FIFO of players waiting to fly a flappy round against one other player. */
  private flappyQueue: DualdiveId[] = [];
  private flappies = new Map<string, FlappyContest>();
  private flappyByPlayer = new Map<DualdiveId, string>();
  private pending = new Map<`0x${string}`, PendingDraw>();
  private rematches = new Map<string, RematchWait>();
  /** When a player entered the chess or flappy queue. */
  private queuedAt = new Map<DualdiveId, number>();
  /** Recent opponents, newest last. Used for the novelty weight and the "played today" line. */
  private played = new Map<DualdiveId, { id: DualdiveId; at: number }[]>();
  private insights = new Map<DualdiveId, PairInsight>();
  challenges = new Map<string, ChallengeInfo>();

  /** Predicted cost for a connected player. Never includes the prompt text. */
  sessionFor(id: DualdiveId): { costUsd: number; minutesLeft: number; promptId: string } | null {
    const signal = this.byId.get(id)?.signal;
    if (!signal) return null;
    return { costUsd: signal.costUsd, minutesLeft: signal.minutesLeft, promptId: signal.promptId };
  }

  add(ws: WebSocket): void {
    this.conns.set(ws, { ws, identity: null, roomCode: null, lastSeen: Date.now(), signal: null });
  }

  remove(ws: WebSocket): void {
    const conn = this.conns.get(ws);
    if (!conn) return;
    if (conn.identity) {
      const leftId = conn.identity.id;
      this.leaveQueue(leftId);
      this.cancelDraw(leftId, "Your partner left before the draw.");
      this.dropSnakePlayer(leftId);
      this.abandonFlappy(leftId);
      this.dropRematch(leftId);
      const held = [...this.holds.values()].some((hold) => hold.firstId === leftId || hold.secondId === leftId);
      if (!held) this.seats.delete(leftId);
      this.byId.delete(leftId);
      if (conn.roomCode) this.leaveRoom(conn);
    }
    this.conns.delete(ws);
    this.broadcastPeers();
  }

  handle(ws: WebSocket, raw: string): void {
    let msg: ClientMessage;
    try {
      msg = JSON.parse(raw) as ClientMessage;
    } catch {
      this.send(ws, { type: "error", message: "Invalid JSON" });
      return;
    }

    const conn = this.conns.get(ws);
    if (!conn) return;
    conn.lastSeen = Date.now();

    try {
      switch (msg.type) {
        case "hello":
          this.onHello(conn, msg.identity);
          break;
        case "heartbeat":
          break;
        case "create_room":
          this.onCreateRoom(conn);
          break;
        case "join_room":
          this.onJoinRoom(conn, msg.code);
          break;
        case "leave_room":
          this.leaveRoom(conn);
          this.send(ws, { type: "room", room: null });
          this.broadcastPeers();
          break;
        case "ping":
          this.onPing(conn, msg.to, msg.text);
          break;
        case "challenge":
          this.onChallenge(conn, msg.to, msg.stakeWei ?? "0");
          break;
        case "respond_challenge":
          this.onRespond(conn, msg.challengeId, msg.accept);
          break;
        case "move":
          this.onMove(conn, msg.matchId, msg.uci);
          break;
        case "resign":
          this.onResign(conn, msg.matchId);
          break;
        case "next":
          this.onNext(conn, msg.prompt, msg.model, msg.promptId);
          break;
        case "prompt":
          this.noteSession(conn, msg.prompt, msg.model, msg.promptId);
          break;
        case "poll":
          this.onPoll(conn);
          break;
        case "set_match_meta":
          this.onMatchMeta(conn, msg);
          break;
        case "claim_reward":
          void this.onClaim(conn, msg.amount);
          break;
        case "sync_deposit":
          void this.onSyncDeposit(conn);
          break;
        case "claim_balance":
          void this.onClaimBalance(conn);
          break;
        case "snake_join":
          this.onSnakeJoin(conn, msg.code);
          break;
        case "snake_steer":
          this.onSnakeSteer(conn, msg.matchId, msg.dir, msg.boost ?? false);
          break;
        case "snake_leave":
          this.onSnakeLeave(conn);
          break;
        case "flappy_join":
          this.onFlappyJoin(conn, msg.prompt, msg.model, msg.promptId);
          break;
        case "flappy_score":
          this.onFlappyScore(conn, msg.contestId, msg.score);
          break;
        case "rematch":
          this.onRematch(conn, msg.game);
          break;
        case "fiber_pubkey":
          this.onFiberPubkey(conn, msg.pubkey);
          break;
        default:
          this.send(ws, { type: "error", message: "Unknown message type" });
      }
    } catch (err) {
      this.send(ws, {
        type: "error",
        message: err instanceof Error ? err.message : String(err),
      });
    }
  }

  private async onClaim(conn: Conn, _amountRaw: string): Promise<void> {
    const message = this.fiber
      ? "The relay pays the winner from its channel balance. There is no separate reward transfer."
      : paymentNotReady();
    this.send(conn.ws, { type: "error", scope: "reward", message });
  }

  private async onSyncDeposit(conn: Conn, quiet = false): Promise<void> {
    if (!this.fiber) {
      if (quiet) return;
      const id = conn.identity?.id;
      if (id) this.notes.set(id, paymentNotReady());
      this.sendBank(conn);
      return;
    }
    await this.refreshEscrowBalance(conn);
    const id = conn.identity?.id;
    if (id && !quiet) {
      const seat = this.seats.get(id);
      const amount = formatCkb(this.playBank.balanceOf(id));
      this.notes.set(
        id,
        seat
          ? `Relay channel ${amount}. A match takes ${formatCkb(this.fiber.stakeShannon())} from each player into the relay.`
          : "Both seats on the relay are taken. Reconnect after one player leaves.",
      );
    }
    this.sendBank(conn);
  }

  private async onClaimBalance(conn: Conn): Promise<void> {
    const id = conn.identity?.id;
    const message = this.fiber
      ? "Your stake sits in the channel with the relay. Close that channel on your node when you want it on-chain."
      : paymentNotReady();
    if (id) this.notes.set(id, message);
    this.sendBank(conn);
    this.send(conn.ws, { type: "error", scope: "bank", message });
  }

  private onHello(conn: Conn, identity: DualdiveIdentity): void {
    const existing = this.byId.get(identity.id);
    if (existing && existing !== conn) {
      try {
        // 4000 tells the old client it was replaced, so it does not reconnect and kick this one.
        existing.ws.close(4000, "replaced");
      } catch {
        /* ignore */
      }
      this.conns.delete(existing.ws);
    }
    conn.identity = identity;
    this.byId.set(identity.id, conn);
    if (identity.fiberPubkey) {
      try {
        this.fiberPubkeys.set(identity.id, identity.fiberPubkey.trim().replace(/^0x/i, "").toLowerCase());
      } catch {
        // Invalid pubkey is ignored until fiber_pubkey arrives.
      }
    }
    this.send(conn.ws, {
      type: "welcome",
      identity,
      peers: this.peerList(),
      room: conn.roomCode ? (this.rooms.get(conn.roomCode) ?? null) : null,
    });
    if (this.fiber) this.assignSeat(identity.id);
    this.sendBank(conn);
    if (this.fiber || identity.walletAddress) void this.onSyncDeposit(conn, true);
    this.broadcastPeers();
  }

  private onFiberPubkey(conn: Conn, pubkey: string): void {
    if (!conn.identity) throw new Error("Say hello first");
    const normalized = pubkey.trim().replace(/^0x/i, "").toLowerCase();
    if (!/^[0-9a-f]{66}$/.test(normalized)) {
      throw new Error("Fiber pubkey must be a 33-byte compressed hex key");
    }
    conn.identity.fiberPubkey = normalized;
    this.fiberPubkeys.set(conn.identity.id, normalized);
  }

  private onCreateRoom(conn: Conn): void {
    if (!conn.identity) throw new Error("Say hello first");
    if (conn.roomCode) this.leaveRoom(conn);
    let code = roomCode();
    while (this.rooms.has(code)) code = roomCode();
    const room: RoomInfo = {
      code,
      members: [conn.identity.id],
      createdAt: Date.now(),
      matchId: null,
    };
    this.rooms.set(code, room);
    conn.roomCode = code;
    this.send(conn.ws, { type: "room", room });
    this.broadcastPeers();
  }

  private onJoinRoom(conn: Conn, code: string): void {
    if (!conn.identity) throw new Error("Say hello first");
    const normalized = code.toUpperCase().trim();
    const room = this.rooms.get(normalized);
    if (!room) throw new Error(`Room ${normalized} not found`);
    if (conn.roomCode && conn.roomCode !== normalized) this.leaveRoom(conn);
    if (!room.members.includes(conn.identity.id)) {
      room.members.push(conn.identity.id);
    }
    conn.roomCode = normalized;
    this.send(conn.ws, { type: "room", room });
    for (const id of room.members) {
      const member = this.byId.get(id);
      if (member) this.send(member.ws, { type: "room", room });
    }
    this.broadcastPeers();
  }

  private leaveRoom(conn: Conn): void {
    if (!conn.roomCode || !conn.identity) return;
    this.dropSnakePlayer(conn.identity.id);
    const room = this.rooms.get(conn.roomCode);
    if (room) {
      room.members = room.members.filter((id) => id !== conn.identity!.id);
      if (room.members.length === 0) this.rooms.delete(conn.roomCode);
      else {
        for (const id of room.members) {
          const member = this.byId.get(id);
          if (member) this.send(member.ws, { type: "room", room });
        }
      }
    }
    conn.roomCode = null;
  }

  private onSnakeJoin(conn: Conn, code?: string): void {
    if (!conn.identity) throw new Error("Say hello first");
    if (code?.trim()) this.placeInRoom(conn, code);
    else if (!conn.roomCode) this.placeInRoom(conn, PUBLIC_SNAKE_ROOM);
    if (!conn.roomCode) throw new Error("Create or join a room first");
    const now = Date.now();
    let match = this.currentSnake(conn.roomCode);
    if (!match || match.status === "finished") {
      match = createSnakeMatch(conn.roomCode);
      this.snakes.set(match.matchId, match);
      this.snakeByRoom.set(conn.roomCode, match.matchId);
    }
    joinSnake(match, conn.identity.id, conn.identity.displayName, now);
    this.broadcastSnake(match);
  }

  private onSnakeSteer(conn: Conn, matchId: string, dir: SnakeDir, boost: boolean): void {
    if (!conn.identity) throw new Error("Say hello first");
    const dirs: SnakeDir[] = ["up", "down", "left", "right"];
    if (!dirs.includes(dir)) {
      throw new Error("Direction must be up, down, left, or right");
    }
    const match = this.snakes.get(matchId);
    if (!match) throw new Error("Snake match not found");
    setSnakeHeading(match, conn.identity.id, dir, boost);
  }

  private onSnakeLeave(conn: Conn): void {
    if (!conn.identity) throw new Error("Say hello first");
    this.dropSnakePlayer(conn.identity.id);
  }

  private currentSnake(roomCode: string): SnakeState | undefined {
    const id = this.snakeByRoom.get(roomCode);
    return id ? this.snakes.get(id) : undefined;
  }

  private dropSnakePlayer(id: DualdiveId): void {
    for (const [matchId, match] of this.snakes) {
      if (!match.players.some((player) => player.id === id)) continue;
      const outcome = disconnectSnake(match, id, Date.now());
      if (outcome === "remove") {
        this.snakes.delete(matchId);
        if (this.snakeByRoom.get(match.roomCode) === matchId) this.snakeByRoom.delete(match.roomCode);
        const conn = this.byId.get(id);
        if (conn) this.send(conn.ws, { type: "snake", match });
        continue;
      }
      this.broadcastSnake(match);
    }
  }

  /** Step every live arena. Called on a fixed interval by the relay process. */
  tickSnakes(now = Date.now()): void {
    for (const match of this.snakes.values()) {
      if (match.status !== "active") continue;
      tickSnake(match, now);
      this.broadcastSnake(match);
    }
    const finished = [...this.snakes.values()].filter((match) => match.status === "finished");
    while (finished.length > 6) {
      const old = finished.shift();
      if (!old) break;
      this.snakes.delete(old.matchId);
      if (this.snakeByRoom.get(old.roomCode) === old.matchId) this.snakeByRoom.delete(old.roomCode);
    }
  }

  private snakeFor(conn: Conn): SnakeState | null {
    if (!conn.identity) return null;
    if (conn.roomCode) {
      const current = this.currentSnake(conn.roomCode);
      if (current) return current;
    }
    for (const match of [...this.snakes.values()].reverse()) {
      if (match.players.some((player) => player.id === conn.identity!.id)) return match;
    }
    return null;
  }

  private broadcastSnake(match: SnakeState): void {
    const raw = JSON.stringify({ type: "snake", match } satisfies ServerMessage);
    const ids = new Set<DualdiveId>(match.players.map((player) => player.id));
    const room = this.rooms.get(match.roomCode);
    if (room) for (const id of room.members) ids.add(id);
    for (const id of ids) {
      const conn = this.byId.get(id);
      if (conn && conn.ws.readyState === conn.ws.OPEN) conn.ws.send(raw);
    }
  }

  private onPing(conn: Conn, to: DualdiveId, text: string): void {
    if (!conn.identity) throw new Error("Say hello first");
    const target = this.byId.get(to);
    if (!target?.identity) throw new Error("Peer offline");

    const message: PingMessage = {
      id: `ping_${randomBytes(3).toString("hex")}`,
      from: conn.identity.id,
      fromName: conn.identity.displayName,
      to,
      text: text.slice(0, 280),
      at: Date.now(),
    };
    this.pings = [...this.pings.slice(-99), message];
    this.send(conn.ws, { type: "ping", message });
    this.send(target.ws, { type: "ping", message });
  }

  private onChallenge(conn: Conn, to: DualdiveId, stakeWei: string): void {
    if (!conn.identity) throw new Error("Say hello first");
    this.assertDeposit(conn);
    const target = this.byId.get(to);
    if (!target?.identity) throw new Error("Peer offline");
    if (to === conn.identity.id) throw new Error("Cannot challenge yourself");

    // Lobby challenges are allowed. On accept we put both players in one room.
    const challenge: ChallengeInfo = {
      id: `chal_${randomBytes(3).toString("hex")}`,
      from: conn.identity.id,
      fromName: conn.identity.displayName,
      to,
      stakeWei: this.playStake(stakeWei),
      createdAt: Date.now(),
      expiresAt: Date.now() + 5 * 60 * 1000,
    };
    this.challenges.set(challenge.id, challenge);
    this.send(conn.ws, { type: "challenge", challenge });
    this.send(target.ws, { type: "challenge", challenge });
  }

  /** Ensure both players share a room; create one if needed. */
  private ensureSharedRoom(a: Conn, b: Conn): string {
    if (a.roomCode && a.roomCode === b.roomCode) return a.roomCode;

    if (a.roomCode && !b.roomCode) {
      this.placeInRoom(b, a.roomCode);
      return a.roomCode;
    }
    if (b.roomCode && !a.roomCode) {
      this.placeInRoom(a, b.roomCode);
      return b.roomCode;
    }

    // Different rooms or neither has one — create a fresh match room.
    if (a.roomCode) this.leaveRoom(a);
    if (b.roomCode) this.leaveRoom(b);
    let code = roomCode();
    while (this.rooms.has(code)) code = roomCode();
    const room: RoomInfo = {
      code,
      members: [],
      createdAt: Date.now(),
      matchId: null,
    };
    this.rooms.set(code, room);
    this.placeInRoom(a, code);
    this.placeInRoom(b, code);
    return code;
  }

  private placeInRoom(conn: Conn, code: string): void {
    if (!conn.identity) return;
    const normalized = code.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 8);
    if (!normalized) return;
    if (conn.roomCode && conn.roomCode !== normalized) this.leaveRoom(conn);
    let room = this.rooms.get(normalized);
    if (!room) {
      room = { code: normalized, members: [], createdAt: Date.now(), matchId: null };
      this.rooms.set(normalized, room);
    }
    if (!room.members.includes(conn.identity.id)) room.members.push(conn.identity.id);
    conn.roomCode = normalized;
    for (const id of room.members) {
      const member = this.byId.get(id);
      if (member) this.send(member.ws, { type: "room", room });
    }
    this.broadcastPeers();
  }

  private onRespond(conn: Conn, challengeId: string, accept: boolean): void {
    if (!conn.identity) throw new Error("Say hello first");
    const challenge = this.challenges.get(challengeId);
    if (!challenge) throw new Error("Challenge not found");
    if (challenge.to !== conn.identity.id) throw new Error("Not your challenge");
    this.challenges.delete(challengeId);

    if (!accept) {
      const payload: ServerMessage = { type: "challenge_resolved", challengeId, accepted: false };
      const fromConn = this.byId.get(challenge.from);
      this.send(conn.ws, payload);
      if (fromConn) this.send(fromConn.ws, payload);
      return;
    }

    this.assertDeposit(conn);
    const fromConn = this.byId.get(challenge.from);
    if (!fromConn?.identity) throw new Error("Challenger went offline");
    this.assertDeposit(fromConn);
    const code = this.ensureSharedRoom(fromConn, conn);
    const stake = this.playStake(challenge.stakeWei);
    const match = createMatch(code, challenge.from, challenge.to, stake);
    const whiteConn = match.white === fromConn.identity.id ? fromConn : conn;
    const blackConn = match.white === fromConn.identity.id ? conn : fromConn;
    const pending = this.lockBet(match.matchId, whiteConn, blackConn, BigInt(stake));
    this.afterLock(
      pending,
      () => {
        this.notePlayed(challenge.from, challenge.to);
        this.matches.set(match.matchId, match);
        const room = this.rooms.get(code);
        if (room) {
          room.matchId = match.matchId;
          for (const id of room.members) {
            const member = this.byId.get(id);
            if (member) this.send(member.ws, { type: "room", room });
          }
        }
        const payload: ServerMessage = {
          type: "challenge_resolved",
          challengeId,
          accepted: true,
          match,
        };
        this.send(conn.ws, payload);
        this.send(fromConn.ws, payload);
        this.broadcastMatch(match);
      },
      (err) => {
        const message = err instanceof Error ? err.message : String(err);
        this.send(conn.ws, { type: "error", message });
        this.send(fromConn.ws, { type: "error", message });
        this.send(conn.ws, { type: "challenge_resolved", challengeId, accepted: false });
        this.send(fromConn.ws, { type: "challenge_resolved", challengeId, accepted: false });
      },
    );
  }

  private onMove(conn: Conn, matchId: string, uci: string): void {
    if (!conn.identity) throw new Error("Say hello first");
    const match = this.matches.get(matchId);
    if (!match) throw new Error("Match not found");
    const next = applyMove(match, conn.identity.id, uci);
    this.commitMatch(next);
  }

  /**
   * Pairing. The first Next waits. The next Next starts a game with the
   * best-scoring person already waiting: similar prompt cost, a different
   * IDE, a new opponent, and a long wait. No room code and no accept step.
   * Next during a live game leaves that game and looks for someone else.
   * A named challenge and a rematch do not come through here.
   */
  private onNext(conn: Conn, prompt?: string, model?: string, promptId?: string): void {
    if (!conn.identity) throw new Error("Say hello first");
    this.dropRematch(conn.identity.id);
    this.assertDeposit(conn);
    this.noteSession(conn, prompt, model, promptId);
    const me = conn.identity.id;
    this.insights.delete(me);
    this.leaveQueue(me);
    this.cancelDraw(me, "");

    const active = this.activeMatch(conn);
    let avoid: DualdiveId | null = null;
    if (active) {
      avoid = active.white === me ? active.black : active.white;
      const finished = applyResign(active, me);
      this.commitMatch(finished);
    }

    const picked = this.pickPartner(me, this.queue, avoid, "chess");
    if (picked) {
      const partnerId = picked.id;
      this.leaveQueue(partnerId);
      const partner = this.byId.get(partnerId);
      if (!partner?.identity) throw new Error("Peer offline");
      this.rememberInsight(me, partnerId, picked.insight);
      const code = this.ensureSharedRoom(conn, partner);
      if (this.drawsOn()) {
        const pairId = makePairId(partnerId, me);
        this.pending.set(pairId, {
          pairId,
          first: partnerId,
          second: me,
          roomCode: code,
          at: Date.now(),
        });
        kickWorkflow({ pairId, first: partnerId, second: me });
        this.sendQueue(conn);
        this.sendQueue(partner);
        this.broadcastPeers();
        return;
      }
      const stake = this.playStake();
      const match = createMatch(code, me, partnerId, stake);
      const whiteConn = match.white === me ? conn : partner;
      const blackConn = match.white === me ? partner : conn;
      const pending = this.lockBet(match.matchId, whiteConn, blackConn, BigInt(stake));
      this.afterLock(
        pending,
        () => {
          this.notePlayed(me, partnerId);
          this.matches.set(match.matchId, match);
          const room = this.rooms.get(code);
          if (room) {
            room.matchId = match.matchId;
            for (const id of room.members) {
              const member = this.byId.get(id);
              if (member) this.send(member.ws, { type: "room", room });
            }
          }
          this.broadcastMatch(match);
          this.sendQueue(conn);
          this.sendQueue(partner);
          this.broadcastPeers();
        },
        (err) => {
          const message = err instanceof Error ? err.message : String(err);
          this.send(conn.ws, { type: "error", message });
          this.send(partner.ws, { type: "error", message });
          this.joinQueue(partnerId);
        },
      );
      return;
    }

    this.joinQueue(me);
    this.sendQueue(conn);
    this.broadcastPeers();
  }

  private activeMatch(conn: Conn): ChessState | null {
    if (!conn.identity) return null;
    for (const match of this.matches.values()) {
      if (match.status === "finished") continue;
      if (match.white === conn.identity.id || match.black === conn.identity.id) return match;
    }
    return null;
  }

  private othersWaiting(me: DualdiveId): number {
    return this.queue.filter((id) => id !== me).length;
  }

  private drawsOn(): boolean {
    return this.options?.draw === true;
  }

  private drawingFor(id: DualdiveId): boolean {
    for (const draw of this.pending.values()) {
      if (draw.first === id || draw.second === id) return true;
    }
    return false;
  }

  private sendQueue(conn: Conn): void {
    if (!conn.identity) return;
    const drawing = this.drawingFor(conn.identity.id);
    this.send(conn.ws, {
      type: "queue",
      seeking: this.queue.includes(conn.identity.id) || drawing,
      waiting: this.othersWaiting(conn.identity.id),
      drawing,
      insight: this.insights.get(conn.identity.id) ?? null,
    });
  }

  private joinQueue(id: DualdiveId): void {
    if (this.queue.includes(id)) return;
    this.queue.push(id);
    this.queuedAt.set(id, Date.now());
  }

  private leaveQueue(id: DualdiveId): void {
    this.queue = this.queue.filter((item) => item !== id);
    if (!this.flappyQueue.includes(id)) this.queuedAt.delete(id);
  }

  private joinFlappy(id: DualdiveId): void {
    if (this.flappyQueue.includes(id)) return;
    this.flappyQueue.push(id);
    this.queuedAt.set(id, Date.now());
  }

  private leaveFlappy(id: DualdiveId): void {
    this.flappyQueue = this.flappyQueue.filter((item) => item !== id);
    if (!this.queue.includes(id)) this.queuedAt.delete(id);
  }

  private rememberInsight(a: DualdiveId, b: DualdiveId, insight: PairInsight): void {
    this.insights.set(a, insight);
    this.insights.set(b, insight);
  }

  private notePlayed(a: DualdiveId, b: DualdiveId): void {
    const now = Date.now();
    const day = 24 * 60 * 60 * 1000;
    for (const [from, to] of [
      [a, b],
      [b, a],
    ] as const) {
      const rows = (this.played.get(from) ?? []).filter((row) => now - row.at < day);
      rows.push({ id: to, at: now });
      this.played.set(from, rows.slice(-24));
    }
  }

  /** Best waiter by prompt cost, host, and how long they have been sitting. */
  private pickPartner(
    me: DualdiveId,
    queue: DualdiveId[],
    avoid: DualdiveId | null,
    game: "chess" | "flappy",
  ): { id: DualdiveId; insight: PairInsight } | null {
    const meSeat = this.pairSeat(me, me);
    let best: { id: DualdiveId; insight: PairInsight; score: number } | null = null;
    for (const id of queue) {
      if (id === me || id === avoid || !this.byId.has(id)) continue;
      const them = meSeat ? this.pairSeat(id, me) : null;
      if (!meSeat || !them) {
        return {
          id,
          insight: { potUsd: 0, game, playedToday: false, reason: "First player waiting in the lobby." },
        };
      }
      const scored = scorePair(meSeat, them);
      if (!best || scored.score > best.score) best = { id, insight: scored.insight, score: scored.score };
    }
    return best ? { id: best.id, insight: best.insight } : null;
  }

  private pairSeat(id: DualdiveId, viewer: DualdiveId): PairSeat | null {
    const conn = this.byId.get(id);
    if (!conn?.identity || !conn.signal) return null;
    const now = Date.now();
    const plays = this.played.get(viewer) ?? [];
    const hit = plays.find((row) => row.id === id);
    const age = hit ? now - hit.at : Number.POSITIVE_INFINITY;
    return {
      id,
      host: conn.identity.host,
      costUsd: conn.signal.costUsd,
      minutesLeft: conn.signal.minutesLeft,
      waitedMs: Math.max(0, now - (this.queuedAt.get(id) ?? now)),
      recentOpponent: age < 2 * 60 * 60 * 1000,
      playedToday: age < 24 * 60 * 60 * 1000,
    };
  }

  /**
   * Price the prompt for pairing.
   * The text is not stored and Fiber payment does not read it.
   */
  private noteSession(conn: Conn, prompt?: string, model?: string, promptId?: string): void {
    const text = prompt?.replace(/\s+/g, " ").trim();
    if (!text || !conn.identity) return;
    const costUsd = predictPromptCost(text, model);
    const minutesLeft = minutesFromCost(costUsd);
    const originRef = promptId?.trim() || `prompt_${randomBytes(3).toString("hex")}`;
    conn.signal = { costUsd, minutesLeft, promptId: originRef, at: Date.now() };
  }

  pendingPair(): `0x${string}` | null {
    const first = this.pending.values().next().value as PendingDraw | undefined;
    return first?.pairId ?? null;
  }

  /** Called when a draw word is visible for a held pair. */
  applyDraw(pairId: `0x${string}`, word: bigint): ChessState | null {
    const held = this.pending.get(pairId);
    if (!held) return null;
    this.pending.delete(pairId);
    const first = this.byId.get(held.first);
    const second = this.byId.get(held.second);
    if (!first?.identity || !second?.identity) return null;
    const stake = this.playStake();
    const match = createMatch(held.roomCode, held.first, held.second, stake, {
      whiteIsA: whiteIsFirst(word),
      word: word.toString(),
    });
    const whiteConn = match.white === held.first ? first : second;
    const blackConn = match.white === held.first ? second : first;
    let ready: ChessState | null = null;
    const pending = this.lockBet(match.matchId, whiteConn, blackConn, BigInt(stake));
    this.afterLock(
      pending,
      () => {
        this.notePlayed(held.first, held.second);
        this.matches.set(match.matchId, match);
        const room = this.rooms.get(held.roomCode);
        if (room) {
          room.matchId = match.matchId;
          for (const id of room.members) {
            const member = this.byId.get(id);
            if (member) this.send(member.ws, { type: "room", room });
          }
        }
        this.broadcastMatch(match);
        this.sendQueue(first);
        this.sendQueue(second);
        this.broadcastPeers();
        ready = match;
      },
      (err) => {
        const message = err instanceof Error ? err.message : String(err);
        this.send(first.ws, { type: "error", message });
        this.send(second.ws, { type: "error", message });
      },
    );
    return ready;
  }

  private cancelDraw(id: DualdiveId, message: string): void {
    for (const [pairId, draw] of this.pending) {
      if (draw.first !== id && draw.second !== id) continue;
      this.pending.delete(pairId);
      const otherId = draw.first === id ? draw.second : draw.first;
      const other = this.byId.get(otherId);
      if (other && message) this.send(other.ws, { type: "error", message });
      if (other) this.joinQueue(otherId);
      if (other) this.sendQueue(other);
    }
  }

  private sweepDraws(): void {
    const now = Date.now();
    for (const [pairId, draw] of this.pending) {
      if (now - draw.at < DRAW_WAIT_MS) continue;
      this.pending.delete(pairId);
      const message = "The draw did not arrive. Press Next again.";
      for (const id of [draw.first, draw.second]) {
        const conn = this.byId.get(id);
        if (!conn) continue;
        this.send(conn.ws, { type: "error", message });
        this.sendQueue(conn);
      }
    }
  }

  private onResign(conn: Conn, matchId: string): void {
    if (!conn.identity) throw new Error("Say hello first");
    const match = this.matches.get(matchId);
    if (!match) throw new Error("Match not found");
    const next = applyResign(match, conn.identity.id);
    this.commitMatch(next);
  }

  private onMatchMeta(
    conn: Conn,
    msg: Extract<ClientMessage, { type: "set_match_meta" }>,
  ): void {
    if (!conn.identity) throw new Error("Say hello first");
    const match = this.matches.get(msg.matchId);
    if (!match) throw new Error("Match not found");
    if (conn.identity.id !== match.white && conn.identity.id !== match.black) {
      throw new Error("Not a player in this match");
    }
    const next: ChessState = {
      ...match,
      lockTx: msg.lockTx ?? match.lockTx,
      ccipMessageId: msg.ccipMessageId ?? match.ccipMessageId,
      payoutTx: msg.payoutTx ?? match.payoutTx,
      status: msg.status ?? match.status,
    };
    this.matches.set(msg.matchId, next);
    this.broadcastMatch(next);
  }

  private flappyFor(id: DualdiveId): FlappyContest | null {
    const contestId = this.flappyByPlayer.get(id);
    if (!contestId) return null;
    return this.flappies.get(contestId) ?? null;
  }

  private flappyView(id: DualdiveId): FlappyView | null {
    if (this.flappyQueue.includes(id)) {
      return {
        id: "",
        seed: 0,
        status: "waiting",
        seeking: true,
        you: null,
        them: null,
        themName: null,
        winner: null,
        insight: this.insights.get(id) ?? null,
        stake: null,
      };
    }
    const contest = this.flappyFor(id);
    if (!contest) return null;
    const me = contest.a.id === id ? contest.a : contest.b;
    const them = contest.a.id === id ? contest.b : contest.a;
    let winner: FlappyView["winner"] = null;
    if (contest.status === "done") {
      winner = contest.winner === "draw" ? "draw" : contest.winner === id ? "you" : "them";
    }
    return {
      id: contest.id,
      seed: contest.seed,
      status: contest.status,
      seeking: false,
      you: me.score,
      them: them.score,
      themName: them.name,
      winner,
      insight: this.insights.get(id) ?? null,
      stake: contest.status === "done" ? (this.transfers.get(id)?.line ?? null) : null,
      balanceUsd: contest.status === "done" ? this.balanceUsdFor(id) : null,
    };
  }

  private sendFlappy(conn: Conn): void {
    if (!conn.identity) return;
    const flappy = this.flappyView(conn.identity.id);
    if (flappy) this.send(conn.ws, { type: "flappy", flappy });
  }

  private closeFlappy(contest: FlappyContest): void {
    if (contest.a.score == null || contest.b.score == null) return;
    if (contest.status === "done") return;
    contest.status = "done";
    if (contest.a.score === contest.b.score) {
      contest.winner = "draw";
      this.settleEscrow(contest.id);
    } else {
      contest.winner = contest.a.score > contest.b.score ? contest.a.id : contest.b.id;
      const loser = contest.winner === contest.a.id ? contest.b.id : contest.a.id;
      this.moveStake(contest.winner, loser, contest.id, contest.stake, contest.a.id, contest.b.id);
    }
  }

  private onFlappyJoin(conn: Conn, prompt?: string, model?: string, promptId?: string): void {
    if (!conn.identity) throw new Error("Say hello first");
    this.dropRematch(conn.identity.id);
    this.assertDeposit(conn);
    this.noteSession(conn, prompt, model, promptId);
    const me = conn.identity.id;
    this.insights.delete(me);
    const existing = this.flappyFor(me);
    if (existing && existing.status === "playing") {
      this.sendFlappy(conn);
      return;
    }
    this.leaveFlappy(me);
    if (existing) this.flappyByPlayer.delete(me);
    const picked = this.pickPartner(me, this.flappyQueue, null, "flappy");
    if (!picked) {
      this.joinFlappy(me);
      this.sendFlappy(conn);
      return;
    }
    const partnerId = picked.id;
    this.leaveFlappy(partnerId);
    const partner = this.byId.get(partnerId);
    if (!partner?.identity) throw new Error("Peer offline");
    this.rememberInsight(me, partnerId, picked.insight);
    const stake = this.playStake();
    const contest: FlappyContest = {
      id: `flap_${randomBytes(3).toString("hex")}`,
      seed: randomBytes(4).readUInt32BE(0) || 1,
      status: "playing",
      a: { id: partnerId, name: partner.identity.displayName, score: null },
      b: { id: me, name: conn.identity.displayName, score: null },
      winner: null,
      stake,
    };
    const pending = this.lockBet(contest.id, partner, conn, BigInt(stake));
    this.afterLock(
      pending,
      () => {
        this.notePlayed(me, partnerId);
        this.flappies.set(contest.id, contest);
        this.flappyByPlayer.set(partnerId, contest.id);
        this.flappyByPlayer.set(me, contest.id);
        this.sendFlappy(partner);
        this.sendFlappy(conn);
      },
      (err) => {
        const message = err instanceof Error ? err.message : String(err);
        this.send(conn.ws, { type: "error", message });
        this.send(partner.ws, { type: "error", message });
        this.joinFlappy(partnerId);
      },
    );
  }

  private onFlappyScore(conn: Conn, contestId: string, score: number): void {
    if (!conn.identity) throw new Error("Say hello first");
    if (!Number.isInteger(score) || score < 0 || score > 9999) throw new Error("Score is not a flappy result");
    const contest = this.flappyFor(conn.identity.id);
    if (!contest || contest.id !== contestId) throw new Error("No flappy round");
    if (contest.status === "playing") {
      const seat = contest.a.id === conn.identity.id ? contest.a : contest.b;
      if (seat.score == null) seat.score = score;
      this.closeFlappy(contest);
    }
    this.sendFlappy(conn);
    const otherId = contest.a.id === conn.identity.id ? contest.b.id : contest.a.id;
    const other = this.byId.get(otherId);
    if (other) this.sendFlappy(other);
  }

  private abandonFlappy(id: DualdiveId): void {
    this.leaveFlappy(id);
    const contest = this.flappyFor(id);
    this.flappyByPlayer.delete(id);
    if (!contest || contest.status === "done") return;
    const seat = contest.a.id === id ? contest.a : contest.b;
    if (seat.score == null) seat.score = 0;
    this.closeFlappy(contest);
    const otherId = contest.a.id === id ? contest.b.id : contest.a.id;
    const other = this.byId.get(otherId);
    if (other) this.sendFlappy(other);
  }

  private onPoll(conn: Conn): void {
    if (!conn.identity) throw new Error("Say hello first");
    const id = conn.identity.id;
    this.sweepTimeouts();
    void this.refreshEscrowBalance(conn).then(() => {
      const match = this.matchFor(conn);
      this.send(conn.ws, {
        type: "poll_state",
        peers: this.peerList(),
        room: conn.roomCode ? (this.rooms.get(conn.roomCode) ?? null) : null,
        pings: this.pings.filter((p) => p.to === id || p.from === id),
        match,
        snake: this.snakeFor(conn),
        flappy: this.flappyView(id),
        bank: this.bankView(conn),
        rematch: this.rematchView(id),
        insight: this.insights.get(id) ?? null,
        challenges: [...this.challenges.values()].filter((c) => c.to === id || c.from === id),
      });
      this.sendBank(conn);
    });
  }

  private async refreshEscrowBalance(conn: Conn): Promise<void> {
    if (!this.fiber || !conn.identity) return;
    const seat = this.seats.get(conn.identity.id);
    if (!seat) return;
    try {
      const amount = await this.fiber.balance(seat);
      this.playBank.setBalance(conn.identity.id, amount);
    } catch {
      // Keep the last balance when the node is briefly unreachable.
    }
  }

  private matchFor(conn: Conn): ChessState | null {
    if (!conn.identity) return null;
    for (const match of this.matches.values()) {
      if (match.white === conn.identity.id || match.black === conn.identity.id) {
        if (match.status !== "finished") return match;
      }
    }
    for (const match of [...this.matches.values()].reverse()) {
      if (match.white === conn.identity.id || match.black === conn.identity.id) {
        return match;
      }
    }
    return null;
  }

  /** Play is open. Fiber TLC stakes lock here when a match starts. */
  private assertDeposit(_conn: Conn): void {}

  private balanceUsdFor(id: DualdiveId): string | null {
    if (!this.fiber) return null;
    return formatCkb(this.playBank.balanceOf(id));
  }

  /**
   * Gate the match on Fiber ChannelReady + pubkeys, then start play.
   * Do not push stake_invoice to either client — each machine stakes only on
   * its own prompt (local autostake). Pairing must not open the opponent's UI.
   */
  private lockBet(betId: string, a: Conn, b: Conn, stake: bigint): void | Promise<void> {
    if (!this.fiber || stake <= 0n) return;
    if (!a.identity || !b.identity) return;
    const firstSeat = this.assignSeat(a.identity.id);
    const secondSeat = this.assignSeat(b.identity.id);
    if (!firstSeat || !secondSeat || firstSeat === secondSeat) {
      return Promise.reject(new Error("DualDive could not seat both players on the relay."));
    }
    const firstId = a.identity.id;
    const secondId = b.identity.id;
    const firstPubkey = this.fiberPubkeys.get(firstId) || a.identity.fiberPubkey;
    const secondPubkey = this.fiberPubkeys.get(secondId) || b.identity.fiberPubkey;
    if (!firstPubkey || !secondPubkey) {
      return Promise.reject(
        new Error(
          "Both players need a Fiber channel pubkey before the match can lock stake. Open the battle terminal so each WASM node announces its pubkey.",
        ),
      );
    }
    return this.fiber
      .lock(betId, stake, firstSeat, secondSeat, firstPubkey, secondPubkey)
      .then((pair) => {
        this.holds.set(betId, { firstId, firstSeat, secondId, secondSeat, pair });
        const note = `Match locked for ${formatCkb(stake)} (staked on each player's prompt). The relay pays the winner. A draw refunds both.`;
        this.notes.set(firstId, note);
        this.notes.set(secondId, note);
        const first = this.byId.get(firstId);
        const second = this.byId.get(secondId);
        if (first) this.sendBank(first);
        if (second) this.sendBank(second);
      })
      .catch((err) => {
        this.holds.delete(betId);
        const message = err instanceof Error ? err.message : String(err);
        this.notes.set(firstId, `Stake lock failed: ${message}`);
        this.notes.set(secondId, `Stake lock failed: ${message}`);
        throw err;
      });
  }

  /** Run `next` now, or after an escrow lock. Keeps the no-escrow path synchronous for tests. */
  private afterLock(
    pending: void | Promise<void>,
    next: () => void,
    onError?: (err: unknown) => void,
  ): void {
    if (!pending) {
      next();
      return;
    }
    void pending.then(next).catch((err) => {
      if (onError) onError(err);
      else throw err;
    });
  }

  private rematchKey(game: "chess" | "flappy", a: DualdiveId, b: DualdiveId): string {
    const [x, y] = [a, b].sort();
    return `${game}:${x}:${y}`;
  }

  private rematchView(id: DualdiveId): RematchOffer | null {
    let found: RematchWait | null = null;
    for (const offer of this.rematches.values()) {
      if (offer.from !== id && offer.to !== id) continue;
      if (!found || offer.at > found.at) found = offer;
    }
    if (!found) return null;
    return {
      game: found.game,
      from: found.from,
      fromName: this.byId.get(found.from)?.identity?.displayName ?? "Opponent",
      to: found.to,
      waiting: found.from === id,
    };
  }

  private sendRematch(id: DualdiveId, offer: RematchOffer | null): void {
    const conn = this.byId.get(id);
    if (conn) this.send(conn.ws, { type: "rematch", offer });
  }

  /** Drop a pending rematch when this player leaves, queues, or finds someone else. */
  private dropRematch(id: DualdiveId): void {
    for (const [key, offer] of this.rematches) {
      if (offer.from !== id && offer.to !== id) continue;
      this.rematches.delete(key);
      const otherId = offer.from === id ? offer.to : offer.from;
      this.sendRematch(otherId, null);
    }
  }

  private sweepRematch(now = Date.now()): void {
    for (const [key, offer] of this.rematches) {
      if (now - offer.at < 2 * 60 * 1000) continue;
      this.rematches.delete(key);
      this.sendRematch(offer.from, null);
      this.sendRematch(offer.to, null);
    }
  }

  private startChess(a: Conn, b: Conn): void {
    if (!a.identity || !b.identity) throw new Error("Peer offline");
    this.assertDeposit(a);
    this.assertDeposit(b);
    this.leaveQueue(a.identity.id);
    this.leaveQueue(b.identity.id);
    this.insights.delete(a.identity.id);
    this.insights.delete(b.identity.id);
    const code = this.ensureSharedRoom(a, b);
    const stake = this.playStake();
    const match = createMatch(code, a.identity.id, b.identity.id, stake);
    const whiteConn = match.white === a.identity.id ? a : b;
    const blackConn = match.white === a.identity.id ? b : a;
    const pending = this.lockBet(match.matchId, whiteConn, blackConn, BigInt(stake));
    this.afterLock(
      pending,
      () => {
        this.notePlayed(a.identity!.id, b.identity!.id);
        this.matches.set(match.matchId, match);
        const room = this.rooms.get(code);
        if (room) {
          room.matchId = match.matchId;
          for (const id of room.members) {
            const member = this.byId.get(id);
            if (member) this.send(member.ws, { type: "room", room });
          }
        }
        this.broadcastMatch(match);
        this.sendQueue(a);
        this.sendQueue(b);
      },
      (err) => {
        const message = err instanceof Error ? err.message : String(err);
        this.send(a.ws, { type: "error", message });
        this.send(b.ws, { type: "error", message });
      },
    );
  }

  private startFlappy(a: Conn, b: Conn): void {
    if (!a.identity || !b.identity) throw new Error("Peer offline");
    this.assertDeposit(a);
    this.assertDeposit(b);
    this.leaveFlappy(a.identity.id);
    this.leaveFlappy(b.identity.id);
    this.insights.delete(a.identity.id);
    this.insights.delete(b.identity.id);
    const stake = this.playStake();
    const contest: FlappyContest = {
      id: `flap_${randomBytes(3).toString("hex")}`,
      seed: randomBytes(4).readUInt32BE(0) || 1,
      status: "playing",
      a: { id: a.identity.id, name: a.identity.displayName, score: null },
      b: { id: b.identity.id, name: b.identity.displayName, score: null },
      winner: null,
      stake,
    };
    const pending = this.lockBet(contest.id, a, b, BigInt(stake));
    this.afterLock(
      pending,
      () => {
        this.notePlayed(a.identity!.id, b.identity!.id);
        this.flappies.set(contest.id, contest);
        this.flappyByPlayer.set(a.identity!.id, contest.id);
        this.flappyByPlayer.set(b.identity!.id, contest.id);
        this.sendFlappy(a);
        this.sendFlappy(b);
      },
      (err) => {
        const message = err instanceof Error ? err.message : String(err);
        this.send(a.ws, { type: "error", message });
        this.send(b.ws, { type: "error", message });
      },
    );
  }

  private onRematch(conn: Conn, game: "chess" | "flappy"): void {
    if (!conn.identity) throw new Error("Say hello first");
    if (game !== "chess" && game !== "flappy") throw new Error("Rematch is chess or flappy");
    this.assertDeposit(conn);
    const me = conn.identity.id;
    const opponentId = game === "chess" ? this.chessOpponent(conn) : this.flappyOpponent(me);
    if (!opponentId) throw new Error("Finish a game before a rematch");
    const opponent = this.byId.get(opponentId);
    if (!opponent?.identity) throw new Error("Opponent left");
    if (game === "chess" && this.activeMatch(opponent)) throw new Error("They are already in a game");
    if (game === "flappy") {
      const live = this.flappyFor(opponentId);
      if (live?.status === "playing") throw new Error("They are already in a game");
    }

    if (game === "chess") {
      this.leaveQueue(me);
      this.cancelDraw(me, "");
      this.sendQueue(conn);
    } else {
      this.leaveFlappy(me);
    }

    const key = this.rematchKey(game, me, opponentId);
    const waiting = this.rematches.get(key);
    if (waiting?.from === opponentId && waiting.to === me && waiting.game === game) {
      this.assertDeposit(opponent);
      this.rematches.delete(key);
      if (game === "chess") this.startChess(opponent, conn);
      else this.startFlappy(opponent, conn);
      this.sendRematch(me, null);
      this.sendRematch(opponentId, null);
      return;
    }
    if (waiting?.from === me) {
      this.sendRematch(me, this.rematchView(me));
      return;
    }
    const offer: RematchWait = { game, from: me, to: opponentId, at: Date.now() };
    this.rematches.set(key, offer);
    this.sendRematch(me, this.rematchView(me));
    this.sendRematch(opponentId, this.rematchView(opponentId));
  }

  private chessOpponent(conn: Conn): DualdiveId | null {
    const match = this.matchFor(conn);
    if (!match || match.status !== "finished" || !conn.identity) return null;
    return match.white === conn.identity.id ? match.black : match.white;
  }

  private flappyOpponent(id: DualdiveId): DualdiveId | null {
    const contest = this.flappyFor(id);
    if (!contest || contest.status !== "done") return null;
    return contest.a.id === id ? contest.b.id : contest.a.id;
  }

  private commitMatch(match: ChessState): void {
    const prev = this.matches.get(match.matchId);
    this.matches.set(match.matchId, match);
    if (match.status === "finished" && prev?.status === "active" && match.result) {
      if (match.result.kind === "win") {
        const winner = match.result.winner;
        const loser = winner === match.white ? match.black : match.white;
        this.moveStake(winner, loser, match.matchId, match.stakeWei, match.white, match.black);
      } else if (match.result.kind === "draw") {
        this.settleEscrow(match.matchId);
      }
    }
    this.broadcastMatch(match);
  }

  /** Capture the loser's stake, refund the winner's own stake, and pay the winner from the relay. */
  private moveStake(
    winnerId: DualdiveId,
    loserId: DualdiveId,
    key: string,
    _stakeRaw?: string,
    _seatA?: DualdiveId,
    _seatB?: DualdiveId,
  ): void {
    if (this.settled.has(key)) return;
    if (!this.fiber) {
      console.error(`Fiber settlement skipped for ${key}: Fiber hub is not configured`);
      return;
    }
    const hold = this.holds.get(key);
    if (!hold) {
      // Previously marked settled then returned silently — match ended with stakes
      // stuck on the relay and no keysend. Keep unsettled so the miss is visible.
      console.error(
        `Fiber settlement skipped for ${key}: no stake hold (lock never recorded pubkeys for this match)`,
      );
      const line = "Fiber settlement skipped: no stake hold on the relay for this match.";
      this.notes.set(winnerId, line);
      this.notes.set(loserId, line);
      this.pushMoney(winnerId);
      this.pushMoney(loserId);
      return;
    }
    if (winnerId !== hold.firstId && winnerId !== hold.secondId) {
      console.error(
        `Fiber settlement skipped for ${key}: winner ${winnerId} is not in hold (${hold.firstId} / ${hold.secondId})`,
      );
      return;
    }
    const winnerSeat = winnerId === hold.firstId ? hold.firstSeat : hold.secondSeat;
    const livePubkey =
      this.fiberPubkeys.get(winnerId) ||
      this.byId.get(winnerId)?.identity?.fiberPubkey ||
      undefined;
    // Prevent double-pay from a second commitMatch; clear on failure so ops can see it unset.
    this.settled.add(key);
    console.info(
      `Fiber settlement: match ${key} → keysend 2× stake to ${livePubkey?.slice(0, 16) ?? `seat ${winnerSeat}`}…`,
    );
    void this.fiber
      .award(hold.pair, winnerSeat, livePubkey)
      .then(async (paid) => {
        this.holds.delete(key);
        const stake = formatCkb(this.fiber!.stakeShannon());
        const pot = formatCkb(paid.amount);
        const at = Date.now();
        const shortMatch = key.replace(/^match_/, "").slice(0, 8);
        this.remember(winnerId, "won", `Won ${pot} on Fiber (stake + reward).`, key);
        this.remember(loserId, "lost", `Lost ${stake} on Fiber.`, key);
        this.notes.set(winnerId, `The relay keysends ${pot} to your Fiber channel (your stake back plus the opponent's).`);
        this.notes.set(loserId, `Your ${stake} stake stayed in the relay and was paid to the winner.`);
        this.pushSettlement(winnerId, {
          type: "settlement",
          matchId: key,
          status: "ok",
          you: "won",
          amountCkb: pot,
          paymentHash: paid.paymentHash,
          line: `Reward received: ${pot}`,
          at,
        });
        this.pushSettlement(loserId, {
          type: "settlement",
          matchId: key,
          status: "ok",
          you: "lost",
          amountCkb: pot,
          paymentHash: paid.paymentHash,
          line: `Stake paid to winner: ${pot}`,
          at,
        });
        await this.refreshPlayer(winnerId);
        await this.refreshPlayer(loserId);
        this.pushMoney(winnerId);
        this.pushMoney(loserId);
        console.info(`Fiber settlement ok for ${key}: paid ${pot} to winner hash=${paid.paymentHash.slice(0, 18)}…`);
      })
      .catch((err: unknown) => {
        this.settled.delete(key);
        const message = err instanceof Error ? err.message : String(err);
        console.error(`Fiber settlement failed for ${key}: ${message}`);
        const line = `Fiber settlement failed: ${message}. Stakes already sit in the relay balance.`;
        const at = Date.now();
        this.notes.set(winnerId, line);
        this.notes.set(loserId, line);
        this.pushSettlement(winnerId, {
          type: "settlement",
          matchId: key,
          status: "failed",
          you: "won",
          amountCkb: formatCkb(this.fiber!.stakeShannon() * 2n),
          line: `Settlement failed: ${key.replace(/^match_/, "").slice(0, 8)} — ${message}`,
          at,
        });
        this.pushSettlement(loserId, {
          type: "settlement",
          matchId: key,
          status: "failed",
          you: "lost",
          amountCkb: formatCkb(this.fiber!.stakeShannon() * 2n),
          line: `Settlement failed: ${key.replace(/^match_/, "").slice(0, 8)} — ${message}`,
          at,
        });
        this.pushMoney(winnerId);
        this.pushMoney(loserId);
      });
  }

  /** Pay each stake back over the player channels. */
  private settleEscrow(key: string): void {
    if (this.settled.has(key)) return;
    if (!this.fiber) {
      console.error(`Fiber refund skipped for ${key}: Fiber hub is not configured`);
      return;
    }
    const hold = this.holds.get(key);
    if (!hold) {
      console.error(`Fiber refund skipped for ${key}: no stake hold`);
      return;
    }
    this.settled.add(key);
    void this.fiber
      .refund(hold.pair)
      .then(() => {
        this.holds.delete(key);
        const stake = formatCkb(this.fiber!.stakeShannon());
        const line = "Draw. Both stakes were refunded over the channels.";
        const at = Date.now();
        const shortMatch = key.replace(/^(match_|flap_)/, "").slice(0, 8);
        this.notes.set(hold.firstId, line);
        this.notes.set(hold.secondId, line);
        for (const id of [hold.firstId, hold.secondId]) {
          this.pushSettlement(id, {
            type: "settlement",
            matchId: key,
            status: "ok",
            you: "draw",
            amountCkb: stake,
            line: `Stake refunded: ${stake}`,
            at,
          });
        }
        this.pushMoney(hold.firstId);
        this.pushMoney(hold.secondId);
        console.info(`Fiber refund ok for ${key}`);
      })
      .catch((err: unknown) => {
        this.settled.delete(key);
        const message = err instanceof Error ? err.message : String(err);
        console.error(`Fiber refund failed for ${key}: ${message}`);
        const line = `Fiber refund failed: ${message}.`;
        const at = Date.now();
        this.notes.set(hold.firstId, line);
        this.notes.set(hold.secondId, line);
        for (const id of [hold.firstId, hold.secondId]) {
          this.pushSettlement(id, {
            type: "settlement",
            matchId: key,
            status: "failed",
            you: "draw",
            amountCkb: formatCkb(this.fiber!.stakeShannon()),
            line: `Settlement failed: ${key.replace(/^(match_|flap_)/, "").slice(0, 8)} — ${message}`,
            at,
          });
        }
        this.pushMoney(hold.firstId);
        this.pushMoney(hold.secondId);
      });
  }

  private pushSettlement(
    id: DualdiveId,
    msg: Extract<ServerMessage, { type: "settlement" }>,
  ): void {
    const conn = this.byId.get(id);
    if (conn) this.send(conn.ws, msg);
  }

  private remember(id: DualdiveId, you: StakeTransfer["you"], line: string, key: string): void {
    const row: StakeTransfer = { id: `${key}:${you}`, you, fromChain: "Fiber", toChain: "Fiber", line };
    this.transfers.set(id, row);
    const rows = this.ledgers.get(id) ?? [];
    this.ledgers.set(id, [row, ...rows].slice(0, 20));
  }

  private async refreshPlayer(id: DualdiveId): Promise<void> {
    const conn = this.byId.get(id);
    if (conn) await this.refreshEscrowBalance(conn);
  }

  private pushMoney(id: DualdiveId): void {
    const conn = this.byId.get(id);
    if (!conn) return;
    this.sendBank(conn);
    this.sendFlappy(conn);
  }

  private bankView(conn: Conn): BankView {
    const id = conn.identity?.id;
    const ready = this.fiber !== null;
    const balance = id ? this.playBank.balanceOf(id) : 0n;
    const shown = ready ? formatCkb(balance) : "$0.00";
    return {
      depositUsd: ready ? shown : "$0",
      stakeUsd: ready ? formatCkb(this.fiber!.stakeShannon()) : "$0",
      balanceUsd: shown,
      balance: balance.toString(),
      address: "",
      depositChain: "Fiber",
      canClaim: false,
      canPlay: true,
      claimLabel: ready ? "Channel" : "Withdraw",
      transfer: id ? (this.transfers.get(id) ?? null) : null,
      ledger: id ? [...(this.ledgers.get(id) ?? [])] : [],
      payout: id ? (this.payouts.get(id) ?? null) : null,
      note: id ? (this.notes.get(id) ?? (ready ? paymentReady() : paymentNotReady())) : paymentNotReady(),
    };
  }

  private sendBank(conn: Conn): void {
    if (!conn.identity) return;
    this.send(conn.ws, { type: "bank", bank: this.bankView(conn) });
  }

  private broadcastMatch(match: ChessState): void {
    const payload: ServerMessage = { type: "match", match };
    for (const id of [match.white, match.black]) {
      const c = this.byId.get(id);
      if (c) this.send(c.ws, payload);
    }
  }

  private peerList(): PeerInfo[] {
    const groups = new Map<string, Conn[]>();
    for (const conn of this.byId.values()) {
      if (!conn.identity) continue;
      const key = conn.identity.owner || conn.identity.id;
      const members = groups.get(key) ?? [];
      members.push(conn);
      groups.set(key, members);
    }
    const list: PeerInfo[] = [];
    for (const members of groups.values()) {
      const ranked = [...members].sort((a, b) => {
        const room = Number(Boolean(b.roomCode)) - Number(Boolean(a.roomCode));
        if (room) return room;
        return b.lastSeen - a.lastSeen;
      });
      const conn = ranked[0];
      if (!conn?.identity) continue;
      list.push({
        id: conn.identity.id,
        displayName: conn.identity.displayName,
        host: conn.identity.host,
        nearby: false,
        roomCode: conn.roomCode,
        ensName: conn.identity.ensName,
        lastSeen: conn.lastSeen,
        waiting: members.some((member) => member.identity && this.queue.includes(member.identity.id)),
        owner: conn.identity.owner,
      });
    }
    return list;
  }

  private broadcastPeers(): void {
    const peers = this.peerList();
    for (const conn of this.conns.values()) {
      if (!conn.identity) continue;
      this.send(conn.ws, { type: "peers", peers });
    }
  }

  private send(ws: WebSocket, msg: ServerMessage): void {
    if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(msg));
  }

  /** Finish games whose clock has hit zero. Safe to call often. */
  sweepClocks(): void {
    this.sweepTimeouts();
  }

  sweepStale(maxAgeMs = 20_000): void {
    const now = Date.now();
    for (const [ws, conn] of this.conns) {
      if (now - conn.lastSeen > maxAgeMs) {
        try {
          ws.close();
        } catch {
          /* ignore */
        }
        this.remove(ws);
      }
    }
    for (const [id, chal] of this.challenges) {
      if (chal.expiresAt < now) this.challenges.delete(id);
    }
    this.sweepTimeouts();
    this.sweepDraws();
    this.sweepRematch();
  }

  private sweepTimeouts(): void {
    for (const [id, match] of this.matches) {
      if (match.status !== "active") continue;
      const next = checkTimeout(match);
      if (next !== match && next.status === "finished") {
        this.commitMatch(next);
      } else if (next.clocksMs !== match.clocksMs) {
        this.matches.set(id, next);
      }
    }
  }

  snapshot(): PresenceSnapshot {
    this.sweepTimeouts();
    return {
      peers: this.peerList(),
      rooms: [...this.rooms.values()],
      recentPings: this.pings.slice(-20),
      matches: [...this.matches.values()],
      challenges: [...this.challenges.values()],
      snakes: [...this.snakes.values()],
    };
  }
}
