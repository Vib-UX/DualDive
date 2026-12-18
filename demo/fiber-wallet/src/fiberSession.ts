import { Fiber, randomSecretKey, type CkbJsonRpcTransaction, type Script } from "@nervosnetwork/fiber-js";

export const DEFAULT_RELAY_PUBKEY =
  "039355135b97c0e6bc6b566abee70d388804efd242ca0486f1b194871b288c8f23";
export const DEFAULT_RELAY_WS =
  "/ip4/127.0.0.1/tcp/8228/ws/p2p/QmUsGtYQpiR8BGqjt8v4NS67xGF9ZesQZboXZmr1RjHyge";
const PLAYER_CKB = 3_000n * 100_000_000n;
const RELAY_CKB = 3_000n * 100_000_000n;
/** Match stake in shannons. Test: 1 CKB. Revert to `100n * 100_000_000n` for 100 CKB. */
const STAKE_CKB = 1n * 100_000_000n; // 1 CKB = 0x5f5e100
// Shannons per kiloweight. Fiber's default is 1000, the testnet pool minimum.
// Wallet witnesses make the signed tx larger than that estimate, so 1000 paid 853
// shannons when the pool required 873. 2000 leaves room for those witnesses.
const FUNDING_FEE_RATE = 2_000n;
const KEY_STORAGE = "dualdive-demo-fiber-key";
/** Pre-rename keys. Prefer these when present so a rebrand does not mint a new pubkey. */
const LEGACY_KEY_STORAGE = ["connect-demo-fiber-key"] as const;
const DB_PREFIX_KEY = "dualdive-demo-fiber-db";
const LEGACY_DB_PREFIX_KEYS = ["connect-demo-fiber-db"] as const;
const ACTIVITY_STORAGE = "dualdive-demo-activity";
const LEGACY_ACTIVITY_STORAGE = ["connect-demo-activity"] as const;

export type ActivityKind =
  | "channel_opened"
  | "stake_sent"
  | "stake_received"
  | "balance_change"
  | "payment";

export type ActivityEvent = {
  id: string;
  kind: ActivityKind;
  at: number;
  text: string;
  amountCkb?: string;
  paymentHash?: string;
  counterparty?: string;
  status?: string;
};

function activityKey(pubkey: string, prefix = ACTIVITY_STORAGE): string {
  return `${prefix}:${pubkey.toLowerCase()}`;
}

function readActivityRaw(pubkey: string): string | null {
  const current = localStorage.getItem(activityKey(pubkey));
  if (current) return current;
  for (const legacy of LEGACY_ACTIVITY_STORAGE) {
    const raw = localStorage.getItem(activityKey(pubkey, legacy));
    if (raw) {
      localStorage.setItem(activityKey(pubkey), raw);
      return raw;
    }
  }
  return null;
}

