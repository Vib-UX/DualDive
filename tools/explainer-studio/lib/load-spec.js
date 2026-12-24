"use strict";

const fs = require("fs");
const path = require("path");
const { validateStoryboard, validateScene } = require("./validate");

const DEFAULT_THEME = {
  bg: "#0A0A0A",
  ink: "#E6E6E6",
  muted: "#9A9A9A",
  dim: "#6E6E6E",
  cyan: "#6EC6FF",
  violet: "#B79CFF",
  amber: "#F5B84B",
  emerald: "#4ADE80",
  panel: "#0E0E0E",
  panelLine: "#3A3A3A",
  string: "#A5D6FF",
  keyword: "#F5B84B",
  comment: "#6E6E6E",
};

function readJson(file) {
  let raw;
  try {
    raw = fs.readFileSync(file, "utf8");
  } catch (e) {
    throw new Error("Cannot read " + file + ": " + e.message);
  }
  try {
    return JSON.parse(raw);
  } catch (e) {
    throw new Error("Invalid JSON in " + file + ": " + e.message);
  }
}

function sceneDuration(scene) {
  if (typeof scene.duration === "number") return scene.duration;
  if (typeof scene.start === "number" && typeof scene.end === "number") return scene.end - scene.start;
  return 0;
}

function loadStoryboard(specPath) {
  const abs = path.resolve(specPath);
  const specDir = path.dirname(abs);
  const spec = readJson(abs);
  const topErrors = validateStoryboard(spec);
  if (topErrors.length) {
    throw new Error("Invalid storyboard " + abs + ":\n- " + topErrors.join("\n- "));
  }

  const scenes = [];
  const ids = new Set();
  spec.scenes.forEach((entry, index) => {
    let scene;
    let file = null;
    if (entry.file) {
      file = path.resolve(specDir, entry.file);
      scene = readJson(file);
      if (entry.id && !scene.id) scene.id = entry.id;
    } else {
      scene = entry;
    }
    const sceneErrors = validateScene(scene, index);
    if (sceneErrors.length) {
      const where = file ? file : abs + " scenes[" + index + "]";
      throw new Error("Invalid scene in " + where + ":\n- " + sceneErrors.join("\n- "));
    }
    if (ids.has(scene.id)) {
      throw new Error('Duplicate scene id "' + scene.id + '"');
    }
    ids.add(scene.id);
    const duration = sceneDuration(scene);
    scenes.push({
      ...scene,
      duration,
      _index: index,
      _file: file,
    });
  });

  let cursor = 0;
  for (const scene of scenes) {
    if (typeof scene.start === "number") {
      scene._start = scene.start;
      scene._end = typeof scene.end === "number" ? scene.end : scene.start + scene.duration;
      cursor = scene._end;
    } else {
      scene._start = cursor;
      scene._end = cursor + scene.duration;
      cursor = scene._end;
    }
  }

  const fps = spec.fps || 30;
  const width = spec.width || 1280;
  const height = spec.height || 720;
  const theme = { ...DEFAULT_THEME, ...(spec.theme || {}) };

  return {
    path: abs,
    dir: specDir,
    title: spec.title,
    fps,
    width,
    height,
    audio: spec.audio ? path.resolve(specDir, spec.audio) : null,
    theme,
    chapters: spec.chapters || [],
    scenes,
    duration: scenes.length ? scenes[scenes.length - 1]._end : 0,
    raw: spec,
  };
}

function findScene(board, idOrIndex) {
  if (idOrIndex === undefined || idOrIndex === null || idOrIndex === "") return null;
  const asNum = Number(idOrIndex);
  if (String(idOrIndex).match(/^\d+$/) && board.scenes[asNum]) return board.scenes[asNum];
  const found = board.scenes.find((s) => s.id === idOrIndex);
  if (!found) {
    throw new Error('Unknown scene "' + idOrIndex + '". Known: ' + board.scenes.map((s) => s.id).join(", "));
  }
  return found;
}

function sceneAtTime(board, t) {
  const clamped = Math.max(0, Math.min(t, Math.max(0, board.duration - 1 / board.fps)));
  for (const scene of board.scenes) {
    if (clamped >= scene._start && clamped < scene._end) return scene;
  }
  return board.scenes[board.scenes.length - 1];
}

module.exports = {
  DEFAULT_THEME,
  loadStoryboard,
  findScene,
  sceneAtTime,
  sceneDuration,
};
