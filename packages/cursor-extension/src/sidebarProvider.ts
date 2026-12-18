import * as vscode from "vscode";
import { openBattleTerminalInIde } from "./battleMatch";
import type { Credits } from "./credits";
import type { GameId, PrefsStore } from "./prefs";
import {
  formatUsdt,
  readEscrowBalance,
  readLatestDeposit,
  readSettlements,
} from "./depositSigner";
import type { PromptLedger } from "./promptLedger";
import { prizeFromPrompt } from "./promptLedger";
import {
  fetchFiberChannelStatus,
  fetchLocalFiberPubkey,
  type FiberChannelStatus,
} from "./fiberStatus";
import { EVM_CHAINS, GAME_IDS, escrowAddressFor, isEvmAddress } from "./prefs";
import { scrubBank, type RelayBridge } from "./relayBridge";
import type { BankView, SettlementEvent, UiState } from "./types";

export class SidebarProvider implements vscode.WebviewViewProvider {
  public static readonly viewType = "dualdive.sidebar";
  private view?: vscode.WebviewView;
  private unsub?: () => void;
  private unsubCredits?: () => void;
  private unsubBank?: () => void;
  private unsubSettlement?: () => void;
  private seenResult = "";

  constructor(
    private readonly extensionUri: vscode.Uri,
    private readonly bridge: RelayBridge,
    private readonly prefs: PrefsStore,
    private readonly credits: Credits,
    private readonly prompts: PromptLedger,
    private readonly openBoard: (game?: GameId) => void,
  ) {}

