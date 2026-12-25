"""one site, start to finish, unattended: look (what paints it) → write a first style → test pages and menus → an agent fixes
what failed, verifier-gated → test more pages → verdict. Used by `./glasslab add` and by the browser's add button.

Everything happens in one folder (`out`), never in the repo: site.css, report.md, report-public.md (no page text),
result.json, look/ (pictures). The style is tested inside a copy of the built extension (`bake`), so no rebuild per round.
Tested as people see it: dark glass on the site's dark theme, light glass on its light theme, default opacity."""
import asyncio, contextlib, json, os, re, shutil, time, zipfile
from pathlib import Path
from urllib.parse import urlsplit

import numpy as np
from PIL import Image

from . import crawl, discover, explore, lab, marks, pipeline, readable, suite
from .metrics import composite
from .origin import public, site_of

SETTLE = int(os.environ.get("GLASSLAB_SETTLE", 5))
FIRST, WIDE = 3, 4          # pages the style is fitted on, then pages it has not seen
TRIGGERS = 6                # menus opened per page; one that every page repeats is opened once
SCHEMES = ("dark", "light")
SKIP = re.compile(r"/(login|log-in|signin|sign-in|signup|sign-up|register|auth|oauth|legal|terms|privacy|cookies?|cdn-cgi)\b", re.I)


NOTICE = "The cookie notice was answered with no, or taken off the page, before measuring: the notice itself is not tested.\n\n"


class Stop(Exception):
    """the job ends here with a reason the person can act on: wall, elsewhere, unreachable, private, agent"""
    def __init__(self, reason, **more):
        super().__init__(reason)
        self.reason, self.more = reason, more


def tell(**state):
    """progress line for whoever started the job (daemon.py reads these from stdout)"""
    print("@@" + json.dumps(state), flush=True)


def bake(xpi, host, css, path):
    """the built extension + this one style, listed first (wins over whatever covers the site today)"""
    name = f"styles/websites/{site_of(host)}.css"
    with zipfile.ZipFile(xpi) as src, zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED) as out:
        for i in src.infolist():
            if i.filename == name:
                continue
            data = src.read(i.filename)
            if i.filename == "data/ContentScripts.json":
                d = json.loads(data)
                d["supportedWebsites"].insert(0, discover.registry_entry(host, host, Path(name).name))
                data = json.dumps(d).encode()
            out.writestr(i, data)
        out.writestr(name, css)
    return path


def merge_facts(facts):
    """several pages and themes → one discovery: each surface and text colour once, the biggest first"""
    surfaces, text, inv, scopes = {}, {}, {}, []
    for d in facts:
        for s in d["surfaces"]:
            k = (s["color"], s["el"])
            if k not in surfaces or surfaces[k]["share"] < s["share"]:
                surfaces[k] = s
        for t in d["text"]:
            k = (t["color"], tuple(t["tokens"]) or t["els"][:1] and t["els"][0])
            if k not in text or text[k]["chars"] < t["chars"]:
                text[k] = t
        for role, pairs in d.get("inventory", {}).items():
            inv.setdefault(role, {}).update(dict(pairs))
        scopes += d.get("redefinedAt", [])
    return {"url": facts[0]["url"], "surfaces": sorted(surfaces.values(), key=lambda s: -s["share"]),
            "text": sorted(text.values(), key=lambda t: -t["chars"]), "inventory": {r: list(p.items()) for r, p in inv.items()},
            "redefinedAt": list(dict.fromkeys(scopes))}


def facts_md(d):
    """what the lab found out about the site's own paint, for the agent: colours, selectors, token names; no page text"""
    say = pipeline.safe
    by = lambda x: ("tokens " + ", ".join(say(t, 60) for t in x["tokens"][:4])) if x["tokens"] else "hard-coded"
    return ("\n# What paints this site (measured on its own render, both themes)\n"
            + "\n".join(f"- surface {s['share']:.0%} {say(s['color'])} {by(s)} at `{say(s['el'])}` {s['rect']}" for s in d["surfaces"][:24])
            + "\n" + "\n".join(f"- text {say(t['color'])} {by(t)} at {', '.join(f'`{say(e)}`' for e in t['els'][:3])}" for t in d["text"][:20])
            + ("\n- tokens are redefined at: " + ", ".join(f"`{say(s)}`" for s in d["redefinedAt"][:12]) if d["redefinedAt"] else "") + "\n")


