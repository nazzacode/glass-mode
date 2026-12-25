// ground: does the text at these points stand on something the text probe can't weigh — a picture element, or a panel that
// ignores the pointer (no hit test finds it)? args: points [[x, y], …] → [bool, …]. Readability there is judged by pixels.
((points) => {
  const stack = ([x, y]) => document.elementsFromPoint(x, y);
  const before = points.map(p => new Set(stack(p)));
  const all = new CSSStyleSheet(); all.replaceSync('*, *::before, *::after { pointer-events: auto !important }');
  const had = document.adoptedStyleSheets; document.adoptedStyleSheets = [...had, all];
  try {
    return JSON.stringify(points.map((p, i) => { for (const e of stack(p)) {
      if (/^(IMG|VIDEO|CANVAS)$/.test(e.tagName)) return true;
      if ((rgba(getComputedStyle(e).backgroundColor) || [0, 0, 0, 0])[3] * opacity(e) >= .8) return !before[i].has(e);
    } return false; }));
  } finally { document.adoptedStyleSheets = had; }
})
