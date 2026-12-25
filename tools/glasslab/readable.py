"""glasslab readable: can every page and every layer on it be read? Signed out, any site, styled or not.

Per site: every piece of text and line art the native render shows, compared pixel by pixel with the glass render
(metrics.legible: nothing is skipped because a probe couldn't reach it), then every layer lying over content, as the page
is scrolled, its top navigation hovered and its safe menus opened (explore's read-only rules). A layer passes when what's
beneath is blurred for real or hardly shows (probes/readable.js). One row per site and theme; the share that passes is
the number to quote. Sites without a style are measured with auto glass on; --native measures them without glass."""
import asyncio, contextlib, json, re
from pathlib import Path

from . import explore, lab, suite
from .metrics import alpha_map, glass_share, legible

THROUGH = 0.1        # unblurred: at most this much of what's beneath may show
THROUGH_BLUR = 0.5   # blurred: the tint still has to carry the text
TEXT, MARKS = 0.95, 0.9  # share of the characters, of the icons and logos, that stay as readable as they were
HOVER = 6
PREFS = {"ui.prefersReducedMotion": 1}  # carousels hold still between the native and the glass picture
HOVERS = """JSON.stringify([...document.querySelectorAll('header a, header button, nav a, nav button, nav li, [role=banner] a')].map(e => e.getBoundingClientRect())
  .filter(r => r.width > 20 && r.height > 10 && r.top >= 0 && r.top < 160 && r.left >= 0 && r.right <= innerWidth).map(r => [r.left + r.width / 2, r.top + r.height / 2])
  .filter((p, i, a) => a.findIndex(q => Math.abs(q[0] - p[0]) < 30) === i).slice(0, %d))""" % HOVER
SCROLL = """(y => { const big = [document.scrollingElement, ...document.querySelectorAll('main, div, section')].filter(e => e && e.scrollHeight > e.clientHeight + 200
  && e.clientHeight > innerHeight * .5 && (e === document.scrollingElement || /auto|scroll/.test(getComputedStyle(e).overflowY)));
  big.slice(0, 4).forEach(e => e.scrollTop = y); })(%d)"""


def bad(l):
    """the layer's own opacity is the site's design: it isn't held against the pane"""
    return l["through"] - l["fade"] > (THROUGH_BLUR if l["blur"] else THROUGH) + 0.01


def sites(src):
    """URLs, or files with one URL per line (# = comment)"""
    lines = [x for s in src for x in (Path(s).read_text().splitlines() if Path(s).exists() else [s])]
    return [x.split("#")[0].strip() for x in lines if x.split("#")[0].strip()]


def name(url):
    return re.sub(r"[^a-z0-9]+", "-", re.sub(r"^https?://(www\.)?", "", url.lower())).strip("-")[:40]


async def layers(pg, seen, when, shot):
    for l in await pg.probe("readable") or []:
        k = (l["label"], l["kind"])
        if k not in seen or l["through"] > seen[k]["through"]:
            seen[k] = {**l, "when": when}
            if bad(l) and not shot.with_name(f"{shot.name}.{l['kind']}-{explore.slug(l['label'])}.png").exists():
                (await pg.shot()).save(shot.with_name(f"{shot.name}.{l['kind']}-{explore.slug(l['label'])}.png"))


async def walk(pg, seen, shot):
    """the layers a reader meets without clicking: on arrival, while scrolling, under the pointer in the top navigation"""
    await layers(pg, seen, "open", shot)
    for y in (500, 0):
        await pg.eval(SCROLL % y)
        await asyncio.sleep(0.8)
        await layers(pg, seen, "scroll", shot)
    for x, y in json.loads(await pg.eval(HOVERS) or "[]"):
        await pg.actions({"type": "pointer", "id": "mouse", "parameters": {"pointerType": "mouse"}, "actions": [{"type": "pointerMove", "x": int(x), "y": int(y)}]})
        await asyncio.sleep(0.6)
        await layers(pg, seen, "hover", shot)
    await pg.actions({"type": "pointer", "id": "mouse", "parameters": {"pointerType": "mouse"}, "actions": [{"type": "pointerMove", "x": 2, "y": 700}]})