def page_urls(links, start, limit):
    """one address per page shape, the site's own navigation first, no sign-in or legal pages"""
    seen, out = {crawl.shape(start)}, []
    for l in links:
        if (s := crawl.shape(l["href"])) not in seen and not SKIP.search(urlsplit(l["href"]).path):
            seen.add(s)
            out.append(l["href"])
    return [start, *out][:limit]


async def past_consent(pg):
    """no to cookies, or the notice off the page: it would hide the site from every check. Noted in the report"""
    for _ in range(3):      # some notices ask twice (reject → confirm)
        if not (how := await pg.probe("consent")):
            return
        pg.notices.add(how)
        await asyncio.sleep(1.5)


def grounded(probe):
    """text on a picture or on a panel the text probe can't see counts as the site's own (exempt while its colour is
    untouched): the style-based contrast would be a guess there, `vanished` measures it from pixels"""
    async def go(name, *args):
        runs = await probe(name, *args)
        if name == "text" and runs:
            for r, own in zip(runs, await probe("ground", [[r["x"], r["y"]] for r in runs]) or []):
                r["chip"] = r.get("chip") or own
        return runs
    return go


@contextlib.asynccontextmanager
async def visit(xpi, out, scheme, notices):
    async with lab.session(xpi, out / "browser.log", scheme=scheme) as pg:
        pg.wait, pg.arrived, pg.notices = "interactive", past_consent, notices
        pg.probe = grounded(pg.probe)
        yield pg


async def arrive(pg, url, host):
    """open a page and make sure it is this site and not something in its way"""
    await pg.goto(url, SETTLE)
    if await pg.wall():
        raise Stop("wall")
    if (await pg.eval("location.protocol") or "") not in ("https:", "http:"):
        raise Stop("unreachable")
    at = json.loads(await pg.eval("JSON.stringify([location.href, document.documentURI, document.body ? document.body.innerText.trim().length : 0])") or "[\"\",\"about:\",0]")
    if at[1].startswith("about:"):
        raise Stop("unreachable")
    if site_of(urlsplit(at[0]).hostname or "") != site_of(host):
        raise Stop("elsewhere", to=urlsplit(at[0]).hostname)
    if at[2] < 20:
        raise Stop("blank")
    return at[0]


async def look(xpi, out, url, host, notices):
    """the site's own render in both themes → (facts, page addresses)"""
    facts, pages = [], []
    for scheme in SCHEMES:
        async with visit(xpi, out, scheme, notices) as pg:
            start = await arrive(pg, url, host)
            if not pages:
                pages = page_urls(await pg.probe("links", explore.DANGER, 80) or [], start, FIRST + WIDE)
            for u in pages[:FIRST]:
                if u != start:
                    await pg.goto(u, SETTLE)
                    if await pg.wall():
                        continue
                await pg.detach_styles()
                if d := await pg.probe("discover"):
                    facts.append(d)
    if not facts:
        raise Stop("blank")
    return merge_facts(facts), pages


def lost(m):
    """text nobody can read: under 60 % of its contrast target (which is never above what the site itself had). The share
    rule (90 % of characters) lets a headline or a button label vanish on an otherwise good page; people notice exactly that"""
    return [g for g in m.get("failing", []) if min(g["lc"]) < 0.6 * g["target"]]


def legible(words, img):
    """pixel contrast of each piece of text → {key: {ratio (WCAG), sel, on (ground), near, faded}}. The ground is what the screenshot shows between
    the letters; if nearly everything there looks like the letters, there are no letters to see (ratio 1)"""
    px, out = np.asarray(img.convert("RGB")).astype(float), {}
    lin = lambda c: np.where(c / 255 <= 0.04045, c / 255 / 12.92, ((c / 255 + 0.055) / 1.055) ** 2.4) @ [0.2126, 0.7152, 0.0722]
    for w in words:
        crop = px[int(w["y"]):int(w["y"] + w["h"]) + 1, int(w["x"]):int(w["x"] + w["w"]) + 1].reshape(-1, 3)
        if not len(crop) or not w["fg"]:
            continue
        fg, ground = np.array(w["fg"][:3], float), np.median(crop, axis=0)
        fg = fg * w["fg"][3] + ground * (1 - w["fg"][3])
        off = crop[np.abs(crop - fg).max(axis=1) > 40]
        a, b = lin(fg), lin(np.median(off, axis=0)) if len(off) > 0.35 * len(crop) else lin(fg)
        out[w["key"]] = {"ratio": round(float((max(a, b) + 0.05) / (min(a, b) + 0.05)), 1), "on": [int(v) for v in ground], **{k: w[k] for k in ("sel", "near", "faded")}}
    return out


