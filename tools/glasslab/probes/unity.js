// unity: topmost painted surface on a grid vs glass.css tier colours; returns shared fg colours too.
// args: scopes — optional selectors (explore layers): 8×6 grid inside each root's rect
((scopes) => {
  const P = c => rgba(c);   // _lib: any CSS colour (incl. oklch) → [r, g, b, a] | null
  const probe = document.createElement('i'); probe.style.cssText = 'position:fixed;left:-9px;width:1px;height:1px'; document.body.append(probe);
  // !important: sites force colours with "body * { … !important }" — the reference must still read the tokens
  const tok = v => { probe.style.setProperty('background-color', `var(${v})`, 'important'); return P(getComputedStyle(probe).backgroundColor); };
  const tiers = ['--g-frame', '--g-window', '--g-content', '--g-content-abs', '--g-popover', '--g-card', '--g-fill', '--g-fill-hover',
    '--g-fill-selected', '--g-paper', '--g-inverse', '--g-scrim'].map(t => [t, tok(t)]).filter(x => x[1]);
  const fgs = ['--g-fg', '--g-fg-2', '--g-fg-3'].map(t => { probe.style.setProperty('color', `var(${t})`, 'important'); return P(getComputedStyle(probe).color); });
  probe.remove();
  // tier colours are exact computed values → tight match (#fff must not pass as paper rgba(250,250,252,.97))
  const near = (a, b, tc = 3, ta = .015) => Math.abs(a[0]-b[0]) <= tc && Math.abs(a[1]-b[1]) <= tc && Math.abs(a[2]-b[2]) <= tc && Math.abs(a[3]-b[3]) <= ta;
  const tally = {}, foreign = new Map(), slabs = new Set(); let ok = 0, bad = 0, unmeasured = 0;
  const grids = scopes && scopes.length
    ? scopes.map(s => document.querySelector(s)).filter(Boolean).map(root => [root, root.getBoundingClientRect(), 8, 6])
    : [[null, { left: 0, top: 0, width: W, height: H }, 20, 14]];
  for (const [root, r, nx, ny] of grids) for (let i = 0; i < nx; i++) for (let j = 0; j < ny; j++) {
    const x = Math.min(W - 1, Math.max(0, r.left + (i + .5) * r.width / nx)), y = Math.min(H - 1, Math.max(0, r.top + (j + .5) * r.height / ny));
    for (const e of document.elementsFromPoint(x, y)) {
      // scoped: a clear layer shows what's beneath → that surface counts. <html> is the canvas (auto glass tints it);
      // nothing painted at all = the desktop itself shows: clear glass, not a foreign surface
      if (e === document.documentElement) { const c = P(getComputedStyle(e).backgroundColor);
        if (!c || c[3] < .02) { ok++; tally.clear = (tally.clear || 0) + 1; break; } }
      const cs = getComputedStyle(e);
      if (e.tagName === 'IFRAME') { unmeasured++; break; }   // cross-origin frames: can't see in → not a fail, not a pass
      if (/^(IMG|VIDEO|CANVAS|SVG|PICTURE)$/.test(e.tagName) || (cs.backgroundImage !== 'none' && !cs.backgroundImage.includes('gradient'))) break;
      if (e.dataset.tzFrost) { ok++; tally.guard = (tally.guard || 0) + 1; break; }   // painted by the readable-layers guard: ours
      const c = P(cs.backgroundColor); if (!c || c[3] * opacity(e) < .15) continue;  // thin overlays (state layers) aren't surfaces
      // site data colour (event chip, label, avatar) set inline — exempt when chip-sized; not keyword/var values (background:
      // inherit wrappers). Big inline surfaces are JS-painted panels (Linear lane headers, 615×35) → judged like any other
      const er = e.getBoundingClientRect();
      if (/background(-color)?\s*:(?!\s*(inherit|initial|unset|transparent|none|var\())/i.test(e.getAttribute('style') || '')
          && er.width * er.height < 6000 && er.width < 260) break;
      const t = tiers.find(([, v]) => near(c, v));
      if (t) { ok++; tally[t[0]] = (tally[t[0]] || 0) + 1; }
      else { bad++; slabs.add(e); const k = (c[3] < 1 ? `rgba(${c.join(', ')})` : css(c)) + ' ' + e.tagName.toLowerCase() + (e.getAttribute('role') ? `[role=${e.getAttribute('role')}]` : '')
        + [...e.classList].slice(0, 2).map(x => '.' + x).join(''); foreign.set(k, (foreign.get(k) || 0) + 1); }
      break;
    }
  }
  // nothing measurable (iframe-only layer) → n/a counts as pass; reported as unmeasured
  // slab: the biggest single foreign element (viewport share, clipped). One big leftover panel fails the page even
  // when the grid average passes (Linear's Agent composer: 93 % surface, a black box in the middle)
  const vis = e => { const r = e.getBoundingClientRect(); return Math.max(0, Math.min(r.right, W) - Math.max(r.left, 0)) * Math.max(0, Math.min(r.bottom, H) - Math.max(r.top, 0)) / (W * H); };
  const big = [...slabs].map(e => [vis(e), e]).sort((a, b) => b[0] - a[0])[0];
  return JSON.stringify({ surface: ok + bad ? ok / (ok + bad) : 1, unmeasured, tiers: tally,
    slab: big ? +big[0].toFixed(4) : 0, slab_el: big ? path(big[1]) : null,
    foreign: [...foreign].sort((a, b) => b[1] - a[1]).slice(0, 6), fgs: fgs.map(f => f && f.slice(0, 3)) });
})
