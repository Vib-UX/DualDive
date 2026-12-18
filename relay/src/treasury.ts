/**
 * The relay pays the winner from its own channel after both stakes settle as
 * TLC into the relay balance. These helpers stay for callers that still ask
 * for a one-shot transfer: that transfer is the match payout, not an EVM send.
 */

import { fiberConfigured } from "./fiber.js";

export function treasuryConfigured(): boolean {
  return fiberConfigured();
}

export async function sendStake(): Promise<never> {
  throw new Error("Send the stake over a Fiber channel by paying the match invoice.");
}

export async function payReward(): Promise<never> {
  throw new Error("Pay the winner from the relay channel after both stakes settle.");
}
