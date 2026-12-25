// fields: can you read what you type? The text probe sees text nodes only; a field's own text and placeholder are neither.
// Per visible text field or select: its colour against the paint under it, over the darkest and brightest backdrop
// → [{sel, what, ratio}] for those below `min` (WCAG ratio). args: bounds ([[r,g,b], …]), min
((bounds, min) => {
  const over = (f, b) => f[3] >= 1 ? f : [0, 1, 2].map(i => f[i] * f[3] + b[i] * (1 - f[3])).concat(1);
  const lum = c => { const [r, g, b] = c.map(v => { v /= 255; return v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; }); return .2126 * r + .7152 * g + .0722 * b; };
  const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + .05) / (y + .05); };
  const out = [];
  for (const e of document.querySelectorAll('input:not([type]), input[type=text], input[type=search], input[type=email], input[type=url], input[type=tel], input[type=number], input[type=password], textarea, select')) {
    if (!onScreen(e) || e.disabled || opacity(e) < .5) continue;
    const r = e.getBoundingClientRect(); if (r.width < 40 || r.height < 14) continue;
    const x = Math.min(W - 2, Math.max(1, r.left + r.width / 2)), y = Math.min(H - 2, Math.max(1, r.top + r.height / 2));
    const all = document.elementsFromPoint(x, y), at = all.indexOf(e); if (at < 0) continue;
    const stack = all.slice(at); if (stack.some(s => /url\(/.test(getComputedStyle(s).backgroundImage) && s !== e)) continue;     // on a photo: can't say
    const paints = stack.map(s => rgba(getComputedStyle(s).backgroundColor)).filter(Boolean).reverse();
    const worst = color => { const c = rgba(color); if (!c) return 0; return Math.min(...bounds.map(b => { const bg = paints.reduce((under, p) => over(p, under), [...b, 1]); return ratio(over(c, bg), bg); })); };
    const typed = worst(getComputedStyle(e).color), hint = e.placeholder && !e.value ? worst(getComputedStyle(e, '::placeholder').color) : 99;
    if (typed < min) out.push({ sel: label(e), what: 'typed text', ratio: +typed.toFixed(1) });
    else if (hint < min * .6) out.push({ sel: label(e), what: 'placeholder', ratio: +hint.toFixed(1) });
  }
  return JSON.stringify(out);
})
