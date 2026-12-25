// boxes: where the page draws text and line art, whatever covers it → [{sel, t, kind: text|mark, n, rect}]. The pixels
// decide if it can be read (metrics.legible): the native render says what was visible, so nothing is skipped here
(() => {
  const out = [], roots = [document.body];
  for (const r of roots) for (const e of r.querySelectorAll('*')) if (e.shadowRoot) roots.push(e.shadowRoot);
  // something painted lies over it (a cookie dialog): not visible natively either. A clear overlay (a stretched link) doesn't count
  const covered = (e, r) => [.1, .5, .9].some(k => { const x = r.left + r.width * k, y = r.top + r.height / 2;
    for (const o of document.elementsFromPoint(x, y)) { if (o === e || o.contains(e) || e.contains(o) || o.shadowRoot) return false;
      if ((rgba(getComputedStyle(o).backgroundColor) || [0, 0, 0, 0])[3] * opacity(o) > .3) return true; } return false; });
  // screen-reader text, shown by nobody
  const clipped = e => { for (let x = e, d = 0; x && d < 4; x = x.parentElement, d++) { const s = getComputedStyle(x), b = x.getBoundingClientRect();
    if ((s.clip && s.clip !== 'auto') || /^inset\((50|100)%/.test(s.clipPath) || (Math.min(b.width, b.height) <= 2 && s.overflow !== 'visible')) return true; } return false; };
  const add = (e, r, kind, t, n) => { if (r.width > 4 && r.height > 6 && r.left >= 0 && r.top >= 0 && r.right <= W && r.bottom <= H && r.width * r.height < .3 * W * H && !covered(e, r))
    out.push({ sel: label(e), t, kind, n, rect: [r.left, r.top, r.width, r.height].map(v => Math.round(v)) }); };
  for (const root of roots) { const tw = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let n; (n = tw.nextNode()) && out.length < 700;) { const t = n.textContent.trim(), e = n.parentElement;
    if (t.length < 2 || !e || /^(SCRIPT|STYLE|NOSCRIPT)$/.test(e.tagName) || !onScreen(e) || opacity(e) < .5 || clipped(e)) continue;
    const r = document.createRange(); r.selectNodeContents(n);
    for (const b of [...r.getClientRects()].slice(0, 4)) add(e, b, 'text', t.slice(0, 40), Math.min(200, t.length)); } }
  for (const e of roots.flatMap(r => [...r.querySelectorAll('svg')])) if (onScreen(e) && opacity(e) >= .5) add(e, e.getBoundingClientRect(), 'mark', e.getAttribute('aria-label') || '', 1);
  return JSON.stringify(out);
})
