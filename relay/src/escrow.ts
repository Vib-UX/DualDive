/**
 * A match stake is two hold invoices on the relay fnn, one paid by each player.
 * escrowConfigured is true when FIBER_NODE_RELAY_URL is set. The client itself
 * lives in fiber.ts. Do not call viem, BSC, or an EVM escrow from here.
 */

import { fiberConfigured } from "./fiber.js";

export function escrowConfigured(): boolean {
  return fiberConfigured();
}

export function createEscrowClient(): null {
  return null;
}
