/* Explainer Studio player — Rough.js fixed seeds, Virgil labels, GSAP draw-on. */
(function () {
  const SVGNS = "http://www.w3.org/2000/svg";
  const stage = document.getElementById("stage");
  const bg = document.getElementById("bg");
  const root = document.getElementById("root");
  const gen = rough.generator();
  gsap.registerPlugin(MotionPathPlugin);

  const DEFAULT_THEME = {
    bg: "#0A0A0A", ink: "#E6E6E6", muted: "#9A9A9A", dim: "#6E6E6E",
    cyan: "#6EC6FF", violet: "#B79CFF", amber: "#F5B84B", emerald: "#4ADE80",
    panel: "#0E0E0E", panelLine: "#3A3A3A", string: "#A5D6FF",
    keyword: "#F5B84B", comment: "#6E6E6E",
  };

  let theme = { ...DEFAULT_THEME };
  let registry = {};
  let timeline = null;
  let clipSeq = 0;
  let assetBase = "";

  const el = (tag, attrs = {}, parent = root) => {
    const node = document.createElementNS(SVGNS, tag);
    for (const k in attrs) {
      if (attrs[k] !== undefined && attrs[k] !== null) node.setAttribute(k, attrs[k]);
    }
    parent.appendChild(node);
    return node;
  };
  const group = (parent = root, attrs = {}) => el("g", attrs, parent);

  function color(c, fallback) {
    if (!c) return fallback || theme.ink;
    return theme[c] || c;
  }

  function hashSeed(id) {
    let h = 2166136261;
    const s = String(id || "seed");
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return (h >>> 0) % 100000;
  }

  function seedOf(spec) {
    return spec.seed !== undefined ? spec.seed : hashSeed(spec.id);
  }

  function addDrawable(parent, drawable) {
    const g = group(parent);
    const paths = [];
    for (const set of drawable.sets) {
      const d = gen.opsToPath(set);
      const pe = el("path", { d }, g);
      if (set.type === "fillSketch") {
        pe.setAttribute("fill", "none");
        pe.setAttribute("stroke", drawable.options.fill || drawable.options.stroke);
        pe.setAttribute("stroke-width", drawable.options.fillWeight > 0 ? drawable.options.fillWeight : drawable.options.strokeWidth / 2);
        pe.setAttribute("stroke-linecap", "round");
        pe.dataset.fill = "1";
      } else {
        pe.setAttribute("fill", "none");
        pe.setAttribute("stroke", drawable.options.stroke);
        pe.setAttribute("stroke-width", drawable.options.strokeWidth);
        pe.setAttribute("stroke-linecap", "round");
        pe.setAttribute("stroke-linejoin", "round");
      }
      paths.push(pe);
    }
    return { g, paths };
  }

  const baseOpts = (seed, stroke, sw = 1.8) => ({
    seed, stroke, strokeWidth: sw, roughness: 1.25, bowing: 1.1,
  });

  function rrPath(x, y, w, h, r) {
    r = Math.min(r, w / 2, h / 2);
    return "M " + (x + r) + " " + y + " L " + (x + w - r) + " " + y +
      " Q " + (x + w) + " " + y + " " + (x + w) + " " + (y + r) +
      " L " + (x + w) + " " + (y + h - r) +
      " Q " + (x + w) + " " + (y + h) + " " + (x + w - r) + " " + (y + h) +
      " L " + (x + r) + " " + (y + h) +
      " Q " + x + " " + (y + h) + " " + x + " " + (y + h - r) +
      " L " + x + " " + (y + r) +
      " Q " + x + " " + y + " " + (x + r) + " " + y + " Z";
  }

  function rrect(parent, x, y, w, h, o) {
    const { seed, stroke, sw = 1.8, fill, fillStyle = "hachure", gap = 7, fillWeight = 1.1, radius = 12, roughness = 1.25 } = o;
    const opt = { ...baseOpts(seed, stroke, sw), roughness };
    if (fill) Object.assign(opt, { fill, fillStyle, hachureGap: gap, hachureAngle: -41, fillWeight });
    return addDrawable(parent, gen.path(rrPath(x, y, w, h, radius), opt));
  }

  function sketchLine(parent, x1, y1, x2, y2, o) {
    return addDrawable(parent, gen.line(x1, y1, x2, y2, baseOpts(o.seed, o.stroke, o.sw || 1.6)));
  }

  function smoothD(pts) {
    if (pts.length === 2) return "M " + pts[0][0] + " " + pts[0][1] + " L " + pts[1][0] + " " + pts[1][1];
    let d = "M " + pts[0][0] + " " + pts[0][1];
    for (let i = 0; i < pts.length - 1; i++) {
      const p0 = pts[i - 1] || pts[i], p1 = pts[i], p2 = pts[i + 1], p3 = pts[i + 2] || p2;
      const c1 = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6];
      const c2 = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6];
      d += " C " + c1[0] + " " + c1[1] + " " + c2[0] + " " + c2[1] + " " + p2[0] + " " + p2[1];
    }
    return d;
  }

  function makeArrow(parent, pts, o) {
    const g = group(parent);
    const d = smoothD(pts);
    const strokeRec = addDrawable(g, gen.path(d, { ...baseOpts(o.seed, o.stroke, o.sw || 1.8), roughness: o.roughness ?? 1.1 }));
    const guide = el("path", { d, fill: "none", stroke: "none" }, g);
    const L = guide.getTotalLength();
    const end = guide.getPointAtLength(L);
    const before = guide.getPointAtLength(Math.max(0, L - 14));
    const ang = Math.atan2(end.y - before.y, end.x - before.x);
    const size = o.headSize || 15;
    const heads = [];
    if (o.head !== false) {
      for (const s of [-1, 1]) {
        const a = ang + Math.PI + s * 0.48;
        heads.push(addDrawable(g, gen.line(end.x, end.y, end.x + Math.cos(a) * size, end.y + Math.sin(a) * size, baseOpts(o.seed + (s > 0 ? 7 : 3), o.stroke, o.sw || 1.8))));
      }
    }
    if (o.bothEnds) {
      const st = guide.getPointAtLength(0);
      const nx = guide.getPointAtLength(14);
      const a0 = Math.atan2(st.y - nx.y, st.x - nx.x);
      for (const s of [-1, 1]) {
        const a = a0 + Math.PI + s * 0.48;
        heads.push(addDrawable(g, gen.line(st.x, st.y, st.x + Math.cos(a) * size, st.y + Math.sin(a) * size, baseOpts(o.seed + (s > 0 ? 11 : 5), o.stroke, o.sw || 1.8))));
      }
    }
    return { g, strokeRec, guide, heads, recs: [strokeRec, ...heads] };
  }

  function makePipe(parent, pts, o) {
    const d = smoothD(pts);
    const tmp = el("path", { d, fill: "none", stroke: "none" }, parent);
    const L = tmp.getTotalLength();
    const off = o.gap || 7;
    const mk = (sign) => {
      const out = [];
      const n = 40;
      for (let i = 0; i <= n; i++) {
        const s = (L * i) / n;
        const p = tmp.getPointAtLength(s);
        const p2 = tmp.getPointAtLength(Math.min(L, s + 2));
        const p1 = tmp.getPointAtLength(Math.max(0, s - 2));
        const a = Math.atan2(p2.y - p1.y, p2.x - p1.x) + Math.PI / 2;
        out.push([p.x + Math.cos(a) * off * sign, p.y + Math.sin(a) * off * sign]);
      }
      return out;
    };
    const r1 = addDrawable(parent, gen.curve(mk(1), { ...baseOpts(o.seed, o.stroke, o.sw || 1.8), roughness: 1.0 }));
    const r2 = addDrawable(parent, gen.curve(mk(-1), { ...baseOpts(o.seed + 1, o.stroke, o.sw || 1.8), roughness: 1.0 }));
    return { guide: tmp, recs: [r1, r2] };
  }

  function makeText(parent, x, y, str, o = {}) {
    const t = el("text", {
      x, y,
      fill: color(o.fill, theme.ink),
      "font-size": o.size || 26,
      "text-anchor": o.anchor || "middle",
      "dominant-baseline": o.baseline || "middle",
    }, parent);
    t.setAttribute("class", o.mono ? "mono" : "hand");
    if (o.weight) t.setAttribute("font-weight", o.weight);
    t.textContent = str == null ? "" : String(str);
    return t;
  }

  function richMono(parent, x, y, spans, size = 15) {
    const t = el("text", { x, y, "font-size": size, "xml:space": "preserve" }, parent);
    t.setAttribute("class", "mono");
    t.setAttribute("dominant-baseline", "middle");
    for (const s of spans) {
      const ts = el("tspan", { fill: s.fill || theme.ink }, t);
      ts.textContent = s.t;
    }
    return t;
  }

  function makePacket(parent, col, r = 5.5) {
    const g = group(parent);
    el("circle", { r: r * 2.2, fill: col, opacity: 0.22 }, g);
    el("circle", { r, fill: col, filter: "url(#glow)" }, g);
    gsap.set(g, { opacity: 0 });
    return g;
  }

  function collectPaths(node, acc = []) {
    if (!node) return acc;
    if (node.paths) acc.push(...node.paths);
    if (node.recs) node.recs.forEach((r) => collectPaths(r, acc));
    if (node.strokeRec) collectPaths(node.strokeRec, acc);
    if (node.heads) node.heads.forEach((h) => collectPaths(h, acc));
    if (node.box) collectPaths(node.box, acc);
    if (node.children) node.children.forEach((c) => collectPaths(c, acc));
    return acc;
  }

  function prepDraw(paths, keepFill) {
    for (const p of paths) {
      if (p.dataset.fill) {
        if (!keepFill && !p.dataset.keep) gsap.set(p, { opacity: 0 });
        continue;
      }
      const L = (p.getTotalLength ? p.getTotalLength() : 0) + 1;
      p.style.strokeDasharray = L;
      p.style.strokeDashoffset = L;
    }
  }

  function drawIn(tl, paths, at, dur = 0.6) {
    const strokes = paths.filter((p) => !p.dataset.fill);
    const fills = paths.filter((p) => p.dataset.fill);
    if (strokes.length) tl.to(strokes, { strokeDashoffset: 0, duration: dur, ease: "power1.inOut" }, at);
    if (fills.length) tl.to(fills, { opacity: 1, duration: dur * 0.8, ease: "power1.out" }, at + dur * 0.5);
  }

  function fadeIn(tl, target, at, dur = 0.4, dy = 8) {
    tl.fromTo(target, { opacity: 0, y: dy }, { opacity: 1, y: 0, duration: dur, ease: "power2.out", immediateRender: true }, at);
  }

  function popIn(tl, target, at, dur = 0.45) {
    tl.fromTo(target, { opacity: 0, scale: 0.8, transformOrigin: "50% 50%" }, { opacity: 1, scale: 1, duration: dur, ease: "back.out(2)", immediateRender: true }, at);
  }

  function register(id, rec) {
    rec.id = id;
    registry[id] = rec;
    return rec;
  }

  function resolveHref(src) {
    if (!src) return "";
    if (/^(https?:|file:|data:)/.test(src)) return src;
    return assetBase + src.replace(/^\.\//, "");
  }

  function renderElement(spec, parent) {
    const seed = seedOf(spec);
    const stroke = color(spec.stroke, theme.ink);
    const g = group(parent, { id: "el-" + spec.id });
    const rec = { spec, g, paths: [], texts: [], kind: spec.type };

    if (spec.type === "group") {
      rec.children = (spec.elements || []).map((child) => renderElement(child, g));
      rec.paths = rec.children.flatMap((c) => c.paths || []);
      return register(spec.id, rec);
    }

    if (spec.type === "text") {
      rec.text = makeText(g, spec.x, spec.y, spec.text, spec);
      rec.texts.push(rec.text);
      rec.node = rec.text;
      return register(spec.id, rec);
    }

    if (spec.type === "line") {
      rec.box = sketchLine(g, spec.x1, spec.y1, spec.x2, spec.y2, { seed, stroke, sw: spec.sw });
      rec.paths = rec.box.paths;
      return register(spec.id, rec);
    }

    if (spec.type === "circle" || spec.type === "ellipse") {
      const opt = { ...baseOpts(seed, stroke, spec.sw || 1.8) };
      if (spec.fill) Object.assign(opt, { fill: color(spec.fill), fillStyle: spec.fillStyle || "hachure", hachureGap: spec.gap || 7, hachureAngle: -41, fillWeight: spec.fillWeight || 1.1 });
      rec.box = spec.type === "circle"
        ? addDrawable(g, gen.circle(spec.cx, spec.cy, spec.r * 2, opt))
        : addDrawable(g, gen.ellipse(spec.cx, spec.cy, spec.rx * 2, spec.ry * 2, opt));
      rec.paths = rec.box.paths;
      if (spec.label) {
        rec.text = makeText(g, spec.cx, spec.cy, spec.label, { size: spec.size || 22, fill: spec.labelFill || spec.stroke });
        rec.texts.push(rec.text);
      }
      return register(spec.id, rec);
    }

    if (spec.type === "arrow") {
      rec.arrow = makeArrow(g, spec.points, {
        seed, stroke, sw: spec.sw, head: spec.head, bothEnds: spec.bothEnds,
        headSize: spec.headSize, roughness: spec.roughness,
      });
      rec.guide = rec.arrow.guide;
      rec.paths = rec.arrow.recs.flatMap((r) => r.paths);
      rec.heads = rec.arrow.heads;
      rec.strokeRec = rec.arrow.strokeRec;
      if (spec.label) {
        const lx = spec.labelX != null ? spec.labelX : (spec.points[0][0] + spec.points[spec.points.length - 1][0]) / 2;
        const ly = spec.labelY != null ? spec.labelY : (spec.points[0][1] + spec.points[spec.points.length - 1][1]) / 2 - 28;
        rec.label = makeText(g, lx, ly, spec.label, { size: spec.labelSize || 21, fill: spec.labelFill || spec.stroke || "muted", mono: spec.mono });
        rec.texts.push(rec.label);
      }
      return register(spec.id, rec);
    }

    if (spec.type === "pipe") {
      rec.pipe = makePipe(g, spec.points, { seed, stroke, sw: spec.sw, gap: spec.gap });
      rec.guide = rec.pipe.guide;
      rec.paths = rec.pipe.recs.flatMap((r) => r.paths);
      if (spec.label) {
        rec.label = makeText(g, spec.labelX || spec.points[0][0], spec.labelY || spec.points[0][1] - 36, spec.label, {
          size: spec.labelSize || 21, fill: spec.labelFill || "muted",
        });
        rec.texts.push(rec.label);
      }
      return register(spec.id, rec);
    }

    if (spec.type === "packet") {
      rec.node = makePacket(g, color(spec.color || spec.stroke, theme.cyan), spec.r || 5.5);
      rec.packet = rec.node;
      if (spec.path && registry[spec.path] && registry[spec.path].guide) rec.guide = registry[spec.path].guide;
      else if (Array.isArray(spec.points)) {
        rec.guide = el("path", { d: smoothD(spec.points), fill: "none", stroke: "none" }, g);
      }
      return register(spec.id, rec);
    }

    if (spec.type === "bar") {
      rec.box = rrect(g, spec.x, spec.y, spec.w, spec.h, {
        seed, stroke: color(spec.stroke, theme.muted), sw: spec.sw || 1.6, radius: spec.radius || 8,
      });
      rec.paths = rec.box.paths.slice();
      const clipId = "clip-" + (++clipSeq);
      const clip = el("clipPath", { id: clipId }, el("defs", {}, g));
      rec.clipRect = el("rect", { x: spec.x, y: spec.y - 10, width: 0, height: spec.h + 20 }, clip);
      rec.fill = rrect(g, spec.x + 4, spec.y + 4, spec.w - 8, spec.h - 8, {
        seed: seed + 1, stroke: color(spec.fill || spec.stroke, theme.cyan), sw: 1.2,
        fill: color(spec.fill || spec.stroke, theme.cyan), gap: spec.gap || 6, fillWeight: 1.2, radius: Math.max(4, (spec.radius || 8) - 2),
      });
      rec.fill.paths.forEach((p) => { p.dataset.keep = "1"; });
      rec.fill.g.setAttribute("clip-path", "url(#" + clipId + ")");
      rec.paths.push(...rec.fill.paths);
      rec.maxWidth = spec.w;
      rec.value = spec.value == null ? 0 : spec.value;
      rec.clipRect.setAttribute("width", String(Math.max(0, rec.value) * spec.w));
      if (spec.label) {
        rec.label = makeText(g, spec.x + spec.w / 2, spec.y + spec.h + 26, spec.label, { size: spec.labelSize || 22, fill: spec.fill || spec.stroke });
        rec.texts.push(rec.label);
      }
      if (spec.title) {
        rec.title = makeText(g, spec.x + spec.w / 2, spec.y - 22, spec.title, { size: spec.titleSize || 24, fill: spec.titleFill || "emerald" });
        rec.texts.push(rec.title);
      }
      return register(spec.id, rec);
    }

    if (spec.type === "code") {
      el("path", { d: rrPath(spec.x + 2, spec.y + 2, spec.w - 4, spec.h - 4, spec.radius || 9), fill: color(spec.panel, theme.panel) }, g);
      rec.box = rrect(g, spec.x, spec.y, spec.w, spec.h, {
        seed, stroke: color(spec.stroke, theme.panelLine), sw: spec.sw || 1.5, radius: spec.radius || 10, roughness: 0.9,
      });
      rec.paths = rec.box.paths;
      const lang = spec.language || "json";
      const size = spec.size || 18;
      const lineH = spec.lineHeight || Math.round(size * 1.55);
      let lines = spec.lines;
      if (!lines && spec.code) lines = window.ExplainerHighlight.highlight(spec.code, lang, theme);
      rec.lines = [];
      (lines || []).forEach((line, i) => {
        const spans = Array.isArray(line) ? line : [{ t: String(line), fill: theme.ink }];
        const node = richMono(g, spec.x + 22, spec.y + 28 + i * lineH, spans, size);
        rec.lines.push(node);
        rec.texts.push(node);
      });
      if (spec.tag) {
        rec.tag = makeText(g, spec.x + spec.w - 16, spec.y + 28, spec.tag, { size: 17, fill: "dim", anchor: "end" });
        rec.texts.push(rec.tag);
      }
      return register(spec.id, rec);
    }

    if (spec.type === "chapter") {
      const cx = spec.x != null ? spec.x : 640;
      rec.kicker = spec.kicker ? makeText(g, cx, spec.y || 250, spec.kicker, { size: spec.kickerSize || 24, fill: spec.kickerFill || "amber" }) : null;
      rec.title = makeText(g, cx, (spec.y || 250) + (spec.kicker ? 70 : 40), spec.title, { size: spec.size || 64, fill: spec.fill || "ink" });
      rec.underline = sketchLine(g, cx - 140, (spec.y || 250) + (spec.kicker ? 112 : 82), cx + 140, (spec.y || 250) + (spec.kicker ? 114 : 84), {
        seed, stroke: color(spec.accent, theme.amber), sw: 2.4,
      });
      rec.paths = rec.underline.paths;
      if (spec.subtitle) {
        rec.subtitle = makeText(g, cx, (spec.y || 250) + (spec.kicker ? 156 : 126), spec.subtitle, { size: spec.subtitleSize || 30, fill: "muted" });
        rec.texts.push(rec.subtitle);
      }
      if (rec.kicker) rec.texts.push(rec.kicker);
      rec.texts.push(rec.title);
      return register(spec.id, rec);
    }

    if (spec.type === "endcard") {
      const cx = spec.x != null ? spec.x : 640;
      rec.title = makeText(g, cx, spec.y || 330, spec.title, { size: spec.size || 92 });
      rec.underline = sketchLine(g, cx - 130, (spec.y || 330) + 52, cx + 130, (spec.y || 330) + 54, {
        seed, stroke: color(spec.accent, theme.amber), sw: 2.6,
      });
      rec.paths = rec.underline.paths;
      rec.texts.push(rec.title);
      if (spec.subtitle) {
        rec.subtitle = makeText(g, cx, (spec.y || 330) + 94, spec.subtitle, { size: spec.subtitleSize || 38, fill: "muted" });
        rec.texts.push(rec.subtitle);
      }
      return register(spec.id, rec);
    }

    if (spec.type === "broll" || spec.type === "image") {
      rec.box = rrect(g, spec.x, spec.y, spec.w, spec.h, {
        seed, stroke, sw: spec.sw || 2, radius: spec.radius || 14,
        fill: spec.fill ? color(spec.fill) : null, gap: spec.gap || 12, fillWeight: spec.fillWeight || 0.8,
      });
      rec.paths = rec.box.paths;
      if (spec.src && /\.(png|jpe?g|webp|gif|svg)$/i.test(spec.src)) {
        rec.image = el("image", {
          href: resolveHref(spec.src),
          x: spec.x + 10, y: spec.y + 10, width: spec.w - 20, height: spec.h - 20,
          preserveAspectRatio: "xMidYMid slice",
        }, g);
      } else if (spec.type === "broll") {
        rec.placeholder = makeText(g, spec.x + spec.w / 2, spec.y + spec.h / 2 - 12, spec.label || "B-ROLL", { size: spec.size || 32, fill: spec.stroke || "amber" });
        rec.hint = makeText(g, spec.x + spec.w / 2, spec.y + spec.h / 2 + 28, spec.hint || (spec.src ? spec.src : "drop MP4 / still here"), { size: 18, fill: "muted", mono: true });
        rec.texts.push(rec.placeholder, rec.hint);
      }
      if (spec.caption) {
        rec.caption = makeText(g, spec.x + spec.w / 2, spec.y + spec.h + 28, spec.caption, { size: 20, fill: "muted" });
        rec.texts.push(rec.caption);
      }
      return register(spec.id, rec);
    }

    // box, card, badge, callout
    const radius = spec.radius != null ? spec.radius : (spec.type === "badge" ? 17 : spec.type === "callout" ? 16 : 12);
    rec.box = rrect(g, spec.x, spec.y, spec.w, spec.h, {
      seed, stroke, sw: spec.sw || (spec.type === "badge" ? 1.3 : 2),
      fill: spec.fill ? color(spec.fill) : null,
      gap: spec.gap || (spec.fill ? 12 : 7),
      fillWeight: spec.fillWeight || 0.8,
      radius, roughness: spec.roughness,
    });
    rec.paths = rec.box.paths;
    const cx = spec.x + spec.w / 2;
    const hasLines = Array.isArray(spec.lines) && spec.lines.length;
    if (spec.title || spec.text) {
      const titleY = hasLines ? spec.y + 48 : spec.y + (spec.subtitle ? 46 : spec.h / 2);
      rec.title = makeText(g, cx, titleY, spec.title || spec.text, {
        size: spec.titleSize || spec.size || (spec.type === "badge" ? 19 : 34),
        fill: spec.titleFill || spec.fillText || spec.stroke,
        mono: spec.mono,
      });
      rec.texts.push(rec.title);
    }
    if (spec.subtitle) {
      rec.subtitle = makeText(g, cx, spec.y + (spec.title ? 88 : spec.h / 2 + 18), spec.subtitle, {
        size: spec.subtitleSize || 24, fill: spec.subtitleFill || "ink", mono: spec.subtitleMono,
      });
      rec.texts.push(rec.subtitle);
    }
    if (hasLines) {
      const startY = spec.title || spec.text ? spec.y + 92 : spec.y + 48;
      spec.lines.forEach((line, i) => {
        const t = makeText(g, cx, startY + i * 32, line.text || line, {
          size: line.size || 23, fill: line.fill || (i === 0 ? spec.stroke : "ink"), mono: line.mono,
        });
        rec.texts.push(t);
      });
    }
    if (spec.badge) {
      const bw = spec.badgeW || 160, bh = spec.badgeH || 34;
      rec.badge = rrect(g, cx - bw / 2, spec.y + spec.h - 54, bw, bh, {
        seed: seed + 9, stroke: color(spec.badgeStroke, theme.dim), sw: 1.3, radius: 17, roughness: 1.0,
      });
      rec.paths.push(...rec.badge.paths);
      rec.badgeText = makeText(g, cx, spec.y + spec.h - 36, spec.badge, { size: 19, fill: "muted" });
      rec.texts.push(rec.badgeText);
    }
    return register(spec.id, rec);
  }

  function targetNode(rec) {
    return rec.node || rec.g;
  }

  function applyAnimation(tl, anim) {
    const rec = registry[anim.target];
    const at = anim.at == null ? 0 : anim.at;
    const dur = anim.duration;

    if (anim.type === "staggerFade") {
      (anim.targets || []).forEach((id, i) => {
        const r = registry[id];
        if (!r) return;
        const nodes = r.texts && r.texts.length ? r.texts : [targetNode(r)];
        nodes.forEach((n) => fadeIn(tl, n, at + i * (anim.each || 0.08), dur || 0.4, anim.dy == null ? 8 : anim.dy));
      });
      return;
    }
    if (!rec) return;

    if (anim.type === "draw") {
      if (rec.kind === "arrow" && rec.strokeRec) {
        drawIn(tl, rec.strokeRec.paths, at, dur || 0.6);
        (rec.heads || []).forEach((h) => drawIn(tl, h.paths, at + (dur || 0.6) * 0.8, (dur || 0.6) * 0.3));
      } else {
        drawIn(tl, rec.paths || [], at, dur || 0.6);
      }
      return;
    }
    if (anim.type === "fade") {
      const nodes = anim.textsOnly ? rec.texts : [targetNode(rec)];
      nodes.forEach((n) => fadeIn(tl, n, at, dur || 0.4, anim.dy == null ? 8 : anim.dy));
      return;
    }
    if (anim.type === "pop") {
      const nodes = anim.textsOnly && rec.texts && rec.texts.length ? rec.texts : [targetNode(rec)];
      nodes.forEach((n) => popIn(tl, n, at, dur || 0.45));
      return;
    }
    if (anim.type === "fadeOut") {
      tl.to(targetNode(rec), { opacity: 0, duration: dur || 0.45, ease: "power1.in" }, at);
      return;
    }
    if (anim.type === "hide") {
      tl.set(targetNode(rec), { opacity: 0 }, at);
      return;
    }
    if (anim.type === "pulse") {
      const node = rec.badgeText || rec.texts[0] || targetNode(rec);
      tl.to(node, { opacity: 0.5, duration: dur || 0.45, yoyo: true, repeat: anim.repeat == null ? 7 : anim.repeat, ease: "sine.inOut" }, at);
      return;
    }
    if (anim.type === "packet") {
      const pk = rec.packet || rec.node;
      const guide = (anim.path && registry[anim.path] && registry[anim.path].guide) || rec.guide;
      if (!pk || !guide) return;
      const reverse = !!anim.reverse;
      tl.set(pk, { opacity: 1 }, at);
      tl.to(pk, {
        motionPath: { path: guide, align: guide, alignOrigin: [0.5, 0.5], start: reverse ? 1 : 0, end: reverse ? 0 : 1 },
        duration: dur || 0.9, ease: "power1.inOut",
      }, at);
      tl.set(pk, { opacity: 0 }, at + (dur || 0.9));
      return;
    }
    if (anim.type === "fill") {
      if (!rec.clipRect) return;
      const from = anim.from == null ? rec.value || 0 : anim.from;
      const to = anim.to == null ? 1 : anim.to;
      rec.clipRect.setAttribute("width", String(from * rec.maxWidth));
      tl.to(rec.clipRect, { attr: { width: to * rec.maxWidth }, duration: dur || 0.6, ease: anim.ease || "power2.out" }, at);
      return;
    }
    if (anim.type === "setText") {
      const node = rec.label || rec.title || rec.text || rec.texts[0];
      if (!node) return;
      tl.call(() => { node.textContent = anim.text; }, null, at);
    }
  }

  function autoAnimate(tl, scene) {
    let t = 0.12;
    const walk = (elements) => {
      for (const spec of elements || []) {
        const rec = registry[spec.id];
        if (!rec) continue;
        if (spec.type === "group") {
          walk(spec.elements);
          continue;
        }
        if (spec.type === "packet") continue;
        if (rec.paths && rec.paths.length) {
          applyAnimation(tl, { type: "draw", target: spec.id, at: t, duration: 0.55 });
          t += 0.18;
        }
        if (rec.texts && rec.texts.length) {
          rec.texts.forEach((n, i) => fadeIn(tl, n, t + i * 0.06, 0.35));
          t += 0.16;
        } else if (spec.type === "text") {
          fadeIn(tl, rec.text, t, 0.4);
          t += 0.16;
        }
      }
    };
    walk(scene.elements);
  }

  function hideInitial(scene) {
    const keepVisible = new Set();
    (scene.animations || []).forEach((a) => {
      if (a.type === "hide") return;
    });
    Object.values(registry).forEach((rec) => {
      if (rec.kind === "packet") return;
      if (rec.texts) rec.texts.forEach((n) => gsap.set(n, { opacity: 0 }));
      if (rec.kind === "text" && rec.text) gsap.set(rec.text, { opacity: 0 });
      if (rec.kind === "bar" && rec.fill) {
        /* fill stays drawn; clip hides it */
      }
    });
    return keepVisible;
  }

  function clear() {
    while (root.firstChild) root.removeChild(root.firstChild);
    registry = {};
    clipSeq = 0;
    if (timeline) {
      timeline.kill();
      timeline = null;
    }
  }

  window.__loadScene = function (payload) {
    clear();
    theme = { ...DEFAULT_THEME, ...(payload.theme || {}) };
    assetBase = payload.assetBase || "";
    const width = payload.width || 1280;
    const height = payload.height || 720;
    stage.setAttribute("width", width);
    stage.setAttribute("height", height);
    stage.setAttribute("viewBox", "0 0 " + width + " " + height);
    bg.setAttribute("width", width);
    bg.setAttribute("height", height);
    bg.setAttribute("fill", theme.bg);
    document.body.style.width = width + "px";
    document.body.style.height = height + "px";
    document.body.style.background = theme.bg;

    const scene = payload.scene;
    (scene.elements || []).forEach((spec) => renderElement(spec, root));

    Object.values(registry).forEach((rec) => {
      if (rec.paths && rec.paths.length) prepDraw(rec.paths, rec.kind === "bar");
    });
    hideInitial(scene);

    const tl = gsap.timeline({ paused: true });
    const transition = scene.transition || "fade";
    if (transition === "fade") gsap.set(root, { opacity: 0 });
    else gsap.set(root, { opacity: 1 });

    if (transition === "fade") tl.to(root, { opacity: 1, duration: 0.28, ease: "power1.out" }, 0);

    if (scene.animations && scene.animations.length) {
      scene.animations.forEach((anim) => applyAnimation(tl, anim));
    } else {
      autoAnimate(tl, scene);
    }

    const dur = scene.duration;
    if (transition === "fade") {
      tl.to(root, { opacity: 0, duration: 0.4, ease: "power1.in" }, Math.max(0, dur - 0.4));
    }
    tl.set({}, {}, dur);
    timeline = tl;
    window.__tl = tl;
    window.__sceneDuration = dur;
    return { duration: dur, ids: Object.keys(registry) };
  };

  window.__seekToTime = function (t) {
    if (!timeline) return;
    timeline.seek(Math.max(0, t), false);
  };

  window.__seekToFrame = function (i, fps) {
    window.__seekToTime(i / (fps || 30));
  };

  window.__ready = document.fonts.ready.then(async () => {
    await Promise.all([
      document.fonts.load('40px "Virgil"'),
      document.fonts.load('18px "JBMono"'),
    ]);
    window.__fontsLoaded = document.fonts.check('40px "Virgil"');
    return true;
  });
})();
