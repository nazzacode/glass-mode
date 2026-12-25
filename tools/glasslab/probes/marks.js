// marks: logos and icons a visitor steers by → [{key, sel, near, kind: img|svg|mask|background, rect}]. Counted: small artwork in
// headers, nav, buttons and links, and anything called a logo (customer strips). What is visible is decided by pixels (marks.py)
(() => {
  const PLACE = 'header, nav, button, a, [role=banner], [role=navigation], [role=button], [role=tab], [role=menuitem]';
  const named = e => /logo|wordmark|brand/i.test([e.id, e.getAttribute('class'), e.getAttribute('alt'), e.getAttribute('aria-label'), e.currentSrc && !/^data:/.test(e.currentSrc) ? new URL(e.currentSrc, location.href).pathname : ''].join(' '));
  const near = e => { const l = []; for (let x = e.parentElement; x && x !== document.body && l.length < 5; x = x.parentElement) if (x.id || x.className || x.getAttribute('role')) l.push(label(x)); return l; };
  // something painted lies on it → hidden natively too. Artwork that ignores the pointer isn't in the hit test: then its nearest box counts
  const covered = (e, r) => { for (const o of document.elementsFromPoint(r.left + r.width / 2, r.top + r.height / 2)) {
    if (o === e || o.contains(e) || e.contains(o)) return false;
    if ((rgba(getComputedStyle(o).backgroundColor) || [0, 0, 0, 0])[3] * opacity(o) > .3) return true; } return false; };
  // words drawn in the same box are judged elsewhere (words.js): their boxes, so the pixels can be left out
  const words = e => { const l = [], tw = document.createTreeWalker(e, NodeFilter.SHOW_TEXT); for (let n; (n = tw.nextNode()) && l.length < 12;) if (n.textContent.trim()) {
    const r = document.createRange(); r.selectNodeContents(n); for (const b of r.getClientRects()) l.push([b.left, b.top, b.width, b.height]); } return l; };
  const out = [], roots = [document.body];
  for (const r of roots) for (const e of r.querySelectorAll('*')) if (e.shadowRoot) roots.push(e.shadowRoot);
  const add = (e, kind) => { const r = e.getBoundingClientRect();
    if (r.width < 8 || r.height < 8 || r.width > 400 || r.height > 120 || r.left < 0 || r.top < 0 || r.right > W || r.bottom > H) return;
    if (!onScreen(e) || opacity(e) < .3 || out.length >= 200 || !(e.closest(PLACE) || named(e) || (e.parentElement && named(e.parentElement))) || covered(e, r)) return;
    out.push({ key: [path(e), kind, e.currentSrc || ''].join('|'), sel: label(e), near: near(e), kind, words: kind === 'background' ? words(e) : [], rect: [r.left, r.top, r.width, r.height] }); };
  const art = s => s && s !== 'none' && /url\(/.test(s);
  for (const root of roots) for (const e of root.querySelectorAll('*')) {
    if (e.tagName === 'IMG') { if (e.complete && e.naturalWidth) add(e, 'img'); continue; }
    if (e.tagName.toLowerCase() === 'svg') { if (!e.parentElement || !e.parentElement.closest('svg')) add(e, 'svg'); continue; }
    if (e.closest('svg')) continue;
    for (const pe of [null, '::before', '::after']) { const s = getComputedStyle(e, pe); if (pe && s.content === 'none') continue;
      if (art(s.maskImage)) { add(e, 'mask'); break; } if (art(s.backgroundImage)) { add(e, 'background'); break; } } }
  return JSON.stringify(out);
})