  resolveWebviewView(
    webviewView: vscode.WebviewView,
    _context: vscode.WebviewViewResolveContext,
    _token: vscode.CancellationToken,
  ): void {
    this.view = webviewView;
    webviewView.webview.options = {
      enableScripts: true,
      localResourceRoots: [this.extensionUri],
    };

    this.unsub?.();
    this.unsub = this.bridge.onChange((state, kind) => {
      if (kind === "snake") return;
      this.postState(state);
      const chess =
        state.match?.status === "finished" ? state.match.matchId : "";
      const flap = state.flappy?.status === "done" ? state.flappy.id : "";
      const key = `${chess}|${flap}`;
      if ((chess || flap) && key !== this.seenResult) {
        this.seenResult = key;
        void this.publishEscrow();
      }
    });
    this.unsubCredits?.();
    this.unsubCredits = this.credits.onChange(() => this.postCredits());
    this.unsubBank?.();
    this.unsubBank = this.bridge.onBank((view) => this.postBank(view));
    this.unsubSettlement?.();
    this.unsubSettlement = this.bridge.onSettlement((event) => this.postSettlement(event));

    // Register before assigning html so the webview's immediate `ready`
    // message is not lost, then push Fiber status without waiting for a click.
    webviewView.webview.onDidReceiveMessage(async (msg) => {
      switch (msg.type) {
        case "join":
          try {
            await this.bridge.connect();
          } catch (err) {
            vscode.window.showErrorMessage(
              `DualDive relay: ${err instanceof Error ? err.message : String(err)}`,
            );
          }
          break;
        case "createRoom":
          this.bridge.createRoom();
          break;
        case "joinRoom":
          this.bridge.joinRoom(String(msg.code ?? ""));
          break;
        case "leaveRoom":
          this.bridge.leaveRoom();
          break;
        case "ping":
          if (msg.to) this.bridge.ping(msg.to, String(msg.text ?? "hello"));
          break;
        case "challenge":
          if (msg.to)
            this.bridge.challenge(msg.to, String(msg.stakeWei ?? "0"));
          break;
        case "respond":
          this.bridge.respond(String(msg.challengeId), Boolean(msg.accept));
          break;
        case "openBoard":
          this.openBoard();
          break;
        case "playFlappy":
          this.bridge.flappyJoin();
          this.openBoard("flappy");
          break;
        case "refresh":
          this.bridge.poll();
          void this.publishEscrow();
          void this.refreshFiberStatus();
          break;
        case "rematch":
          if (msg.game === "chess" || msg.game === "flappy")
            this.bridge.askRematch(msg.game);
          break;
        case "next": {
          const picked = this.prefs.get();
          if (picked.games.includes("chess")) {
            this.bridge.next();
            this.openBoard("chess");
          } else {
            this.openBoard(picked.games[0]);
          }
          break;
        }
        case "ready":
          this.postPrefs();
          this.postBank(this.bridge.bank);
          this.postSettlements(this.bridge.settlements);
          this.postPrompts();
          void this.publishEscrow();
          // Replay last status immediately (covers host→webview race), then refresh.
          if (this.lastFiberStatus) this.postFiberStatus(this.lastFiberStatus);
          void this.refreshFiberStatus();
          break;
        case "refreshFiber":
          void this.refreshFiberStatus();
          break;
        case "claimBalance": {
          const prefs = this.prefs.get();
          if (!isEvmAddress(prefs.wallet) || !prefs.chainId) {
            vscode.window.showWarningMessage(
              "DualDive: set a wallet on BNB before you withdraw.",
            );
            break;
          }
          this.bridge.setPlayer(prefs.wallet as `0x${string}`, prefs.chainId);
          this.bridge.claimBalance({
            onPaid: (usd, chainName) => {
              const where = /bnb/i.test(chainName) ? ` on ${chainName}` : "";
              vscode.window.showInformationMessage(
                `DualDive: ${usd} USDT sent${where}.`,
              );
            },
            onError: (message) => {
              vscode.window.showErrorMessage(`DualDive: ${message}`);
            },
          });
          break;
        }
        case "syncDeposit": {
          const prefs = this.prefs.get();
          if (!isEvmAddress(prefs.wallet)) {
            vscode.window.showWarningMessage(
              "DualDive: set a wallet before checking the deposit.",
            );
            break;
          }
          this.bridge.setPlayer(prefs.wallet as `0x${string}`, prefs.chainId);
          if (!this.bridge.syncDeposit()) {
            vscode.window.showWarningMessage(
              "DualDive: join the relay, then check the deposit.",
            );
          }
          break;
        }
        case "openLink": {
          const href = String(msg.href ?? "");
          if (
            href.startsWith("https://ccip.chain.link/") ||
            href.startsWith("https://testnet.bscscan.com/") ||
            href.startsWith("https://bscscan.com/")
          ) {
            await vscode.env.openExternal(vscode.Uri.parse(href));
          }
          break;
        }
        case "openBattleTerminal": {
          // Must match Vite's --host 127.0.0.1 so localStorage/IndexedDB match.
          // Open inside Cursor Simple Browser — not system Chrome.
          await openBattleTerminalInIde("http://127.0.0.1:4180");
          void this.refreshFiberStatus();
          break;
        }
        case "metamaskDeposit": {
          const games = Array.isArray(msg.games)
            ? msg.games.filter((game: string): game is GameId =>
                (GAME_IDS as readonly string[]).includes(game),
              )
            : this.prefs.get().games;
          const chain =
            EVM_CHAINS.find((item) => item.id === Number(msg.chainId)) ??
            EVM_CHAINS[0];
          const current = this.prefs.get();
          await this.prefs.update({
            games: games.length ? games : current.games,
            multiplayer: msg.multiplayer !== false,
            wallet: current.wallet,
            chainId: chain.id,
          });
          this.postPrefs();
          this.bridge.syncDeposit();
          vscode.window.showInformationMessage(
            "DualDive: each player locks the same CKB stake in a Fiber hold invoice. Fund the channel on your node, then play. The winner's invoice settles. A draw cancels both.",
          );
          break;
        }
        case "copyDeposit": {
          const address =
            this.bridge.bank?.address ||
            escrowAddressFor(this.prefs.get().chainId);
          if (!address) {
            vscode.window.showWarningMessage(
              "DualDive: the escrow address is not available yet.",
            );
            break;
          }
          await vscode.env.clipboard.writeText(address);
          vscode.window.showInformationMessage(
            "DualDive: deposit address copied.",
          );
          break;
        }
        case "claim": {
          const prefs = this.prefs.get();
          if (!isEvmAddress(prefs.wallet) || !prefs.chainId) {
            vscode.window.showWarningMessage(
              "DualDive: set a wallet on BNB before you claim.",
            );
            break;
          }
          const claimed = this.credits.claim();
          this.postCredits();
          if (claimed.cents <= 0) break;
          const amount = (BigInt(claimed.cents) * 10_000n).toString();
          this.bridge.setPlayer(prefs.wallet as `0x${string}`, prefs.chainId);
          this.bridge.claimReward(amount, {
            onReward: (txHash, chainName) => {
              this.credits.markSent(
                claimed.cents,
                prefs.wallet,
                chainName,
                txHash,
              );
              this.postCredits();
              vscode.window.showInformationMessage(
                `DualDive: $${(claimed.cents / 100).toFixed(2)} USDT sent.`,
              );
            },
            onError: (message) => {
              this.credits.restore(claimed.cents, message);
              this.postCredits();
              vscode.window.showErrorMessage(`DualDive: ${message}`);
            },
          });
          break;
        }
        case "savePrefs": {
          const games = Array.isArray(msg.games)
            ? msg.games.filter((game: string): game is GameId =>
                (GAME_IDS as readonly string[]).includes(game),
              )
            : [];
          const wallet = String(msg.wallet ?? "").trim();
          const chain = EVM_CHAINS.find(
            (item) => item.id === Number(msg.chainId),
          );
          if (!isEvmAddress(wallet) || !chain) {
            this.view?.webview.postMessage({
              type: "prefsError",
              message: "Enter a 0x wallet and choose BNB testnet or BNB Chain.",
            });
            break;
          }
          await this.prefs.update({
            games,
            multiplayer: Boolean(msg.multiplayer),
            wallet,
            chainId: chain.id,
          });
          this.bridge.setPlayer(wallet as `0x${string}`, chain.id);
          this.bridge.syncDeposit();
          this.postPrefs();
          break;
        }
      }
    });

    webviewView.webview.html = this.html(webviewView.webview);

    // Populate Fiber channel status as soon as the sidebar resolves — no
    // "Connect to relay" click required. Also re-fetch when the view is shown.
    void this.bootstrapSidebar();
    webviewView.onDidChangeVisibility(() => {
      if (webviewView.visible) void this.bootstrapSidebar();
    });

    webviewView.onDidDispose(() => {
      this.unsub?.();
      this.unsubCredits?.();
      this.unsubBank?.();
      this.unsub = undefined;
      this.unsubCredits = undefined;
      this.unsubBank = undefined;
      this.view = undefined;
    });
  }

  /** Push prefs/bank/prompts and Fiber RPC status into the webview. */
  private async bootstrapSidebar(): Promise<void> {
    this.postPrefs();
    this.postBank(this.bridge.bank);
    this.postPrompts();
    this.postState(this.bridge.state);
    void this.publishEscrow();
    await this.refreshFiberStatus();
  }

  private async acceptDeposit(proof: {
    address: `0x${string}`;
    txHash: `0x${string}`;
    chainId: number;
  }): Promise<void> {
    const current = this.prefs.get();
    await this.prefs.update({
      games: current.games,
      multiplayer: current.multiplayer,
      wallet: proof.address,
      chainId: proof.chainId as 97 | 56,
    });
    this.bridge.setPlayer(proof.address, proof.chainId);
    this.postPrefs();
    await this.publishEscrow(proof.txHash);
    const short = `${proof.address.slice(0, 6)}…${proof.address.slice(-4)}`;
    vscode.window.showInformationMessage(
      `DualDive: ${short} verified. Balance updated.`,
    );
  }

