import { useEffect, useMemo, useRef, useState } from "react";
import type { Fiber } from "@nervosnetwork/fiber-js";
import { ccc } from "@ckb-ccc/connector-react";
import { toCccTransaction, walletFundingParts, withWalletWitnesses } from "./ckb";
import {
  DEFAULT_RELAY_PUBKEY,
  DEFAULT_RELAY_WS,
  bootFiber,
  prepareFiber,
  channelBalances,
  formatCkb,
  loadActivityFeed,
  loadStoredActivity,
  openDualChannel,
  payStake,
  recordBalanceChange,
  type ActivityEvent,
} from "./fiberSession";

let pageBoot: Promise<{ fiber: Fiber; pubkey: string }> | null = null;

function shortHex(value: string, head = 8, tail = 6): string {
  if (value.length <= head + tail + 3) return value;
  return `${value.slice(0, head)}…${value.slice(-tail)}`;
}

type NodePhase = "booting" | "online" | "error";

export function App() {
  const { open, wallet, disconnect } = ccc.useCcc();
  const signer = ccc.useSigner();
  const [logText, setLogText] = useState("Booting the Fiber node…");
  const [busy, setBusy] = useState(false);
  const [fiber, setFiber] = useState<Fiber | null>(null);
  const [pubkey, setPubkey] = useState("");
  const [address, setAddress] = useState("");
  const [onChainCkb, setOnChainCkb] = useState("");
  const [onChainShannons, setOnChainShannons] = useState("");
  const [outboundCkb, setOutboundCkb] = useState("");
  const [outboundShannons, setOutboundShannons] = useState("");
  const [inboundCkb, setInboundCkb] = useState("");
  const [inboundShannons, setInboundShannons] = useState("");
  const [channelId, setChannelId] = useState("");
  const [nodePhase, setNodePhase] = useState<NodePhase>("booting");
  const [relayPubkey, setRelayPubkey] = useState(
    () =>
      localStorage.getItem("dualdive-demo-relay-pubkey") ||
      localStorage.getItem("connect-demo-relay-pubkey") ||
      DEFAULT_RELAY_PUBKEY,
  );
  const [relayAddress, setRelayAddress] = useState(
    () =>
      localStorage.getItem("dualdive-demo-relay-address") ||
      localStorage.getItem("connect-demo-relay-address") ||
      DEFAULT_RELAY_WS,
  );
  const [showRelay, setShowRelay] = useState(false);
  const [feed, setFeed] = useState<ActivityEvent[]>([]);
  const lastBalances = useRef<{ outbound: bigint; inbound: bigint } | null>(null);
  const isolated = useMemo(
    () => typeof crossOriginIsolated === "boolean" && crossOriginIsolated,
    [],
  );

  const channelReady = Boolean(channelId);
  const walletReady = Boolean(wallet && signer && address);
  const nodeOnline = nodePhase === "online" && Boolean(fiber);

  function log(line: string) {
    setLogText((prev) => `${prev}\n${line}`);
  }

  useEffect(() => {
    if (!signer) {
      setAddress("");
      setOnChainCkb("");
      setOnChainShannons("");
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const [nextAddress, capacity] = await Promise.all([
          signer.getRecommendedAddress(),
          signer.getBalance(),
        ]);
        if (cancelled) return;
        setAddress(nextAddress);
        setOnChainCkb(formatCkb(capacity));
        setOnChainShannons(`${capacity} shannons`);
      } catch (error) {
        if (!cancelled) {
          setLogText((prev) => `${prev}\n${error instanceof Error ? error.message : String(error)}`);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [signer]);

  function showChannel(
    channel: { id: string; outbound: bigint; inbound: bigint } | null,
    nodePubkey = pubkey,
  ) {
    if (!channel) return;
    setChannelId(channel.id);
    setOutboundCkb(formatCkb(channel.outbound));
    setOutboundShannons(`${channel.outbound} shannons`);
    setInboundCkb(formatCkb(channel.inbound));
    setInboundShannons(`${channel.inbound} shannons`);
    const previous = lastBalances.current;
    const changed =
      previous !== null &&
      (previous.outbound !== channel.outbound || previous.inbound !== channel.inbound);
    if (changed && nodePubkey) {
      recordBalanceChange(nodePubkey, channel.outbound, channel.inbound, channel.id);
      setFeed(loadStoredActivity(nodePubkey));
    }
    lastBalances.current = { outbound: channel.outbound, inbound: channel.inbound };
  }

  useEffect(() => {
    let alive = true;
    const relay = {
      pubkey: (
        localStorage.getItem("dualdive-demo-relay-pubkey") ||
        localStorage.getItem("connect-demo-relay-pubkey") ||
        DEFAULT_RELAY_PUBKEY
      ).trim(),
      address: (
        localStorage.getItem("dualdive-demo-relay-address") ||
        localStorage.getItem("connect-demo-relay-address") ||
        DEFAULT_RELAY_WS
      ).trim(),
    };
    if (!pageBoot) {
      pageBoot = bootFiber(relay, (line) => {
        setLogText((prev) => `${prev}\n${line}`);
      }).catch((error) => {
        pageBoot = null;
        throw error;
      });
    }
    void pageBoot.then(async (session) => {
      if (!alive) return;
      setFiber(session.fiber);
      setPubkey(session.pubkey);
      setNodePhase("online");
      // Publish local WASM pubkey for the Cursor extension / matchmaking relay payouts.
      void fetch("/api/local-fiber-pubkey", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ pubkey: session.pubkey }),
      }).catch(() => undefined);
      const channel = await channelBalances(session.fiber, session.pubkey);
      if (!alive) return;
      showChannel(channel, session.pubkey);
      if (channel) setLogText((prev) => `${prev}\nChannel ${channel.id} is ready.`);
      const activity = await loadActivityFeed(session.fiber, session.pubkey, relay.pubkey);
      if (!alive) return;
      setFeed(activity);

      // Cursor extension opens /?autostake=1&invoice=… so the WASM node pays the relay
      // (player → relay). Never keysend from the relay to the player.
      const pageParams = new URLSearchParams(window.location.search);
      const wantsStake = pageParams.has("autostake");
      const stakeInvoice = pageParams.get("invoice") || undefined;
      if (wantsStake) {
        window.history.replaceState({}, "", window.location.pathname || "/");
        if (channel) {
          try {
            setLogText((prev) => `${prev}\nAutostake: sending 1 CKB TLC to the relay…`);
            const event = await payStake(
              session.fiber,
              session.pubkey,
              relay.pubkey,
              (line) => {
                setLogText((prev) => `${prev}\n${line}`);
              },
              stakeInvoice,
            );
            if (!alive) return;
            setFeed((prev) => [event, ...prev.filter((item) => item.id !== event.id)]);
            await refreshBalances(session.fiber, session.pubkey);
          } catch (error) {
            if (alive) {
              const message = error instanceof Error ? error.message : String(error);
              // Stale invoice after fnn restart — strip query so reload does not retry forever.
              if (/invoice not found/i.test(message)) {
                window.history.replaceState({}, "", window.location.pathname || "/");
              }
              setLogText((prev) => `${prev}\nAutostake failed: ${message}`);
            }
          }
        } else {
          setLogText((prev) => `${prev}\nAutostake skipped: no ChannelReady on this node.`);
        }
      }
    }).catch((error) => {
      if (alive) {
        setNodePhase("error");
        setLogText((prev) => `${prev}\n${error instanceof Error ? error.message : String(error)}`);
      }
    });
    return () => {
      alive = false;
    };
  }, []);

  async function refreshBalances(node: Fiber, nodePubkey = pubkey, current = signer) {
    showChannel(await channelBalances(node, nodePubkey), nodePubkey);
    if (current) {
      const capacity = await current.getBalance();
      setOnChainCkb(formatCkb(capacity));
      setOnChainShannons(`${capacity} shannons`);
      setAddress(await current.getRecommendedAddress());
    }
  }

  async function startAndOpen() {
    if (channelReady) {
      log("ChannelReady — CKB channel is live. No JoyID/EVM wallet needed to play or stake.");
      return;
    }
    if (!signer) {
      log("Open a CKB wallet (JoyID) to fund a new channel. Once ChannelReady, play uses the Fiber channel — not an EVM wallet.");
      return;
    }
    setBusy(true);
    try {
      localStorage.setItem("dualdive-demo-relay-pubkey", relayPubkey.trim());
      localStorage.setItem("dualdive-demo-relay-address", relayAddress.trim());
      localStorage.setItem("connect-demo-relay-pubkey", relayPubkey.trim());
      localStorage.setItem("connect-demo-relay-address", relayAddress.trim());
      const session = await prepareFiber(fiber, pubkey, {
        pubkey: relayPubkey.trim(),
        address: relayAddress.trim(),
      }, log);
      setFiber(session.fiber);
      setPubkey(session.pubkey);
      setNodePhase("online");
      const parts = await walletFundingParts(signer);
      setAddress(parts.address);
      log(`Wallet ${parts.address}`);
      await openDualChannel(session.fiber, session.pubkey, {
        pubkey: relayPubkey.trim(),
        address: relayAddress.trim(),
      }, {
        script: parts.script,
        cellDeps: parts.cellDeps,
        sign: async (unsigned) => {
          const signed = await signer.signTransaction(toCccTransaction(unsigned) as ccc.TransactionLike);
          return withWalletWitnesses(unsigned, signed) as typeof unsigned;
        },
      }, log);
      log("Channel is ready.");
      await refreshBalances(session.fiber, session.pubkey);
      setFeed(await loadActivityFeed(session.fiber, session.pubkey, relayPubkey.trim()));
    } catch (error) {
      log(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  }

  async function stake() {
    if (!fiber) return;
    setBusy(true);
    try {
      const event = await payStake(fiber, pubkey, relayPubkey.trim(), log);
      setFeed((prev) => [event, ...prev.filter((item) => item.id !== event.id)]);
      await refreshBalances(fiber, pubkey);
    } catch (error) {
      log(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="app">
      <header className="hero">
        <p className="brand">DualDive</p>
        <h1>battle terminal</h1>
        <p className="lede">
          Humans duel · agents work the prompt · dual-funded Fiber stake.
        </p>
        <div className="status-row" aria-label="Connection status">
          <StatusPill
            label="Isolation"
            value={isolated ? "ready" : "off"}
            tone={isolated ? "ok" : "warn"}
          />
          <StatusPill
            label="Wallet"
            value={
              channelReady
                ? walletReady
                  ? (wallet?.name ?? "connected")
                  : "optional"
                : walletReady
                  ? (wallet?.name ?? "connected")
                  : "needed to open"
            }
            tone={channelReady || walletReady ? "ok" : "idle"}
          />
          <StatusPill
            label="Node"
            value={nodePhase === "online" ? "online" : nodePhase === "error" ? "failed" : "booting"}
            tone={nodeOnline ? "ok" : nodePhase === "error" ? "bad" : "idle"}
          />
          <StatusPill
            label="Channel"
            value={channelReady ? "ready" : "none"}
            tone={channelReady ? "ok" : "idle"}
          />
        </div>
      </header>

      <section className="panel channel-panel" aria-labelledby="channel-heading">
        <div className="panel-head">
          <div>
            <h2 id="channel-heading">Channel</h2>
            <p className="panel-sub">
              {channelReady
                ? "Dual-funded path to the relay is live."
                : "Open a 3000 CKB channel once the wallet and node are ready."}
            </p>
          </div>
          <span className={`state-chip ${channelReady ? "ok" : "idle"}`}>
            {channelReady ? "ChannelReady" : "No channel"}
          </span>
        </div>
        <div className="balance-grid">
          <BalanceCard label="Outbound" primary={outboundCkb || "—"} secondary={outboundShannons} />
          <BalanceCard label="Inbound" primary={inboundCkb || "—"} secondary={inboundShannons} />
          <BalanceCard label="On-chain" primary={onChainCkb || "—"} secondary={onChainShannons} />
        </div>
        <dl className="meta">
          <div>
            <dt>Channel id</dt>
            <dd title={channelId || undefined}>{channelId ? shortHex(channelId) : "—"}</dd>
          </div>
          <div>
            <dt>Fiber pubkey</dt>
            <dd title={pubkey || undefined}>{pubkey ? shortHex(pubkey) : "—"}</dd>
          </div>
          <div>
            <dt>Wallet address</dt>
            <dd>
              {address ? (
                <a
                  href={`https://pudge.explorer.nervos.org/address/${address}`}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  {address.slice(0, 6)}...{address.slice(-4)}
                  <span aria-hidden="true"> ↗</span>
                </a>
              ) : (
                "—"
              )}
            </dd>
          </div>
        </dl>
      </section>

      <section className="panel actions-panel" aria-labelledby="actions-heading">
        <h2 id="actions-heading">Actions</h2>
        <div className="row">
          <button type="button" onClick={() => void open()} disabled={busy}>
            Open wallet
          </button>
          <button type="button" onClick={() => void disconnect()} disabled={busy || !wallet}>
            Disconnect
          </button>
          <button type="button" className="primary" onClick={() => void startAndOpen()} disabled={busy || !signer}>
            Open 3000 CKB channel
          </button>
          <button type="button" onClick={() => void stake()} disabled={busy || !fiber || !channelReady}>
            Send 1 CKB stake
          </button>
        </div>
      </section>

      <section className="panel feed-panel" aria-labelledby="feed-heading">
        <div className="panel-head">
          <div>
            <h2 id="feed-heading">Battle feed</h2>
            <p className="panel-sub">Channel opens, stakes, and balance moves with timestamps.</p>
          </div>
        </div>
        <div className="feed" role="log" aria-live="polite">
          {feed.length === 0 ? (
            <div className="feed-empty">waiting for channel activity…</div>
          ) : (
            feed.map((event) => (
              <div key={event.id} className={`feed-row kind-${event.kind}`}>
                <span className="feed-time">{formatFeedTime(event.at)}</span>
                <span className="feed-kind">{event.kind}</span>
                <span className="feed-text">{event.text}</span>
              </div>
            ))
          )}
        </div>
      </section>

      <section className="panel log-panel" aria-labelledby="log-heading">
        <h2 id="log-heading">Node log</h2>
        <pre>{logText}</pre>
      </section>

      <section className="panel relay-panel">
        <button
          type="button"
          className="ghost"
          aria-expanded={showRelay}
          onClick={() => setShowRelay((value) => !value)}
        >
          {showRelay ? "Hide relay settings" : "Show relay settings"}
        </button>
        {showRelay ? (
          <div className="relay-fields">
            <label>
              Relay pubkey
              <input value={relayPubkey} onChange={(event) => setRelayPubkey(event.target.value)} spellCheck={false} />
            </label>
            <label>
              Relay websocket
              <input value={relayAddress} onChange={(event) => setRelayAddress(event.target.value)} spellCheck={false} />
            </label>
            <p className="hint">
              Relay JSON-RPC stays on <code>/fiber-rpc</code>. Change that proxy target in{" "}
              <code>vite.config.ts</code> for an ngrok URL.
            </p>
          </div>
        ) : null}
      </section>
    </main>
  );
}

function StatusPill({
  label,
  value,
  tone,
}: {
  label: string;
  value: string;
  tone: "ok" | "idle" | "warn" | "bad";
}) {
  return (
    <span className={`pill tone-${tone}`}>
      <span className="pill-label">{label}</span>
      <span className="pill-value">{value}</span>
    </span>
  );
}

function BalanceCard({
  label,
  primary,
  secondary,
}: {
  label: string;
  primary: string;
  secondary?: string;
}) {
  return (
    <div className="balance-card">
      <span className="balance-label">{label}</span>
      <strong className="balance-primary">{primary}</strong>
      {secondary ? <span className="balance-secondary">{secondary}</span> : null}
    </div>
  );
}

function formatFeedTime(at: number): string {
  try {
    return new Date(at).toISOString().replace("T", " ").replace("Z", "Z");
  } catch {
    return String(at);
  }
}
