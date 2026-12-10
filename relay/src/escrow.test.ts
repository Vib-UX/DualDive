import assert from "node:assert/strict";
import test from "node:test";
import { createEscrowClient, escrowConfigured } from "./escrow.js";

test("the escrow client is a CKB stub and is not configured", () => {
  assert.equal(escrowConfigured(), false);
  assert.equal(createEscrowClient(), null);
});
