import assert from "node:assert/strict";
import test from "node:test";
import { payReward, sendStake, treasuryConfigured } from "./treasury.js";

test("treasury payouts are not wired", async () => {
  assert.equal(treasuryConfigured(), false);
  await assert.rejects(sendStake(), /Fiber channel/);
  await assert.rejects(payReward(), /relay channel/);
});
