/**
 * A match stake is two settled TLC payments into the relay fnn, one from each
 * player channel. escrowConfigured is true when FIBER_NODE_RELAY_URL is set.
 * The client itself lives in fiber.ts.
 */

import { fiberConfigured } from "./fiber.js";

export function escrowConfigured(): boolean {
  return fiberConfigured();
}

export function createEscrowClient(): null {
  return null;
}
