import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import { randomBytes } from "node:crypto";
import test from "node:test";
import type WebSocket from "ws";
import { FiberHub, FiberNode, formatCkb, parseAmount, payoutInvoice } from "./fiber.js";
import { RelayStore } from "./store.js";
import type { DualdiveId, ServerMessage } from "./types.js";

const A = "conn_fiber_a" as DualdiveId;
const B = "conn_fiber_b" as DualdiveId;
/** Valid 33-byte compressed test pubkeys (hex). */
const PUB_A = "02" + "11".repeat(32);
const PUB_B = "03" + "22".repeat(32);

interface InvoiceRow {
  paymentHash: string;
  address: string;
  status: string;
  description: string;
}

interface RpcCall {
  method: string;
  params?: Record<string, unknown>;
}

function listen(server: Server): Promise<number> {
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      resolve(addr && typeof addr === "object" ? addr.port : 0);
    });
  });
}

function close(server: Server): Promise<void> {
  return new Promise((resolve, reject) => {
    server.close((err) => (err ? reject(err) : resolve()));
  });
}

function fakeSocket() {
  const sent: ServerMessage[] = [];
  const ws = {
    send(raw: string) {
      sent.push(JSON.parse(raw) as ServerMessage);
    },
    close() {},
  };
  return { ws: ws as unknown as WebSocket, sent };
}

async function waitFor(read: () => boolean, timeoutMs = 2000): Promise<void> {
  const start = Date.now();
  while (!read()) {
    if (Date.now() - start > timeoutMs) throw new Error("timed out waiting for Fiber");
    await new Promise((resolve) => setTimeout(resolve, 15));
  }
}

/** One relay fnn. Player TLC payments settle as Paid, except a seat that has no route. */
function mockRelay(failPay: "a" | "b" | null = null) {
  const invoices = new Map<string, InvoiceRow>();
  const calls: RpcCall[] = [];

  const remotes = new Map<string, bigint>([
    [PUB_A, 100_000_000n],
    [PUB_B, 100_000_000n],
  ]);

  function handle(method: string, params?: Record<string, unknown>) {
    calls.push({ method, params });
    if (method === "new_invoice") {
      assert.equal(params?.payment_hash, undefined);
      assert.equal(params?.hash_algorithm, undefined);
      const paymentHash = `0x${randomBytes(32).toString("hex")}`;
      const address = `fibt1${paymentHash.slice(2, 14)}`;
      invoices.set(paymentHash, {
        paymentHash,
        address,
        status: "Open",
        description: String(params?.description ?? ""),
      });
      // Mirror fnn 0.10: payment_hash is nested under invoice.data (and top-level for older mocks).
      return {
        invoice_address: address,
        payment_hash: paymentHash,
        invoice: { data: { payment_hash: paymentHash } },
      };
    }
    if (method === "send_payment") {
      if (params?.keysend) {
        const target = String(params.target_pubkey ?? "");
        const amount = BigInt(String(params.amount ?? "0x0"));
        const prev = remotes.get(target) ?? 0n;
        remotes.set(target, prev + amount);
        return {
          payment_hash: `0x${randomBytes(32).toString("hex")}`,
          status: "Success",
        };
      }
      return { payment_hash: String(params?.invoice ?? ""), status: "Success" };
    }
    if (method === "get_payment") {
      return { status: "Success", payment_hash: params?.payment_hash };
    }
    if (method === "get_invoice") {
      const row = invoices.get(String(params?.payment_hash ?? ""));
      if (!row) return { error: { code: 1, message: "invoice not found" } };
      const seat = row.description.includes("seat b") ? "b" : "a";
      if (failPay === seat) return { error: { code: 1, message: "no route" } };
      if (row.status === "Open") row.status = "Paid";
      return { invoice_address: row.address, status: row.status };
    }
    if (method === "settle_invoice" || method === "cancel_invoice") {
      return { error: { code: 1, message: `unexpected ${method}` } };
    }
    if (method === "list_channels") {
      return {
        channels: [
          {
            state: { state_name: "ChannelReady" },
            local_balance: "0x5f5e100",
            remote_balance: `0x${(remotes.get(PUB_A) ?? 0n).toString(16)}`,
            pubkey: PUB_A,
            channel_outpoint: "0x" + "aa".repeat(36),
            tlc_fee_proportional_millionths: "0x3e8",
            tlc_expiry_delta: "0xdbba00",
          },
          {
            state: { state_name: "ChannelReady" },
            local_balance: "0x5f5e100",
            remote_balance: `0x${(remotes.get(PUB_B) ?? 0n).toString(16)}`,
            pubkey: PUB_B,
            channel_outpoint: "0x" + "bb".repeat(36),
            tlc_fee_proportional_millionths: "0x3e8",
            tlc_expiry_delta: "0xdbba00",
          },
          { state: { type: "NegotiatingFunding" }, local_balance: "0xff" },
        ],
      };
    }
    if (method === "node_info") return { pubkey: "relay", version: "test" };
    return { error: { code: 1, message: `unexpected ${method}` } };
  }

  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk) => chunks.push(chunk as Buffer));
    req.on("end", () => {
      const msg = JSON.parse(Buffer.concat(chunks).toString()) as {
        id: number;
        method: string;
        params?: Record<string, string>[];
      };
      const result = handle(msg.method, msg.params?.[0]);
      const payload =
        result && typeof result === "object" && "error" in result
          ? { jsonrpc: "2.0", id: msg.id, error: result.error }
          : { jsonrpc: "2.0", id: msg.id, result };
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify(payload));
    });
  });

  return { calls, invoices, server };
}