def unseen(native, glass):
    """text that could be read on the site itself (3:1) and can't be now (under 2:1), worst first"""
    return [{**g, "was": native[k]["ratio"]} for k, g in sorted(glass.items(), key=lambda i: i[1]["ratio"]) if g["ratio"] < 2 and k in native and native[k]["ratio"] >= 3]


async def vanished(pg, m):
    """→ unseen text of this page. Also tells each failing text of the row what it stands on and where it is"""
    await pg.detach_styles()
    native = legible(await pg.probe("words") or [], await pg.shot())
    await pg.attach_styles()
    words, worst = await pg.probe("words") or [], {}
    for wall in ("#000", "#fff"):
        for k, v in legible(words, await pg.shot(wall)).items():
            worst[k] = min(worst.get(k, v), v, key=lambda g: g["ratio"])
    await pg.clear_backdrop()
    for f in m.get("failing", []):
        if at := next((g for g in worst.values() if g["sel"] == f["sel"]), None):
            f.update({k: at[k] for k in ("on", "near", "faded")})
    return unseen(native, worst)


async def menus(pg, bounds, sc, scheme, out, triggers):
    """open each menu, measure it like the suite does, and look at its words in the picture as well. No native render to
    compare with, so only what nobody can read counts (under 1.4:1)"""
    dark = {}

    async def one(key, t, layers):
        m = await explore.measure(pg, key, layers, bounds, (scheme,), suite.DEFAULT_ALPHA, out / "raw")
        boxes = json.loads(await pg.eval("JSON.stringify(%s.map(s => document.querySelector(s)).filter(Boolean).map(e => e.getBoundingClientRect()).map(r => [r.left, r.top, r.right, r.bottom]))"
                                         % json.dumps([l["sel"] if isinstance(l, dict) else l for l in layers])) or "[]")
        words = [w for w in await pg.probe("words") or [] if any(b[0] <= w["x"] + w["w"] / 2 <= b[2] and b[1] <= w["y"] + w["h"] / 2 <= b[3] for b in boxes)]
        worst = {}
        for wall in ("#000", "#fff"):
            for k, v in legible(words, await pg.shot(wall)).items():
                worst[k] = min(worst.get(k, v), v, key=lambda g: g["ratio"])
        await pg.clear_backdrop()
        dark[key] = [g for g in worst.values() if g["ratio"] < 1.4]
        ok = all(x["ok"] for x in m.values())
        print(f"  ↳ {key} {'ok' if ok and not dark[key] else 'FAIL'}{f' {len(dark[key])} unreadable' if dark[key] else ''}", flush=True)
        return {"key": key, "trigger": t, "layers": layers, "modes": m, "ok": ok}
    states = await explore.visit(pg, sc["id"], one, triggers, settle=SETTLE, private=True)
    rows = suite.state_rows(states, sc["id"], suite.DEFAULT_ALPHA)
    for r in rows:
        r["unseen"] = dark.get(r["key"].split(".")[0], [])
    return rows


def strict(rows):
    for r in rows:
        if n := len(lost(r)) + len(r.get("fields", [])) + len(r.get("unseen", [])) + len(r.get("marks_lost", [])):
            r.update(ok=False, lost=n)
    return rows


