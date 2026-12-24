"use strict";

const crypto = require("crypto");
const fs = require("fs");
const path = require("path");

function sha256(buf) {
  return crypto.createHash("sha256").update(buf).digest("hex");
}

function fileHash(file) {
  return sha256(fs.readFileSync(file));
}

function engineFingerprint(studioRoot) {
  const files = [
    "player/index.html",
    "player/engine.js",
    "player/highlight.js",
    "assets/rough.js",
    "assets/gsap.min.js",
    "assets/MotionPathPlugin.min.js",
    "assets/Virgil.woff2",
    "assets/Caveat.ttf",
    "assets/JetBrainsMono.ttf",
  ];
  const h = crypto.createHash("sha256");
  for (const rel of files) {
    h.update(rel);
    h.update(fs.readFileSync(path.join(studioRoot, rel)));
  }
  return h.digest("hex").slice(0, 16);
}

function sceneCacheKey(scene, board, engineHash) {
  const payload = {
    engineHash,
    fps: board.fps,
    width: board.width,
    height: board.height,
    theme: board.theme,
    scene: {
      id: scene.id,
      duration: scene.duration,
      transition: scene.transition || "fade",
      elements: scene.elements,
      animations: scene.animations || [],
    },
  };
  return sha256(JSON.stringify(payload)).slice(0, 20);
}

module.exports = { sha256, fileHash, engineFingerprint, sceneCacheKey };