async function hubFor(failPay: "a" | "b" | null = null) {
  const mock = mockRelay(failPay);
  const port = await listen(mock.server);
  const hub = new FiberHub(new FiberNode(`http://127.0.0.1:${port}`, { pauseMs: 0 }), {
    currency: "Fibt",
    stakeShannon: 100_000_000n,
    expirySeconds: 3600,
  });
  return {
    hub,
    calls: mock.calls,
    async stop() {
      await close(mock.server);
    },
  };
}

function hello(
  store: RelayStore,
  sock: ReturnType<typeof fakeSocket>,
  id: DualdiveId,
  name: string,
  fiberPubkey: string,
) {
  store.add(sock.ws);
  store.handle(
    sock.ws,
    JSON.stringify({
      type: "hello",
      identity: { id, displayName: name, host: "cursor", fiberPubkey },
    }),
  );
}

test("ckb formatting and payout invoice tags", () => {
  assert.equal(formatCkb(1_000_000n), "0.01 CKB");
  assert.equal(formatCkb(100_000_000n), "1 CKB");
  assert.equal(parseAmount("0x3e8"), 1000n);
  assert.equal(payoutInvoice("a"), "fibt1dualdivepayouta");
});

test("spendable balance ignores channels that are not ready", async () => {
  const mock = mockRelay();
  const port = await listen(mock.server);
  try {
    const node = new FiberNode(`http://127.0.0.1:${port}`);
    // Two ChannelReady seats in the mock (PUB_A + PUB_B), each 1 CKB.
    assert.equal(await node.spendable(), 200_000_000n);
  } finally {
    await close(mock.server);
  }
});

test("hasReadyChannel matches fnn state_name ChannelReady shape", async () => {
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk) => chunks.push(chunk as Buffer));
    req.on("end", () => {
      const msg = JSON.parse(Buffer.concat(chunks).toString()) as { id: number; method: string };
      assert.equal(msg.method, "list_channels");
      // Real fnn 0.10 list_channels row shape (state_name + counterparty pubkey).
      const result = {
        channels: [
          {
            channel_id: "0x8962f48dee382ad4646b06635573cf26c2d98659f5818c32ebddd6fb2051deaa",
            pubkey: PUB_B,
            state: { state_name: "ChannelReady" },
            local_balance: "0x5f5e100",
            remote_balance: "0x5f5e100",
          },
          {
            channel_id: "0x38c29d4aef9453617c3338b875ff89d2446631dac3c20ce78e68837c6e2e9f27",
            pubkey: PUB_A,
            state: { state_name: "ChannelReady" },
            local_balance: "0x5f5e100",
            remote_balance: "0x5f5e100",
          },
          {
            channel_id: "0xdead",
            pubkey: "02" + "33".repeat(32),
            state: { state_name: "NegotiatingFunding", state_flags: "OUR_INIT_SENT" },
            local_balance: "0x0",
            remote_balance: "0x0",
          },
        ],
      };
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result }));
    });
  });
  const port = await listen(server);
  try {
    const node = new FiberNode(`http://127.0.0.1:${port}`);
    assert.equal(await node.hasReadyChannel(PUB_A), true);
    assert.equal(await node.hasReadyChannel(PUB_B), true);
    assert.equal(await node.hasReadyChannel("02" + "33".repeat(32)), false);
    assert.equal(await node.spendable(), 200_000_000n);
  } finally {
    await close(server);
  }
});