async def measure(xpi, out, pages, notices, first=1):
    """every page × its theme at the default opacity, and the menus it opens → rows. Page ids are p1, p2 …: addresses and
    menu names are the page's words and stay out of the keys"""
    (out / "raw").mkdir(parents=True, exist_ok=True)
    (out / "shots").mkdir(exist_ok=True)
    bounds, _ = suite.backdrops()
    rows = []
    for scheme in SCHEMES:
        opened = set()
        async with visit(xpi, out, scheme, notices) as pg:
            for i, url in enumerate(pages, first):
                sc = {"id": f"p{i}", "url": url, "settle": SETTLE, "modes": [scheme]}
                await pg.open(sc)
                if i > 1 and SKIP.search(urlsplit(await pg.eval("location.href") or "").path):
                    continue        # signed out, this address ends at the sign-in page
                mine = await suite.measure_screen(pg, sc, out, bounds, alphas=[suite.DEFAULT_ALPHA])
                mine[0]["fields"] = await pg.probe("fields", bounds, 4) or []
                mine[0]["unseen"] = await vanished(pg, mine[0])
                mine[0]["marks"], mine[0]["marks_lost"] = await marks.measure(pg, bounds)
                rows += mine
                if mine[0]["wall"]:
                    continue
                found = [t for t in await pg.probe("triggers", explore.DANGER, 24) or [] if (t["role"], t["label"]) not in opened][:TRIGGERS]
                opened |= {(t["role"], t["label"]) for t in found}
                seen = {}
                await readable.walk(pg, seen, out / "shots" / sc["id"])
                if through := [l for l in seen.values() if readable.bad(l)]:
                    mine[0].update(ok=False, see_through=[{k: l[k] for k in ("sel", "label", "through", "when")} for l in through])
                rows += await menus(pg, bounds, sc, scheme, out, found)
    return strict(rows)


def pictures(run, rows, dest):
    """what was tested, over a wallpaper, for a person to look at"""
    dest.mkdir(parents=True, exist_ok=True)
    _, walls = suite.backdrops()
    for r in rows:
        raw = [run / "raw" / f"{r['key']}.{c}.png" for c in ("black", "white")]
        if all(p.exists() for p in raw):
            composite(*map(Image.open, raw), next(iter(walls.values()))).save(dest / f"{r['key']}{'' if r['ok'] else '.FAIL'}.jpg", quality=85)


def run(url, host, out, xpi, agent=None, rounds=6, content_first=False, tell=tell):
    """→ result dict, also in out/result.json. Raises Stop when there is nothing to test"""
    t0, out = time.time(), Path(out)
    out.mkdir(parents=True, exist_ok=True)
    css = out / "site.css"
    if not os.environ.get("GLASSLAB_LOGINS") and not public(host):
        raise Stop("private")
    notices = set()
    tell(step="look")
    d, pages = asyncio.run(look(xpi, out, url, host, notices))
    (out / "facts.json").write_text(json.dumps(d, indent=1))
    if not css.exists():
        css.write_bytes(discover.render_css(site_of(host), f"https://{host}", d, content_first, False).replace("\n", "\r\n").encode())
    if probs := pipeline.lint_css(css.read_bytes().decode()):
        raise Stop("lint", probs=probs)
    runs = []       # (folder, rows) of every measurement; the pictures come from the ones that count

    def lab_of(todo, first=1):
        def go():
            here = out / "runs" / f"{len(runs):02d}"
            here.mkdir(parents=True, exist_ok=True)
            rows = asyncio.run(measure(bake(xpi, host, css.read_bytes().decode(), here / "lab.xpi"), here, todo, notices, first))
            runs.append((here, rows))
            return rows
        return go
    read, write = lambda: css.read_bytes().decode(), lambda t: css.write_bytes(t.encode())
    fit, wide = pages[:FIRST], pages[FIRST:]
    work = pipeline.sandboxed(agent, pipeline.ROOT, css, Path("styles/websites") / f"{site_of(host)}.css") if agent else None
    loop = lambda todo, rows, n: pipeline.improve(lab_of(todo), work, read, write, n if agent else 0, f"styles/websites/{site_of(host)}.css",
                                                  rows, facts_md(d), tell)
    tell(step="test", page=1, pages=len(fit))
    rows, log = loop(fit, None, rounds)
    if pipeline.green(rows) and wide:
        tell(step="wide", ok=pipeline.progress(rows)[0], total=len(rows))
        rows = rows + lab_of(wide, len(fit) + 1)()
        if not pipeline.green(rows):
            rows, more = loop(pages, rows, rounds)
            log += more
    ok = pipeline.green(rows) and not any(r["wall"] for r in rows if "wall" in r)
    legend = "\n".join(f"- p{i}: {u}" for i, u in enumerate(pages, 1))
    (out / "report.md").write_text(f"pages\n{legend}\n\n{NOTICE if notices else ''}{pipeline.report_md(rows)}")
    (out / "report-public.md").write_text(pipeline.report_md(rows, page_text=False))   # PR bodies: no page text
    (out / "results.json").write_text(json.dumps(rows, indent=1))
    shutil.rmtree(out / "look", ignore_errors=True)
    for here, _ in runs:        # later runs overwrite earlier ones; only rows that are in the verdict
        pictures(here, [r for r in rows if any(r is x for x in _)], out / "look")
    shutil.rmtree(out / "runs", ignore_errors=True)
    res = {"ok": ok, "host": host, "passed": sum(r["ok"] for r in rows), "total": len(rows), "pages": len(pages), "rounds": log,
           "seconds": round(time.time() - t0)}
    (out / "result.json").write_text(json.dumps(res, indent=1))
    return res


