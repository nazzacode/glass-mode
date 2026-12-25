"""logos and icons: could it be seen on the site itself, and still on glass? From pixels alone, like metrics.legible.

Ink = the pixels of the mark that stand out from what surrounds its box in the site's own render. The same pixels are then
held against what now lies between and around them, over the darkest and the brightest wallpaper. Judged pixel by pixel, because half
a logo can go (a dark wordmark beside a coloured symbol). A mark is lost when over 40 % of its ink falls below 3:1 (unless it
keeps 80 % of its ratio: a site's own 3.1:1 orange isn't our loss, the same margin as metrics.legible), or when
the ratio fell and it keeps less than half its contrast (APCA: WCAG ratios aren't linear, 21:1 → 10:1 looks nearly the same)."""
import asyncio

import numpy as np

from .metrics import alpha_map, lightness

SEEN, LEAST, NEAR, SHARE, KEEP = 2.0, 3.0, 0.8, 0.4, 0.5      # grey customer logos sit at 2.9:1 on their own site
RING = 4        # px around the box that count as its ground
# endless animations hold still, finite ones (fades, transitions) jump to their end: a logo caught half-faded isn't lost
STAY = """(on => { for (const a of document.getAnimations()) { if (!on) { if (a.__gl) a.play(); } else if (a.playState === 'running') {
  if (a.effect && a.effect.getComputedTiming().endTime === Infinity) { a.__gl = true; a.pause(); } else try { a.finish(); } catch {} } } })(%s)"""


def luminance(px):
    c = px / 255
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4) @ np.array([0.2126, 0.7152, 0.0722], dtype=np.float32)


def ratio(a, b):
    return (np.maximum(a, b) + 0.05) / (np.minimum(a, b) + 0.05)


def lc(y, bg):
    """|APCA| of drawn pixels on a ground, both in metrics.lightness"""
    v = np.where(bg > y, bg ** 0.56 - y ** 0.57, y ** 0.62 - bg ** 0.65) * 1.14
    return np.where(v < 0.1, 0, v - 0.027) * 100


def crop(px, rect):
    """(pixels of the box, its surroundings) as flat lists of colours"""
    x, y, w, h = (int(round(v)) for v in rect)
    X, Y = max(0, x - RING), max(0, y - RING)
    big = px[Y:y + h + RING, X:x + w + RING]
    ring = np.ones(big.shape[:2], bool)
    ring[y - Y:y - Y + h, x - X:x - X + w] = False
    return px[y:y + h, x:x + w].reshape(-1, 3), big[ring]


def judge(rect, native, renders, words=()):
    """→ None (nothing to see natively) or {native, glass: median contrast of its ink, lost}"""
    box, ring = crop(native, rect)
    if not len(box) or not len(ring):
        return None
    ground = np.median(box if words else ring, axis=0)     # a box with words in it holds its own ground
    was = ratio(luminance(box), luminance(ground))
    x, y, w, h = (int(round(v)) for v in rect)
    art = np.ones(native[y:y + h, x:x + w].shape[:2], bool)
    for X, Y, W, H in words:
        art[max(0, int(Y) - y):max(0, int(Y + H) + 1 - y), max(0, int(X) - x):max(0, int(X + W) + 1 - x)] = False
    was = np.where(art.reshape(-1), was, 1.0)
    if (was >= SEEN).sum() < 12:
        return None
    ink = was >= max(SEEN, 0.6 * np.percentile(was[was >= SEEN], 90))   # its body, not the soft edge
    blank = was < 1.3       # between the ink: artwork that brings its own white tile along still stands on white
    filled = (was >= 1.15).mean() > 0.5     # a tile, a flag
    worst = None
    for px in renders:
        now, around = crop(px, rect)
        g = np.median(now[blank] if blank.mean() >= 0.15 else around, axis=0)
        r = ratio(luminance(now[ink]), luminance(g))
        gone = r < np.minimum(LEAST, NEAR * was[ink])
        kept = np.median(lc(lightness(now[ink]), lightness(g[None])[0])) / max(1.0, np.median(lc(lightness(box[ink]), lightness(ground[None])[0])))
        lost = bool(gone.mean() > SHARE or (kept < KEEP and np.median(r) < KEEP * np.median(was[ink])))
        if lost and filled and (ratio(luminance(now), luminance(g)) >= LEAST).mean() > 0.1:  # its dark parts melt into the page, what is drawn on it stays
            lost = False
        v = {"native": round(float(np.median(was[ink])), 1), "glass": round(float(np.median(r)), 1), "gone": round(float(gone.mean()), 2),
             "on": [int(c) for c in g], "lost": lost}
        if worst is None or (v["lost"], -v["glass"]) > (worst["lost"], -worst["glass"]):
            worst = v
    return worst


def lost(marks, native, still, black, white, bounds):
    """marks seen on the site itself and not on glass, plus how many were judged → (count, [mark])"""
    arr = lambda im: np.asarray(im.convert("RGB"), dtype=np.float32)
    N, S, B, a = arr(native), arr(still), arr(black), alpha_map(black, white)[..., None]
    renders = [B + (1 - a) * np.array(b, dtype=np.float32) for b in bounds]
    n, out = 0, []
    for m in marks:
        if np.abs(crop(N, m["rect"])[0] - crop(S, m["rect"])[0]).mean() > 6:    # moves by script: nothing to compare
            continue
        if v := judge(m["rect"], N, renders, m["words"]):
            n += 1
            if v.pop("lost"):
                out.append({**{k: m[k] for k in ("sel", "near", "kind", "rect")}, **v})
    return n, sorted(out, key=lambda m: m["glass"])


async def measure(pg, bounds):
    """→ (count, lost). What looks lost is looked at twice: logo walls swap their pictures while we watch"""
    n, first = await once(pg, bounds)
    if not first:
        return n, first
    await asyncio.sleep(1.5)
    n, again = await once(pg, bounds)
    seen = {(m["sel"], m["kind"], round(m["rect"][0]), round(m["rect"][1])) for m in first}
    return n, [m for m in again if (m["sel"], m["kind"], round(m["rect"][0]), round(m["rect"][1])) in seen]


async def once(pg, bounds):
    """the page as it stands. Animations hold still meanwhile; a mark must be in the same place in both renders"""
    await pg.eval(STAY % "true")
    try:
        await pg.detach_styles()
        was, native = await pg.probe("marks") or [], await pg.shot()
        still = await pg.shot()
        await pg.attach_styles()
        await pg.eval(STAY % "true")
        now = {m["key"]: m["rect"] for m in await pg.probe("marks") or []}
        same = [m for m in was if m["key"] in now and max(abs(p - q) for p, q in zip(m["rect"], now[m["key"]])) < 1.5]
        black, white = await pg.shot("#000"), await pg.shot("#fff")
        again = await pg.shot("#000")
        await pg.clear_backdrop()
        px = [np.asarray(i.convert("RGB"), dtype=np.float32) for i in (black, again)]
        same = [m for m in same if np.abs(crop(px[0], m["rect"])[0] - crop(px[1], m["rect"])[0]).mean() <= 6]
        return lost(same, native, still, black, white, bounds)
    finally:
        await pg.eval(STAY % "false")
        await asyncio.sleep(0.1)