  private async publishEscrow(txHash?: string): Promise<void> {
    const prefs = this.prefs.get();
    if (!isEvmAddress(prefs.wallet)) return;
    let units = 0n;
    try {
      for (let attempt = 0; attempt < (txHash ? 6 : 1); attempt += 1) {
        units = await readEscrowBalance(prefs.wallet, prefs.chainId);
        if (units > 0n || !txHash) break;
        await new Promise((resolve) => setTimeout(resolve, 2000));
      }
    } catch {
      return;
    }
    let found: Awaited<ReturnType<typeof readLatestDeposit>> = null;
    let settled: Awaited<ReturnType<typeof readSettlements>> = [];
    try {
      [found, settled] = await Promise.all([
        readLatestDeposit(prefs.wallet, prefs.chainId),
        readSettlements(prefs.wallet, prefs.chainId),
      ]);
    } catch {
      found = null;
    }
    const hash = found?.txHash || txHash || "";
    const when = found?.at ? new Date(found.at) : null;
    const pad = (n: number) => String(n).padStart(2, "0");
    const clock = when
      ? `${pad(when.getHours())}:${pad(when.getMinutes())}:${pad(when.getSeconds())}`
      : "";
    const shortTx =
      hash.length > 12 ? `${hash.slice(0, 6)}…${hash.slice(-4)}` : "";
    const deposit = hash
      ? {
          title: "Deposit",
          meta: [shortTx, "Fiber", clock].filter(Boolean).join(" · "),
          amount: found ? `+${formatUsdt(found.amount)}` : "",
          href: "",
        }
      : null;
    this.view?.webview.postMessage({
      type: "escrow",
      address: prefs.wallet,
      balance: units.toString(),
      balanceUsd: formatUsdt(units),
      txHash: hash,
      deposit,
      settlements: settled.map((row) => {
        const prize = prizeFromPrompt(row.result, row.at || Date.now());
        return {
          title:
            row.result === "draw"
              ? "Draw"
              : row.result === "won"
                ? "Won"
                : "Lost",
          meta: "prompt cost · Fiber",
          // Show the linked prompt cost, not the fixed escrow stake.
          amount: prize || "",
          href: "",
          at: row.at,
        };
      }),
    });
  }

  postPrompts() {
    this.view?.webview.postMessage({
      type: "prompts",
      rows: this.prompts.lines(),
    });
  }

  refresh() {
    if (this.view) this.postState(this.bridge.state);
    void this.refreshFiberStatus();
  }

  private lastFiberStatus: FiberChannelStatus | undefined;

  private async refreshFiberStatus(): Promise<void> {
    // Match this machine's own WASM pubkey (Vite :4180), not the newest relay peer.
    const local = await fetchLocalFiberPubkey();
    const status = await fetchFiberChannelStatus(local ?? undefined);
    this.lastFiberStatus = status;
    this.postFiberStatus(status);
    if (local) this.bridge.setFiberPubkey(local);
    else if (status.pubkey) this.bridge.setFiberPubkey(status.pubkey);
  }

  private postFiberStatus(status: FiberChannelStatus) {
    this.view?.webview.postMessage({ type: "fiberStatus", status });
  }

  private postState(state: UiState) {
    this.view?.webview.postMessage({ type: "state", state });
  }

  private postPrefs() {
    this.view?.webview.postMessage({ type: "prefs", prefs: this.prefs.get() });
  }

  private postCredits() {
    this.view?.webview.postMessage({
      type: "credits",
      credits: this.credits.view(),
    });
  }

  private postBank(view: BankView | null) {
    this.view?.webview.postMessage({
      type: "bank",
      bank: view ? scrubBank(view) : view,
    });
  }

  private postSettlement(event: SettlementEvent) {
    this.view?.webview.postMessage({ type: "settlement", settlement: event });
  }

  private postSettlements(events: SettlementEvent[]) {
    this.view?.webview.postMessage({ type: "settlements", settlements: events });
  }

