/**
 * TODO(ckb): The deposit page used to open MetaMask on BNB testnet.
 * The next page will fund a CKB address and open a Fiber channel.
 * Channel balance replaces the escrow balance. Do not start a browser signer yet.
 */

export interface DepositProof {
  address: string;
  txHash: string;
}

export function depositPage(_chainId?: number): null {
  return null;
}

export function openInBrowser(_url: string): void {}

export function startDepositPage(_page?: unknown, _returnTo?: unknown, _onProof?: unknown): Promise<string> {
  return Promise.reject(new Error("TODO(ckb): deposit into a CKB cell, then open a Fiber channel."));
}
