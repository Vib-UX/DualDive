import { mkdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import * as vscode from "vscode";

export const GAME_IDS = ["chess", "flappy", "sudoku", "maths", "mate"] as const;
export type GameId = (typeof GAME_IDS)[number];

export const EVM_CHAINS = [
  { id: 97, name: "BNB testnet" },
  { id: 56, name: "BNB Chain" },
] as const;

export type EvmChainId = (typeof EVM_CHAINS)[number]["id"];

export interface DualdivePrefs {
  onboarded: boolean;
  games: GameId[];
  multiplayer: boolean;
  wallet: string;
  chainId: EvmChainId;
}

export function isEvmAddress(value: string): boolean {
  return /^0x[a-fA-F0-9]{40}$/.test(value);
}

export function chainName(id: number): string {
  return EVM_CHAINS.find((chain) => chain.id === id)?.name ?? "BNB";
}

/** DualDiveEscrow on BNB testnet. Mainnet is filled in when that contract is deployed. */
export const ESCROW_TESTNET = "0x2c77532f9b5E32D0E5f5BF2AF3B1B0b3484F3E54";
export const USDT_TESTNET = "0x27Ae80b8eE17ffbCFCf38469A018A942BC8f8Ba9";
/** ShareEscrow and the minted testnet piles it can lock. */
export const SHARE_ESCROW_TESTNET = "0xda4c60592E42DCC2AED553c38D1F8B517d89e3c7";
export const NVDAB_TESTNET = "0x876904e7b854f17A5582524aa5028124240f0e8E";
export const XAUT_TESTNET = "0x73888097E35C7105aE80022ae2A8beaAc1435E73";
export const USDT_BNB = "0x55d398326f99059fF775485246999027B3197955";

export function escrowAddressFor(chainId: number): string {
  return chainId === 97 ? SHARE_ESCROW_TESTNET : "";
}

export function escrowTerms(chainId: number): { deposit: string; stake: string; name: string } {
  if (chainId === 56) return { deposit: "$10.00", stake: "$0.05", name: "BNB Chain" };
  return { deposit: "$0.10", stake: "$0.001", name: "BNB testnet" };
}

export function prefsFile(): string {
  return join(homedir(), ".dualdive", "prefs.json");
}

export class PrefsStore {
  private listeners = new Set<(prefs: DualdivePrefs) => void>();

  constructor(private readonly context: vscode.ExtensionContext) {
    this.mirror(this.get());
  }

  get(): DualdivePrefs {
    return normalize(this.context.globalState.get<Partial<DualdivePrefs>>("dualdive.prefs"));
  }

  async update(next: Partial<DualdivePrefs>): Promise<DualdivePrefs> {
    const prefs = normalize({ ...this.get(), ...next, onboarded: true });
    await this.context.globalState.update("dualdive.prefs", prefs);
    this.mirror(prefs);
    for (const fn of this.listeners) fn(prefs);
    return prefs;
  }

  private mirror(prefs: DualdivePrefs) {
    const dir = join(homedir(), ".dualdive");
    mkdirSync(dir, { recursive: true });
    writeFileSync(prefsFile(), JSON.stringify(prefs, null, 2));
  }

  onChange(fn: (prefs: DualdivePrefs) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
}

function normalize(raw: Partial<DualdivePrefs> | undefined): DualdivePrefs {
  const incoming = (raw?.games ?? ["chess"]) as readonly string[];
  const picked = incoming
    .map((game) => (game === "snakes" ? "flappy" : game))
    .filter((game): game is GameId => (GAME_IDS as readonly string[]).includes(game));
  const games = [...new Set(picked)];
  const multiplayer = raw?.multiplayer !== false;
  if (multiplayer && !games.includes("chess")) games.unshift("chess");
  if (games.length === 0) games.push("chess");
  const wallet = typeof raw?.wallet === "string" ? raw.wallet.trim() : "";
  const chainId = EVM_CHAINS.some((chain) => chain.id === raw?.chainId)
    ? (raw!.chainId as EvmChainId)
    : 97;
  const validWallet = isEvmAddress(wallet);
  return {
    // Fiber ChannelReady is enough to play; do not require an EVM wallet.
    onboarded: Boolean(raw?.onboarded),
    games,
    multiplayer,
    wallet: validWallet ? wallet : "",
    chainId,
  };
}
