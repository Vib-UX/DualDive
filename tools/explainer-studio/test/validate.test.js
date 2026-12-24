"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const path = require("path");
const { validateStoryboard, validateScene } = require("../lib/validate");
const { loadStoryboard, findScene, sceneAtTime } = require("../lib/load-spec");
const { sceneCacheKey, engineFingerprint } = require("../lib/hash");

const ROOT = path.resolve(__dirname, "..");

describe("storyboard validator", () => {
  it("accepts the DualDive example", () => {
    const board = loadStoryboard(path.join(ROOT, "examples/dualdive-30s.json"));
    assert.equal(board.scenes.length, 4);
    assert.equal(board.duration, 30);
    assert.equal(board.fps, 30);
  });

  it("accepts the modular SGLang example", () => {
    const board = loadStoryboard(path.join(ROOT, "examples/sglang-explainer.json"));
    assert.equal(board.scenes.length, 16);
    assert.ok(board.duration >= 12 * 60 && board.duration <= 13 * 60 + 5);
    assert.equal(board.scenes[0].id, "title");
    assert.equal(board.scenes[15].id, "endcard");
  });

  it("fails fast on a missing title", () => {
    const errors = validateStoryboard({ scenes: [{ id: "a", duration: 1, elements: [] }] });
    assert.ok(errors.some((e) => e.includes("title")));
  });

  it("fails on unknown element types and dangling animation targets", () => {
    const errors = validateScene({
      id: "bad",
      duration: 2,
      elements: [{ type: "spaceship", id: "x" }],
      animations: [{ type: "draw", target: "missing", at: 0 }],
    }, 0);
    assert.ok(errors.some((e) => e.includes("unknown element type")));
    assert.ok(errors.some((e) => e.includes("does not exist")));
  });

  it("resolves scene ids, indexes, and global timestamps", () => {
    const board = loadStoryboard(path.join(ROOT, "examples/dualdive-30s.json"));
    assert.equal(findScene(board, "channels").id, "channels");
    assert.equal(findScene(board, "2").id, "stakes");
    assert.equal(sceneAtTime(board, 8).id, "channels");
    assert.equal(sceneAtTime(board, 29.5).id, "payout");
  });

  it("changes the cache key when a scene edit lands", () => {
    const board = loadStoryboard(path.join(ROOT, "examples/dualdive-30s.json"));
    const engine = engineFingerprint(ROOT);
    const a = sceneCacheKey(board.scenes[0], board, engine);
    const edited = { ...board.scenes[0], duration: 7.5 };
    const b = sceneCacheKey(edited, board, engine);
    assert.notEqual(a, b);
  });
});
