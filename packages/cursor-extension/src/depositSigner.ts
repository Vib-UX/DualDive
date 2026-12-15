/**
 * TODO(ckb): The extension used to read a BNB ShareEscrow balance and open MetaMask.
 * A player will be a CKB address. The playable balance will be the Fiber channel.
 * These calls stay so the sidebar still loads. They do not talk to BNB.
 */

export interface DepositProof {
  address: string;
  txHash: string;
}

export interface DepositTx {
  txHash: string;
  amount: bigint;
  at: number;
}

export interface SettlementTx {
  txHash: string;
  result: "won" | "lost" | "draw";
  at: number;
}

export function depositPage(_chainId?: number): null {
  return null;
}

export function formatUsdt(_units: bigint): string {
  return "$0.00";
}

export async function readEscrowBalance(_account?: string, _chainId?: number): Promise<bigint> {
  return 0n;
}

export async function readSettlements(_account?: string, _chainId?: number): Promise<SettlementTx[]> {
  return [];
}

export async function readLatestDeposit(_account?: string, _chainId?: number): Promise<DepositTx | null> {
  return null;
}

export function startDepositPage(_page?: unknown, _onProof?: unknown): Promise<string> {
  return Promise.reject(new Error("TODO(ckb): deposit into a CKB cell, then open a Fiber channel."));
}
