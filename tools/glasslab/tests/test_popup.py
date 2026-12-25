"""the real toolbar popup: opened by the browser in its own panel, not as a tab. It opens at its full size in one go, keeps the
level when closed straight after a drag, stays put when glass is switched off, and wears the pages' glass without blue"""
import asyncio, colorsys, json

import pytest

from tools.glasslab import lab
from tools.glasslab.tests.test_extension import xpi  # noqa: F401  (fixture)

pytestmark = [pytest.mark.e2e, pytest.mark.skipif(lab.BROWSER != "zen", reason="opens the toolbar button from the browser's own window")]
PANEL = "document.getElementById('customizationui-widget-panel')"
OPEN = f"""const {{ ExtensionParent }} = ChromeUtils.importESModule('resource://gre/modules/ExtensionParent.sys.mjs');
  const ext = ExtensionParent.GlobalManager.getExtension('{lab.EXT_ID}');
  window.sizes = [];
  const look = () => {{ const p = {PANEL}, b = p?.querySelector('browser');
    if (p && p.state !== 'closed' && b) window.sizes.push((b.documentURI?.spec.includes('popup.html') ? '' : 'blank ') + parseInt(b.style.width || 0) + 'x' + parseInt(b.style.height || 0));
    if (window.sizes) window.raf = requestAnimationFrame(look); }};
  look();
  ExtensionParent.apiManager.global.browserActionFor(ext).openPopup(window, true);
  await new Promise(r => setTimeout(r, 1500)); cancelAnimationFrame(window.raf);
  return JSON.stringify([...new Set(window.sizes)]);"""
SHUT = f"{PANEL}.hidePopup(); await new Promise(r => setTimeout(r, 800)); return ''"
SEE = """const shown = () => { const c = document.createElementNS("http://www.w3.org/1999/xhtml", "canvas"); c.width = 320; c.height = 40;
    const x = c.getContext("2d"); x.drawWindow(window, 0, 0, 320, 40, "rgb(255,0,255)"); return [...x.getImageData(318, 2, 1, 1).data].slice(0, 3); };
  const box = document.querySelector('.popup').getBoundingClientRect(), all = [...document.querySelectorAll('.popup, .popup *')];
  return JSON.stringify({ level: document.querySelector('output').textContent, height: Math.ceil(box.height), mode: document.documentElement.dataset.tzGlass,
  alpha: document.documentElement.style.getPropertyValue('--tz-glass-alpha'), text: document.querySelector('.popup').innerText,
  pane: getComputedStyle(document.body).backgroundImage, shown: shown(), fg: getComputedStyle(document.body).color, fg2: getComputedStyle(document.querySelector('output')).color,
  paints: [...new Set(all.flatMap(e => [null, '::after', '::-moz-range-track', '::-moz-range-thumb'].flatMap(p => { const s = getComputedStyle(e, p); return [s.color, s.backgroundColor, s.backgroundImage]; })))].join(' ') })"""
# the extension's own process has other work (background page, a slow laptop): 60 ms of every 65 for three seconds
HOG = "const { setTimeout } = ChromeUtils.importESModule('resource://gre/modules/Timer.sys.mjs'); const end = Date.now() + 3000; const hog = () => { const t = Date.now(); while (Date.now() - t < 60); if (Date.now() < end) setTimeout(hog, 5); }; hog();"
BUSY = f"""const {{ ExtensionParent }} = ChromeUtils.importESModule('resource://gre/modules/ExtensionParent.sys.mjs');
  const ext = ExtensionParent.GlobalManager.getExtension('{lab.EXT_ID}');
  const bg = [...ext.views].find(v => v.viewType === 'background').xulBrowser;
  bg.messageManager.loadFrameScript('data:application/javascript,' + encodeURIComponent({json.dumps("{" + HOG + "}")}), false); return ''"""


class Popup:
    def __init__(self, page, chrome):
        self.page, self.chrome, self.n = page, chrome, 0

    async def browser(self, js):
        r = await self.page.b.call("script.evaluate", expression=f"(async () => {{ {js} }})()", target={"context": self.chrome}, awaitPromise=True)
        assert r["type"] == "success", r.get("exceptionDetails", {}).get("text")
        return r["result"].get("value")

    async def inside(self, js):
        """js runs in the popup's own process, with its window's names"""
        self.n += 1
        script = f"""(async () => {{ const window = content, document = content.document, getComputedStyle = content.getComputedStyle.bind(content);
          let r; try {{ r = await (async () => {{ {js} }})(); }} catch (e) {{ r = 'ERR ' + e; }} sendAsyncMessage('t{self.n}', String(r)); }})()"""
        got = await self.browser(f"const mm = {PANEL}.querySelector('browser').messageManager; return await new Promise(ok => {{ mm.addMessageListener('t{self.n}', m => ok(m.data));"
                                 f" mm.loadFrameScript('data:application/javascript,' + encodeURIComponent({json.dumps(script)}), false); }})")
        assert not got.startswith("ERR"), got
        return got

    async def see(self):
        return json.loads(await self.inside(SEE))

    async def press(self, selector, at=0.5):
        await self.inside(f"""const r = document.querySelector({json.dumps(selector)}).getBoundingClientRect(), x = r.x + r.width * {at}, y = r.y + r.height / 2;
          for (const [t, o] of [['mousemove', {{}}], ['mousedown', {{ button: 0, buttons: 1, clickCount: 1 }}], ['mouseup', {{ button: 0, clickCount: 1 }}]]) window.synthesizeMouseEvent(t, x, y, o); return ''""")
        await asyncio.sleep(0.05)


