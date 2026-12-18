/**
 * Custodial Fiber stake for a DualDive match.
 *
 * One native fnn runs on the relay and talks to a public CKB RPC. Each player
 * already has a dual-funded channel to that node. A match shifts the stake
 * amount with settled TLC payments (commitment updates) on those channels:
 * each player pays a normal relay invoice, so the stake lands in the relay
 * balance immediately. A win pays the pot (2× stake) to the winner via keysend
 * on their channel. A draw keysends each stake back.
 *
 * Amounts on the wire are hex shannons. 1 CKB = 100_000_000 shannons.
 */

const SHANNON = 100_000_000n;
/** Match stake in shannons. Test: 1 CKB. Revert to `10_000_000_000n` for 100 CKB. */
const DEFAULT_STAKE = 100_000_000n; // 1 CKB = 0x5f5e100
const DEFAULT_EXPIRY_SECONDS = 3600;
export const PUBLIC_TESTNET_CKB_RPC = "https://testnet.ckbapp.dev/";

export class FiberError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "FiberError";
  }
}

/** One settled inbound stake payment on the relay node. */
export interface StakeInvoice {
  paymentHash: string;
  invoiceAddress: string;
}

export interface StakePair {
  left: StakeInvoice;
  right: StakeInvoice;
  leftSeat: FiberSeat;
  rightSeat: FiberSeat;
  /** Browser/WASM Fiber node pubkeys used for keysend payouts. */
  leftPubkey: string;
  rightPubkey: string;
  amount: bigint;
}

/** @deprecated Use StakePair. Kept so older call sites compile during the rename. */
export type HeldPair = StakePair;

export type FiberSeat = "a" | "b";

export interface FiberHubOptions {
  currency: string;
  stakeShannon: bigint;
  expirySeconds: number;
  pauseMs?: number;
  /** How many times to poll get_invoice / get_payment. */
  waitAttempts?: number;
  /** CKB RPC the relay fnn is configured to use. The hub does not dial it. */
  ckbRpcUrl?: string;
}

interface ChannelRow {
  state?: unknown;
  local_balance?: unknown;
  remote_balance?: unknown;
  channel_outpoint?: string;
  tlc_fee_proportional_millionths?: unknown;
  tlc_expiry_delta?: unknown;
  pubkey?: string;
}

interface RpcError {
  message?: string;
}

/**
 * @deprecated Fake invoice tags. Payouts use keysend to the winner's Fiber pubkey.
 * Kept so older tests that only assert the helper string still compile.
 */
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

/**
 * Fiber enums arrive as a plain string or as an object.
 * fnn 0.10 list_channels uses `{ "state_name": "ChannelReady" }` (not the
 * key-as-variant / `{ type }` shapes). Prefer `state_name`, then `type`, then
 * a lone string field; never treat the property name itself as the value.
 */
export function variant(value: unknown): string {
  if (typeof value === "string") return value;
  if (!value || typeof value !== "object") return "";
  const obj = value as Record<string, unknown>;
  if (typeof obj.state_name === "string" && obj.state_name) return obj.state_name;
  if (typeof obj.type === "string" && obj.type) return obj.type;
  if (typeof obj.status === "string" && obj.status) return obj.status;
  const values = Object.values(obj).filter((item): item is string => typeof item === "string" && item.length > 0);
  if (values.length === 1) return values[0]!;
  return "";
}

