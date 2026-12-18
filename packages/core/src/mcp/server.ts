import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { legalUci, matchSummary, toUci } from "../board.js";
import { renderSnake } from "../snake-board.js";
import { DualdiveClient } from "../dualdive.js";
import type { ChessState, HostKind, ServerMessage, SnakeDir, SnakeState } from "../types.js";

export interface McpServerOptions {
  host: HostKind;
  displayName?: string;
  relayUrl?: string;
}

function boardFromMessage(msg: ServerMessage): string | null {
  if (msg.type === "match") return matchSummary(msg.match);
  if (msg.type === "challenge_resolved" && msg.match) return matchSummary(msg.match);
  return null;
}

export async function createDualdiveMcpServer(opts: McpServerOptions) {
  const client = new DualdiveClient({
    host: opts.host,
    displayName: opts.displayName ?? process.env.DUALDIVE_DISPLAY_NAME,
    relayUrl: opts.relayUrl ?? process.env.DUALDIVE_RELAY_URL,
  });

  await client.start();

  const server = new McpServer({
    name: "dualdive",
    version: "0.1.0",
  });

  const text = (body: string) => ({
    content: [{ type: "text" as const, text: body }],
  });

  const json = (value: unknown, board?: string | null) => {
    const payload = JSON.stringify(value, null, 2);
    if (!board) return text(payload);
    return text(`${board}\n\n---\n${payload}`);
  };

  const boardFor = (match?: ChessState | null, snake?: SnakeState | null) => {
    const parts = [match ? matchSummary(match) : "", snake ? renderSnake(snake) : ""].filter(Boolean);
    return parts.length ? parts.join("\n\n") : null;
  };

  const withBoards = (value: unknown, match?: ChessState | null, snake?: SnakeState | null) =>
    json(value, boardFor(match, snake));

  server.tool(
    "dualdive_me",
    "Return this player's DualDive id, display name, host, and ENS name. Play stays in the IDE.",
    {},
    async () => json(client.me()),
  );

  server.tool(
    "dualdive_set_player",
    "Save the wallet that deposits on the BNB DualDive escrow.",
    {
      wallet: z.string().describe("0x wallet address"),
      chainId: z
        .number()
        .int()
        .describe("97 for BNB testnet, or 56 for BNB Chain"),
    },
    async ({ wallet, chainId }) => {
      if (!/^0x[a-fA-F0-9]{40}$/.test(wallet)) throw new Error("Enter a 0x wallet address.");
      const payout = new Set([56, 97]);
      if (!payout.has(chainId)) {
        throw new Error("Use BNB testnet (97) or BNB Chain (56).");
      }
      await client.setPlayer(wallet as `0x${string}`, chainId);
      return json({ me: client.me(), bank: client.relay.bank });
    },
  );

  server.tool(
    "dualdive_sync_deposit",
    "Read this player's Fiber channel balance. A configured relay locks the stake with settled TLC payments when a match starts.",
    {},
    async () => {
      const msg = await client.relay.syncDepositAsync();
      return json({ bank: msg.type === "bank" ? msg.bank : client.relay.bank });
    },
  );

  server.tool(
    "dualdive_deposit",
    "Read the Fiber channel and explain the stake. A match moves the same CKB amount into the relay over each player channel. The winner is paid from the relay. A draw refunds both.",
    {
      chainId: z.number().int().optional().describe("Ignored. Stakes move on Fiber."),
    },
    async () => {
      const msg = await client.relay.syncDepositAsync().catch(() => null);
      return json({
        bank: msg && msg.type === "bank" ? msg.bank : client.relay.bank,
        stake: "Fund a Fiber channel on your node. The relay takes the stake as a settled TLC payment when the match starts.",
      });
    },
  );

  server.tool(
    "dualdive_claim",
    "The CKB stake already sits in the Fiber channel. Closing the channel on the node returns it on-chain.",
    {},
    async () => json(await client.relay.claimBalanceAsync()),
  );

  server.tool(
    "dualdive_peers",
    "List live peers from the lobby. Nearby peers (same Wi-Fi via mDNS) are flagged.",
    {},
    async () => json({ peers: client.peers(), nearby: client.nearby.list() }),
  );

  server.tool(
    "dualdive_create_room",
    "Create a short room code so another DualDive player can join you.",
    {},
    async () => {
      const room = await dualdive.createRoom();
      return json({ room });
    },
  );

  server.tool(
    "dualdive_join_room",
    "Join a room by its short code.",
    { code: z.string().describe("Room code, e.g. AB12") },
    async ({ code }) => {
      const room = await client.joinRoom(code);
      return json({ room });
    },
  );

  server.tool(
    "dualdive_ping",
    "Send a short ping to another DualDive player in the same room. Proves the link.",
    {
      to: z.string().describe("Target DualDive id (conn_...)"),
      text: z.string().default("hello").describe("Short message"),
    },
    async ({ to, text: pingText }) => {
      const message = await client.ping(to as `conn_${string}`, pingText);
      return json({ message });
    },
  );

  server.tool(
    "dualdive_poll",
    "Poll for peers, room, pings, challenges, the chess match, and the snake arena. Includes an in-IDE board when a game is active.",
    {},
    async () => {
      const poll = client.poll();
      return withBoards(
        {
          ...poll,
          snakeBoard: poll.snake ? renderSnake(poll.snake) : null,
        },
        poll.match,
        poll.snake,
      );
    },
  );

  server.tool(
    "dualdive_prompt",
    "Forward this prompt text for pairing cost. Does not join a queue or resign a live game.",
    {
      prompt: z.string().describe("The prompt text"),
      model: z.string().optional().describe("Model id used to price the prompt"),
      promptId: z.string().optional().describe("Stable id for this prompt"),
    },
    async ({ prompt, model, promptId }) => {
      client.relay.notePrompt({ prompt, model, promptId });
      return json({ forwarded: Boolean(prompt.trim()) });
    },
  );

  server.tool(
    "dualdive_next",
    "Enter the chess pairing queue. The first player waits. When another player also enters, the relay starts a match immediately. A call during a live match resigns that match. Optional prompt text is priced for pairing and is not kept on the relay.",
    {
      prompt: z.string().optional().describe("The prompt that started this wait"),
      model: z.string().optional().describe("Model id used to price the prompt"),
      promptId: z.string().optional().describe("Stable id for this prompt"),
    },
    async ({ prompt, model, promptId }) => {
      await client.relay.nextAsync({ prompt, model, promptId });
      const match = client.match();
      let legalMoves: string[] = [];
      if (match && match.status !== "finished") {
        try {
          legalMoves = legalUci(match.fen);
        } catch {
          legalMoves = [];
        }
      }
      return withBoards(
        {
          seeking: client.relay.seeking,
          waiting: client.relay.waiting,
          drawing: client.relay.drawing,
          insight: client.relay.insight,
          match,
          legalMoves,
        },
        match,
        null,
      );
    },
  );

  server.tool(
    "dualdive_challenge",
    "Challenge a peer in your room to a chess match inside the IDE. Optional stake in wei.",
    {
      to: z.string().describe("Target DualDive id"),
      stakeWei: z.string().optional().describe("Stake in wei, default 0"),
    },
    async ({ to, stakeWei }) => {
      const msg = await client.relay.challengeAsync(
        to as `conn_${string}`,
        stakeWei ?? "0",
      );
      return json(msg);
    },
  );

  server.tool(
    "dualdive_respond",
    "Accept or decline an incoming chess challenge. Accepting shows the board in this IDE.",
    {
      challengeId: z.string(),
      accept: z.boolean(),
    },
    async ({ challengeId, accept }) => {
      const msg = await client.relay.respondChallengeAsync(challengeId, accept);
      return json(msg, boardFromMessage(msg));
    },
  );

  server.tool(
    "dualdive_rematch",
    "Ask the opponent from the finished chess or flappy game for a rematch. A new game starts when both players ask. The updated play balance stays claimable.",
    { game: z.enum(["chess", "flappy"]) },
    async ({ game }) => {
      await client.relay.rematchAsync(game);
      return json({
        rematch: client.relay.rematch,
        match: client.match(),
        flappy: client.relay.flappy,
        bank: client.relay.bank,
        seeking: client.relay.seeking,
      });
    },
  );

  server.tool(
    "dualdive_flappy_join",
    "Enter the flappy pairing queue. The first player waits. When another player also enters, both fly the same course on their own machines. The relay only compares the final scores. Optional prompt text is priced for pairing and is not kept on the relay.",
    {
      prompt: z.string().optional().describe("The prompt that started this wait"),
      model: z.string().optional().describe("Model id used to price the prompt"),
      promptId: z.string().optional().describe("Stable id for this prompt"),
    },
    async ({ prompt, model, promptId }) => {
      const msg = await client.relay.flappyJoinAsync({ prompt, model, promptId });
      return json({
        flappy: msg.type === "flappy" ? msg.flappy : null,
        insight: client.relay.insight,
      });
    },
  );

  server.tool(
    "dualdive_flappy_score",
    "Report this player's finished flappy score. The relay compares it with the other player's score once both have finished.",
    {
      contestId: z.string(),
      score: z.number().int().nonnegative(),
    },
    async ({ contestId, score }) => {
      const msg = await client.relay.flappyScoreAsync(contestId, score);
      return json({ flappy: msg.type === "flappy" ? msg.flappy : null });
    },
  );

  server.tool(
    "dualdive_snake_join",
    "Join the snakes arena. Omit the room code to enter the shared OPEN arena with everyone else who did the same. Pass a code to start or join a private room. The second player starts a 90 second round.",
    {
      code: z
        .string()
        .optional()
        .describe("Optional room code. Omit to join the shared arena."),
    },
    async ({ code }) => {
      const msg = await client.relay.snakeJoinAsync(code);
      const snake = msg.type === "snake" ? msg.match : null;
      return withBoards(msg, null, snake);
    },
  );

  server.tool(
    "dualdive_snake_steer",
    "Set your snake's heading. The arena keeps moving on the relay. You cannot reverse 180 degrees. Hold boost to move twice as fast while longer than 10; boosting sheds tail pellets.",
    {
      dir: z.enum(["up", "down", "left", "right"]).describe("New heading"),
      boost: z.boolean().optional().describe("Speed boost. Costs length while you are long enough."),
      matchId: z.string().optional().describe("Snake match id. Defaults to the current arena."),
    },
    async ({ dir, boost, matchId }) => {
      const id = matchId ?? client.snake()?.matchId;
      if (!id) throw new Error("No snake match. Call dualdive_snake_join first.");
      const msg = await client.relay.snakeSteerAsync(id, dir as SnakeDir, boost ?? false);
      const snake = msg.type === "snake" ? msg.match : null;
      return withBoards(msg, null, snake);
    },
  );

  server.tool(
    "dualdive_snake_leave",
    "Leave the snake arena. If a round is live and you were the opponent, the other player wins.",
    {},
    async () => {
      const msg = await client.relay.snakeLeaveAsync();
      const snake = msg.type === "snake" ? msg.match : client.snake();
      return withBoards(msg, null, snake);
    },
  );

  server.tool(
    "dualdive_move",
    "Play a chess move as SAN (e4, Nf3, O-O, e8=Q) or UCI (e2e4, e7e8q). Returns the updated board.",
    {
      matchId: z.string(),
      uci: z.string().describe("SAN or UCI move, such as e4 or e2e4"),
    },
    async ({ matchId, uci }) => {
      const fen = client.match()?.fen;
      const normalized = fen ? toUci(fen, uci) : uci.trim();
      const msg = await client.relay.moveAsync(matchId, normalized);
      return json(msg, boardFromMessage(msg));
    },
  );

  server.tool(
    "dualdive_resign",
    "Resign the active chess match.",
    { matchId: z.string() },
    async ({ matchId }) => {
      const msg = await client.relay.request("match", () =>
        client.relay.resign(matchId),
      );
      return withBoards(msg, msg.type === "match" ? msg.match : null, null);
    },
  );

  const shutdown = () => {
    client.stop();
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);

  return { server, client };
}

export async function runDualdiveMcp(opts: McpServerOptions): Promise<void> {
  const { server } = await createDualdiveMcpServer(opts);
  const transport = new StdioServerTransport();
  await server.connect(transport);
}
