# Explainer Studio

Topic-agnostic long-form hand-drawn explainer videos. Declarative JSON storyboards drive Rough.js sketchy outlines, Virgil labels, hachure fills, and GSAP `stroke-dashoffset` draw-on animation on a `#0A0A0A` canvas.

This tool lives in `tools/explainer-studio/` and is **not** part of the DualDive pnpm workspace. Existing `packages/*` and `relay/` stay untouched.

## Prerequisites

- Node.js 20+
- Google Chrome or Chromium (`CHROME_PATH` if it is not on a standard path)
- `ffmpeg` on `PATH`

Fonts and JS libraries are bundled in `assets/` so rendering works offline:

- `Virgil.woff2`, `Caveat.ttf`, `JetBrainsMono.ttf`
- `rough.js`, `gsap.min.js`, `MotionPathPlugin.min.js`

## Setup

```bash
cd tools/explainer-studio
npm install
```

## CLI

```bash
# Fail fast if the storyboard is malformed
node render.js --spec examples/dualdive-30s.json --validate

# QA stills at timestamps (seconds) or a 3×3 contact sheet
node render.js --spec examples/dualdive-30s.json --stills 2,5.5,13,21,27.5
node render.js --spec examples/dualdive-30s.json --stills contact

# Render one scene (id or 0-based index) to renders/<scene-id>.mp4
node render.js --spec examples/dualdive-30s.json --scene matchmaking
node render.js --spec examples/sglang-explainer.json --scene 6

# Full video: per-scene clips, content-hash cache, ffmpeg concat
node render.js --spec examples/dualdive-30s.json --out renders/dualdive-30s.mp4

# Mux a voiceover and ignore cache
node render.js --spec examples/sglang-explainer.json --audio voiceover/sglang.wav --no-cache
```

| Flag | Meaning |
|---|---|
| `--spec <path>` | Storyboard JSON |
| `--scene <id-or-index>` | Render only that scene |
| `--stills <timestamps\|contact>` | PNG frames, or a contact sheet |
| `--audio <file>` | Mux narration onto the final MP4 |
| `--out <path>` | Final MP4 path |
| `--no-cache` | Re-render even if the scene hash matches |
| `--validate` | Validate and print the scene timeline |

Each scene is hashed from its JSON, theme, resolution, fps, and engine files. Editing scene 14 of a 13-minute video re-renders scene 14 only. Cached clips live in `renders/.cache/`. Final output is H.264 `yuv420p` with `+faststart`.

## Storyboard format

Top-level fields: `title`, `fps`, `width`, `height`, `theme`, optional `audio`, optional `chapters`, and ordered `scenes`.

A scene may be inline or a `{ "file": "scenes/01-intro.json" }` reference. External files keep a 30–40 scene film editable.

Each scene needs:

- `id`
- `duration` **or** voiceover `start` / `end` (seconds)
- optional `chapter`, `narration`, `transition` (`fade` default)
- `elements` and optional `animations`

If `animations` is omitted, the engine auto-draws and fades elements in order.

### Element types

`text`, `box` / `card`, `circle`, `ellipse`, `badge`, `line`, `arrow`, `pipe`, `packet`, `bar`, `code`, `callout`, `chapter`, `broll`, `endcard`, `image`, `group`.

Give every sketch a stable `seed` (or let the engine hash the `id`) so Rough.js outlines do not flicker between frames.

Theme color names (`cyan`, `violet`, `amber`, `emerald`, `ink`, `muted`) resolve against `theme`. Hex values also work.

### Animation types

`draw`, `fade`, `pop`, `staggerFade`, `packet`, `fill`, `pulse`, `setText`, `fadeOut`, `hide`.

Times are **scene-local** seconds.

### B-roll swap-in

A `broll` element draws a sketchy placeholder. If `src` points at a PNG/JPEG, the still is shown inside the frame. If a scene is a full-scene B-roll (`fullScene: true` or the only element) and `src` is an MP4, concat substitutes the scaled clip.

## Long-form 12–13 minute workflow

1. **Lock the script** into chapters (hook, mechanism, code, B-roll, recap).
2. **Record the voiceover** as one WAV/MP3.
3. **Timestamp with Whisper** (or any aligner). Convert segment times into scene `start` / `end`.
4. **Generate modular scene JSON** — one file per scene under `examples/<topic>/scenes/`. Keep narration notes in each file.
5. **Validate**: `node render.js --spec examples/<topic>.json --validate`
6. **Preview stills**: `node render.js --spec examples/<topic>.json --stills contact`
7. **Render scene by scene**, fix the scenes that look wrong, then stitch:
   `node render.js --spec examples/<topic>.json --audio voiceover.wav`

A 12–13 minute film at 30 fps is about 22,000–23,400 frames. Scene caching is what makes iteration practical.

## Examples

- `examples/dualdive-30s.json` — DualDive CKB Fiber L2, 4 scenes, 30 seconds
- `examples/sglang-explainer.json` — SGLang / RadixAttention starter, 16 modular scenes, 12:40

## Agent authoring

Hand `PROMPT.md` (or `SKILL.md`) to a coding agent with a topic or script. The agent should emit a master storyboard plus `scenes/*.json`, then validate and render stills.

## Tests

```bash
npm test
```
