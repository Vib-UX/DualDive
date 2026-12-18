/** Read Fiber channel status from the local relay fnn JSON-RPC (port 8227). */

import { fiberRpc } from "./fiberRpc";

/**
 * @deprecated Prefer omit pubkey so fetchFiberChannelStatus discovers the live
 * connected counterparty. Kept for callers that still pass an explicit override.
 */
export const DEFAULT_BROWSER_PUBKEY =
  "020ea4a54363e369a75926c7939111edae819cb4ba2623a0ba91983d4c453f6ed4";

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

type ListedPeer = {
  pubkey?: string;
  address?: string;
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

function createdAtMs(value: string | undefined): number {
  if (!value) return 0;
  if (value.startsWith("0x")) {
    const parsed = Number.parseInt(value, 16);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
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
 * Pick the live browser/WASM counterparty channel on the relay.
 * Prefer ChannelReady peers that are currently connected over `/ws/` (browser),
 * then any connected ChannelReady, newest `created_at` first.
 */
async function discoverCounterpartyChannel(): Promise<{
  channel: ListedChannel;
  pubkey: string;
} | null> {
  const listed = await fiberRpc<{ channels?: ListedChannel[] }>("list_channels", [{}]);
  const channels = (listed.channels ?? []).filter((item) => item.channel_id && item.pubkey);
  if (channels.length === 0) return null;

  let peers: ListedPeer[] = [];
  try {
    const peerList = await fiberRpc<{ peers?: ListedPeer[] }>("list_peers", []);
    peers = peerList.peers ?? [];
  } catch {
    peers = [];
  }

  const connected = new Map<string, ListedPeer>();
  for (const peer of peers) {
    if (!peer.pubkey) continue;
    connected.set(peer.pubkey.toLowerCase(), peer);
  }

  const ranked = [...channels].sort(
    (a, b) => createdAtMs(b.created_at) - createdAtMs(a.created_at),
  );

  const readyConnectedWs = ranked.find((item) => {
    if (stateName(item.state) !== "ChannelReady" || !item.pubkey) return false;
    const peer = connected.get(item.pubkey.toLowerCase());
    return !!peer?.address?.includes("/ws/");
  });
  if (readyConnectedWs?.pubkey) {
    return { channel: readyConnectedWs, pubkey: readyConnectedWs.pubkey };
  }

  const readyConnected = ranked.find((item) => {
    if (stateName(item.state) !== "ChannelReady" || !item.pubkey) return false;
    return connected.has(item.pubkey.toLowerCase());
  });
  if (readyConnected?.pubkey) {
    return { channel: readyConnected, pubkey: readyConnected.pubkey };
  }

  const anyReady = ranked.find((item) => stateName(item.state) === "ChannelReady" && item.pubkey);
  if (anyReady?.pubkey) {
    return { channel: anyReady, pubkey: anyReady.pubkey };
  }

  const any = ranked[0];
  if (any?.pubkey) return { channel: any, pubkey: any.pubkey };
  return null;
}

/**
 * Fiber channel status for the sidebar / match gate.
 * Pass `pubkey` only to force a specific counterparty; omit it to discover the
 * currently connected browser/WASM peer (e.g. 028068… or 03acb3…).
 */
export async function fetchFiberChannelStatus(
  pubkey?: string,
): Promise<FiberChannelStatus> {
  const empty: FiberChannelStatus = {
    pubkey: pubkey ?? "",
    channelId: null,
    state: "none",
    outboundCkb: null,
    outboundShannons: null,
    inboundCkb: null,
    inboundShannons: null,
    connected: false,
  };
  try {
    if (pubkey) {
      const listed = await fiberRpc<{ channels?: ListedChannel[] }>("list_channels", [{}]);
      const channels = listed.channels ?? [];
      const match =
        channels.find(
          (item) =>
            item.pubkey?.toLowerCase() === pubkey.toLowerCase() &&
            stateName(item.state) === "ChannelReady" &&
            item.channel_id,
        ) ??
        channels.find(
          (item) =>
            item.pubkey?.toLowerCase() === pubkey.toLowerCase() && item.channel_id,
        );
      if (!match?.channel_id) {
        return {
          ...empty,
          state: "No channel",
          error: `No channel for ${pubkey.slice(0, 10)}… among ${channels.length} relay channel(s).`,
        };
      }
      return statusFromChannel(match, pubkey);
    }

    const discovered = await discoverCounterpartyChannel();
    if (!discovered) {
      return {
        ...empty,
        state: "No channel",
        error: "No Fiber channels on the relay.",
      };
    }
    return statusFromChannel(discovered.channel, discovered.pubkey);
  } catch (err) {
    return {
      ...empty,
      state: "unreachable",
      connected: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}