test("a flappy win pays the pot from the relay after both stakes settle", async () => {
  const fiber = await hubFor();
  try {
    const store = new RelayStore({ fiber: fiber.hub });
    const ada = fakeSocket();
    const bob = fakeSocket();
    hello(store, ada, A, "ada", PUB_A);
    hello(store, bob, B, "bob", PUB_B);
    store.handle(ada.ws, JSON.stringify({ type: "flappy_join" }));
    store.handle(bob.ws, JSON.stringify({ type: "flappy_join" }));
    await waitFor(() => ada.sent.some((msg) => msg.type === "flappy" && msg.flappy.status === "playing"));
    assert.equal(fiber.calls.filter((call) => call.method === "send_payment").length, 0);
    const start = [...ada.sent].reverse().find((msg) => msg.type === "flappy" && msg.flappy.status === "playing");
    assert.ok(start && start.type === "flappy");
    // Prepaid model: pairing must not push stake_invoice to either client.
    assert.equal(ada.sent.some((msg) => msg.type === "stake_invoice"), false);
    assert.equal(bob.sent.some((msg) => msg.type === "stake_invoice"), false);
    assert.equal(fiber.calls.filter((call) => call.method === "new_invoice").length, 0);
    store.handle(ada.ws, JSON.stringify({ type: "flappy_score", contestId: start.flappy.id, score: 4 }));
    store.handle(bob.ws, JSON.stringify({ type: "flappy_score", contestId: start.flappy.id, score: 2 }));
    await waitFor(() => ada.sent.some((msg) => msg.type === "bank" && msg.bank.ledger.length > 0));

    assert.equal(fiber.calls.filter((call) => call.method === "settle_invoice").length, 0);
    assert.equal(fiber.calls.filter((call) => call.method === "cancel_invoice").length, 0);
    const payout = fiber.calls.filter((call) => call.method === "send_payment");
    assert.equal(payout.length, 1);
    assert.equal(payout[0]?.params?.keysend, true);
    assert.equal(payout[0]?.params?.target_pubkey, PUB_A);
    assert.equal(payout[0]?.params?.amount, "0xbebc200");

    const bank = [...ada.sent].reverse().find((msg) => msg.type === "bank");
    assert.ok(bank && bank.type === "bank");
    assert.equal(bank.bank.ledger[0]?.you, "won");
    assert.match(bank.bank.ledger[0]?.line ?? "", /2 CKB/);
    assert.equal(bank.bank.depositChain, "Fiber");

    const settleAda = [...ada.sent].reverse().find((msg) => msg.type === "settlement");
    const settleBob = [...bob.sent].reverse().find((msg) => msg.type === "settlement");
    assert.ok(settleAda && settleAda.type === "settlement");
    assert.ok(settleBob && settleBob.type === "settlement");
    assert.equal(settleAda.status, "ok");
    assert.equal(settleAda.you, "won");
    assert.equal(settleBob.you, "lost");
    assert.match(settleAda.line, /Reward received: 2 CKB/);
    assert.match(settleBob.line, /Stake paid to winner: 2 CKB/);
    assert.ok(settleAda.paymentHash);
  } finally {
    await fiber.stop();
  }
});

test("a drawn flappy refunds both stakes over the channels", async () => {
  const fiber = await hubFor();
  try {
    const store = new RelayStore({ fiber: fiber.hub });
    const ada = fakeSocket();
    const bob = fakeSocket();
    hello(store, ada, A, "ada", PUB_A);
    hello(store, bob, B, "bob", PUB_B);
    store.handle(ada.ws, JSON.stringify({ type: "flappy_join" }));
    store.handle(bob.ws, JSON.stringify({ type: "flappy_join" }));
    await waitFor(() => ada.sent.some((msg) => msg.type === "flappy" && msg.flappy.status === "playing"));
    const start = [...ada.sent].reverse().find((msg) => msg.type === "flappy" && msg.flappy.status === "playing");
    assert.ok(start && start.type === "flappy");
    store.handle(ada.ws, JSON.stringify({ type: "flappy_score", contestId: start.flappy.id, score: 1 }));
    store.handle(bob.ws, JSON.stringify({ type: "flappy_score", contestId: start.flappy.id, score: 1 }));
    await waitFor(() => fiber.calls.filter((call) => call.method === "send_payment").length >= 2);
    assert.equal(fiber.calls.filter((call) => call.method === "settle_invoice").length, 0);
    assert.equal(fiber.calls.filter((call) => call.method === "cancel_invoice").length, 0);
    const refunds = fiber.calls.filter((call) => call.method === "send_payment");
    assert.equal(refunds.length, 2);
    assert.ok(refunds.every((call) => call.params?.keysend === true));
    await waitFor(() => ada.sent.some((msg) => msg.type === "bank" && /cancelled|refund/i.test(msg.bank.note)));
  } finally {
    await fiber.stop();
  }
});

