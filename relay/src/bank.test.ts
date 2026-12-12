import assert from "node:assert/strict";
import test from "node:test";
import { PlayBank } from "./bank.js";

test("PlayBank does not track an EVM balance", () => {
  assert.equal(new PlayBank().balanceOf(), 0n);
  assert.equal(PlayBank.open().balanceOf(), 0n);
});
