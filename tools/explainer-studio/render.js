#!/usr/bin/env node
"use strict";

const fs = require("fs");
const path = require("path");
const { spawn } = require("child_process");
const { loadStoryboard, findScene, sceneAtTime } = require("./lib/load-spec");
const { engineFingerprint, sceneCacheKey } = require("./lib/hash");
const { findChrome } = require("./lib/chrome");

const STUDIO_ROOT = __dirname;

function usage() {
  return `Explainer Studio — hand-drawn long-form video renderer

Usage:
  node render.js --spec <storyboard.json> [options]

Options:
  --spec <path>            Storyboard JSON (required)
  --scene <id-or-index>    Render only one scene
  --stills <list|contact>  PNG stills at timestamps, or a 3x3 contact sheet
  --audio <file>           Mux narration (mp3/wav) onto the final MP4
  --out <path>             Output MP4 path (default: renders/<title>.mp4)
  --no-cache               Ignore per-scene content-hash cache
  --validate               Validate the storyboard and exit
  --help                   Show this help

Examples:
  node render.js --spec examples/dualdive-30s.json --validate
  node render.js --spec examples/dualdive-30s.json --stills 2,5.5,13,21,27.5
  node render.js --spec examples/dualdive-30s.json --scene matchmaking
  node render.js --spec examples/sglang-explainer.json --audio voiceover.wav
`;
}

function parseArgs(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--help" || a === "-h") out.help = true;
    else if (a === "--validate") out.validate = true;
    else if (a === "--no-cache") out.noCache = true;
    else if (a === "--spec") out.spec = argv[++i];
    else if (a === "--scene") out.scene = argv[++i];
    else if (a === "--stills") out.stills = argv[++i];
    else if (a === "--audio") out.audio = argv[++i];
    else if (a === "--out") out.out = argv[++i];
    else if (a.startsWith("--")) throw new Error("Unknown flag " + a);
    else out._.push(a);
  }
  return out;
}

function run(cmd, args, opts = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: opts.stdio || "inherit" });
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0) resolve();
      else reject(new Error(cmd + " exited with " + code));
    });
  });
}

function ensureFfmpeg() {
  return new Promise((resolve, reject) => {
    const child = spawn("ffmpeg", ["-version"], { stdio: "ignore" });
    child.on("error", () => reject(new Error("ffmpeg not found on PATH")));
    child.on("close", (code) => (code === 0 ? resolve() : reject(new Error("ffmpeg not found on PATH"))));
  });
}

function slug(title) {
  return String(title).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "explainer";
}

async function launchPage(board) {
  const puppeteer = require("puppeteer-core");
  const chrome = findChrome();
  const browser = await puppeteer.launch({
    executablePath: chrome,
    headless: "new",
    args: ["--no-sandbox", "--disable-gpu", "--force-device-scale-factor=1", "--hide-scrollbars", "--font-render-hinting=none"],
  });
  const page = await browser.newPage();
  page.on("console", (m) => { if (m.type() === "error") console.error("PAGE:", m.text()); });
  page.on("pageerror", (e) => console.error("PAGEERR:", e.message));
  await page.setViewport({ width: board.width, height: board.height, deviceScaleFactor: 1 });
  const html = path.resolve(STUDIO_ROOT, "player/index.html");
  await page.goto("file://" + html, { waitUntil: "load" });
  await page.evaluate(() => window.__ready);
  const fonts = await page.evaluate(() => window.__fontsLoaded);
  if (!fonts) console.warn("Warning: Virgil font did not report as loaded");
  return { browser, page };
}

async function loadSceneOnPage(page, board, scene) {
  const assetBase = "file://" + board.dir + "/";
  await page.evaluate((payload) => window.__loadScene(payload), {
    scene: {
      id: scene.id,
      duration: scene.duration,
      transition: scene.transition || "fade",
      elements: scene.elements,
      animations: scene.animations || [],
    },
    theme: board.theme,
    width: board.width,
    height: board.height,
    assetBase,
  });
}

