"""readable layers: every see-through menu met on a real site, as a fixture. The lab's own check (probes/readable.js) judges
the extension's guard (src/main/modules/guard)."""
import asyncio

import pytest

from tools.glasslab import lab, readable
from tools.glasslab.tests.test_extension import xpi  # noqa: F401  (fixture)

pytestmark = pytest.mark.e2e
CLEAR = ("transparent", "rgba(0, 0, 0, 0)")


@pytest.fixture(scope="module", params=[0.45, 0.1], ids=["default", "thinnest"])  # the slider thins the popover tier: letters must not come back
def seen(request, xpi, fixture_url, tmp_path_factory):  # noqa: F811
    async def go():
        async with lab.session(xpi, tmp_path_factory.mktemp("layers") / "browser.log") as pg:
            await pg.goto(fixture_url("layers.html"), settle=2)
            await pg.eval(f"document.documentElement.style.setProperty('--tz-glass-alpha', '{request.param}')")
            r = {"still": await pg.eval("document.getElementById('bar').dataset.tzFrost ?? null")}
            r["portal"] = await pg.eval("openPortal()")
            r["shadow"] = await pg.eval("openShadow()")
            await pg.eval("openPortal(true)")
            await pg.actions({"type": "pointer", "id": "mouse", "parameters": {"pointerType": "mouse"}, "actions": [{"type": "pointerMove", "x": 240, "y": 16}]})
            await asyncio.sleep(0.8)
            r["layers"] = {l["label"].split("#")[-1].split(".")[0].split("[")[0]: l for l in await pg.probe("readable")}
            r["tone"] = await pg.eval("getComputedStyle(document.getElementById('darktext')).backgroundColor")
            r["tip"] = await pg.eval("getComputedStyle(document.getElementById('tip')).backdropFilter")
            r["cookies"] = await pg.eval("(e => (e.scrollIntoView({block: 'center'}), new Promise(r => setTimeout(() => r(getComputedStyle(e).backgroundColor), 900))))(document.getElementById('cookies'))")
            await pg.eval("document.getElementById('player').scrollIntoView({block: 'center'})")
            await asyncio.sleep(0.8)
            r["film"] = await pg.eval("document.querySelector('#player [data-tz-frost]')?.id ?? 'clear'")
            await pg.eval("scrollTo(0, 0)")
            r["left"] = await pg.eval("JSON.stringify(['side', 'blurred', 'caption', 'text', 'onfilm'].filter(id => document.getElementById(id).dataset.tzFrost))")
            await pg.eval("scrollTo(0, 600)")
            await asyncio.sleep(0.6)
            late = "document.head.append(Object.assign(document.createElement('style'), {textContent: '#%s{background:%s}'}))"
            await asyncio.sleep(4)  # past the guard's last look by itself (5 s in)
            await pg.eval("scrollTo(0, 650)")
            await asyncio.sleep(0.6)
            await pg.eval(late % ("bar3", "transparent"))  # a stylesheet clears a bar that was solid when it was judged
            await asyncio.sleep(3)
            await pg.eval("scrollTo(0, 700)")
            await asyncio.sleep(0.6)
            r["scrolled"] = {l["label"].split("#")[-1]: l for l in await pg.probe("readable")}
            return r
    return asyncio.run(go())


@pytest.mark.parametrize("name", ["hover", "nested", "wrapped", "stubborn", "darktext", "portal", "slide"])
def test_menu_is_readable(seen, name):
    if name == "wrapped":
        name = "wrap"  # the wrapper is the layer, its panel the pane
    assert name in seen["layers"], sorted(seen["layers"])
    assert not readable.bad(seen["layers"][name]), seen["layers"][name]


def test_film_stays_clear(seen):
    """text laid over a video belongs to its player: YouTube's overlay was frosted and blurred the film (1.1.0)"""
    assert seen["film"] == "clear"


def test_no_flash(seen):
    """the first frame a late panel is painted in already has its background"""
    assert seen["portal"] not in CLEAR and seen["shadow"] not in CLEAR


def test_tooltip_is_frosted(seen):
    """it lets the pointer through, so neither probe nor grid can hit it"""
    assert seen["tip"] != "none"


def test_dark_letters_get_a_light_pane(seen):
    assert seen["tone"].startswith("rgba(255, 255, 255")


def test_letters_lost_on_their_own_pane(seen):
    """Spotify's cookie box: solid dark pane, its dark letters left as they were"""
    assert seen["cookies"].startswith("rgba(255, 255, 255")


def test_bar_frosts_only_once_content_is_under_it(seen):
    assert seen["still"] is None
    assert not readable.bad(seen["scrolled"]["bar"])
    assert not readable.bad(seen["scrolled"]["bar2"])
    assert not readable.bad(seen["scrolled"]["bar3"])


def test_the_rest_is_left_alone(seen):
    assert seen["left"] == "[]"