test("a match does not start when a player has no ChannelReady seat", async () => {
  const fiber = await hubFor();
  try {
    const store = new RelayStore({ fiber: fiber.hub });
    const ada = fakeSocket();
    const bob = fakeSocket();
    const missing = "02" + "44".repeat(32);
    hello(store, ada, A, "ada", PUB_A);
    hello(store, bob, B, "bob", missing);
    store.handle(ada.ws, JSON.stringify({ type: "flappy_join" }));
    store.handle(bob.ws, JSON.stringify({ type: "flappy_join" }));
    await waitFor(() =>
      bob.sent.some((msg) => msg.type === "error" && /No ChannelReady seat/i.test(msg.message)),
    );
    assert.equal(
      ada.sent.some((msg) => msg.type === "flappy" && msg.flappy.status === "playing"),
      false,
    );
  } finally {
    await fiber.stop();
  }
});

test("a chess checkmate keysends twice the stake to the winner live pubkey", async () => {
  const fiber = await hubFor();
  try {
    const store = new RelayStore({ fiber: fiber.hub, draw: false });
    const ada = fakeSocket();
    const bob = fakeSocket();
    hello(store, ada, A, "ada", PUB_A);
    hello(store, bob, B, "bob", PUB_B);
    // Republish a live key after hello so settlement must prefer fiberPubkeys over lock copy.
    store.handle(ada.ws, JSON.stringify({ type: "fiber_pubkey", pubkey: PUB_A }));
    store.handle(bob.ws, JSON.stringify({ type: "fiber_pubkey", pubkey: PUB_B }));
    store.handle(ada.ws, JSON.stringify({ type: "next" }));
    store.handle(bob.ws, JSON.stringify({ type: "next" }));
    await waitFor(() => ada.sent.some((msg) => msg.type === "match" && msg.match.status === "active"));
    const start = [...ada.sent].reverse().find((msg) => msg.type === "match" && msg.match.status === "active");
    assert.ok(start && start.type === "match");
    assert.equal(fiber.calls.filter((call) => call.method === "send_payment").length, 0);

    // Loser resigns → winner is the other seat; settlement must keysend 2× stake.
    const loser = start.match.white === A ? ada : bob;
    const winnerId = start.match.white === A ? B : A;
    const winnerPub = winnerId === A ? PUB_A : PUB_B;
    store.handle(loser.ws, JSON.stringify({ type: "resign", matchId: start.match.matchId }));
    await waitFor(() => fiber.calls.some((call) => call.method === "send_payment" && call.params?.keysend === true));

    const payout = fiber.calls.filter((call) => call.method === "send_payment" && call.params?.keysend === true);
    assert.equal(payout.length, 1);
    assert.equal(payout[0]?.params?.target_pubkey, winnerPub);
    assert.equal(payout[0]?.params?.amount, "0xbebc200");
    assert.equal(payout[0]?.params?.keysend, true);

    await waitFor(() =>
      ada.sent.some((msg) => msg.type === "bank" && msg.bank.ledger.some((row) => row.you === "won" || row.you === "lost")),
    );
    const bankWinner = [...(winnerId === A ? ada : bob).sent].reverse().find((msg) => msg.type === "bank");
    assert.ok(bankWinner && bankWinner.type === "bank");
    assert.equal(bankWinner.bank.ledger[0]?.you, "won");
    assert.match(bankWinner.bank.ledger[0]?.line ?? "", /2 CKB/);

    const winnerSock = winnerId === A ? ada : bob;
    const loserSock = winnerId === A ? bob : ada;
    await waitFor(() => winnerSock.sent.some((msg) => msg.type === "settlement" && msg.status === "ok"));
    const settleWin = [...winnerSock.sent].reverse().find((msg) => msg.type === "settlement");
    const settleLose = [...loserSock.sent].reverse().find((msg) => msg.type === "settlement");
    assert.ok(settleWin && settleWin.type === "settlement");
    assert.ok(settleLose && settleLose.type === "settlement");
    assert.equal(settleWin.you, "won");
    assert.equal(settleLose.you, "lost");
    assert.match(settleWin.line, /Reward received:/);
    assert.match(settleLose.line, /Stake paid to winner:/);
    assert.ok(settleWin.paymentHash);
  } finally {
    await fiber.stop();
  }
});