async function renderSceneClip(page, board, scene, outFile) {
  await loadSceneOnPage(page, board, scene);
  const frames = Math.max(1, Math.round(scene.duration * board.fps));
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  const ff = spawn("ffmpeg", [
    "-y", "-f", "image2pipe", "-framerate", String(board.fps), "-i", "-",
    "-an", "-c:v", "libx264", "-preset", "veryfast", "-crf", "18", "-pix_fmt", "yuv420p",
    "-movflags", "+faststart", outFile,
  ], { stdio: ["pipe", "inherit", "inherit"] });

  const t0 = Date.now();
  for (let i = 0; i < frames; i++) {
    await page.evaluate((frame, fps) => window.__seekToFrame(frame, fps), i, board.fps);
    const buf = await page.screenshot({ type: "png", optimizeForSpeed: true });
    if (!ff.stdin.write(buf)) await new Promise((r) => ff.stdin.once("drain", r));
    if (i % Math.max(1, Math.round(board.fps * 2)) === 0) {
      process.stdout.write("  " + scene.id + " frame " + i + "/" + frames + "\r");
    }
  }
  ff.stdin.end();
  await new Promise((resolve, reject) => {
    ff.on("close", (code) => (code === 0 ? resolve() : reject(new Error("ffmpeg scene encode failed"))));
    ff.on("error", reject);
  });
  console.log("  " + scene.id + " " + frames + " frames in " + ((Date.now() - t0) / 1000).toFixed(1) + "s -> " + outFile);
}

function fullSceneBroll(scene) {
  const broll = (scene.elements || []).find((el) => el.type === "broll" && el.src && /\.(mp4|webm|mov)$/i.test(el.src));
  if (!broll) return null;
  const covers = (scene.elements || []).length === 1 || broll.fullScene;
  return covers ? broll : null;
}

async function maybeSwapBroll(board, scene, clipPath) {
  const broll = fullSceneBroll(scene);
  if (!broll) return clipPath;
  const src = path.resolve(board.dir, broll.src);
  if (!fs.existsSync(src)) {
    console.warn("B-roll missing, keeping placeholder:", src);
    return clipPath;
  }
  const swapped = clipPath.replace(/\.mp4$/, ".broll.mp4");
  await run("ffmpeg", [
    "-y", "-i", src,
    "-t", String(scene.duration),
    "-vf", "scale=" + board.width + ":" + board.height + ":force_original_aspect_ratio=decrease,pad=" + board.width + ":" + board.height + ":(ow-iw)/2:(oh-ih)/2,fps=" + board.fps + ",format=yuv420p",
    "-an", "-c:v", "libx264", "-preset", "veryfast", "-crf", "18", "-movflags", "+faststart",
    swapped,
  ]);
  return swapped;
}

