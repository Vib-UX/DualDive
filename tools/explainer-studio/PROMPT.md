# Agent prompt: generate a 12–13 minute hand-drawn explainer

You are authoring a long-form conceptual explainer for **Explainer Studio** (`tools/explainer-studio/`). Output a complete, valid storyboard. Do not hardcode a one-off renderer.

## Inputs you will receive

- Topic (for example: SGLang RadixAttention, vLLM, CKB Fiber, DualDive)
- Optional full script or outline
- Optional voiceover timestamps from Whisper

## Visual system (do not drift)

- Canvas `#0A0A0A`, 1280×720, 30 fps
- Rough.js sketchy outlines, hachure fills, **fixed seeds**
- Virgil hand-drawn labels, JetBrains Mono code panels
- Accents: cyan `#6EC6FF`, violet `#B79CFF`, amber `#F5B84B`, emerald `#4ADE80`
- GSAP `stroke-dashoffset` draw-on, fade/stagger between beats
- No flicker: never randomize seeds at runtime

## Deliverables

1. `examples/<topic>-explainer.json` with metadata, chapters, optional `audio`, and scene file refs
2. `examples/<topic>/scenes/NN-slug.json` — one scene per file, 30–40 scenes totaling **12–13 minutes**
3. Every scene includes `id`, `start`/`end` (or `duration`), `chapter`, `narration`, `elements`, `animations`

## Story shape

- Cold open / title (15–25s)
- Problem (45–70s)
- Mechanism chapters with diagrams, arrows, packets, bars
- At least one syntax-highlighted code/JSON panel
- At least one `broll` placeholder with a suggested `src`
- Recap cards
- End-card lockup

Voiceover timing wins: set scene `start`/`end` from Whisper segments. Leave 0.3–0.5s of fade at scene edges.

## Element cheat sheet

Use only: `text`, `box`, `card`, `circle`, `ellipse`, `badge`, `line`, `arrow`, `pipe`, `packet`, `bar`, `code`, `callout`, `chapter`, `broll`, `endcard`, `image`, `group`.

Animations use **scene-local** `at` times: `draw`, `fade`, `pop`, `staggerFade`, `packet`, `fill`, `pulse`, `setText`, `fadeOut`.

## Quality bar

- Validate: `node render.js --spec <master.json> --validate`
- Stills: `node render.js --spec <master.json> --stills contact`
- Keep copy short enough to fit the boxes
- Prefer diagrams over paragraphs
- Do not modify DualDive packages, relay, or landing page

## After writing

Run validation, fix every error, then render stills for the title, one diagram scene, one code scene, and the end card.
