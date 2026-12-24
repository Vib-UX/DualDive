"use strict";

const ELEMENT_TYPES = new Set([
  "text", "box", "card", "circle", "ellipse", "badge", "line",
  "arrow", "pipe", "packet", "bar", "code", "callout",
  "chapter", "broll", "endcard", "image", "group",
]);

const ANIMATION_TYPES = new Set([
  "draw", "fade", "pop", "staggerFade", "packet", "fill",
  "pulse", "setText", "fadeOut", "hide",
]);

function isObj(v) {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}

function push(errors, path, message) {
  errors.push(path + ": " + message);
}

function requireString(errors, path, value, label) {
  if (typeof value !== "string" || !value.trim()) {
    push(errors, path, label + " must be a non-empty string");
    return false;
  }
  return true;
}

function optionalNumber(errors, path, value, label, opts = {}) {
  if (value === undefined) return true;
  if (typeof value !== "number" || !Number.isFinite(value)) {
    push(errors, path, label + " must be a finite number");
    return false;
  }
  if (opts.min !== undefined && value < opts.min) {
    push(errors, path, label + " must be >= " + opts.min);
    return false;
  }
  if (opts.exclusiveMin !== undefined && value <= opts.exclusiveMin) {
    push(errors, path, label + " must be > " + opts.exclusiveMin);
    return false;
  }
  return true;
}

function collectIds(elements, ids, errors, path) {
  if (!Array.isArray(elements)) return;
  elements.forEach((el, i) => {
    const p = path + "[" + i + "]";
    if (!isObj(el)) {
      push(errors, p, "element must be an object");
      return;
    }
    if (!requireString(errors, p + ".id", el.id, "id")) return;
    if (ids.has(el.id)) push(errors, p + ".id", 'duplicate element id "' + el.id + '"');
    ids.add(el.id);
    if (el.type === "group") collectIds(el.elements, ids, errors, p + ".elements");
  });
}

function validateElement(errors, path, el) {
  if (!isObj(el)) {
    push(errors, path, "element must be an object");
    return;
  }
  requireString(errors, path + ".id", el.id, "id");
  if (!requireString(errors, path + ".type", el.type, "type")) return;
  if (!ELEMENT_TYPES.has(el.type)) {
    push(errors, path + ".type", 'unknown element type "' + el.type + '"');
    return;
  }
  optionalNumber(errors, path + ".seed", el.seed, "seed");

  const need = (keys) => {
    for (const k of keys) {
      if (el[k] === undefined) push(errors, path + "." + k, el.type + ' requires "' + k + '"');
    }
  };

  switch (el.type) {
    case "text":
      need(["x", "y", "text"]);
      break;
    case "box":
    case "card":
    case "callout":
    case "badge":
    case "broll":
    case "code":
    case "bar":
    case "image":
      need(["x", "y", "w", "h"]);
      break;
    case "circle":
      need(["cx", "cy", "r"]);
      break;
    case "ellipse":
      need(["cx", "cy", "rx", "ry"]);
      break;
    case "line":
      need(["x1", "y1", "x2", "y2"]);
      break;
    case "arrow":
    case "pipe":
      if (!Array.isArray(el.points) || el.points.length < 2) {
        push(errors, path + ".points", el.type + " requires at least two [x, y] points");
      } else {
        el.points.forEach((pt, i) => {
          if (!Array.isArray(pt) || pt.length < 2 || typeof pt[0] !== "number" || typeof pt[1] !== "number") {
            push(errors, path + ".points[" + i + "]", "point must be [x, y] numbers");
          }
        });
      }
      break;
    case "packet":
      if (!el.path && !Array.isArray(el.points)) {
        push(errors, path, "packet requires path (element id) or points");
      }
      break;
    case "chapter":
      need(["title"]);
      break;
    case "endcard":
      need(["title"]);
      break;
    case "group":
      if (!Array.isArray(el.elements)) push(errors, path + ".elements", "group requires elements array");
      else el.elements.forEach((child, i) => validateElement(errors, path + ".elements[" + i + "]", child));
      break;
    default:
      break;
  }

  if (el.type === "code" && el.code === undefined && !Array.isArray(el.lines)) {
    push(errors, path, 'code panel requires "code" string or "lines" array');
  }
}

