/** Read Fiber channel status from the local relay fnn JSON-RPC (port 8227). */

import { fiberRpc } from "./fiberRpc";

/** Browser WASM Fiber pubkey (localStorage dualdive-demo-fiber-key). Must match list_channels peer. */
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

/** Same fallback path as demo fiberSession.channelBalances: list_channels by pubkey. */
export async function fetchFiberChannelStatus(
  pubkey = DEFAULT_BROWSER_PUBKEY,
): Promise<FiberChannelStatus> {
  const empty: FiberChannelStatus = {
    pubkey,
    channelId: null,
    state: "none",
    outboundCkb: null,
    outboundShannons: null,
    inboundCkb: null,
    inboundShannons: null,
    connected: false,
  };
  try {
    // List all channels then filter — some fnn builds ignore the pubkey filter param.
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
    // Relay local = our inbound; relay remote = our outbound (demo fallback).
    const outbound = BigInt(match.remote_balance || "0");
    const inbound = BigInt(match.local_balance || "0");
    const ready = stateName(match.state) === "ChannelReady";
    return {
      pubkey,
      channelId: match.channel_id,
      state: stateName(match.state) || "unknown",
      outboundCkb: formatCkb(outbound),
      outboundShannons: outbound.toString(),
      inboundCkb: formatCkb(inbound),
      inboundShannons: inbound.toString(),
      connected: ready,
    };
  } catch (err) {
    return {
      ...empty,
      state: "unreachable",
      connected: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}
