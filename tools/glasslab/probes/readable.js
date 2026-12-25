// readable: every layer on screen that holds text and lies over content (menus, dialogs, tooltips, drawers, sticky bars;
// open shadow roots too) → [{sel, rect, through, blur, under, kind}]. through = how much of what's beneath shows, 0–1.
// A layer is fine when what's beneath is blurred for real (_lib frosted) or hardly shows. Independent of the extension's
// own guard (src/main/modules/Guard.ts), so it can fail it.
(() => {
  const all = []; const walk = r => { for (const e of r.querySelectorAll('*')) { all.push(e); if (e.shadowRoot) walk(e.shadowRoot); } };
  walk(document.body);
  const ROLE = '[role=dialog], [role=alertdialog], [role=menu], [role=listbox], [role=tooltip], dialog[open]';
  const role = e => topLayer(e) || e.matches(ROLE);
  const alpha = e => { const s = getComputedStyle(e); if (/url|gradient/.test(s.backgroundImage) && !/rgba?\([^)]*, 0\)|transparent/.test(s.backgroundImage)) return 1; return (rgba(s.backgroundColor) || [0, 0, 0, 0])[3]; };
  const words = e => [...e.childNodes].some(n => n.nodeType === 3 && n.textContent.trim().length > 1);
  const picture = e => /^(IMG|VIDEO|CANVAS)$/.test(e.tagName);
  const inside = (a, b) => { for (let x = b; x; x = up(x)) if (x === a) return true; return false; };
  // elementsFromPoint, through open shadow roots
  const at = (x, y, root = document) => root.elementsFromPoint(x, y).flatMap(e => e.shadowRoot && e.shadowRoot !== root ? [...at(x, y, e.shadowRoot).filter(i => i.getRootNode() === e.shadowRoot), e] : [e]);
  const moved = e => { for (let x = e; x; x = up(x)) if (x.scrollTop > 0) return true; return document.scrollingElement.scrollTop > 0; };
  const kindOf = e => { if (role(e)) return 'popup'; const p = getComputedStyle(e).position;
    if (p === 'fixed' || p === 'sticky') return e.clientWidth >= W / 2 || e.clientHeight >= H / 2 ? 'bar' : 'float'; if (p !== 'absolute') return null;
    const s = getComputedStyle(e); return s.zIndex !== 'auto' || s.boxShadow !== 'none' || alpha(e) > .02 || s.backdropFilter !== 'none' || parseFloat(s.borderTopWidth) > 0 ? 'float' : null; };
  const out = [];
  for (const e of all) {
    const kind = kindOf(e); if (!kind || !onScreen(e) || opacity(e) < .5) continue;
    const r = e.getBoundingClientRect(), share = r.width * r.height / (W * H);
    if (r.width < 60 || r.height < 18 || share < .001 || share > .85) continue;
    if (!(e.innerText || (e.shadowRoot && e.shadowRoot.textContent) || '').trim()) continue;
    // content inside the same small container is the site's own composition (a caption on its card), not a page under a layer
    const home = kind === 'float' && e.offsetParent, hr = home && home.getBoundingClientRect();
    const own = home && home !== document.body && hr.width * hr.height < .5 * W * H ? home : e;
    let worst = null, n = 0;
    for (let i = 1; i <= 6; i++) for (let j = 1; j <= 5; j++) {
      const x = Math.max(r.left, 0) + (Math.min(r.right, W) - Math.max(r.left, 0)) * i / 7, y = Math.max(r.top, 0) + (Math.min(r.bottom, H) - Math.max(r.top, 0)) * j / 6;
      const stack = at(x, y), k = stack.findIndex(s => inside(e, s)); if (k < 0) continue;
      let clear = 1;
      for (const s of stack.slice(k)) {
        const mine = inside(e, s);
        if (!mine && !inside(s, e) && !inside(own, s) && (words(s) || picture(s)) && (kind !== 'bar' || moved(s))) {
          n++; if (!worst || clear > worst.clear) worst = { clear, under: label(s), top: stack[k] }; break; }
        clear *= 1 - alpha(s) * opacity(s); if (clear < .02) break;
      }
    }
    if (!worst) continue;
    let paint = worst.top; // blur sits on the painted panel or on any wrapper up to the layer
    let blur = false; for (let x = paint; x && !blur; x = x === e ? null : up(x)) blur = getComputedStyle(x).backdropFilter !== 'none' && frosted(x);
    blur = blur || frosted(e);
    out.push({ fade: +(1 - opacity(e)).toFixed(2), sel: path(e), label: label(e), kind, rect: rectOf(e), through: +worst.clear.toFixed(2), blur, under: worst.under, n });
  }
  return JSON.stringify(out);
})