def run(xpi, url, tmp_path, monkeypatch, steps, scheme="dark"):  # noqa: F811
    monkeypatch.setenv("GLASSLAB_SYSTEM", "1")
    monkeypatch.delenv("GLASSLAB_LOGINS", raising=False)

    async def go():
        async with lab.session(xpi, tmp_path / "browser.log", scheme=scheme) as page:
            chrome = (await page.b.call("browsingContext.getTree", **{"moz:scope": "chrome"}))["contexts"][0]["context"]
            p = Popup(page, chrome)
            await p.browser(f"""CustomizableUI.addWidgetToArea('transparent-zen_nazzacode-browser-action', 'nav-bar');
              gBrowser.selectedTab = gBrowser.addTab({json.dumps(url)}, {{ triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal() }}); return ''""")
            await asyncio.sleep(3)
            return await steps(p)
    return asyncio.run(go())


def rgb(css):
    return [float(x) for x in css[css.index("(") + 1:css.index(")")].split(",")]


def lum(c):
    f = lambda v: v / 12.92 if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4
    return sum(w * f(x / 255) for w, x in zip((0.2126, 0.7152, 0.0722), c))


def contrast(a, b):
    hi, lo = sorted((lum(a), lum(b)), reverse=True)
    return (hi + 0.05) / (lo + 0.05)


def colours(css):
    """every rgb()/rgba()/color(srgb …) in a string, 0–255, without the invisible ones"""
    import re
    for name, body in re.findall(r"(rgba?|color)\(([^()]*)\)", css):
        v = [float(x) for x in re.findall(r"[\d.]+", body.replace("srgb", ""))]
        c, a = [x * 255 for x in v[:3]] if name == "color" else v[:3], v[3] if len(v) > 3 else 1
        if a > 0.02:
            yield c


def test_opens_whole_even_when_the_browser_is_busy(xpi, fixture_url, tmp_path, monkeypatch):  # noqa: F811
    async def steps(p):
        got = []
        for busy in (False, True, True):
            if busy:
                await p.browser(BUSY)
            sizes = json.loads(await p.browser(OPEN))
            got.append((sizes, (await p.see())["height"]))
            await p.browser(SHUT)
        return got
    for sizes, height in run(xpi, fixture_url("plain.html"), tmp_path, monkeypatch, steps):
        # under load the browser first measures its own about:blank and keeps that size until our page is measured: not ours
        blank = {s.removeprefix("blank ") for s in sizes if s.startswith("blank")}
        *first, last = [s for s in sizes if not s.startswith("blank") and s not in blank]
        assert last == f"320x{height}" and first in ([], ["320x272"]), sizes  # whole, or a full-width pane first; never a strip


def test_a_level_dragged_just_before_closing_is_kept(xpi, fixture_url, tmp_path, monkeypatch):  # noqa: F811
    async def steps(p):
        await p.browser(OPEN)
        await p.press("#glass-opacity", 0.8)
        dragged = (await p.see())["level"]
        await p.browser(SHUT)
        await p.browser(OPEN)
        return dragged, (await p.see())["level"]
    dragged, kept = run(xpi, fixture_url("plain.html"), tmp_path, monkeypatch, steps)
    assert dragged == kept != "45%"


def test_switching_off_moves_nothing(xpi, fixture_url, tmp_path, monkeypatch):  # noqa: F811
    async def steps(p):
        await p.browser(OPEN)
        seen = [await p.see()]
        for _ in range(2):
            await p.press("header .toggle")
            await asyncio.sleep(0.5)
            seen.append(await p.see())
        return seen
    on, off, again = run(xpi, fixture_url("plain.html"), tmp_path, monkeypatch, steps)
    assert "Off everywhere" in off["text"] and "Off everywhere" not in again["text"]
    assert on["height"] == off["height"] == again["height"]


@pytest.mark.parametrize("scheme", ["dark", "light"])
def test_wears_the_pages_glass(xpi, fixture_url, tmp_path, monkeypatch, scheme):  # noqa: F811
    async def steps(p):
        await p.browser(OPEN)
        seen = []
        for at in (0.005, 0.5, 0.99):
            await p.press("#glass-opacity", at)
            await asyncio.sleep(0.4)
            seen.append(await p.see())
        await p.press(f".segments label:nth-of-type({3 if scheme == 'dark' else 2})")
        await asyncio.sleep(0.4)
        return seen, (await p.see())["mode"]
    seen, other = run(xpi, fixture_url("plain.html"), tmp_path, monkeypatch, steps, scheme)
    assert {s["mode"] for s in seen} == {scheme} != {other}
    assert [s["alpha"] for s in seen] == ["0.1", "0.5", "0.9"]
    thick = [sum(s["shown"]) for s in seen]                                 # a drawn pixel, magenta underneath: painted, and the level shows
    assert all(max(s["shown"]) - min(s["shown"]) < 30 for s in seen), [s["shown"] for s in seen]
    assert thick == sorted(thick, reverse=scheme == "dark") and abs(thick[0] - thick[2]) > 40
    for s in seen:
        tint, *desk = list(dict.fromkeys(__import__("re").findall(r"rgba?\([^()]*\)", s["pane"])))
        *base, a = rgb(tint) if tint.startswith("rgba") else (*rgb(tint), 1)
        for back in desk:
            if back.startswith("rgba"):
                continue                                                     # the gradients' clear ends
            seen_as = [t * a + b * (1 - a) for t, b in zip(base, rgb(back))]
            assert min(contrast(rgb(s["fg"]), seen_as), contrast(rgb(s["fg2"]), seen_as)) >= 4.5, (scheme, s["level"], back)
        for c in colours(s["paints"]):
            h, l, sat = colorsys.rgb_to_hls(*(x / 255 for x in c))
            assert max(c) - min(c) < 30, f"a colour among the greys: {c}"