export function loadStoredActivity(pubkey: string): ActivityEvent[] {
  try {
    const raw = readActivityRaw(pubkey);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as ActivityEvent[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveActivityEvent(pubkey: string, event: ActivityEvent): ActivityEvent[] {
  const next = [event, ...loadStoredActivity(pubkey).filter((item) => item.id !== event.id)]
    .sort((a, b) => b.at - a.at)
    .slice(0, 80);
  localStorage.setItem(activityKey(pubkey), JSON.stringify(next));
  return next;
}

function mergeActivity(pubkey: string, events: ActivityEvent[]): ActivityEvent[] {
  const byId = new Map<string, ActivityEvent>();
  for (const event of [...loadStoredActivity(pubkey), ...events]) {
    byId.set(event.id, event);
  }
  const next = [...byId.values()].sort((a, b) => b.at - a.at).slice(0, 80);
  localStorage.setItem(activityKey(pubkey), JSON.stringify(next));
  return next;
}

function msFromHex(value: unknown): number {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.startsWith("0x")) {
    const parsed = Number.parseInt(value, 16);
    return Number.isFinite(parsed) ? parsed : Date.now();
  }
  return Date.now();
}

export function hexAmount(shannons: bigint): string {
  return `0x${shannons.toString(16)}`;
}

export function formatCkb(shannons: bigint): string {
  const whole = shannons / 100_000_000n;
  const frac = (shannons % 100_000_000n).toString().padStart(8, "0").replace(/0+$/, "");
  return frac ? `${whole}.${frac} CKB` : `${whole} CKB`;
}

function isHexSecret(value: string | null | undefined): value is string {
  return !!value && /^[0-9a-f]{64}$/i.test(value);
}

function persistFiberKeyHex(hex: string): void {
  localStorage.setItem(KEY_STORAGE, hex);
  for (const legacy of LEGACY_KEY_STORAGE) {
    localStorage.setItem(legacy, hex);
  }
}

function fiberKey(): Uint8Array {
  // Legacy first: after the connect→dualdive rename, a fresh dualdive key would
  // orphan the ChannelReady seat that still lives under connect-demo-fiber-key.
  let hex: string | null = null;
  for (const name of LEGACY_KEY_STORAGE) {
    const legacy = localStorage.getItem(name);
    if (isHexSecret(legacy)) {
      hex = legacy;
      break;
    }
  }
  if (!hex) {
    const current = localStorage.getItem(KEY_STORAGE);
    if (isHexSecret(current)) hex = current;
  }
  if (!hex) {
    const created = randomSecretKey();
    hex = [...created].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  }
  persistFiberKeyHex(hex);
  return Uint8Array.from(hex.match(/../g)!.map((byte) => Number.parseInt(byte, 16)));
}

function browserConfig(fiber: Fiber, relayWs: string): string {
  let yaml = fiber.getDefaultConfig("testnet", "https://testnet.ckbapp.dev/");
  yaml = yaml.replace(
    'listening_addr: "/ip4/0.0.0.0/tcp/8228"',
    'listening_addr: "/ip4/127.0.0.1/tcp/8228"',
  );
  yaml = yaml.replace("announce_listening_addr: true", "announce_listening_addr: false");
  yaml = yaml.replace(
    /bootnode_addrs:\n(?:    - .*\n)+/,
    `bootnode_addrs:\n    - "${relayWs}"\n`,
  );
  if (!yaml.includes(relayWs)) {
    throw new Error("The Fiber config still has no websocket address for the relay.");
  }
  return yaml;
}

export async function relayRpc(method: string, params: unknown): Promise<any> {
  const response = await fetch("/fiber-rpc", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  const body = await response.json();
  if (body.error) throw new Error(body.error.message || `Relay ${method} failed`);
  return body.result;
}

function stateName(state: unknown): string {
  if (typeof state === "string") return state;
  if (state && typeof state === "object" && "state_name" in state) {
    return String((state as { state_name: unknown }).state_name);
  }
  return "";
}

async function relayIsConnected(fiber: Fiber, pubkey: string): Promise<boolean> {
  const listed = await fiber.listPeers();
  return (listed.peers ?? []).some((peer) => peer.pubkey === pubkey);
}

/** connectPeer returns before the session exists. open_channel rejects until listPeers shows it. */
export async function ensureRelayConnected(
  fiber: Fiber,
  relay: { pubkey: string; address: string },
  log: (line: string) => void,
): Promise<void> {
  const addrType = relay.address.includes("/wss/") ? "wss" : "ws";
  const deadline = Date.now() + 30_000;
  let lastDial = 0;
  while (Date.now() < deadline) {
    if (await relayIsConnected(fiber, relay.pubkey)) {
      log("Relay peer is connected.");
      return;
    }
    if (Date.now() - lastDial > 3_000) {
      lastDial = Date.now();
      log(`Connecting to the relay at ${relay.address}.`);
      try {
        await fiber.connectPeer({
          pubkey: relay.pubkey,
          address: relay.address,
          addr_type: addrType,
          save: true,
        });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        if (!/already connected/i.test(message)) log(message);
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error("The Fiber node is not connected to the relay, so the channel cannot open.");
}

function persistDatabasePrefix(prefix: string): void {
  localStorage.setItem(DB_PREFIX_KEY, prefix);
  for (const name of LEGACY_DB_PREFIX_KEYS) localStorage.setItem(name, prefix);
}

function currentDatabasePrefix(): string {
  // Prefer a legacy prefix when present so a rename does not open an empty IndexedDB.
  for (const name of LEGACY_DB_PREFIX_KEYS) {
    const legacy = localStorage.getItem(name);
    if (legacy) {
      persistDatabasePrefix(legacy);
      return legacy;
    }
  }
  const current = localStorage.getItem(DB_PREFIX_KEY);
  if (current) {
    persistDatabasePrefix(current);
    return current;
  }
  // Historical fiber-js default before the dualdive rename.
  const resolved = "connect-wallet-demo";
  persistDatabasePrefix(resolved);
  return resolved;
}

function bumpDatabasePrefix(): void {
  persistDatabasePrefix(`dualdive-wallet-demo-${Date.now().toString(16)}`);
}

export async function bootFiber(
  relay: { pubkey: string; address: string },
  log: (line: string) => void,
  attempt = 0,
): Promise<{ fiber: Fiber; pubkey: string }> {
  if (!crossOriginIsolated || typeof SharedArrayBuffer !== "function") {
    throw new Error("This page is not cross-origin isolated, so SharedArrayBuffer is unavailable.");
  }
  const fiber = new Fiber();
  log("Starting the Fiber WASM node.");
  await fiber.start(browserConfig(fiber, relay.address), fiberKey(), undefined, undefined, "info", currentDatabasePrefix());
  const info = await fiber.nodeInfo();
  log(`Fiber pubkey ${info.pubkey}`);
  const stuck = await clearPendingOpens(fiber, info.pubkey);
  if (stuck && attempt < 1) {
    log("A rejected funding transaction is still reserved. Starting a fresh node database.");
    try {
      await fiber.stop();
    } catch {
      // The workers are terminated even when shutdown times out.
    }
    bumpDatabasePrefix();
    return bootFiber(relay, log, attempt + 1);
  }
  await ensureRelayConnected(fiber, relay, log);
  return { fiber, pubkey: info.pubkey };
}

/** Reuse the running node, or replace it when a rejected funding tx cannot be abandoned. */
export async function prepareFiber(
  existing: Fiber | null,
  pubkey: string,
  relay: { pubkey: string; address: string },
  log: (line: string) => void,
): Promise<{ fiber: Fiber; pubkey: string }> {
  if (existing && pubkey) {
    const stuck = await clearPendingOpens(existing, pubkey);
    if (!stuck) return { fiber: existing, pubkey };
    log("A rejected funding transaction is still reserved. Starting a fresh node database.");
    try {
      await existing.stop();
    } catch {
      // The workers are terminated even when shutdown times out.
    }
    bumpDatabasePrefix();
  }
  return bootFiber(relay, log);
}

function isStillOpening(state: unknown): boolean {
  const name = stateName(state);
  return name !== "" && name !== "ChannelReady" && name !== "Closed";
}

async function fundingTxStatus(outpoint: string | null | undefined): Promise<string> {
  if (!outpoint || !outpoint.startsWith("0x") || outpoint.length < 66) return "none";
  try {
    const response = await fetch("https://testnet.ckbapp.dev/", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "get_transaction",
        params: [outpoint.slice(0, 66)],
      }),
    });
    const body = await response.json();
    return String(body.result?.tx_status?.status ?? "unknown");
  } catch {
    return "unknown";
  }
}

/** Drop leftover opens before a new one. Returns true when a rejected funding tx is still reserved. */
async function clearPendingOpens(fiber: Fiber, ourPubkey: string): Promise<boolean> {
  const local = await fiber.listChannels({});
  for (const channel of local.channels ?? []) {
    if (!channel.channel_id || !isStillOpening(channel.state)) continue;
    try {
      await fiber.abandonChannel({ channel_id: channel.channel_id });
    } catch {
      // AwaitingTxSignatures refuses abandon after the funding signature is sent.
    }
  }
  let stuck = false;
  const again = await fiber.listChannels({});
  const hasReady = (again.channels ?? []).some((channel) => stateName(channel.state) === "ChannelReady");
  // A ready channel lives in this database. Replacing the database would hide it.
  if (!hasReady) {
    for (const channel of again.channels ?? []) {
      if (!channel.channel_id || !isStillOpening(channel.state)) continue;
      const status = await fundingTxStatus(channel.channel_outpoint);
      if (status === "pending" || status === "committed") continue;
      stuck = true;
    }
  }
  try {
    const listed = await relayRpc("list_channels", [{ only_pending: true, pubkey: ourPubkey }]);
    for (const channel of listed.channels ?? []) {
      if (!channel.channel_id || channel.pubkey?.toLowerCase() !== ourPubkey.toLowerCase()) continue;
      if (!isStillOpening(channel.state)) continue;
      try {
        await relayRpc("abandon_channel", [{ channel_id: channel.channel_id }]);
      } catch {
        // The relay refuses this once funding signatures have been sent.
      }
    }
  } catch {
    // The relay list is unavailable. The local clear still ran.
  }
  return stuck;
}

/** True when the offer is already past accept (auto-accept or a prior accept_channel). */
function alreadyPastAccept(state: unknown): boolean {
  const name = stateName(state);
  return name !== "" && name !== "NegotiatingFunding" && name !== "Closed";
}

async function acceptRelaySide(ourPubkey: string, log: (line: string) => void): Promise<void> {
  const deadline = Date.now() + 90_000;
  while (Date.now() < deadline) {
    // Unaccepted offers live in to_be_accepted_channels and are omitted from
    // the default list. only_pending is the query that returns them.
    const listed = await relayRpc("list_channels", [{ only_pending: true }]);
    const ours = (listed.channels ?? []).filter((channel: { pubkey?: string }) => {
      return channel.pubkey === ourPubkey;
    });
    const advanced = ours.find((channel: { state?: unknown }) => alreadyPastAccept(channel.state));
    if (advanced) {
      log(`Relay already past accept (${stateName(advanced.state)}); skipping accept_channel.`);
      return;
    }
    const pending = ours.find((channel: { state?: unknown; channel_id?: string }) => {
      return stateName(channel.state) === "NegotiatingFunding" && channel.channel_id;
    });
    if (pending?.channel_id) {
      log(`Relay accepting ${pending.channel_id} with 3000 CKB.`);
      try {
        await relayRpc("accept_channel", [{
          temporary_channel_id: pending.channel_id,
          funding_amount: hexAmount(RELAY_CKB),
        }]);
        return;
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        // Auto-accept often wins the race; the temp-id slot is then gone.
        if (/no channel with temp id/i.test(message)) {
          log("Relay auto-accepted before our accept_channel; continuing.");
          return;
        }
        throw error;
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  throw new Error("The relay did not show a channel to accept.");
}

export async function openDualChannel(
  fiber: Fiber,
  pubkey: string,
  relay: { pubkey: string; address: string },
  funding: {
    script: Script;
    cellDeps: NonNullable<Parameters<Fiber["openChannelWithExternalFunding"]>[0]["funding_lock_script_cell_deps"]>;
    sign: (unsigned: CkbJsonRpcTransaction) => Promise<CkbJsonRpcTransaction>;
  },
  log: (line: string) => void,
): Promise<string> {
  await clearPendingOpens(fiber, pubkey);
  await ensureRelayConnected(fiber, relay, log);
  // Accept runs in parallel with open. Never gate JoyID signing on it — relay
  // auto-accept (or a lost race) makes accept_channel fail with "no channel with
  // temp id" after openChannelWithExternalFunding already returned the unsigned tx.
  const accept = acceptRelaySide(pubkey, log);
  accept.catch((error) => {
    log(error instanceof Error ? error.message : String(error));
  });
  log("Asking the relay to build a 3000 CKB dual-funded channel.");
  const opened = await fiber.openChannelWithExternalFunding({
    pubkey: relay.pubkey,
    funding_amount: hexAmount(PLAYER_CKB) as `0x${string}`,
    public: true,
    shutdown_script: funding.script,
    funding_lock_script: funding.script,
    funding_lock_script_cell_deps: funding.cellDeps,
    funding_fee_rate: hexAmount(FUNDING_FEE_RATE) as `0x${string}`,
  });
  log("Wallet signing the funding transaction.");
  const signed = await funding.sign(opened.unsigned_funding_tx);
  const submitted = await fiber.submitSignedFundingTx({
    channel_id: opened.channel_id,
    signed_funding_tx: signed,
  });
  log(`Funding transaction ${submitted.funding_tx_hash}`);
  const deadline = Date.now() + 180_000;
  while (Date.now() < deadline) {
    const listed = await fiber.listChannels({});
    const channel = listed.channels?.find((item) => stateName(item.state) !== "Closed");
    if (channel && stateName(channel.state) === "ChannelReady") {
      saveActivityEvent(pubkey, {
        id: `channel:${opened.channel_id}`,
        kind: "channel_opened",
        at: Date.now(),
        text: `channel opened ${opened.channel_id.slice(0, 10)}… · ${formatCkb(PLAYER_CKB)} dual-funded`,
        amountCkb: formatCkb(PLAYER_CKB),
        counterparty: relay.pubkey,
        status: "ChannelReady",
      });
      return opened.channel_id;
    }
    await new Promise((resolve) => setTimeout(resolve, 2000));
  }
  throw new Error("The channel did not become ready.");
}

export async function channelBalances(fiber: Fiber, ourPubkey?: string) {
  const listed = await fiber.listChannels({});
  const channel = (listed.channels ?? []).find((item) => stateName(item.state) === "ChannelReady");
  if (channel?.channel_id) {
    return {
      id: channel.channel_id,
      outbound: BigInt(channel.local_balance),
      inbound: BigInt(channel.remote_balance),
      state: stateName(channel.state),
    };
  }
  if (!ourPubkey) return null;
  try {
    const relay = await relayRpc("list_channels", [{ pubkey: ourPubkey }]);
    const remote = (relay.channels ?? []).find((item: { state?: unknown; channel_id?: string }) => {
      return stateName(item.state) === "ChannelReady" && item.channel_id;
    });
    if (!remote?.channel_id) return null;
    // The relay's local balance is this node's inbound capacity.
    return {
      id: String(remote.channel_id),
      outbound: BigInt(remote.remote_balance),
      inbound: BigInt(remote.local_balance),
      state: "ChannelReady",
    };
  } catch {
    return null;
  }
}

export async function payStake(
  fiber: Fiber,
  ourPubkey: string,
  relayPubkey: string,
  log: (line: string) => void,
  /** When set (extension autostake), pay this relay invoice instead of minting a new one. */
  invoiceAddress?: string,
): Promise<ActivityEvent> {
  let address = invoiceAddress?.trim() || "";
  if (!address) {
    const invoice = await relayRpc("new_invoice", [{
      amount: hexAmount(STAKE_CKB),
      currency: "Fibt",
      description: "dualdive stake test",
      expiry: "0xe10",
    }]);
    address = String(invoice.invoice_address || "");
  }
  if (!address) throw new Error("No relay invoice address for the stake.");
  log(`Paying relay invoice ${address} (player → relay)`);

  // Do not pass hop_hints with an invoice — Fiber rejects:
  // "invoice does not support hop hints". Direct channels use the invoice alone.
  let paid = await fiber.sendPayment({
    invoice: address,
    timeout: "0x3c",
    max_fee_amount: "0x5f5e100",
  });
  const deadline = Date.now() + 60_000;
  while (paid.status !== "Success" && paid.status !== "Failed" && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 1000));
    paid = await fiber.getPayment({ payment_hash: paid.payment_hash });
  }
  log(`Payment ${paid.status} fee ${paid.fee}`);
  if (paid.status !== "Success") {
    throw new Error(paid.failed_error || `Stake payment ended as ${paid.status}.`);
  }
  const event: ActivityEvent = {
    id: `stake:${paid.payment_hash}`,
    kind: "stake_sent",
    at: msFromHex(paid.created_at) || Date.now(),
    text: `stake sent ${formatCkb(STAKE_CKB)} → relay · ${paid.payment_hash.slice(0, 10)}…`,
    amountCkb: formatCkb(STAKE_CKB),
    paymentHash: paid.payment_hash,
    counterparty: relayPubkey,
    status: paid.status,
  };
  saveActivityEvent(ourPubkey, event);
  return event;
}

/** Backfill activity from local store, the WASM node's payments, and the relay's list_payments. */
export async function loadActivityFeed(
  fiber: Fiber,
  ourPubkey: string,
  relayPubkey: string,
): Promise<ActivityEvent[]> {
  const events: ActivityEvent[] = [];
  const channel = await channelBalances(fiber, ourPubkey);
  if (channel?.id) {
    events.push({
      id: `channel:${channel.id}`,
      kind: "channel_opened",
      at: Date.now() - 1,
      text: `channel ready ${channel.id.slice(0, 10)}… · out ${formatCkb(channel.outbound)} · in ${formatCkb(channel.inbound)}`,
      amountCkb: formatCkb(channel.outbound),
      counterparty: relayPubkey,
      status: channel.state,
    });
    events.push({
      id: `balance:${channel.id}:${channel.outbound}:${channel.inbound}`,
      kind: "balance_change",
      at: Date.now(),
      text: `balances out ${formatCkb(channel.outbound)} · in ${formatCkb(channel.inbound)}`,
      amountCkb: formatCkb(channel.outbound),
      status: channel.state,
    });
  }

  // fiber-js 0.10.1 has no listPayments wrapper; the worker still exposes list_payments.
  try {
    const listed = await fiber.invokeCommand("list_payments", [{ limit: "0x20" }]);
    for (const payment of listed?.payments ?? []) {
      const hash = String(payment.payment_hash ?? "");
      if (!hash) continue;
      const status = String(payment.status ?? "");
      const at = msFromHex(payment.created_at);
      const kind: ActivityKind = status === "Success" ? "stake_sent" : "payment";
      events.push({
        id: `local:${hash}`,
        kind,
        at,
        text: status === "Success"
          ? `stake sent ${formatCkb(STAKE_CKB)} · ${hash.slice(0, 10)}…`
          : `payment ${status.toLowerCase()} · ${hash.slice(0, 10)}…`,
        amountCkb: status === "Success" ? formatCkb(STAKE_CKB) : undefined,
        paymentHash: hash,
        counterparty: relayPubkey,
        status,
      });
    }
  } catch {
    // Older workers may reject an unknown wrapper; live stakes still persist locally.
  }

  try {
    const listed = await relayRpc("list_payments", [{ status: "Success", limit: "0x20" }]);
    for (const payment of listed?.payments ?? []) {
      const hash = String(payment.payment_hash ?? "");
      if (!hash) continue;
      // Relay outbound keysends are the match pot (2× stake) landing on this channel.
      const pot = formatCkb(STAKE_CKB * 2n);
      events.push({
        id: `relay:${hash}`,
        kind: "stake_received",
        at: msFromHex(payment.created_at),
        text: `Reward received: ${pot} · ${hash.slice(0, 10)}…`,
        amountCkb: pot,
        paymentHash: hash,
        counterparty: relayPubkey,
        status: "Success",
      });
    }
  } catch {
    // Relay list is optional for the feed.
  }

  return mergeActivity(ourPubkey, events);
}

export function recordBalanceChange(
  pubkey: string,
  outbound: bigint,
  inbound: bigint,
  channelId?: string,
): ActivityEvent {
  const event: ActivityEvent = {
    id: `balance:${channelId ?? "ready"}:${outbound}:${inbound}:${Date.now()}`,
    kind: "balance_change",
    at: Date.now(),
    text: `balances out ${formatCkb(outbound)} · in ${formatCkb(inbound)}`,
    amountCkb: formatCkb(outbound),
    status: "ChannelReady",
  };
  saveActivityEvent(pubkey, event);
  return event;
}
