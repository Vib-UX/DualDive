/**
 * TODO(ckb): Account system for Fiber P2P.
 * A player is a CKB address (ckt on testnet, ckb on mainnet) backed by cells.
 * A match balance is a Fiber channel, not an EVM token balance.
 * The Fiber Network Node JSON-RPC is http://127.0.0.1:8227.
 * Each player pays a hold invoice into the relay fnn. The relay pays the winner back.
 */

export const FIBER_RPC = "http://127.0.0.1:8227";

export function paymentNotReady(): string {
  return "Fiber payment is not wired yet. Play is open. Set FIBER_NODE_RELAY_URL to the relay fnn.";
}

export function paymentReady(): string {
  return "Each player pays the stake into the relay. The relay pays the winner back. A draw refunds both.";
}
