export type DualdiveId = `conn_${string}`;

export interface DualdiveIdentity {
  id: DualdiveId;
  displayName: string;
  host: "cursor" | "claude";
  ensName?: string;
  walletAddress?: `0x${string}`;
  chainId?: number;
  owner?: string;
  /** Local WASM Fiber node pubkey for stake lock / keysend payout. */
  fiberPubkey?: string;
}

export interface PeerInfo {
  id: DualdiveId;
  displayName: string;
  host: string;
  nearby: boolean;
  roomCode: string | null;
  ensName?: string;
  lastSeen: number;
  waiting?: boolean;
  owner?: string;
}

export interface RoomInfo {
  code: string;
  members: DualdiveId[];
  createdAt: number;
  matchId: string | null;
}

export interface PingMessage {
  id: string;
  from: DualdiveId;
  fromName: string;
  to: DualdiveId;
  text: string;
  at: number;
}

export interface ChessState {
  matchId: string;
  roomCode: string;
  white: DualdiveId;
  black: DualdiveId;
  fen: string;
  turn: "w" | "b";
  clocksMs: { w: number; b: number };
  lastMoveAt: number;
  status: "pending_deposit" | "active" | "finished";
  result?: unknown;
  stakeWei?: string;
  drawWord?: string;
}

export type SnakeDir = "up" | "down" | "left" | "right";

export interface SnakeState {
  matchId: string;
  roomCode: string;
  width: number;
  height: number;
  tick: number;
  players: {
    id: DualdiveId;
    name: string;
    color: string;
    body: { x: number; y: number }[];
    dir: SnakeDir;
    pendingDir: SnakeDir;
    alive: boolean;
    connected: boolean;
    score: number;
    boost: boolean;
  }[];
  pellets: { id: number; x: number; y: number; value: number }[];
  status: "waiting" | "active" | "finished";
  endsAt: number | null;
  result?: {
    kind: "win" | "draw";
    winner?: DualdiveId;
    reason: string;
    scores: { id: DualdiveId; name: string; score: number }[];
  };
}

export interface FlappyView {
  id: string;
  seed: number;
  status: "waiting" | "playing" | "done";
  seeking: boolean;
  you: number | null;
  them: number | null;
  themName: string | null;
  winner: "you" | "them" | "draw" | null;
  insight?: PairInsight | null;
  stake?: string | null;
  balanceUsd?: string | null;
}

export interface PairInsight {
  potUsd: number;
  game: "chess" | "flappy";
  playedToday: boolean;
  reason: string;
}

export interface RematchOffer {
  game: "chess" | "flappy";
  from: DualdiveId;
  fromName: string;
  to: DualdiveId;
  waiting: boolean;
}

export interface StakeTransfer {
  id: string;
  you: "won" | "lost" | "short";
  fromChain: string;
  toChain: string;
  line: string;
  href?: string | null;
}

export interface BankView {
  depositUsd: string;
  stakeUsd: string;
  balanceUsd: string;
  balance: string;
  address: string;
  depositChain: string;
  canClaim: boolean;
  canPlay?: boolean;
  claimLabel: string;
  transfer: StakeTransfer | null;
  ledger?: StakeTransfer[];
  payout?: { txHash: string; chainName: string; usd: string; href: string; ccipHref?: string | null } | null;
  note: string;
}

export interface ChallengeInfo {
  id: string;
  from: DualdiveId;
  fromName: string;
  to: DualdiveId;
  stakeWei: string;
  createdAt: number;
  expiresAt: number;
}

export type ServerMessage =
  | { type: "welcome"; identity: DualdiveIdentity; peers: PeerInfo[]; room: RoomInfo | null }
  | { type: "peers"; peers: PeerInfo[] }
  | { type: "room"; room: RoomInfo | null }
  | { type: "ping"; message: PingMessage }
  | { type: "challenge"; challenge: ChallengeInfo }
  | { type: "challenge_resolved"; challengeId: string; accepted: boolean; match?: ChessState }
  | { type: "match"; match: ChessState }
  | { type: "queue"; seeking: boolean; waiting: number; drawing?: boolean; insight?: PairInsight | null }
  | { type: "error"; message: string; scope?: "reward" | "bank" }
  | { type: "reward"; txHash: string; chainId: number; amount: string; chainName: string }
  | { type: "bank"; bank: BankView }
  | { type: "bank_paid"; txHash: string; chainName: string; usd: string }
  | {
      type: "poll_state";
      peers: PeerInfo[];
      room: RoomInfo | null;
      pings: PingMessage[];
      match: ChessState | null;
      challenges: ChallengeInfo[];
      snake?: SnakeState | null;
      flappy?: FlappyView | null;
      bank?: BankView;
      rematch?: RematchOffer | null;
      insight?: PairInsight | null;
    }
  | { type: "snake"; match: SnakeState }
  | { type: "flappy"; flappy: FlappyView }
  | {
      type: "stake_invoice";
      matchId: string;
      invoiceAddress: string;
      paymentHash: string;
      amountShannon: string;
      amountCkb: string;
    }
  | {
      type: "settlement";
      matchId: string;
      status: "ok" | "failed";
      you: "won" | "lost" | "draw";
      amountCkb: string;
      paymentHash?: string;
      line: string;
      at: number;
    }
  | { type: "rematch"; offer: RematchOffer | null };

/** Fiber settlement event for the sidebar battle feed. */
export interface SettlementEvent {
  matchId: string;
  status: "ok" | "failed";
  you: "won" | "lost" | "draw";
  amountCkb: string;
  paymentHash?: string;
  line: string;
  at: number;
}

export interface UiState {
  connected: boolean;
  me: DualdiveIdentity | null;
  peers: PeerInfo[];
  room: RoomInfo | null;
  pings: PingMessage[];
  match: ChessState | null;
  snake: SnakeState | null;
  flappy: FlappyView | null;
  challenges: ChallengeInfo[];
  rematch: RematchOffer | null;
  lastGame: "chess" | "flappy" | null;
  error: string | null;
  /** This window pressed Next and is waiting for a partner or a draw. */
  seeking: boolean;
  /** Paired, waiting for the opening draw before the board opens. */
  drawing: boolean;
  /** Other players already waiting for Next. */
  waiting: number;
  /** Pairing line: pot, game, and whether they have played today. */
  insight: { potUsd: number; game: "chess" | "flappy"; playedToday: boolean; reason: string } | null;
}
