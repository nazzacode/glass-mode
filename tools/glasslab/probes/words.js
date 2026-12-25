// words: where each piece of text is and the colour it is drawn in → [{key, sel, near, faded, x, y, w, h, fg}] in viewport px.
// Python holds the colour against the pixels of the screenshot (job.unseen). The text probe works out the ground from
// styles, and a panel that ignores the pointer, or a photo, is invisible to it; pixels can't be fooled.
(() => {
  const near = e => { const l = []; for (let x = e.parentElement; x && x !== document.body && l.length < 5; x = x.parentElement) {
    const id = x.dataset.testid ? `[data-testid="${x.dataset.testid}"]` : ''; if (x.id || x.className || id || x.getAttribute('role')) l.push(label(x) + id); } return l; };
  const out = []; const tw = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n; (n = tw.nextNode()) && out.length < 500;) {
    const t = n.textContent.trim(), e = n.parentElement; if (!e || !/[\p{L}\p{N}]/u.test(t)) continue;
    const s = getComputedStyle(e); if (s.visibility !== 'visible' || opacity(e) < .5 || /text/.test(s.backgroundClip) || s.pointerEvents === 'none') continue;
    const g = document.createRange(); g.selectNodeContents(n); const r = g.getClientRects()[0];
    if (!r || r.width < 8 || r.height < 8 || r.left < 0 || r.top < 0 || r.right > W || r.bottom > H) continue;
    const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); if (!top || !(e.contains(top) || top.contains(e))) continue;
    out.push({ key: path(e) + '|' + t.slice(0, 24), sel: label(e), near: near(e), faded: opacity(e) < .98, x: r.left, y: r.top, w: r.width, h: r.height, fg: rgba(s.webkitTextFillColor) || rgba(s.color) });
  }
  return JSON.stringify(out);
})
