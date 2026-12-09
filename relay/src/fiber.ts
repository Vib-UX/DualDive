/**
 * Custodial Fiber stake for a DualDive match.
 *
 * One native fnn runs on the relay and talks to a public CKB RPC. Each player
 * pays a hold invoice into that node over their channel. The preimages stay
 * here. A win captures the loser's stake, returns the winner's own stake, and
 * pays the captured stake back to the winner from the relay balance. A draw
 * cancels both invoices.
 *
 * Amounts on the wire are hex shannons. 1 CKB = 100_000_000 shannons.
 */

import { createHash, randomBytes } from "node:crypto";

const SHANNON = 100_000_000n;
const DEFAULT_STAKE = 10_000_000_000n;
const DEFAULT_EXPIRY_SECONDS = 3600;
export const PUBLIC_TESTNET_CKB_RPC = "https://testnet.ckbapp.dev/";

export class FiberError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "FiberError";
  }
}

export interface Preimage {
  preimage: string;
  paymentHash: string;
}

export interface HoldInvoice {
  paymentHash: string;
  preimage: string;
  invoiceAddress: string;
}

export interface HeldPair {
  left: HoldInvoice;
  right: HoldInvoice;
  leftSeat: FiberSeat;
  rightSeat: FiberSeat;
}

export type FiberSeat = "a" | "b";

export interface FiberHubOptions {
  currency: string;
  stakeShannon: bigint;
  expirySeconds: number;
  pauseMs?: number;
  /** CKB RPC the relay fnn is configured to use. The hub does not dial it. */
  ckbRpcUrl?: string;
}

interface ChannelRow {
  state?: unknown;
  local_balance?: unknown;
}

interface RpcError {
  message?: string;
}

export function newPreimage(): Preimage {
  const raw = randomBytes(32);
  return {
    preimage: `0x${raw.toString("hex")}`,
    paymentHash: `0x${createHash("sha256").update(raw).digest("hex")}`,
  };
}

/** Invoice the winner's node must have created so the relay can pay them. */
export function payoutInvoice(seat: FiberSeat): string {
  return `fibt1dualdivepayout${seat}`;
}

export function formatCkb(shannons: bigint): string {
  const negative = shannons < 0n;
  const value = negative ? -shannons : shannons;
  const whole = value / SHANNON;
  const frac = (value % SHANNON).toString().padStart(8, "0").replace(/0+$/, "");
  const body = frac ? `${whole}.${frac}` : `${whole}`;
  return `${negative ? "-" : ""}${body} CKB`;
}

export function toHex(value: bigint): string {
  return `0x${value.toString(16)}`;
}

export function parseAmount(value: unknown): bigint {
  if (typeof value === "bigint") return value;
  if (typeof value === "number" && Number.isFinite(value)) return BigInt(Math.trunc(value));
  if (typeof value !== "string" || !value.trim()) return 0n;
  return BigInt(value.trim());
}

/** Fiber enums arrive as a string or as an adjacently tagged object. */
export function variant(value: unknown): string {
  if (typeof value === "string") return value;
  if (!value || typeof value !== "object") return "";
  if ("type" in value && typeof (value as { type: unknown }).type === "string") {
    return (value as { type: string }).type;
  }
  const keys = Object.keys(value as object);
  return keys[0] ?? "";
}

export function fiberHubFromEnv(env: NodeJS.ProcessEnv = process.env): FiberHub | null {
  const url = env.FIBER_NODE_RELAY_URL?.trim();
  if (!url) return null;
  const currency = env.FIBER_CURRENCY?.trim() || "Fibt";
  const stakeRaw = env.FIBER_STAKE_SHANNONS?.trim();
  const stakeShannon = stakeRaw && /^[1-9]\d*$/.test(stakeRaw) ? BigInt(stakeRaw) : DEFAULT_STAKE;
  const expiryRaw = Number(env.FIBER_INVOICE_EXPIRY_SECONDS ?? DEFAULT_EXPIRY_SECONDS);
  const expirySeconds = Number.isFinite(expiryRaw) && expiryRaw >= 60 ? Math.floor(expiryRaw) : DEFAULT_EXPIRY_SECONDS;
  const token = env.FIBER_RPC_TOKEN?.trim();
  const ckbRpcUrl = env.FIBER_CKB_RPC_URL?.trim() || PUBLIC_TESTNET_CKB_RPC;
  return new FiberHub(new FiberNode(url, { token }), { currency, stakeShannon, expirySeconds, ckbRpcUrl });
}

export function fiberConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  return Boolean(env.FIBER_NODE_RELAY_URL?.trim());
}

export class FiberNode {
  private nextId = 1;

  constructor(
    readonly url: string,
    private readonly options: { token?: string; fetchImpl?: typeof fetch; pauseMs?: number } = {},
  ) {}

