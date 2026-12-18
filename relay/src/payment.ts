/**
 * Fiber channel stake. A player is a CKB address backed by cells.
 * A match balance moves on the Fiber channel with the relay fnn (JSON-RPC
 * http://127.0.0.1:8227). Each player pays a normal invoice into the relay;
 * the TLC settles into relay balance. The relay pays the winner back.
 */

export const FIBER_RPC = "http://127.0.0.1:8227";

export function paymentNotReady(): string {
  return "Fiber payment is not wired yet. Play is open. Set FIBER_NODE_RELAY_URL to the relay fnn.";
}

export function paymentReady(): string {
  return "Each player pays the stake into the relay over their channel. The relay pays the winner back. A draw refunds both.";
}
