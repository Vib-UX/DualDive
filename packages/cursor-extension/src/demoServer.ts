import { spawn, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import { createConnection } from "node:net";
import { join } from "node:path";
import * as vscode from "vscode";

const DEMO_HOST = "127.0.0.1";
const DEMO_PORT = 4180;
const DEFAULT_DEMO_DIR = "/Users/btc/dualdive/demo/fiber-wallet";

let demoChild: ChildProcess | undefined;
let spawnedByUs = false;

function resolveDemoDir(): string | undefined {
  if (existsSync(join(DEFAULT_DEMO_DIR, "package.json"))) {
    return DEFAULT_DEMO_DIR;
  }
  for (const folder of vscode.workspace.workspaceFolders ?? []) {
    const candidate = join(folder.uri.fsPath, "demo", "fiber-wallet");
    if (existsSync(join(candidate, "package.json"))) return candidate;
  }
  return undefined;
}

function portOpen(timeoutMs = 400): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = createConnection({ host: DEMO_HOST, port: DEMO_PORT });
    const finish = (ok: boolean) => {
      socket.removeAllListeners();
      socket.destroy();
      resolve(ok);
    };
    socket.setTimeout(timeoutMs);
    socket.once("connect", () => finish(true));
    socket.once("timeout", () => finish(false));
    socket.once("error", () => finish(false));
  });
}

async function waitForPort(timeoutMs = 45_000): Promise<boolean> {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (await portOpen()) return true;
    await new Promise((r) => setTimeout(r, 250));
  }
  return false;
}

/** Start the DualDive Vite demo on :4180 if nothing is listening yet. */
export async function ensureDemoServer(): Promise<void> {
  if (await portOpen()) return;

  const demoDir = resolveDemoDir();
  if (!demoDir) {
    vscode.window.showWarningMessage(
      "DualDive: demo app not found at demo/fiber-wallet.",
    );
    return;
  }

  const usePnpm = existsSync(join(demoDir, "pnpm-lock.yaml"));
  const cmd = usePnpm ? "pnpm" : "npm";

  try {
    demoChild = spawn(cmd, ["run", "dev"], {
      cwd: demoDir,
      detached: true,
      stdio: "ignore",
      env: process.env,
      shell: process.platform === "win32",
    });
  } catch (err) {
    vscode.window.showWarningMessage(
      `DualDive: could not start demo server (${err instanceof Error ? err.message : String(err)}).`,
    );
    return;
  }

  spawnedByUs = true;
  demoChild.on("exit", () => {
    spawnedByUs = false;
    demoChild = undefined;
  });
  demoChild.on("error", () => {
    spawnedByUs = false;
    demoChild = undefined;
  });

  const ready = await waitForPort();
  if (!ready) {
    vscode.window.showWarningMessage(
      "DualDive: demo server did not become ready on http://127.0.0.1:4180.",
    );
  }
}

/** Kill only the Vite process this extension spawned (leave pre-existing servers alone). */
export function stopDemoServer(): void {
  if (!spawnedByUs || !demoChild?.pid) {
    demoChild = undefined;
    spawnedByUs = false;
    return;
  }
  const pid = demoChild.pid;
  try {
    process.kill(-pid, "SIGTERM");
  } catch {
    try {
      demoChild.kill("SIGTERM");
    } catch {
      /* already gone */
    }
  }
  demoChild = undefined;
  spawnedByUs = false;
}
