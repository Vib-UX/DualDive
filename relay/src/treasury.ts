/**
 * The relay pays the winner from its own channel after the hold invoices
 * settle. These helpers stay for callers that still ask for a one-shot
 * transfer: that transfer is the match, not an EVM send from a settler key.
 */

import { fiberConfigured } from "./fiber.js";

export function treasuryConfigured(): boolean {
  return fiberConfigured();
}

export async function sendStake(): Promise<never> {
  throw new Error("Send the stake over a Fiber channel by opening the match hold invoice.");
}

export async function payReward(): Promise<never> {
  throw new Error("Pay the winner from the relay channel after the hold invoice settles.");
}
