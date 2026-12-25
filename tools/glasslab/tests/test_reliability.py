"""glass that works sometimes: one test per cause found on 2026-12-25. Failed on 1.0.13: load, resets,
single-page address, going back, swapped body. Restored tab + self-update passed there: kept as guards. A fixture page is registered as a
site (the xpi is repacked with one more registry entry), so these run the hand-made-style path, not auto glass."""
import asyncio, base64, functools, http.server, json, threading, time, zipfile

import pytest

from tools.glasslab import lab, suite
from tools.glasslab.tests.conftest import ROOT
from tools.glasslab.tests.test_extension import xpi  # noqa: F401  (fixture)

pytestmark = pytest.mark.e2e
SITE = {"name": "Fixture", "matches": [r"^http://127\.0\.0\.1:\d+/.*/(slow|hydrate|plain|app)\.html", r"^http://127\.0\.0\.1:\d+/styled"],
        "css": ["./styles/shared/glass.css"], "run_at": "document_start", "favicon": ""}
ALPHA_UP = (lab.KEY["Alt"], lab.KEY["Shift"], lab.KEY["ArrowUp"])
STATE = """JSON.stringify({glass: document.documentElement.dataset.tzGlass ?? null, on: document.documentElement.classList.contains('tz-initialized'),
  alpha: document.documentElement.style.getPropertyValue('--tz-glass-alpha'), css: getComputedStyle(document.documentElement).getPropertyValue('--g-blur') !== '',
  body: getComputedStyle(document.body).backgroundColor, ready: document.readyState})"""


@pytest.fixture(scope="module")
def site_xpi(xpi, tmp_path_factory):  # noqa: F811
    out = tmp_path_factory.mktemp("xpi") / "site.xpi"
    with zipfile.ZipFile(xpi) as src, zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as dst:
        for i in src.infolist():
            data = src.read(i.filename)
            if i.filename == "data/ContentScripts.json":
                reg = json.loads(data)
                data = json.dumps({"supportedWebsites": [SITE, *reg["supportedWebsites"]]})
            dst.writestr(i, data)
    return out


@pytest.fixture(scope="module")
def server():
    """repo root over http; /hang/* never answers while the test runs"""
    class H(http.server.SimpleHTTPRequestHandler):
        def do_GET(self):
            if self.path.startswith("/hang/"):
                return time.sleep(60)
            return super().do_GET()

        def log_message(self, *a):
            pass
    srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(H, directory=str(ROOT)))
    srv.daemon_threads = True
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    yield lambda name: f"http://127.0.0.1:{srv.server_port}/tools/glasslab/fixtures/{name}"
    srv.shutdown()


async def visit(pg, url, settle, wait="none"):
    await pg.b.call("browsingContext.navigate", context=pg.ctx, url=url, wait=wait)
    await asyncio.sleep(settle)
    return json.loads(await pg.eval(STATE))


def is_glass(s):
    return s["glass"] in ("dark", "light") and s["on"] and s["css"] and s["body"].startswith("rgba(")


def test_glass_does_not_wait_for_load(site_xpi, server, tmp_path):
    """registry resolved after DOMContentLoaded → 1.0.13 waited for `load`: a page with one hanging request stayed opaque"""
    async def go():
        async with lab.session(site_xpi, tmp_path / "browser.log") as pg:
            return [await visit(pg, server("slow.html") + f"?{i}", 2) for i in range(6)]
    seen = asyncio.run(go())
    assert all(s["ready"] == "interactive" for s in seen), "fixture broken: load fired"
    assert all(map(is_glass, seen)), seen


@pytest.mark.parametrize("wipe", ["resetHtml", "swapHtml"])
def test_glass_survives_a_framework_resetting_html(site_xpi, server, tmp_path, wipe):
    async def go():
        async with lab.session(site_xpi, tmp_path / "browser.log") as pg:
            await visit(pg, server("hydrate.html"), 2)
            await pg.keys(*ALPHA_UP)
            await asyncio.sleep(1)
            await pg.eval(f"{wipe}()")
            await asyncio.sleep(0.5)
            return json.loads(await pg.eval(STATE))
    s = asyncio.run(go())
    assert is_glass(s) and s["alpha"] == "0.5", s