def tidy(css):
    """without the scaffold's unused suggestions"""
    css = re.sub(r"/\* (?:hard-coded leftovers|original scaffold leftovers)[^*]*\*/\s*", "", re.sub(r"/\* TODO hard-coded.*?\*/\s*", "", css, flags=re.S))
    css = re.sub(r"/\* (\S+)\. Scaffolded by `glasslab new-site`.*?\*/", r"/* \1. Built by `glasslab add`, tested signed out. Everything maps onto the tiers in shared/glass.css (docs/GLASS.md). */", css, count=1, flags=re.S)
    return css.replace("/* TODO: confirm the main pane */", "").rstrip() + "\n"


def adopt(folder, name, root=pipeline.ROOT):
    """a finished job → the repo: style, registry entry (last), one test screen per page it was fitted on"""
    folder = Path(folder)
    host = site_of(json.loads((folder / "result.json").read_text())["host"])
    text = tidy((folder / "site.css").read_bytes().decode())
    if probs := pipeline.lint_css(text):
        raise SystemExit(f"glasslab: {probs}")
    (root / "styles/websites" / f"{host}.css").write_bytes(re.sub(r"\r?\n", "\r\n", text).encode())
    discover.add_registry(name, host, f"{host}.css", False)
    pages = re.findall(r"^- p\d+: (\S+)$", (folder / "report.md").read_text(), re.M)[:FIRST]
    for u in pages:
        discover.add_screen(name, u, None, False, crawl.page_id("", u)[1:])
    return host


def main(origin, out, xpi, agent=True, rounds=6):
    """the add button's job: always signed out, always the front page. Exit code 0 = passed"""
    import signal, sys
    from .origin import host_of
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(143))        # cancelled: unwind, so the lab browser is closed
    host, out = host_of(origin), Path(out)
    os.environ.pop("GLASSLAB_LOGINS", None)
    out.mkdir(parents=True, exist_ok=True)
    try:
        if not host:
            raise Stop("origin")
        res = run(f"https://{host}/", host, out, xpi, pipeline.cli_agent() if agent else None, rounds)
    except Stop as e:
        res = {"ok": False, "host": host, "reason": e.reason, **e.more}
    except pipeline.AgentFailed as e:
        res = {"ok": False, "host": host, "reason": "agent", "detail": str(e)}
    (out / "result.json").write_text(json.dumps(res, indent=1))
    tell(step="end", **{k: res[k] for k in ("ok", "reason", "passed", "total", "to") if k in res})
    return 0 if res["ok"] else 1


def add(name, url, xpi, agent=False, rounds=6, content_first=False):
    """./glasslab add: the same job (with your logins if GLASSLAB_LOGINS says so), then into the repo, passed or not (the report says what is left)"""
    out = Path.home() / ".cache/glasslab/add" / discover.slug(name)
    shutil.rmtree(out, ignore_errors=True)
    try:
        res = run(url, urlsplit(url).hostname, out, xpi, pipeline.cli_agent() if agent else None, rounds, content_first, lambda **k: None)
    except Stop as e:
        raise SystemExit(f"glasslab: stopped, {e.reason} {e.more or ''}")
    adopt(out, name)
    print(f"\n{'PASS' if res['ok'] else 'NOT YET'}: {res['passed']}/{res['total']} checks\nreport: {out / 'report.md'}\npictures: {out / 'look'}"
          f"\nstyle: styles/websites/{site_of(res['host'])}.css")
    return 0 if res["ok"] else 1
