/**
 * TODO(ckb): Replace the old BNB chain list.
 * Testnet addresses use the ckt prefix. Mainnet addresses use ckb.
 * Capacity is stored in cells. There is no chain id 56 or 97 and no BSC RPC.
 */

export function ckbRpc(): string {
  return process.env.CKB_RPC_URL?.trim() || "https://testnet.ckb.dev";
}