  private html(webview: vscode.Webview): string {
    const csp = [
      "default-src 'none'",
      `style-src ${webview.cspSource} 'unsafe-inline'`,
      `script-src ${webview.cspSource} 'unsafe-inline'`,
    ].join("; ");

    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta http-equiv="Content-Security-Policy" content="${csp}" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <style>
    /* Nervous-fiber palette only — fonts/layout/terminal chrome unchanged */
    :root {
      color-scheme: dark;
      --dd-bg: #070b14;
      --dd-bg-2: #0c1220;
      --dd-ink: #e8eef8;
      --dd-muted: #8b9bb3;
      --dd-faint: #5c6b84;
      --dd-line: #1e2a3d;
      --dd-cyan: #3de0ff;
      --dd-cyan-2: #7aefff;
      --dd-plate: #111a2a;
      font-family: var(--vscode-font-family);
      font-size: var(--vscode-font-size);
      color: var(--dd-ink);
      background: var(--dd-bg);
    }
    body { margin: 0; padding: 14px 12px 20px; background: var(--dd-bg); color: var(--dd-ink); }
    h2 { font-size: 11px; text-transform: uppercase; letter-spacing: 0.08em; opacity: 0.65; margin: 16px 0 8px; color: var(--dd-muted); }
    .status { display: flex; align-items: center; gap: 8px; font-size: 12px; opacity: 0.85; color: var(--dd-muted); }
    .dot { width: 8px; height: 8px; border-radius: 50%; background: var(--dd-faint); flex: none; }
    .dot.on { background: var(--dd-cyan); box-shadow: 0 0 0 3px rgba(61, 224, 255, 0.18); }
    .mono { font-family: var(--vscode-editor-font-family, monospace); font-size: 11px; opacity: 0.75; color: var(--dd-muted); }
    .me { font-size: 13px; font-weight: 600; margin: 8px 0 14px; color: var(--dd-ink); }
    .balance { font-size: 28px; font-weight: 650; letter-spacing: -0.03em; line-height: 1; color: var(--dd-cyan-2); }
    .bal-sub { margin-top: 6px; font-size: 11px; opacity: 0.55; color: var(--dd-faint); }
    .feed-row {
      display: flex;
      justify-content: space-between;
      gap: 12px;
      padding: 9px 0;
      border-top: 1px solid var(--dd-line);
      color: inherit;
      text-decoration: none;
    }
    .feed-title { font-size: 12.5px; line-height: 1.35; }
    .feed-meta { margin-top: 3px; font-size: 11px; opacity: 0.55; color: var(--dd-muted); }
    .feed-amt { font-variant-numeric: tabular-nums; font-size: 12.5px; font-weight: 650; white-space: nowrap; color: var(--dd-cyan); }
    .feed-meta a { color: var(--dd-cyan); }
    .card {
      border: 1px solid var(--dd-line);
      border-radius: 10px;
      padding: 12px;
      margin-bottom: 10px;
      background: var(--dd-plate);
    }
    .row { display: flex; justify-content: space-between; gap: 8px; align-items: center; margin: 6px 0; }
    select, button, input {
      font: inherit;
      border-radius: 6px;
      border: 1px solid var(--dd-line);
      padding: 5px 8px;
    }
    button {
      background: var(--dd-bg-2);
      color: var(--dd-ink);
      cursor: pointer;
    }
    button.secondary {
      background: var(--dd-bg);
      color: var(--dd-muted);
    }
    button.next {
      width: 100%;
      margin-top: 8px;
      padding: 8px 10px;
      font-weight: 600;
      background: var(--dd-cyan);
      color: #041018;
      border-color: var(--dd-cyan);
    }
    details { margin-top: 12px; }
    details summary { cursor: pointer; font-size: 11px; text-transform: uppercase; letter-spacing: 0.06em; opacity: 0.7; color: var(--dd-muted); }
    select, input {
      width: 100%;
      box-sizing: border-box;
      background: var(--dd-bg-2);
      color: var(--dd-ink);
      border-color: var(--dd-line);
      margin: 4px 0 8px;
    }
    .actions { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 12px; }
    .stack { display: grid; gap: 8px; margin-top: 12px; }
    .stack button.next { margin-top: 0; }
    label.field { display: block; font-size: 11px; letter-spacing: 0.04em; text-transform: uppercase; opacity: 0.65; margin-top: 4px; color: var(--dd-faint); }
    .err { color: #e06b6b; font-size: 12px; }
    .empty { opacity: 0.6; font-size: 12px; color: var(--dd-muted); }
    .badge {
      font-size: 10px; padding: 1px 6px; border-radius: 999px;
      background: rgba(61, 224, 255, 0.18);
      color: var(--dd-cyan);
    }
    .games { display: grid; grid-template-columns: 1fr 1fr; gap: 2px 10px; margin-bottom: 8px; }
    .choice { display: flex; align-items: center; gap: 8px; margin: 4px 0; cursor: pointer; }
    .choice.wide { grid-column: 1 / -1; }
    .ledger { margin-top: 8px; }
    .ledger a {
      display: flex;
      justify-content: space-between;
      gap: 8px;
      align-items: center;
      color: inherit;
      text-decoration: none;
      padding: 5px 0;
      border-top: 1px solid var(--dd-line);
    }
    .addr { word-break: break-all; font-size: 12px; line-height: 1.4; margin: 6px 0; user-select: text; color: var(--dd-muted); }
    #bankTransfer a { word-break: break-all; color: var(--dd-cyan); }
    .choice input { width: auto; margin: 0; }
    ol.flow { list-style: none; margin: 10px 0 0; padding: 0; }
    ol.flow li { display: flex; gap: 8px; align-items: baseline; padding: 6px 0; border-top: 1px solid var(--dd-line); font-size: 12.5px; }
    ol.flow span { opacity: 0.55; font-variant-numeric: tabular-nums; color: var(--dd-cyan); }
    .fiber-status { margin-top: 10px; padding-top: 10px; border-top: 1px solid var(--dd-line); font-size: 12px; }
    .fiber-status .fiber-row { display: flex; justify-content: space-between; gap: 8px; padding: 3px 0; }
    .fiber-status .fiber-label { opacity: 0.6; flex-shrink: 0; color: var(--dd-faint); }
    .fiber-status .fiber-value { text-align: right; word-break: break-all; font-variant-numeric: tabular-nums; user-select: text; }
    .fiber-status .fiber-chip { font-size: 11px; opacity: 0.85; color: var(--dd-cyan); }
    .fiber-status.ok { border-color: rgba(61, 224, 255, 0.4); }
    .fiber-connected {
      display: none;
      margin-top: 8px;
      padding: 8px 10px;
      border-radius: 6px;
      background: rgba(61, 224, 255, 0.14);
      color: var(--dd-cyan-2);
      font-size: 12.5px;
      font-weight: 600;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
    }
    .fiber-connected.show { display: flex; }
    .fiber-open {
      border: none;
      background: transparent;
      color: var(--dd-cyan);
      cursor: pointer;
      font-size: 14px;
      line-height: 1;
      padding: 2px 4px;
      flex-shrink: 0;
    }
    .fiber-open:hover { opacity: 0.85; }
    .fiber-error {
      display: none;
      margin-top: 8px;
      padding: 8px 10px;
      border-radius: 6px;
      background: rgba(224, 107, 107, 0.14);
      color: #e06b6b;
      font-size: 12px;
      word-break: break-word;
    }
    .fiber-error.show { display: block; }
  </style>
</head>
<body>
  <div class="status">
    <span class="dot" id="dot"></span>
    <span id="statusText">Disconnected</span>
  </div>
  <div id="me" class="me"></div>
  <div id="err" class="err"></div>
  <div class="card balance-card" id="balanceBlock">
    <div class="balance" id="channelBalance">—</div>
    <div class="bal-sub" id="channelBalanceSub">Channel balance</div>
  </div>
  <div class="card" id="gamesCard">
    <h2 style="margin-top:0">Play</h2>
    <div class="games">
      <label class="choice"><input type="checkbox" data-game="chess" checked /> Chess</label>
      <label class="choice"><input type="checkbox" data-game="flappy" checked /> Flappy</label>
      <label class="choice"><input type="checkbox" data-game="sudoku" /> Sudoku</label>
      <label class="choice"><input type="checkbox" data-game="maths" /> Maths</label>
      <label class="choice"><input type="checkbox" data-game="mate" /> Mate in 1</label>
      <label class="choice wide"><input type="checkbox" id="multiplayer" checked /> Multiplayer</label>
    </div>
    <p class="empty">Fiber testnet · CKB</p>
    <div id="depositIntro">
      <ol class="flow">
        <li><span>1</span> Fund a Fiber channel on your node. A match locks the same CKB stake in a hold invoice on each side.</li>
      </ol>
      <p class="empty">The winner's invoice settles. A draw cancels both, and both stakes return.</p>
    </div>
    <button class="next" id="metamaskDeposit" style="margin-top:8px" title="Open DualDive battle terminal at 127.0.0.1:4180">Connect to relay</button>
    <div class="fiber-connected" id="fiberConnected">
      <span id="fiberConnectedText">ChannelReady · Fiber connected</span>
      <button type="button" class="fiber-open" id="fiberOpenDemo" title="Open DualDive battle terminal">↗</button>
    </div>
    <div class="fiber-error" id="fiberError"></div>
    <div class="fiber-status" id="fiberStatus" aria-live="polite">
      <div class="fiber-row"><span class="fiber-label">Channel</span><span class="fiber-value fiber-chip" id="fiberState">loading…</span></div>
      <div class="fiber-row"><span class="fiber-label">Channel id</span><span class="fiber-value" id="fiberChannelId" title="">—</span></div>
      <div class="fiber-row"><span class="fiber-label">Fiber pubkey</span><span class="fiber-value" id="fiberPubkey" title="">—</span></div>
    </div>
  </div>
  <div id="app" style="display:none">
  <div class="stack">
    <button class="next" id="playFlappy">Play flappy</button>
    <button class="next" id="next">Play</button>
    <button class="next" id="rematch" style="display:none">Rematch</button>
  </div>

  <div class="actions">
    <button class="secondary" id="join">DualDive</button>
    <button class="secondary" id="refresh">Refresh</button>
    <button class="secondary" id="openBoard">Open board</button>
  </div>

  <h2>Lobby</h2>
  <div id="peers"></div>

  <div id="challengeBlock" style="display:none">
    <h2>Challenges</h2>
    <div id="challenges"></div>
  </div>

  <div id="pingBlock" style="display:none">
    <h2>Pings</h2>
    <div id="pings"></div>
  </div>

  <details>
    <summary>Room</summary>
    <div id="room" class="card" style="display:none"></div>
    <input id="roomCode" placeholder="Room code (e.g. AB12)" />
    <div class="actions">
      <button id="createRoom">Create room</button>
      <button class="secondary" id="joinRoom">Join</button>
      <button class="secondary" id="leaveRoom">Leave</button>
    </div>
  </details>
  </div>

  <h2>Ledger</h2>
  <div class="feed" id="ledgerFeed"></div>

  <script>
    const vscode = acquireVsCodeApi();
    const $ = (id) => document.getElementById(id);

    $('join').onclick = () => vscode.postMessage({ type: 'join' });
    $('refresh').onclick = () => vscode.postMessage({ type: 'refresh' });
    $('openBoard').onclick = () => vscode.postMessage({ type: 'openBoard' });
    $('playFlappy').onclick = () => vscode.postMessage({ type: 'playFlappy' });
    $('createRoom').onclick = () => vscode.postMessage({ type: 'createRoom' });
    $('joinRoom').onclick = () => vscode.postMessage({ type: 'joinRoom', code: $('roomCode').value });
    $('leaveRoom').onclick = () => vscode.postMessage({ type: 'leaveRoom' });
    $('next').onclick = () => vscode.postMessage({ type: 'next' });
    $('rematch').onclick = () => {
      const game = rematchOffer && rematchOffer.game ? rematchOffer.game : lastGame;
      vscode.postMessage({ type: 'rematch', game });
    };
    $('metamaskDeposit').onclick = () => {
      vscode.postMessage({ type: 'openBattleTerminal' });
      vscode.postMessage({ type: 'refreshFiber' });
    };
    $('fiberOpenDemo').onclick = () => vscode.postMessage({ type: 'openBattleTerminal' });

    function shortHex(value) {
      if (!value || value.length < 14) return value || '—';
      return value.slice(0, 10) + '…' + value.slice(-6);
    }
    /** Player channel balance: prefer outboundCkb; else convert outboundShannons → CKB. */
    function formatChannelCkb(st) {
      if (st.outboundCkb) return st.outboundCkb;
      const raw = st.outboundShannons;
      if (raw == null || raw === '') return null;
      try {
        const shannons = BigInt(String(raw));
        const whole = shannons / 100000000n;
        const frac = (shannons % 100000000n).toString().padStart(8, '0').replace(/0+$/, '');
        return frac ? whole + '.' + frac + ' CKB' : whole + ' CKB';
      } catch (_) {
        return null;
      }
    }
    function applyFiber(status) {
      const st = status || {};
      const connected = !!st.connected && st.state === 'ChannelReady';
      fiberConnected = connected;
      const channelCkb = formatChannelCkb(st);
      $('channelBalance').textContent = channelCkb || '—';
      $('channelBalanceSub').textContent = channelCkb
        ? 'Channel balance · outbound'
        : 'Channel balance';
      $('fiberState').textContent = st.state || '—';
      $('fiberChannelId').textContent = st.channelId ? shortHex(st.channelId) : '—';
      $('fiberChannelId').title = st.channelId || '';
      $('fiberPubkey').textContent = st.pubkey ? shortHex(st.pubkey) : '—';
      $('fiberPubkey').title = st.pubkey || '';
      $('fiberStatus').classList.toggle('ok', connected);
      $('fiberConnected').classList.toggle('show', connected);
      if (connected) {
        $('fiberConnectedText').textContent = 'ChannelReady · Fiber connected';
        $('metamaskDeposit').style.display = 'none';
        $('depositIntro').style.display = 'none';
      } else {
        $('metamaskDeposit').style.display = '';
        if (!prefs.onboarded) $('depositIntro').style.display = '';
      }
      const err = $('fiberError');
      if (st.error) {
        err.textContent = st.error;
        err.classList.add('show');
      } else {
        err.textContent = '';
        err.classList.remove('show');
      }
    }
    function depositWithMetaMask() {
      const games = Array.from(document.querySelectorAll('[data-game]:checked')).map((el) => el.getAttribute('data-game'));
      vscode.postMessage({
        type: 'metamaskDeposit',
        games,
        multiplayer: $('multiplayer').checked,
        chainId: 97,
      });
    }
    $('multiplayer').onchange = () => {
      if ($('multiplayer').checked) document.querySelector('[data-game="chess"]').checked = true;
    };
    const escrow = {
      97: { deposit: '$0.10', stake: '$0.001', name: 'BNB testnet' },
      56: { deposit: '$10.00', stake: '$0.05', name: 'BNB Chain' }
    };
    function termsFor(chainId) {
      return escrow[chainId] || escrow[97];
    }

    let prefs = { onboarded: false, games: ['chess'], multiplayer: true };
    let fiberConnected = false;
    let rematchOffer = null;
    let lastGame = 'chess';
    function chessMulti() {
      return prefs.multiplayer && prefs.games.indexOf('chess') !== -1;
    }
    let verified = null;
    let latestDeposit = null;
    let promptRows = [];
    let settlementRows = [];
    let matchSettlement = null;
    let chainSettlements = [];
    /** Fiber keysend settlement lines from the relay (newest first in store). */
    let fiberSettlements = [];
    let gameLive = false;
    function payoutHref(hash) {
      return typeof hash === 'string' && /^0x[a-fA-F0-9]{64}$/.test(hash)
        ? 'https://testnet.bscscan.com/tx/' + hash
        : '';
    }
    function promptCostText() {
      const rows = promptRows.slice().sort((a, b) => (b.at || 0) - (a.at || 0));
      for (const row of rows) {
        const cost = String(row.amount || '');
        if (!cost || cost === '…') continue;
        return cost.replace(/^[+-]/, '');
      }
      return '';
    }
    function promptPrize(sign) {
      const cost = promptCostText();
      return cost ? sign + cost : '';
    }
    function settleTitle(line, fallback) {
      const text = String(line || fallback || '');
      if (/^draw\b/i.test(text)) return 'Draw';
      if (/^won\b/i.test(text) || /\byou won\b/i.test(text)) return 'Won';
      if (/^lost\b/i.test(text) || /\byou lost\b/i.test(text)) return 'Lost';
      return fallback || 'Settlement';
    }
    function resultRow(match, me) {
      const href = payoutHref(match && match.payoutTx);
      if (!href || !match || match.status !== 'finished' || !match.result) return null;
      const draw = match.result.kind === 'draw';
      const won = match.result.kind === 'win' && me && match.result.winner === me.id;
      const title = draw ? 'Draw' : won ? 'Won' : 'Lost';
      const sign = draw ? '' : won ? '+' : '-';
      // Prize tracks the prompt cost, not the fixed $0.001 escrow stake.
      const amount = promptPrize(sign);
      return { title: title, meta: 'prompt cost · BNB testnet', amount: amount, href: href, at: Date.now() };
    }
    function isSettlementHref(href) {
      return href.indexOf('https://testnet.bscscan.com/') === 0 || href.indexOf('https://bscscan.com/') === 0;
    }
    function takeSettlements(bank) {
      const list = [];
      const seen = {};
      const add = (row) => {
        const href = row && typeof row.href === 'string' ? row.href : '';
        if (!href || seen[href] || !isSettlementHref(href)) return;
        seen[href] = true;
        const title = settleTitle(row.line, 'Settlement');
        const sign = title === 'Won' ? '+' : title === 'Lost' ? '-' : '';
        list.push({
          title: title,
          meta: 'prompt cost · BNB testnet',
          amount: promptPrize(sign),
          href: href,
          at: row.at || 0,
        });
      };
      const ledger = bank && bank.ledger;
      if (ledger) for (const row of ledger) add(row);
      add(bank && bank.transfer);
      settlementRows = list;
    }
    const MATCH_STAKE = 1000000000000000n;

    function fiberFeedRow(event) {
      const short = String(event.matchId || '').replace(/^(match_|flap_)/, '').slice(0, 8);
      const ok = event.status === 'ok';
      const amt = event.amountCkb || '';
      let title = event.line || '';
      if (ok) {
        if (event.you === 'won') title = amt ? ('Reward received: ' + amt) : 'Reward received';
        else if (event.you === 'lost') title = amt ? ('Stake paid to winner: ' + amt) : 'Stake paid to winner';
        else if (event.you === 'draw') title = amt ? ('Stake refunded: ' + amt) : 'Stake refunded';
        else if (!title) title = amt ? ('Stake received: ' + amt) : 'Stake received';
      } else if (!title) {
        title = 'Settlement failed: ' + short;
      }
      const hash = event.paymentHash ? String(event.paymentHash).slice(0, 10) + '…' : '';
      const matchBit = short ? ('match ' + short) : 'Fiber';
      return {
        title: title,
        meta: ok
          ? (matchBit + (hash ? ' · ' + hash : ''))
          : ('Fiber · failed' + (hash ? ' · ' + hash : '')),
        amount: ok ? amt : '',
        at: event.at || 0,
        href: '',
        kind: 'fiber',
      };
    }

    function paintLedger() {
      const box = $('ledgerFeed');
      box.textContent = '';
      const results = [];
      const seen = {};
      const pushResult = (row) => {
        if (!row || !row.href || seen[row.href]) return;
        seen[row.href] = true;
        results.push(row);
      };
      pushResult(matchSettlement);
      for (const row of chainSettlements) pushResult(row);
      for (const row of settlementRows) pushResult(row);
      const groups = promptRows.map((prompt) => ({ prompt: prompt, results: [] }));
      const byTime = groups.slice().sort((a, b) => (a.prompt.at || 0) - (b.prompt.at || 0));
      let newestAt = 0;
      for (const row of promptRows) {
        if (row && (row.at || 0) >= newestAt) newestAt = row.at || 0;
      }
      const ordered = results.slice().sort((a, b) => (a.at || 0) - (b.at || 0));
      for (const result of ordered) {
        let host = null;
        for (const group of byTime) {
          if (!group.prompt || group.prompt.amount === '…') continue;
          // The prompt that started the live game has a cost once the turn stops.
          // Keep that game's result off the row until the board itself is finished.
          if (gameLive && newestAt && (group.prompt.at || 0) === newestAt) continue;
          if (result.at && (group.prompt.at || 0) <= result.at) host = group;
        }
        if (host) host.results.push(result);
        else if (!(gameLive && newestAt && result.at && result.at >= newestAt)) {
          groups.push({ prompt: null, results: [result] });
        }
      }

      const feed = [];
      for (const event of fiberSettlements) feed.push(fiberFeedRow(event));
      if (latestDeposit) {
        feed.push(Object.assign({}, latestDeposit, { at: latestDeposit.at || 0, kind: 'deposit' }));
      }
      const withPromptPrize = (prompt, result) => {
        const raw = prompt && prompt.amount && prompt.amount !== '…' ? String(prompt.amount) : promptCostText();
        const cost = raw ? raw.replace(/^[+-]/, '') : '';
        const title = settleTitle(result.title, result.title || 'Settlement');
        if (!cost) {
          return Object.assign({}, result, {
            title: title,
            amount: '',
            meta: 'prompt cost · BNB testnet',
          });
        }
        let amount = cost;
        if (title === 'Won') amount = '+' + cost;
        else if (title === 'Lost') amount = '-' + cost;
        return Object.assign({}, result, {
          title: title,
          amount: amount,
          meta: 'prompt cost · BNB testnet',
        });
      };
      for (const group of groups) {
        if (group.prompt) {
          const ranked = group.results.slice().sort((a, b) => (b.at || 0) - (a.at || 0));
          const links = ranked[0] ? [withPromptPrize(group.prompt, ranked[0])] : [];
          feed.push(Object.assign({}, group.prompt, {
            at: group.prompt.at || 0,
            kind: 'prompt',
            links: links,
          }));
        } else if (group.results.length) {
          const row = withPromptPrize(null, group.results[0]);
          feed.push(Object.assign({}, row, { at: row.at || 0, kind: 'result' }));
        }
      }

      // Newest first — Fiber settlements, prompts, stakes, deposits.
      feed.sort((a, b) => (b.at || 0) - (a.at || 0));

      if (!feed.length) {
        const empty = document.createElement('div');
        empty.className = 'empty';
        empty.textContent = 'Deposit and prompt costs show here.';
        box.appendChild(empty);
        return;
      }
      const open = (event, href) => {
        event.preventDefault();
        vscode.postMessage({ type: 'openLink', href: href });
      };
      const draw = (row, links) => {
        const el = document.createElement(row.href && !(links && links.length) ? 'a' : 'div');
        el.className = 'feed-row';
        if (el.tagName === 'A') {
          el.href = row.href;
          el.addEventListener('click', (event) => open(event, row.href));
        }
        const main = document.createElement('div');
        const title = document.createElement('div');
        title.className = 'feed-title';
        title.textContent = row.title || '';
        const meta = document.createElement('div');
        meta.className = 'feed-meta';
        meta.textContent = row.meta || '';
        if (links && links.length) {
          if (row.meta) meta.append(document.createTextNode(' · '));
          links.forEach((link, index) => {
            if (index) meta.append(document.createTextNode(' · '));
            const a = document.createElement('a');
            a.href = link.href;
            a.textContent = link.amount
              ? (link.title || 'Bet') + ' ' + link.amount
              : (link.title || 'Bet');
            a.addEventListener('click', (event) => open(event, link.href));
            meta.append(a);
          });
        }
        main.append(title, meta);
        const amount = document.createElement('div');
        amount.className = 'feed-amt';
        amount.textContent = row.amount || '';
        el.append(main, amount);
        box.appendChild(el);
      };
      for (const row of feed) {
        draw(row, row.links || null);
      }
    }

    function applyEscrow(msg) {
      verified = msg;
      latestDeposit = msg.deposit || null;
      if (Array.isArray(msg.settlements) && msg.settlements.length) chainSettlements = msg.settlements;
      const funded = BigInt(msg.balance || '0') >= MATCH_STAKE;
      $('playFlappy').disabled = !funded;
      $('next').disabled = !funded;
      paintLedger();
    }

    function applyBank(bank) {
      const view = bank || {};
      takeSettlements(view);
      paintLedger();
      const funded = verified ? BigInt(verified.balance || '0') >= MATCH_STAKE : !!view.canPlay;
      $('playFlappy').disabled = !funded;
      $('next').disabled = !funded;
    }

    function applyPrefs(next) {
      prefs = next;
      document.querySelectorAll('[data-game]').forEach((el) => {
        el.checked = prefs.games.indexOf(el.getAttribute('data-game')) !== -1;
      });
      $('multiplayer').checked = !!prefs.multiplayer;
      if (prefs.chainId && $('chain')) $('chain').value = String(prefs.chainId);
      $('app').style.display = prefs.onboarded ? '' : 'none';
      $('depositIntro').style.display = prefs.onboarded || fiberConnected ? 'none' : '';
      if (fiberConnected) $('metamaskDeposit').style.display = 'none';
      if (prefs.wallet && prefs.wallet.length > 12) {
        $('me').textContent = prefs.wallet.slice(0, 6) + '…' + prefs.wallet.slice(-4);
      }
    }

    window.addEventListener('message', (event) => {
      const msg = event.data;
      if (msg.type === 'prefs') {
        applyPrefs(msg.prefs);
        return;
      }
      if (msg.type === 'escrow') {
        applyEscrow(msg);
        return;
      }
      if (msg.type === 'credits') return;
      if (msg.type === 'prompts') {
        promptRows = Array.isArray(msg.rows) ? msg.rows : [];
        paintLedger();
        return;
      }
      if (msg.type === 'bank') {
        applyBank(msg.bank);
        return;
      }
      if (msg.type === 'settlement') {
        const event = msg.settlement;
        if (event && event.matchId) {
          fiberSettlements = [event, ...fiberSettlements.filter((row) => row.matchId !== event.matchId)];
          paintLedger();
        }
        return;
      }
      if (msg.type === 'settlements') {
        fiberSettlements = Array.isArray(msg.settlements) ? msg.settlements.slice() : [];
        paintLedger();
        return;
      }
      if (msg.type === 'fiberStatus') {
        applyFiber(msg.status);
        return;
      }
      if (msg.type !== 'state') return;
      const s = msg.state;
      $('dot').className = 'dot' + (s.connected ? ' on' : '');
      gameLive = !!((s.match && s.match.status === 'active') || (s.flappy && s.flappy.status === 'playing'));
      matchSettlement = gameLive ? null : resultRow(s.match, s.me);
      paintLedger();
      const online = s.peers.length + (s.me ? 1 : 0);
      $('statusText').textContent = !s.connected
        ? 'Disconnected'
        : s.drawing
          ? 'Drawing'
          : s.seeking
            ? 'Waiting'
            : ('Connected · ' + online + ' online');
      const chessOver = s.match && s.match.status === 'finished' && !s.seeking && !s.drawing;
      const flapOver = s.flappy && s.flappy.status === 'done' && !s.flappy.seeking;
      rematchOffer = s.rematch || null;
      lastGame = s.lastGame || (flapOver && !chessOver ? 'flappy' : 'chess');
      const showRematch = chessOver || flapOver;
      $('rematch').style.display = showRematch ? '' : 'none';
      $('rematch').textContent = s.rematch && s.rematch.waiting
        ? 'Waiting for rematch…'
        : (s.rematch ? 'Accept rematch' : 'Rematch');
      $('next').textContent = !chessMulti()
        ? 'Play'
        : s.drawing
          ? 'Drawing…'
          : s.seeking
            ? 'Waiting…'
            : 'Next';
      $('me').textContent = prefs.wallet
        ? prefs.wallet.slice(0, 6) + '…' + prefs.wallet.slice(-4)
        : (s.me ? s.me.displayName : '');
      const errText = s.error || '';
      $('err').textContent = /USDC|treasury|0xE2ca5C8ed8589Dc61abE1B2c2Dae309d2f86410c/i.test(errText) ? '' : errText;

      if (s.room) {
        $('room').style.display = '';
        $('room').className = 'card';
        $('room').innerHTML = '<div class="row"><strong class="mono">' + s.room.code + '</strong><span class="badge">' +
          s.room.members.length + '</span></div>';
      } else {
        $('room').style.display = 'none';
        $('room').textContent = '';
      }

      const peers = $('peers');
      peers.innerHTML = '';
      for (const p of s.peers) {
        const el = document.createElement('div');
        el.className = 'card';
        el.innerHTML = '<div class="row"><div><strong>' + (p.displayName || 'Player') +
          '</strong></div><span class="badge">' +
          (p.waiting ? 'waiting' : p.host) +
          (p.roomCode ? ' · ' + p.roomCode : '') + '</span></div>';
        const actions = document.createElement('div');
        actions.className = 'actions';
        const pingBtn = document.createElement('button');
        pingBtn.className = 'secondary';
        pingBtn.textContent = 'Ping';
        pingBtn.onclick = () => vscode.postMessage({ type: 'ping', to: p.id, text: 'hello' });
        const chalBtn = document.createElement('button');
        chalBtn.textContent = 'Challenge';
        chalBtn.onclick = () => vscode.postMessage({ type: 'challenge', to: p.id });
        actions.append(pingBtn, chalBtn);
        el.append(actions);
        peers.append(el);
      }

      const ch = $('challenges');
      ch.innerHTML = '';
      $('challengeBlock').style.display = s.challenges.length ? '' : 'none';
      for (const c of s.challenges) {
        const el = document.createElement('div');
        el.className = 'card';
        el.innerHTML = '<div><strong>' + c.fromName + '</strong> challenged you</div>';
        const actions = document.createElement('div');
        actions.className = 'actions';
        const yes = document.createElement('button');
        yes.textContent = 'Accept';
        yes.onclick = () => {
          vscode.postMessage({ type: 'respond', challengeId: c.id, accept: true });
          vscode.postMessage({ type: 'openBoard' });
        };
        const no = document.createElement('button');
        no.className = 'secondary';
        no.textContent = 'Decline';
        no.onclick = () => vscode.postMessage({ type: 'respond', challengeId: c.id, accept: false });
        actions.append(yes, no);
        el.append(actions);
        ch.append(el);
      }

      const pings = $('pings');
      pings.innerHTML = '';
      const recent = (s.pings || []).slice().reverse().slice(0, 5);
      $('pingBlock').style.display = recent.length ? '' : 'none';
      for (const p of recent) {
        const el = document.createElement('div');
        el.className = 'card';
        el.textContent = p.fromName + ': ' + p.text;
        pings.append(el);
      }
    });
    paintLedger();
    vscode.postMessage({ type: 'ready' });
  </script>
</body>
</html>`;
  }
}