function validateAnimation(errors, path, anim, ids) {
  if (!isObj(anim)) {
    push(errors, path, "animation must be an object");
    return;
  }
  if (!requireString(errors, path + ".type", anim.type, "type")) return;
  if (!ANIMATION_TYPES.has(anim.type)) {
    push(errors, path + ".type", 'unknown animation type "' + anim.type + '"');
    return;
  }
  optionalNumber(errors, path + ".at", anim.at, "at", { min: 0 });
  optionalNumber(errors, path + ".duration", anim.duration, "duration", { min: 0 });

  const targets = [];
  if (anim.target) targets.push(anim.target);
  if (Array.isArray(anim.targets)) targets.push(...anim.targets);
  if (anim.type === "staggerFade") {
    if (!Array.isArray(anim.targets) || anim.targets.length === 0) {
      push(errors, path + ".targets", "staggerFade requires a non-empty targets array");
    }
  } else if (!anim.target && anim.type !== "hide") {
    push(errors, path + ".target", anim.type + " requires target");
  }
  for (const t of targets) {
    if (typeof t !== "string" || !ids.has(t)) {
      push(errors, path, 'animation target "' + t + '" does not exist in this scene');
    }
  }
  if (anim.type === "packet" && anim.path && !ids.has(anim.path) && !Array.isArray(anim.points)) {
    push(errors, path + ".path", 'packet path "' + anim.path + '" does not exist in this scene');
  }
  if (anim.type === "setText" && typeof anim.text !== "string") {
    push(errors, path + ".text", "setText requires text");
  }
}

function validateScene(scene, index) {
  const errors = [];
  const path = "scenes[" + index + "]";
  if (!isObj(scene)) {
    push(errors, path, "scene must be an object");
    return errors;
  }
  requireString(errors, path + ".id", scene.id, "id");
  const hasDuration = scene.duration !== undefined;
  const hasRange = scene.start !== undefined || scene.end !== undefined;
  if (!hasDuration && !(scene.start !== undefined && scene.end !== undefined)) {
    push(errors, path, "scene requires duration, or both start and end");
  }
  optionalNumber(errors, path + ".duration", scene.duration, "duration", { exclusiveMin: 0 });
  optionalNumber(errors, path + ".start", scene.start, "start", { min: 0 });
  optionalNumber(errors, path + ".end", scene.end, "end", { exclusiveMin: 0 });
  if (scene.start !== undefined && scene.end !== undefined && scene.end <= scene.start) {
    push(errors, path, "end must be greater than start");
  }
  if (scene.transition !== undefined && !["fade", "cut", "none"].includes(scene.transition)) {
    push(errors, path + ".transition", 'transition must be "fade", "cut", or "none"');
  }
  if (!Array.isArray(scene.elements)) {
    push(errors, path + ".elements", "elements must be an array");
  } else {
    scene.elements.forEach((el, i) => validateElement(errors, path + ".elements[" + i + "]", el));
  }
  const ids = new Set();
  collectIds(scene.elements, ids, errors, path + ".elements");
  if (scene.animations !== undefined) {
    if (!Array.isArray(scene.animations)) {
      push(errors, path + ".animations", "animations must be an array");
    } else {
      scene.animations.forEach((anim, i) => validateAnimation(errors, path + ".animations[" + i + "]", anim, ids));
    }
  }
  return errors;
}

function validateStoryboard(spec) {
  const errors = [];
  if (!isObj(spec)) return ["storyboard must be a JSON object"];
  requireString(errors, "title", spec.title, "title");
  optionalNumber(errors, "fps", spec.fps, "fps", { exclusiveMin: 0 });
  optionalNumber(errors, "width", spec.width, "width", { exclusiveMin: 0 });
  optionalNumber(errors, "height", spec.height, "height", { exclusiveMin: 0 });
  if (spec.audio !== undefined && typeof spec.audio !== "string") {
    push(errors, "audio", "audio must be a file path string");
  }
  if (spec.theme !== undefined && !isObj(spec.theme)) {
    push(errors, "theme", "theme must be an object of color strings");
  }
  if (!Array.isArray(spec.scenes) || spec.scenes.length === 0) {
    push(errors, "scenes", "scenes must be a non-empty array");
    return errors;
  }
  spec.scenes.forEach((entry, i) => {
    if (!isObj(entry)) {
      push(errors, "scenes[" + i + "]", "scene entry must be an object");
      return;
    }
    if (entry.file !== undefined) {
      requireString(errors, "scenes[" + i + "].file", entry.file, "file");
      return;
    }
    errors.push(...validateScene(entry, i));
  });
  return errors;
}

function assertValid(spec) {
  const errors = validateStoryboard(spec);
  if (errors.length) {
    const err = new Error("Invalid storyboard:\n- " + errors.join("\n- "));
    err.errors = errors;
    throw err;
  }
}

module.exports = {
  ELEMENT_TYPES,
  ANIMATION_TYPES,
  validateStoryboard,
  validateScene,
  assertValid,
};
