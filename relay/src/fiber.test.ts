import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import test from "node:test";
import type WebSocket from "ws";
import { FiberHub, FiberNode, formatCkb, newPreimage, parseAmount, payoutInvoice } from "./fiber.js";
import { RelayStore } from "./store.js";
import type { DualdiveId, ServerMessage } from "./types.js";

const A = "conn_fiber_a" as DualdiveId;
const B = "conn_fiber_b" as DualdiveId;

interface InvoiceRow {
  paymentHash: string;
  address: string;
  status: string;
  description: string;
}

interface RpcCall {
  method: string;
  params?: Record<string, string>;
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

/** One relay fnn. Player payments show up as Received, except a seat that has no route. */
function mockRelay(failPay: "a" | "b" | null = null) {
  const invoices = new Map<string, InvoiceRow>();
  const calls: RpcCall[] = [];

  function handle(method: string, params?: Record<string, string>) {
    calls.push({ method, params });
    if (method === "new_invoice") {
      const paymentHash = params?.payment_hash ?? "";
      const address = `fibt1${paymentHash.slice(2, 14)}`;
      invoices.set(paymentHash, {
        paymentHash,
        address,
        status: "Open",
        description: params?.description ?? "",
      });
      return { invoice_address: address };
    }
    if (method === "send_payment") {
      return { payment_hash: params?.invoice ?? "", status: "Success" };
    }
    if (method === "get_invoice") {
      const row = invoices.get(params?.payment_hash ?? "");
      if (!row) return { error: { code: 1, message: "invoice not found" } };
      const seat = row.description.includes("seat b") ? "b" : "a";
      if (failPay === seat) return { error: { code: 1, message: "no route" } };
      if (row.status === "Open") row.status = "Received";
      return { invoice_address: row.address, status: row.status };
    }
    if (method === "settle_invoice") {
      const row = invoices.get(params?.payment_hash ?? "");
      if (!row) return { error: { code: 1, message: "invoice not found" } };
      if (row.status !== "Received") return { error: { code: 1, message: "InvoiceStillOpen" } };
      row.status = "Paid";
      return {};
    }
    if (method === "cancel_invoice") {
      const row = invoices.get(params?.payment_hash ?? "");
      if (!row) return { error: { code: 1, message: "invoice not found" } };
      row.status = "Cancelled";
      return { invoice_address: row.address, status: "Cancelled" };
    }
    if (method === "list_channels") {
      return {
        channels: [
          { state: "ChannelReady", local_balance: "0x5f5e100" },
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
    stakeShannon: 10_000_000_000n,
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

function hello(store: RelayStore, sock: ReturnType<typeof fakeSocket>, id: DualdiveId, name: string) {
  store.add(sock.ws);
  store.handle(sock.ws, JSON.stringify({ type: "hello", identity: { id, displayName: name, host: "cursor" } }));
}

test("a preimage hashes to the payment hash Fiber will check", () => {
  const secret = newPreimage();
  assert.match(secret.preimage, /^0x[0-9a-f]{64}$/);
  assert.match(secret.paymentHash, /^0x[0-9a-f]{64}$/);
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
    assert.equal(await node.spendable(), 100_000_000n);
  } finally {
    await close(mock.server);
  }
});

test("a flappy win captures the loser stake, refunds the winner, and pays them from the relay", async () => {
  const fiber = await hubFor();
  try {
    const store = new RelayStore({ fiber: fiber.hub });
    const ada = fakeSocket();
    const bob = fakeSocket();
    hello(store, ada, A, "ada");
    hello(store, bob, B, "bob");
    store.handle(ada.ws, JSON.stringify({ type: "flappy_join" }));
    store.handle(bob.ws, JSON.stringify({ type: "flappy_join" }));
    await waitFor(() => ada.sent.some((msg) => msg.type === "flappy" && msg.flappy.status === "playing"));
    const paidIn = fiber.calls.filter((call) => call.method === "send_payment");
    assert.equal(paidIn.length, 0);
    const start = [...ada.sent].reverse().find((msg) => msg.type === "flappy" && msg.flappy.status === "playing");
    assert.ok(start && start.type === "flappy");
    store.handle(ada.ws, JSON.stringify({ type: "flappy_score", contestId: start.flappy.id, score: 4 }));
    store.handle(bob.ws, JSON.stringify({ type: "flappy_score", contestId: start.flappy.id, score: 2 }));
    await waitFor(() => ada.sent.some((msg) => msg.type === "bank" && msg.bank.ledger.length > 0));

    const created = fiber.calls.filter((call) => call.method === "new_invoice");
    assert.equal(created.length, 2);
    assert.equal(created[0]?.params?.currency, "Fibt");
    assert.equal(created[0]?.params?.hash_algorithm, "sha256");
    assert.equal(created[0]?.params?.amount, "0x2540be400");
    assert.equal(created[1]?.params?.amount, "0x2540be400");
    const adaHash = created.find((call) => call.params?.description?.includes("seat a"))?.params?.payment_hash;
    const bobHash = created.find((call) => call.params?.description?.includes("seat b"))?.params?.payment_hash;
    const settled = fiber.calls.find((call) => call.method === "settle_invoice");
    const cancelled = fiber.calls.find((call) => call.method === "cancel_invoice" && call.params?.payment_hash === adaHash);
    assert.equal(settled?.params?.payment_hash, bobHash);
    assert.equal(settled?.params?.payment_preimage?.length, 66);
    assert.ok(cancelled);
    const payout = fiber.calls.filter((call) => call.method === "send_payment");
    assert.equal(payout.length, 1);
    assert.equal(payout[0]?.params?.invoice, payoutInvoice("a"));

    const bank = [...ada.sent].reverse().find((msg) => msg.type === "bank");
    assert.ok(bank && bank.type === "bank");
    assert.equal(bank.bank.ledger[0]?.you, "won");
    assert.match(bank.bank.ledger[0]?.line ?? "", /100 CKB/);
    assert.equal(bank.bank.depositChain, "Fiber");
  } finally {
    await fiber.stop();
  }
});

test("a drawn flappy cancels both stakes on the relay", async () => {
  const fiber = await hubFor();
  try {
    const store = new RelayStore({ fiber: fiber.hub });
    const ada = fakeSocket();
    const bob = fakeSocket();
    hello(store, ada, A, "ada");
    hello(store, bob, B, "bob");
    store.handle(ada.ws, JSON.stringify({ type: "flappy_join" }));
    store.handle(bob.ws, JSON.stringify({ type: "flappy_join" }));
    await waitFor(() => ada.sent.some((msg) => msg.type === "flappy" && msg.flappy.status === "playing"));
    const start = [...ada.sent].reverse().find((msg) => msg.type === "flappy" && msg.flappy.status === "playing");
    assert.ok(start && start.type === "flappy");
    store.handle(ada.ws, JSON.stringify({ type: "flappy_score", contestId: start.flappy.id, score: 1 }));
    store.handle(bob.ws, JSON.stringify({ type: "flappy_score", contestId: start.flappy.id, score: 1 }));
    await waitFor(() => fiber.calls.filter((call) => call.method === "cancel_invoice").length >= 2);
    assert.equal(fiber.calls.filter((call) => call.method === "settle_invoice").length, 0);
    assert.equal(fiber.calls.filter((call) => call.method === "send_payment").length, 0);
    const cancels = fiber.calls.filter((call) => call.method === "cancel_invoice");
    assert.equal(cancels.length, 2);
    await waitFor(() => ada.sent.some((msg) => msg.type === "bank" && /cancelled/i.test(msg.bank.note)));
  } finally {
    await fiber.stop();
  }
});

test("a match does not start when a player's payment has no route", async () => {
  const fiber = await hubFor("b");
  try {
    const store = new RelayStore({ fiber: fiber.hub });
    const ada = fakeSocket();
    const bob = fakeSocket();
    hello(store, ada, A, "ada");
    hello(store, bob, B, "bob");
    store.handle(ada.ws, JSON.stringify({ type: "flappy_join" }));
    store.handle(bob.ws, JSON.stringify({ type: "flappy_join" }));
    await waitFor(() => bob.sent.some((msg) => msg.type === "error" && /no route/.test(msg.message)));
    assert.equal(
      ada.sent.some((msg) => msg.type === "flappy" && msg.flappy.status === "playing"),
      false,
    );
  } finally {
    await fiber.stop();
  }
});