def test_auto_glass_follows_a_swapped_body(xpi, server, tmp_path):  # noqa: F811
    """Turbo / htmx sites swap <body> on every link"""
    async def go():
        async with lab.session(xpi, tmp_path / "browser.log") as pg:
            await visit(pg, server("hydrate.html"), 2)
            await pg.eval(suite.AUTO)
            await asyncio.sleep(0.5)
            await pg.eval("swapBody()")
            await asyncio.sleep(0.3)
            return await pg.eval("document.getElementById('new').dataset.tzTier ?? null")
    assert asyncio.run(go())


def test_glass_on_a_page_restored_at_browser_start(site_xpi, server, tmp_path):
    """a restored tab / web-app window runs its content script before the background page is up"""
    prefs = {"browser.startup.page": 1, "browser.startup.homepage": server("plain.html")}

    async def go():
        async with lab.session(site_xpi, tmp_path / "browser.log", extra_prefs=prefs) as pg:
            await asyncio.sleep(5)
            tree = (await pg.b.call("browsingContext.getTree"))["contexts"]
            ctx = next(c["context"] for c in tree if "plain.html" in c["url"])
            return json.loads(await pg.b.eval(ctx, STATE))
    assert is_glass(s := asyncio.run(go())), s


def test_style_follows_the_url_in_a_single_page_app(site_xpi, server, tmp_path):
    """pushState from an unlisted path to a listed one, and back (google.com → /search, discord.com → /channels)"""
    async def go():
        async with lab.session(site_xpi, tmp_path / "browser.log") as pg:
            before = await visit(pg, server("spa.html"), 2.5, "complete")
            await pg.eval("history.pushState({}, '', '/styled')")
            await asyncio.sleep(1.5)
            on = json.loads(await pg.eval(STATE))
            await pg.eval("history.pushState({}, '', '/elsewhere')")
            await asyncio.sleep(1.5)
            return before, on, json.loads(await pg.eval(STATE))
    before, on, off = asyncio.run(go())
    assert not is_glass(before) and is_glass(on) and not is_glass(off), (before, on, off)


async def real_tab(pg):
    """the lab's first context isn't a tab to the extension's tabs API: open one that is"""
    pg.ctx = (await pg.b.call("browsingContext.create", type="tab"))["context"]


def test_going_back_shows_the_current_level(site_xpi, server, tmp_path):
    """a page restored from the back/forward cache missed every message sent while it was frozen"""
    async def go():
        async with lab.session(site_xpi, tmp_path / "browser.log") as pg:
            await real_tab(pg)
            await visit(pg, server("plain.html") + "?a", 2, "complete")
            await visit(pg, server("plain.html") + "?b", 2, "complete")
            await pg.keys(*ALPHA_UP)
            await asyncio.sleep(1)
            there = json.loads(await pg.eval(STATE))
            await pg.b.call("browsingContext.traverseHistory", context=pg.ctx, delta=-1)
            await asyncio.sleep(1.5)
            return there, json.loads(await pg.eval(STATE)), await pg.eval("location.search")
    there, back, where = asyncio.run(go())
    assert where == "?a" and there["alpha"] == "0.5" and is_glass(back) and back["alpha"] == "0.5", (there, back)


def test_glass_survives_the_extension_updating_itself(site_xpi, server, tmp_path):
    """installed copies self-update daily, under open tabs"""
    newer = tmp_path / "newer.xpi"
    with zipfile.ZipFile(site_xpi) as src, zipfile.ZipFile(newer, "w", zipfile.ZIP_DEFLATED) as dst:
        for i in src.infolist():
            data = src.read(i.filename)
            if i.filename == "manifest.json":
                m = json.loads(data)
                data = json.dumps({**m, "version": m["version"] + ".1"})
            dst.writestr(i, data)

    async def go():
        async with lab.session(site_xpi, tmp_path / "browser.log") as pg:
            await real_tab(pg)
            before = await visit(pg, server("plain.html"), 2, "complete")
            await pg.b.call("webExtension.install", extensionData={"type": "base64", "value": base64.b64encode(newer.read_bytes()).decode()})
            await asyncio.sleep(4)
            return before, json.loads(await pg.eval(STATE))
    before, after = asyncio.run(go())
    assert is_glass(before) and is_glass(after), (before, after)
