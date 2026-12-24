---
name: explainer-studio
description: Author and render a 12–13 minute hand-drawn explainer from a topic or script using the declarative storyboard engine in tools/explainer-studio.
---

# Explainer Studio

Use this skill when the user wants a long-form conceptual explainer video (any topic) in the DualDive hand-drawn style.

1. Read `tools/explainer-studio/README.md` and `PROMPT.md`.
2. Write a master storyboard plus modular `scenes/*.json`.
3. Validate, render a contact sheet, then render scenes with cache.
4. Do not change DualDive app packages.

CLI lives in `tools/explainer-studio/render.js`. Bundled fonts and Rough.js/GSAP are in `assets/`.
