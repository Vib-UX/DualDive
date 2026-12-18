/**
 * Prompt → battle match (extension host only).
 *
 * 1) Cursor beforeSubmitPrompt hook → prompt-ledger.json
 * 2) Verify ChannelReady via fiberStatus (fnn :8227) — this gates the lobby
 * 3) Mint a relay stake invoice; player's WASM node pays it (player → relay)
 * 4) Open battle terminal at 127.0.0.1:4180?autostake=1&invoice=…
 */

import { execFile } from "node:child_process";
import { promisify } from "node:util";
import * as vscode from "vscode";
import { ensureDemoServer } from "./demoServer";
import {
  createStakeInvoice,
  waitStakeInvoicePaid,
} from "./fiberRpc";
import {
  fetchFiberChannelStatus,
} from "./fiberStatus";

const execFileAsync = promisify(execFile);

export const DEMO_BATTLE_URL = "http://127.0.0.1:4180";

/** Best-effort: close Chrome tabs already on :4180 before opening a fresh lobby. */
async function closeExistingBattleChromeTabs(): Promise<void> {
  if (process.platform !== "darwin") return;
  try {
    await execFileAsync(
      "osascript",
      [
        "-e",
        'tell application "Google Chrome" to close (every tab of every window whose URL contains "127.0.0.1:4180" or URL contains "localhost:4180")',
      ],
      { timeout: 5_000 },
    );
  } catch {
    // Fall through — openExternal still opens the new tab.
  }
}

/** Open the battle terminal in the system browser (Chrome). Simple Browser breaks stake. */
export async function openBattleTerminalInIde(url = DEMO_BATTLE_URL): Promise<void> {
  await closeExistingBattleChromeTabs();
  await vscode.env.openExternal(vscode.Uri.parse(url));
}

let lastPromptMatchAt = 0;
const DEBOUNCE_MS = 2_500;

export type BattleMatchResult = {
  ok: boolean;
  /** Fiber ChannelReady — sufficient to enter the waiting-for-player lobby. */
  channelReady: boolean;
  reason?: string;
  stakeError?: string;
  channelId?: string | null;
  paymentHash?: string;
  paymentStatus?: string;
};

/**
 * Local-only stake for this machine's prompt: mint a relay invoice, open the
 * battle terminal on THIS host, wait for Paid. Never pushed to the opponent —
 * matchmaking pairs after both have queued via next/flappyJoin separately.
 */
async function stakePlayerToRelay(): Promise<{
  paymentHash: string;
  status: string;
  invoiceAddress: string;
}> {
  const invoice = await createStakeInvoice();
  // Invoice payments cannot use hop_hints (Fiber: "invoice does not support hop hints").
  const params = new URLSearchParams({
    autostake: "1",
    invoice: invoice.invoiceAddress,
  });
  const url = `${DEMO_BATTLE_URL}?${params.toString()}`;
  await ensureDemoServer();
  await openBattleTerminalInIde(url);

  const paid = await waitStakeInvoicePaid(invoice.paymentHash, 45_000);
  if (paid === "Paid") {
    return {
      paymentHash: invoice.paymentHash,
      status: "Success",
      invoiceAddress: invoice.invoiceAddress,
    };
  }
  // Invoice wiped after fnn restart (or already consumed). Do not keep reopening
  // the same autostake URL — treat as deferred rather than infinite retry.
  if (paid === "InvoiceGone") {
    throw new Error(
      "Stake invoice gone on the relay (node restart or already settled) — refresh the lobby and retry once",
    );
  }
  throw new Error(`Stake invoice ${paid} (player must pay the relay over the channel)`);
}

/**
 * Called when Cursor records a new user prompt on THIS machine only.
 * Opens local autostake + leaves ChannelReady gating to the caller, who then
 * joins the queue (next/flappyJoin). Does not notify the opponent to stake.
 */
export async function openBattleMatchOnPrompt(): Promise<BattleMatchResult> {
  const now = Date.now();
  if (now - lastPromptMatchAt < DEBOUNCE_MS) {
    return { ok: true, channelReady: true, reason: "debounced" };
  }
  lastPromptMatchAt = now;

  const status = await fetchFiberChannelStatus();
  const channelReady = !!status.connected && status.state === "ChannelReady";
  if (!channelReady) {
    const reason =
      status.error ||
      `Fiber channel is ${status.state || "not ready"} — fund a channel in the battle terminal first.`;
    vscode.window.setStatusBarMessage(`DualDive: ${reason}`, 6_000);
    return { ok: false, channelReady: false, reason, channelId: status.channelId };
  }

  let paymentHash: string | undefined;
  let paymentStatus: string | undefined;
  let stakeError: string | undefined;
  try {
    const paid = await stakePlayerToRelay();
    paymentHash = paid.paymentHash;
    paymentStatus = paid.status;
  } catch (err) {
    stakeError = err instanceof Error ? err.message : String(err);
    vscode.window.showWarningMessage(`DualDive: stake deferred — ${stakeError}`);
    vscode.window.setStatusBarMessage(`DualDive: stake failed · opening lobby anyway`, 5_000);
    // Ensure the lobby is open even if invoice create / pay failed before open.
    await ensureDemoServer();
    await openBattleTerminalInIde(DEMO_BATTLE_URL);
  }

  if (!stakeError) {
    vscode.window.setStatusBarMessage(
      `DualDive: match open · stake ${paymentStatus} · ${status.channelId?.slice(0, 10) ?? "ch"}…`,
      5_000,
    );
  }
  return {
    ok: true,
    channelReady: true,
    channelId: status.channelId,
    paymentHash,
    paymentStatus,
    stakeError,
  };
}