export function normalizeFiberPubkey(pubkey: string): string {
  const trimmed = pubkey.trim().replace(/^0x/i, "").toLowerCase();
  if (!/^[0-9a-f]{66}$/.test(trimmed)) {
    throw new FiberError(`Fiber pubkey is not a 33-byte compressed key: ${pubkey.slice(0, 18)}…`);
  }
  return trimmed;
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

  /**
   * Normal invoice the player pays over their channel. No payment_hash → no hold;
   * the TLC settles into the relay balance when the payment succeeds.
   */
  async newInvoice(amount: bigint, description: string, expirySeconds: number, currency: string): Promise<StakeInvoice> {
    const result = await this.call<{
      invoice_address?: string;
      payment_hash?: string;
      invoice?: { data?: { payment_hash?: string } };
    }>("new_invoice", {
      amount: toHex(amount),
      currency,
      expiry: toHex(BigInt(expirySeconds)),
      description: description.slice(0, 639),
    });
    if (!result.invoice_address) throw new FiberError("Fiber new_invoice did not return an invoice address");
    // fnn 0.10 nests the hash under invoice.data.payment_hash (not top-level).
    const paymentHash =
      (typeof result.invoice?.data?.payment_hash === "string" && result.invoice.data.payment_hash) ||
      (typeof result.payment_hash === "string" && result.payment_hash) ||
      "";
    if (!paymentHash) {
      throw new FiberError("Fiber new_invoice did not return a payment_hash");
    }
    return {
      paymentHash,
      invoiceAddress: result.invoice_address,
    };
  }

  async sendPayment(invoice: string): Promise<void> {
    await this.call("send_payment", { invoice, timeout: toHex(60n) });
  }

  /** Remote (player) balance on the ChannelReady seat with this peer, or null. */
  async remoteBalance(pubkey: string): Promise<bigint | null> {
    const want = normalizeFiberPubkey(pubkey);
    const result = await this.call<{ channels?: ChannelRow[] }>("list_channels", {});
    for (const channel of result.channels ?? []) {
      if (variant(channel.state) !== "ChannelReady") continue;
      if (typeof channel.pubkey !== "string") continue;
      if (normalizeFiberPubkey(channel.pubkey) !== want) continue;
      return parseAmount(channel.remote_balance);
    }
    return null;
  }

  /**
   * Private-channel hop hint for keysend to a direct peer.
   * Pathfinding on `public: false` channels can report max outbound 0 without this.
   */
  async hopHintFor(pubkey: string): Promise<{
    pubkey: string;
    channel_outpoint: string;
    fee_rate: string;
    tlc_expiry_delta: string;
  } | null> {
    const want = normalizeFiberPubkey(pubkey);
    const result = await this.call<{ channels?: ChannelRow[] }>("list_channels", {});
    const match = (result.channels ?? []).find(
      (channel) =>
        typeof channel.pubkey === "string" &&
        normalizeFiberPubkey(channel.pubkey) === want &&
        typeof channel.channel_outpoint === "string" &&
        channel.channel_outpoint.length > 0,
    );
    if (!match?.channel_outpoint) return null;
    return {
      pubkey: want,
      channel_outpoint: match.channel_outpoint,
      fee_rate: toHex(parseAmount(match.tlc_fee_proportional_millionths) || 1000n),
      tlc_expiry_delta: toHex(parseAmount(match.tlc_expiry_delta) || 14_400_000n),
    };
  }

  /**
   * Pay a peer over their ready channel without a pre-minted invoice (Fiber keysend).
   * Used for winner pot (2× stake) and draw refunds (1× stake).
   */
  async sendKeysend(targetPubkey: string, amount: bigint): Promise<{ paymentHash: string }> {
    if (amount <= 0n) {
      throw new FiberError(`Fiber keysend amount must be positive, got ${amount}`);
    }
    const pubkey = normalizeFiberPubkey(targetPubkey);
    if (!(await this.hasReadyChannel(pubkey))) {
      throw new FiberError(`No ChannelReady seat for keysend target ${pubkey.slice(0, 16)}…`);
    }
    const before = await this.remoteBalance(pubkey);
    const hopHint = await this.hopHintFor(pubkey);
    const params: Record<string, unknown> = {
      target_pubkey: pubkey,
      amount: toHex(amount),
      keysend: true,
      timeout: toHex(60n),
      max_fee_amount: toHex(SHANNON),
    };
    if (hopHint) params.hop_hints = [hopHint];
    console.info(
      `Fiber keysend ${formatCkb(amount)} → ${pubkey.slice(0, 16)}…` +
        (hopHint ? " (with hop hint)" : ""),
    );
    const result = await this.call<{ payment_hash?: string; status?: unknown; failed_error?: string }>(
      "send_payment",
      params,
    );
    const paymentHash = result.payment_hash;
    if (!paymentHash) {
      throw new FiberError(`Fiber keysend to ${pubkey.slice(0, 16)}… returned no payment_hash`);
    }
    const status = variant(result.status);
    if (status === "Failed") {
      throw new FiberError(result.failed_error || `Fiber keysend to ${pubkey.slice(0, 16)}… failed`);
    }
    if (status !== "Success") {
      await this.waitPayment(paymentHash, "Success");
    }
    // Confirm the channel actually moved — Success alone has been observed without a 2× credit.
    if (before != null && this.options.pauseMs !== 0) {
      const after = await this.remoteBalance(pubkey);
      if (after == null || after < before + amount) {
        const delta = after == null ? "missing channel" : formatCkb(after - before);
        throw new FiberError(
          `Fiber keysend to ${pubkey.slice(0, 16)}… reported Success but remote balance rose by ${delta}, expected ${formatCkb(amount)}`,
        );
      }
    }
    return { paymentHash };
  }

  async invoiceStatus(paymentHash: string): Promise<string> {
    try {
      const result = await this.call<{ status?: unknown }>("get_invoice", { payment_hash: paymentHash });
      return variant(result.status);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      // After fnn restart, pre-crash invoices vanish — stop treating as transient Open.
      if (/invoice not found/i.test(message)) return "InvoiceGone";
      throw err;
    }
  }

  async paymentStatus(paymentHash: string): Promise<{ status: string; failedError?: string }> {
    const result = await this.call<{ status?: unknown; failed_error?: string }>("get_payment", {
      payment_hash: paymentHash,
    });
    return { status: variant(result.status), failedError: result.failed_error };
  }

  async waitStatus(paymentHash: string, want: string, attempts = 30): Promise<void> {
    const pauseMs = this.options.pauseMs ?? 500;
    const maxAttempts = Math.max(1, attempts);
    for (let i = 0; i < maxAttempts; i += 1) {
      const status = await this.invoiceStatus(paymentHash);
      if (status === want) return;
      if (status === "Cancelled" || status === "Expired" || status === "InvoiceGone") {
        throw new FiberError(`Invoice ${paymentHash} is ${status}.`);
      }
      if (pauseMs > 0) await new Promise((resolve) => setTimeout(resolve, pauseMs));
    }
    throw new FiberError(`Invoice ${paymentHash} did not reach ${want}.`);
  }

  async waitPayment(paymentHash: string, want: string, attempts = 60): Promise<void> {
    const pauseMs = this.options.pauseMs ?? 500;
    for (let i = 0; i < attempts; i += 1) {
      const { status, failedError } = await this.paymentStatus(paymentHash);
      if (status === want) return;
      if (status === "Failed") {
        throw new FiberError(failedError || `Payment ${paymentHash} failed`);
      }
      if (pauseMs > 0) await new Promise((resolve) => setTimeout(resolve, pauseMs));
    }
    throw new FiberError(`Payment ${paymentHash} did not reach ${want}.`);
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

  /** True when the relay has a ChannelReady seat with this peer pubkey. */
  async hasReadyChannel(pubkey: string): Promise<boolean> {
    const want = normalizeFiberPubkey(pubkey);
    const result = await this.call<{ channels?: ChannelRow[] }>("list_channels", {});
    return (result.channels ?? []).some(
      (channel) =>
        variant(channel.state) === "ChannelReady" &&
        typeof channel.pubkey === "string" &&
        normalizeFiberPubkey(channel.pubkey) === want,
    );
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
   * Gate a match on ChannelReady seats and record pubkeys for payout.
   *
   * Stakes are prepaid on each player's own prompt (extension opens autostake
   * only on that machine). Do not mint match invoices or push stake_invoice to
   * the opponent — that caused cross-machine autostake when one side queued.
   */
  async lock(
    matchId: string,
    amount: bigint,
    left: FiberSeat,
    right: FiberSeat,
    leftPubkey: string,
    rightPubkey: string,
    _onInvoices?: (pair: StakePair) => void,
  ): Promise<StakePair> {
    if (left === right) throw new FiberError("The two players resolved to the same Fiber seat.");
    const leftKey = normalizeFiberPubkey(leftPubkey);
    const rightKey = normalizeFiberPubkey(rightPubkey);
    if (leftKey === rightKey) {
      throw new FiberError("Both players resolved to the same Fiber node pubkey.");
    }
    if (!(await this.relay.hasReadyChannel(leftKey))) {
      throw new FiberError(`No ChannelReady seat for player ${left} (${leftKey.slice(0, 16)}…).`);
    }
    if (!(await this.relay.hasReadyChannel(rightKey))) {
      throw new FiberError(`No ChannelReady seat for player ${right} (${rightKey.slice(0, 16)}…).`);
    }
    // Placeholder invoice tags for the hold record — payments already landed via
    // each client's local prompt stake; payouts use keysend to these pubkeys.
    const pair: StakePair = {
      left: {
        paymentHash: `0x${"a".repeat(64)}`,
        invoiceAddress: `prepaid:${matchId}:${left}`,
      },
      right: {
        paymentHash: `0x${"b".repeat(64)}`,
        invoiceAddress: `prepaid:${matchId}:${right}`,
      },
      leftSeat: left,
      rightSeat: right,
      leftPubkey: leftKey,
      rightPubkey: rightKey,
      amount,
    };
    return pair;
  }

  /**
   * Both stakes already sit in the relay balance. Keysend the pot (2× stake) to
   * the winner's Fiber node over their channel.
   *
   * Prefer `livePubkey` (announced after lock) when set — lock-time pubkeys can
   * be stale if the WASM node republished a different key mid-match.
   */
  async award(
    pair: StakePair,
    winnerSeat: FiberSeat,
    livePubkey?: string,
  ): Promise<{ paymentHash: string; amount: bigint; pubkey: string }> {
    const fromPair = winnerSeat === pair.leftSeat ? pair.leftPubkey : pair.rightPubkey;
    const pubkey = livePubkey ? normalizeFiberPubkey(livePubkey) : fromPair;
    if (!pubkey) throw new FiberError("Winner Fiber pubkey is missing for payout.");
    const pot = pair.amount * 2n;
    if (pot <= 0n) throw new FiberError("Award pot must be positive (2× stake).");
    console.info(
      `Fiber award: pot ${formatCkb(pot)} → ${pubkey.slice(0, 16)}…` +
        (livePubkey && fromPair && normalizeFiberPubkey(livePubkey) !== fromPair
          ? ` (live key; lock had ${fromPair.slice(0, 16)}…)`
          : ""),
    );
    const { paymentHash } = await this.relay.sendKeysend(pubkey, pot);
    return { paymentHash, amount: pot, pubkey };
  }

  /** Keysend each seat's stake back over their channel. */
  async refund(pair: StakePair): Promise<void> {
    const results = await Promise.allSettled([
      this.relay.sendKeysend(pair.leftPubkey, pair.amount),
      this.relay.sendKeysend(pair.rightPubkey, pair.amount),
    ]);
    const failed = results.find((result) => result.status === "rejected");
    if (failed && failed.status === "rejected") {
      const reason = failed.reason;
      throw reason instanceof Error ? reason : new FiberError(String(reason));
    }
  }
}
