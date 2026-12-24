/* Lightweight syntax highlighter for explainer code panels. */
(function (root) {
  const KEYWORDS = {
    json: [],
    js: ["const", "let", "var", "function", "return", "if", "else", "for", "while", "class", "new", "await", "async", "import", "from", "export", "default", "true", "false", "null", "undefined"],
    python: ["def", "return", "if", "elif", "else", "for", "while", "class", "import", "from", "as", "with", "try", "except", "True", "False", "None", "and", "or", "not", "in", "is", "lambda", "yield", "async", "await"],
    bash: ["if", "then", "fi", "for", "do", "done", "export", "echo", "cd"],
  };

  function tokenizeLine(line, lang, theme) {
    const spans = [];
    const push = (t, fill) => { if (t) spans.push({ t, fill }); };
    if (!line) {
      push(" ", theme.ink);
      return spans;
    }
    if (lang === "json") {
      const re = /("(?:\\.|[^"\\])*")(\s*:)?|(-?\d+(?:\.\d+)?)|([{}\[\],])|(\s+)|([^\s]+)/g;
      let m;
      while ((m = re.exec(line))) {
        if (m[1] && m[2]) {
          push(m[1], theme.cyan);
          push(m[2], theme.muted);
        } else if (m[1]) push(m[1], theme.string);
        else if (m[3]) push(m[3], theme.amber);
        else if (m[4]) push(m[4], theme.muted);
        else if (m[5]) push(m[5], theme.ink);
        else push(m[6], theme.ink);
      }
      return spans;
    }

    const keywords = new Set(KEYWORDS[lang] || KEYWORDS.js);
    const re = /(\/\/.*|#.*)|("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')|(\b\d+(?:\.\d+)?\b)|(\b[A-Za-z_][A-Za-z0-9_]*\b)|(\s+)|(.)/g;
    let m;
    while ((m = re.exec(line))) {
      if (m[1]) push(m[1], theme.comment);
      else if (m[2]) push(m[2], theme.string);
      else if (m[3]) push(m[3], theme.amber);
      else if (m[4]) push(m[4], keywords.has(m[4]) ? theme.keyword : theme.ink);
      else if (m[5]) push(m[5], theme.ink);
      else push(m[6], theme.muted);
    }
    return spans;
  }

  function highlight(code, lang, theme) {
    const lines = String(code).replace(/\t/g, "  ").split("\n");
    return lines.map((line) => {
      const spans = tokenizeLine(line, lang || "js", theme);
      return spans.map((s) => ({ ...s, t: s.t.replace(/ /g, "\u00a0") }));
    });
  }

  root.ExplainerHighlight = { highlight, tokenizeLine };
})(window);