async def page(pg, url, mode, out, native=False, settle=6):
    with contextlib.suppress(asyncio.TimeoutError):  # one hanging tracker holds `complete` back for good
        await asyncio.wait_for(pg.goto(url, 0, wait="interactive"), 20)
    await asyncio.sleep(settle)
    if await pg.wall():
        return {"wall": True, "ok": False}
    bounds = suite.backdrops()[0]
    await pg.detach_styles()
    was = await pg.shot()  # the page as the site made it
    boxes = await pg.probe("boxes") or []
    await asyncio.sleep(2)
    still = await pg.shot()
    await pg.attach_styles()
    if not boxes:
        return {"error": "blank page (no text without glass either)", "ok": False}
    if not native:
        await pg.eval(suite.AUTO)
        await asyncio.sleep(3)
        await pg.eval(f"document.documentElement.style.setProperty('--tz-glass-alpha', '{suite.DEFAULT_ALPHA}')")
    black, white = await pg.shot("#000"), await pg.shot("#fff")
    await pg.clear_backdrop()
    for k, im in (("native", was), ("black", black), ("white", white)):
        im.save(out / f"{name(url)}.{mode}.{k}.png")
    m = legible(boxes, was, black, white, bounds, still)
    seen, shot = {}, out / f"{name(url)}.{mode}"
    await walk(pg, seen, shot)

    async def one(key, t, new):
        await layers(pg, seen, f"click {t['label'][:30]}", shot)
    if not native:
        await explore.visit(pg, name(url), one, settle=settle, max_triggers=5)
    fails = [l for l in seen.values() if bad(l)]
    return {"wall": False, **m, "glass": glass_share(alpha_map(black, white)), "layers": len(seen), "see_through": fails,
            "state": await pg.eval("document.documentElement.dataset.tzAuto || ''"), "ok": m["text"] >= TEXT and m["marks"] >= MARKS and not fails}


async def run(xpi, out, urls, modes=("dark", "light"), native=False):
    out.mkdir(parents=True, exist_ok=True)
    rows = []
    for mode in modes:  # glass follows the desktop theme, and so does the site: both, together
        left = list(urls)
        while left:  # a fresh browser every dozen sites, and after one that hung it
            async with lab.session(None if native else xpi, out / f"zen-{mode}.log", scheme=mode, extra_prefs=PREFS) as pg:
                for _ in range(min(12, len(left))):
                    url, hung = left.pop(0), False
                    try:
                        r = await asyncio.wait_for(page(pg, url, mode, out, native), 100)
                    except asyncio.TimeoutError:
                        r, hung = {"error": "hung", "ok": False}, True
                    except Exception as e:  # noqa: BLE001 — a dead site is a row, not the end of the run
                        r = {"error": f"{type(e).__name__}: {str(e)[:80]}", "ok": False}
                    rows.append({"url": url, "mode": mode, **r})
                    print(line(rows[-1]), flush=True)
                    (out / "readable.json").write_text(json.dumps(rows, indent=1))
                    if hung:
                        break
    print(summary(rows))
    return rows


def line(r):
    if r.get("wall") or r.get("error"):
        return f"  --   {name(r['url']):40s} {r['mode']:5s} {'bot check' if r.get('wall') else r['error']}"
    worst = max(r["see_through"], key=lambda l: l["through"], default=None)
    return (f"  {'ok  ' if r['ok'] else 'FAIL'} {name(r['url']):40s} {r['mode']:5s} text {r['text']:4.0%}  icons {r['marks']:4.0%}  glass {r['glass']:4.0%} {r['state']:7s} layers {r['layers']:2d}"
            + (f"  SEE-THROUGH {len(r['see_through'])}: {worst['label'][:50]} {worst['through']:.0%} ({worst['when']})" if worst else "")
            + (f"  LOST {r['lost'][0]['sel'][:36]} {r['lost'][0]['t'][:20]!r} {r['lost'][0]['native']}→{r['lost'][0]['glass']}" if r["text"] < TEXT or r["marks"] < MARKS else ""))


def summary(rows):
    """share of sites readable in every theme measured; bot checks and dead sites are left out and counted"""
    by = {}
    for r in rows:
        by.setdefault(r["url"], []).append(r)
    seen = {u: rs for u, rs in by.items() if not any(r.get("wall") or r.get("error") for r in rs)}
    ok = sum(all(r["ok"] for r in rs) for rs in seen.values())
    pages = [r for rs in seen.values() for r in rs]
    return (f"readable: {ok}/{len(seen)} sites ({ok / max(1, len(seen)):.0%}); text {sum(r['text'] >= TEXT for r in pages)}/{len(pages)} pages, icons {sum(r['marks'] >= MARKS for r in pages)}/{len(pages)}, "
            f"layers {sum(not r['see_through'] for r in pages)}/{len(pages)} pages, glass on {sum(r['glass'] >= .3 for r in pages)}/{len(pages)} pages; not measured {len(by) - len(seen)}")
