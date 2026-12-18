/** Read Fiber channel status from the local relay fnn JSON-RPC (port 8227). */

import { fiberRpc } from "./fiberRpc";

/**
 * @deprecated Prefer fetchLocalFiberPubkey() / omit pubkey so status uses the
 * local WASM node announced on the battle terminal. Kept for older call sites.
 */
export const DEFAULT_BROWSER_PUBKEY =
  "020ea4a54363e369a75926c7939111edae819cb4ba2623a0ba91983d4c453f6ed4";

/** Demo Vite API that holds the local WASM Fiber pubkey (POST from the page). */
export const LOCAL_FIBER_PUBKEY_URL = "http://127.0.0.1:4180/api/local-fiber-pubkey";

export type FiberChannelStatus = {
  pubkey: string;
  channelId: string | null;
  state: string;
  /** Player outbound = relay remote_balance */
  outboundCkb: string | null;
  outboundShannons: string | null;
  /** Player inbound = relay local_balance */
  inboundCkb: string | null;
  inboundShannons: string | null;
  connected: boolean;
  error?: string;
};

type ListedChannel = {
  channel_id?: string;
  pubkey?: string;
  state?: { state_name?: string } | string;
  local_balance?: string;
  remote_balance?: string;
  created_at?: string;
};

function stateName(state: ListedChannel["state"]): string {
  if (!state) return "";
  if (typeof state === "string") return state;
  return state.state_name ?? "";
}

function formatCkb(shannons: bigint): string {
  const whole = shannons / 100_000_000n;
  const frac = (shannons % 100_000_000n).toString().padStart(8, "0").replace(/0+$/, "");
  return frac ? `${whole}.${frac} CKB` : `${whole} CKB`;
}

function normalizePubkey(value: string): string {
  return value.trim().replace(/^0x/i, "").toLowerCase();
}

function statusFromChannel(match: ListedChannel, pubkey: string): FiberChannelStatus {
  const outbound = BigInt(match.remote_balance || "0");
  const inbound = BigInt(match.local_balance || "0");
  const ready = stateName(match.state) === "ChannelReady";
  return {
    pubkey,
    channelId: match.channel_id ?? null,
    state: stateName(match.state) || "unknown",
    outboundCkb: formatCkb(outbound),
    outboundShannons: outbound.toString(),
    inboundCkb: formatCkb(inbound),
    inboundShannons: inbound.toString(),
    connected: ready,
  };
}

/**
 * Local browser/WASM Fiber pubkey published by the battle terminal (Vite :4180).
 * This is this machine's own node — not the newest peer on the relay.
 */
export async function fetchLocalFiberPubkey(): Promise<string | null> {
  try {
    const response = await fetch(LOCAL_FIBER_PUBKEY_URL, {
      signal: AbortSignal.timeout(2_000),
    });
    if (!response.ok) return null;
    const body = (await response.json()) as { pubkey?: string | null };
    const raw = body.pubkey?.trim();
    if (!raw) return null;
    const pubkey = normalizePubkey(raw);
    return /^[0-9a-f]{66}$/.test(pubkey) ? pubkey : null;
  } catch {
    return null;
  }
}

async function statusForPubkey(pubkey: string): Promise<FiberChannelStatus> {
  const want = normalizePubkey(pubkey);
  const empty: FiberChannelStatus = {
    pubkey: want,
    channelId: null,
    state: "none",
    outboundCkb: null,
    outboundShannons: null,
    inboundCkb: null,
    inboundShannons: null,
    connected: false,
  };
  const listed = await fiberRpc<{ channels?: ListedChannel[] }>("list_channels", [{}]);
  const channels = listed.channels ?? [];
  const match =
    channels.find(
      (item) =>
        item.pubkey &&
        normalizePubkey(item.pubkey) === want &&
        stateName(item.state) === "ChannelReady" &&
        item.channel_id,
    ) ??
    channels.find(
      (item) => item.pubkey && normalizePubkey(item.pubkey) === want && item.channel_id,
    );
  if (!match?.channel_id) {
    return {
      ...empty,
      state: "No channel",
      error: `No channel for ${want.slice(0, 10)}… among ${channels.length} relay channel(s).`,
    };
  }
  return statusFromChannel(match, want);
}

/**
 * Fiber channel status for the sidebar / match gate.
 * Prefers this machine's WASM pubkey from the battle terminal API. Pass `pubkey`
 * only to force a specific peer. Does not pick the newest `/ws/` peer on the
 * relay (that showed the other player's channel on each sidebar).
 */
export async function fetchFiberChannelStatus(
  pubkey?: string,
): Promise<FiberChannelStatus> {
  const empty: FiberChannelStatus = {
    pubkey: pubkey ? normalizePubkey(pubkey) : "",
    channelId: null,
    state: "none",
    outboundCkb: null,
    outboundShannons: null,
    inboundCkb: null,
    inboundShannons: null,
    connected: false,
  };
  try {
    const forced = pubkey?.trim() ? normalizePubkey(pubkey) : null;
    const local = forced ?? (await fetchLocalFiberPubkey());
    if (!local) {
      return {
        ...empty,
        state: "No channel",
        error:
          "No local Fiber pubkey — open the battle terminal so this machine's WASM node can announce it.",
      };
    }
    return await statusForPubkey(local);
  } catch (err) {
    return {
      ...empty,
      state: "unreachable",
      connected: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}