  async call<T>(method: string, params?: Record<string, unknown>): Promise<T> {
    const fetchImpl = this.options.fetchImpl ?? fetch;
    let response: Response;
    try {
      response = await fetchImpl(this.url, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...(this.options.token ? { authorization: `Bearer ${this.options.token}` } : {}),
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: this.nextId++,
          method,
          params: params ? [params] : [],
        }),
        signal: AbortSignal.timeout(20_000),
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      throw new FiberError(`Fiber node ${this.url} did not answer (${method}): ${message}`);
    }
    const body = (await response.json()) as { result?: T; error?: RpcError };
    if (body.error) {
      throw new FiberError(body.error.message || `Fiber ${method} failed`);
    }
    if (!response.ok) {
      throw new FiberError(`Fiber node ${this.url} returned HTTP ${response.status} for ${method}`);
    }
    return body.result as T;
  }

  async newHoldInvoice(
    amount: bigint,
    description: string,
    secret: Preimage,
    expirySeconds: number,
    currency: string,
  ): Promise<HoldInvoice> {
    const result = await this.call<{ invoice_address?: string }>("new_invoice", {
      amount: toHex(amount),
      currency,
      payment_hash: secret.paymentHash,
      hash_algorithm: "sha256",
      expiry: toHex(BigInt(expirySeconds)),
      description: description.slice(0, 639),
    });
    if (!result.invoice_address) throw new FiberError("Fiber new_invoice did not return an invoice address");
    return {
      paymentHash: secret.paymentHash,
      preimage: secret.preimage,
      invoiceAddress: result.invoice_address,
    };
  }

  async sendPayment(invoice: string): Promise<void> {
    await this.call("send_payment", { invoice, timeout: toHex(20n) });
  }

  async invoiceStatus(paymentHash: string): Promise<string> {
    const result = await this.call<{ status?: unknown }>("get_invoice", { payment_hash: paymentHash });
    return variant(result.status);
  }

  async waitStatus(paymentHash: string, want: string, attempts = 30): Promise<void> {
    const pauseMs = this.options.pauseMs ?? 500;
    for (let i = 0; i < attempts; i += 1) {
      const status = await this.invoiceStatus(paymentHash);
      if (status === want) return;
      if (status === "Cancelled" || status === "Expired" || status === "Paid") {
        throw new FiberError(`Invoice ${paymentHash} is ${status}.`);
      }
      if (pauseMs > 0) await new Promise((resolve) => setTimeout(resolve, pauseMs));
    }
    throw new FiberError(`Invoice ${paymentHash} did not reach ${want}.`);
  }

  async settleInvoice(paymentHash: string, preimage: string): Promise<void> {
    await this.call("settle_invoice", { payment_hash: paymentHash, payment_preimage: preimage });
  }

  async cancelInvoice(paymentHash: string): Promise<void> {
    await this.call("cancel_invoice", { payment_hash: paymentHash });
  }

  async spendable(): Promise<bigint> {
    const result = await this.call<{ channels?: ChannelRow[] }>("list_channels", {});
    let total = 0n;
    for (const channel of result.channels ?? []) {
      if (variant(channel.state) !== "ChannelReady") continue;
      total += parseAmount(channel.local_balance);
    }
    return total;
  }
}

export class FiberHub {
  readonly ckbRpcUrl: string;

  constructor(
    readonly relay: FiberNode,
    private readonly options: FiberHubOptions,
  ) {
    this.ckbRpcUrl = options.ckbRpcUrl ?? PUBLIC_TESTNET_CKB_RPC;
  }

  stakeShannon(): bigint {
    return this.options.stakeShannon;
  }

  /** Relay channel balance. Both seats read the same node. */
  async balance(_seat?: FiberSeat): Promise<bigint> {
    return this.relay.spendable();
  }

  /**
   * Create one hold invoice per player on the relay node. Each player's node
   * pays its invoice. The match waits until both are Received.
   */
  async lock(matchId: string, amount: bigint, left: FiberSeat, right: FiberSeat): Promise<HeldPair> {
    if (left === right) throw new FiberError("The two players resolved to the same Fiber seat.");
    const leftSecret = newPreimage();
    const rightSecret = newPreimage();
    let leftInvoice: HoldInvoice | null = null;
    let rightInvoice: HoldInvoice | null = null;
    try {
      leftInvoice = await this.relay.newHoldInvoice(
        amount,
        `DualDive ${matchId} seat ${left}`,
        leftSecret,
        this.options.expirySeconds,
        this.options.currency,
      );
      rightInvoice = await this.relay.newHoldInvoice(
        amount,
        `DualDive ${matchId} seat ${right}`,
        rightSecret,
        this.options.expirySeconds,
        this.options.currency,
      );
      await this.relay.waitStatus(leftInvoice.paymentHash, "Received", 30);
      await this.relay.waitStatus(rightInvoice.paymentHash, "Received", 30);
      return { left: leftInvoice, right: rightInvoice, leftSeat: left, rightSeat: right };
    } catch (err) {
      await Promise.allSettled([
        leftInvoice ? this.relay.cancelInvoice(leftInvoice.paymentHash) : Promise.resolve(),
        rightInvoice ? this.relay.cancelInvoice(rightInvoice.paymentHash) : Promise.resolve(),
      ]);
      throw err;
    }
  }

  /**
   * The loser paid `loser` and the winner paid `winner`. Settle the loser's
   * payment so that stake stays in the relay. Cancel the winner's payment so
   * their own stake returns. Then pay the captured stake from the relay balance.
   */
  async award(pair: HeldPair, winnerSeat: FiberSeat): Promise<void> {
    const winnerPaid = pair.leftSeat === winnerSeat ? pair.left : pair.right;
    const loserPaid = pair.leftSeat === winnerSeat ? pair.right : pair.left;
    await this.relay.settleInvoice(loserPaid.paymentHash, loserPaid.preimage);
    await this.relay.cancelInvoice(winnerPaid.paymentHash);
    await this.relay.sendPayment(payoutInvoice(winnerSeat));
  }

  async refund(pair: HeldPair): Promise<void> {
    const results = await Promise.allSettled([
      this.relay.cancelInvoice(pair.left.paymentHash),
      this.relay.cancelInvoice(pair.right.paymentHash),
    ]);
    const failed = results.find((result) => result.status === "rejected");
    if (failed && failed.status === "rejected") {
      const reason = failed.reason;
      throw reason instanceof Error ? reason : new FiberError(String(reason));
    }
  }
}