async function concatClips(clipPaths, outFile, audioPath) {
  const listFile = outFile + ".concat.txt";
  fs.writeFileSync(listFile, clipPaths.map((p) => "file '" + p.replace(/'/g, "'\\''") + "'").join("\n") + "\n");
  const tmp = audioPath ? outFile + ".silent.mp4" : outFile;
  await run("ffmpeg", [
    "-y", "-f", "concat", "-safe", "0", "-i", listFile,
    "-c", "copy", "-movflags", "+faststart", tmp,
  ]);
  if (audioPath) {
    await run("ffmpeg", [
      "-y", "-i", tmp, "-i", audioPath,
      "-c:v", "copy", "-c:a", "aac", "-b:a", "160k", "-shortest",
      "-movflags", "+faststart", outFile,
    ]);
    fs.unlinkSync(tmp);
  }
  fs.unlinkSync(listFile);
}

async function renderStills(page, board, spec, stillsArg) {
  const outDir = path.resolve(STUDIO_ROOT, "stills");
  fs.mkdirSync(outDir, { recursive: true });
  let times;
  let contact = false;
  if (!stillsArg || stillsArg === "contact") {
    contact = true;
    const n = 9;
    times = [];
    for (let i = 0; i < n; i++) times.push((board.duration * (i + 0.5)) / n);
  } else {
    times = String(stillsArg).split(",").map((s) => Number(s.trim())).filter((n) => Number.isFinite(n));
  }
  const files = [];
  for (const t of times) {
    const scene = sceneAtTime(board, t);
    await loadSceneOnPage(page, board, scene);
    const local = Math.max(0, t - scene._start);
    await page.evaluate((time) => window.__seekToTime(time), local);
    const name = "t" + t.toFixed(1).replace(".", "_") + ".png";
    const out = path.join(outDir, name);
    await page.screenshot({ path: out, type: "png" });
    console.log(out);
    files.push(out);
  }
  if (contact && files.length) {
    const sheet = path.join(outDir, "contact-sheet.jpg");
    const inputs = files.flatMap((f) => ["-i", f]);
    const n = files.length;
    const layout = n >= 9 ? "3x3" : n >= 4 ? "2x2" : String(n) + "x1";
    await run("ffmpeg", ["-y", ...inputs, "-filter_complex", "tile=" + layout, "-frames:v", "1", sheet]);
    console.log(sheet);
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help || (!args.spec && !args._[0])) {
    process.stdout.write(usage());
    process.exit(args.help ? 0 : 1);
  }
  const specPath = args.spec || args._[0];
  const board = loadStoryboard(specPath);
  console.log("Loaded", board.title, "—", board.scenes.length, "scenes,", board.duration.toFixed(2) + "s");

  if (args.validate) {
    console.log("Storyboard is valid.");
    board.scenes.forEach((s) => {
      console.log("  [" + s._index + "] " + s.id + "  " + s._start.toFixed(2) + "–" + s._end.toFixed(2) + "s  (" + s.duration + "s)");
    });
    return;
  }

  await ensureFfmpeg();
  const { browser, page } = await launchPage(board);
  try {
    if (args.stills !== undefined) {
      await renderStills(page, board, specPath, args.stills);
      return;
    }

    const rendersDir = path.resolve(STUDIO_ROOT, "renders");
    const cacheDir = path.join(rendersDir, ".cache");
    fs.mkdirSync(cacheDir, { recursive: true });
    const engineHash = engineFingerprint(STUDIO_ROOT);
    const selected = args.scene !== undefined ? [findScene(board, args.scene)] : board.scenes;
    const clipPaths = [];

    for (const scene of selected) {
      const key = sceneCacheKey(scene, board, engineHash);
      const cacheFile = path.join(cacheDir, scene.id + "-" + key + ".mp4");
      const sceneOut = path.join(rendersDir, scene.id + ".mp4");
      if (!args.noCache && fs.existsSync(cacheFile)) {
        fs.copyFileSync(cacheFile, sceneOut);
        console.log("cache hit", scene.id, "->", sceneOut);
      } else {
        console.log("render", scene.id, "(" + scene.duration + "s)");
        await renderSceneClip(page, board, scene, sceneOut);
        fs.copyFileSync(sceneOut, cacheFile);
      }
      const finalClip = await maybeSwapBroll(board, scene, sceneOut);
      clipPaths.push(path.resolve(finalClip));
    }

    if (args.scene !== undefined) {
      console.log("Wrote", clipPaths[0]);
      return;
    }

    let audio = args.audio ? path.resolve(args.audio) : board.audio;
    if (args.audio && audio && !fs.existsSync(audio)) throw new Error("Audio file not found: " + audio);
    if (!args.audio && audio && !fs.existsSync(audio)) {
      console.warn("Storyboard audio not found, rendering silent:", audio);
      audio = null;
    }
    const outFile = path.resolve(args.out || path.join(rendersDir, slug(board.title) + ".mp4"));
    fs.mkdirSync(path.dirname(outFile), { recursive: true });
    await concatClips(clipPaths, outFile, audio || null);
    console.log("Wrote", outFile);
  } finally {
    await browser.close();
  }
}

main().catch((err) => {
  console.error(err.message || err);
  process.exit(1);
});
