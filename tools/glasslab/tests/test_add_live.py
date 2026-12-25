"""the add button in a real headless browser with the real helper and relay (own HOME: nothing of the user's is read or
written); only the job is a stand-in, so the site is styled in a second. Popup → helper → the open tab turns to glass →
remove. GLASSLAB_SHOTS=dir also keeps a picture of the popup in every state."""
import asyncio, json, os, shutil, subprocess, sys
from pathlib import Path

import pytest

from tools.glasslab import helper, lab
from tools.glasslab.tests.test_extension import xpi  # noqa: F401  (fixture)

pytestmark = [pytest.mark.e2e, pytest.mark.skipif(lab.BROWSER != "zen", reason="the popup opens from the start page, before a BiDi-installed add-on exists")]
UUID = "11111111-2222-4333-8444-555555555555"
PAGE = f"moz-extension://{UUID}/dist"
PREFS = {"extensions.webextensions.uuids": json.dumps({lab.EXT_ID: UUID}), "browser.startup.page": 1,
         "browser.startup.homepage": f"{PAGE}/popup/popup.html|{PAGE}/settings/settings.html", "extensions.webextOptionalPermissionPrompts": False,
         **({"layout.css.devPixelsPerPx": "2"} if os.environ.get("GLASSLAB_SHOTS") else {})}
SITE = "https://www.iana.org/"
JOB = """import json, pathlib, sys, time
out = pathlib.Path(sys.argv[sys.argv.index("--out") + 1]); go = pathlib.Path(%r)
def say(**k): print("@@" + json.dumps(k), flush=True)
def wait(name):
    while not (go / name).exists(): time.sleep(.05)
    (go / name).unlink()
say(step="look"); wait("next")
say(step="fix", round=2, rounds=3, ok=31, total=40); wait("next")
ok = (go / "pass").exists()
(out / "site.css").write_text('@import url("../shared/glass.css");\\np { color: var(--g-blue) !important; }\\n')
(out / "result.json").write_text(json.dumps({"ok": ok, "passed": 40 if ok else 31, "total": 40}))
"""
TEXT = "document.querySelector('.site')?.innerText ?? document.body.innerText"
WHERE = """(t => { const b = [...document.querySelectorAll('button')].find(b => b.innerText.trim() === t); if (!b) return null;
  b.scrollIntoView({ block: 'center' }); const r = b.getBoundingClientRect(); return JSON.stringify([r.left + r.width / 2, r.top + r.height / 2]); })(%s)"""
LOOK = "JSON.stringify([document.documentElement.classList.contains('tz-initialized'), getComputedStyle(document.querySelector('p')).color, getComputedStyle(document.body).backgroundColor])"


async def until(f, want, limit=12):
    for _ in range(int(limit / 0.2)):
        got = await f()
        if want(got):
            return got
        await asyncio.sleep(0.2)
    raise AssertionError(f"still {got!r}")


@pytest.fixture
def home(monkeypatch):
    """HOME of the browser under test. Zen's sandbox sees only its own folder; socket paths must be short → no tmp_path"""
    base = lab.SANDBOX if lab.BROWSER == "zen" else Path("/tmp")
    h = base / f"gmt{lab.PORT}"
    shutil.rmtree(h, ignore_errors=True)
    (h / "go").mkdir(parents=True)
    monkeypatch.setenv("GLASSLAB_SYSTEM", "1")
    monkeypatch.delenv("GLASSLAB_LOGINS", raising=False)
    monkeypatch.setenv("GLASSLAB_HOME", str(h))
    yield h
    shutil.rmtree(h, ignore_errors=True)


@pytest.fixture
def served(home):
    job = home / "job.py"
    job.write_text(JOB % str(home / "go"))
    env = {**os.environ, "GLASS_MODE_HOSTS": str(home / ".mozilla/native-messaging-hosts"), "GLASS_MODE_HOME": str(home / "data"),
           "GLASS_MODE_JOB": json.dumps([sys.executable, str(job)]), "PYTHONPATH": str(helper.ROOT)}
    me = [sys.executable, "-m", "tools.glasslab", "helper"]
    subprocess.run([*me, "install"], env=env, check=True)
    p = subprocess.Popen([*me, "serve"], env=env, stdout=subprocess.PIPE)
    p.stdout.readline()
    yield home
    p.terminate()
    p.wait(10)


async def click(page, ctx, text):
    """a real click: the browser only shows the permission prompt for one"""
    if not (at := await page.b.eval(ctx, WHERE % json.dumps(text))):
        return False
    await lab.Page(page.b, ctx).click(*json.loads(at))
    return True


async def tabs(page):
    """→ (popup context, settings context); `page` moves to a tab of its own, in front, as the site the popup is about"""
    await asyncio.sleep(3)
    tree = (await page.b.call("browsingContext.getTree"))["contexts"]
    popup, settings = (next(c["context"] for c in tree if part in c["url"]) for part in ("popup.html", "settings.html"))
    page.ctx = (await page.b.call("browsingContext.create", type="tab", referenceContext=popup))["context"]
    await page.goto(SITE, settle=2)
    await page.b.call("browsingContext.activate", context=page.ctx)
    await page.b.eval(popup, "location.reload()")       # read the active tab again: a toolbar popup always opens after it
    await asyncio.sleep(1.5)
    return popup, settings


async def shot(page, ctx, name):
    """the popup as it is, 320 px wide, dark and light"""
    if d := os.environ.get("GLASSLAB_SHOTS"):
        import base64
        h = await page.b.eval(ctx, "Math.ceil(document.querySelector('.popup').getBoundingClientRect().height)")
        await page.b.eval(ctx, "document.getAnimations().forEach(a => { a.pause(); a.currentTime = 700; })")  # this tab is never in front, so the bar would stand at its start
        s = await page.b.call("browsingContext.captureScreenshot", context=ctx, clip={"type": "box", "x": 0, "y": 0, "width": 320, "height": h})
        scheme = await page.b.eval(ctx, "matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'")
        Path(d).mkdir(parents=True, exist_ok=True)
        (Path(d) / f"popup-{name}.{scheme}.png").write_bytes(base64.b64decode(s["data"]))
        await page.b.eval(ctx, "document.getAnimations().forEach(a => a.play())")


SCHEMES = ["dark", "light"] if os.environ.get("GLASSLAB_SHOTS") else ["dark"]


@pytest.mark.parametrize("scheme", SCHEMES)
def test_add_with_the_helper(xpi, served, tmp_path, scheme):  # noqa: F811
    async def go():
        async with lab.session(xpi, tmp_path / "browser.log", scheme=scheme, extra_prefs=PREFS) as page:
            popup, settings = await tabs(page)
            say, press = lambda: page.b.eval(popup, TEXT), lambda t, c=popup: click(page, c, t)
            look = lambda: page.eval(LOOK)
            before = await look()
            assert "No glass yet" in await say()
            assert await press("Connect the helper", settings)
            await until(say, lambda t: "tests it" in t)
            await shot(page, popup, "1-add")

            assert await press("Add this site")
            await until(say, lambda t: "Looking at the site" in t)
            await shot(page, popup, "2-looking")
            (served / "go/next").touch()
            await until(say, lambda t: "round 2 of 3. 31 of 40 checks pass" in t)
            await shot(page, popup, "3-fixing")
            assert await look() == before                       # nothing changes on the page while it is being built
            (served / "go/next").touch()
            await until(say, lambda t: "Only 31 of 40 checks passed" in t)
            await shot(page, popup, "4-not-added")
            assert await look() == before                       # not passed → untouched

            assert await press("Try again")
            await until(say, lambda t: "Looking at the site" in t)
            assert await press("Cancel")
            await until(say, lambda t: "Add this site" in t)

            (served / "go/pass").touch()
            assert await press("Add this site")
            for _ in range(2):
                await asyncio.sleep(1)
                (served / "go/next").touch()
            on = json.loads(await until(look, lambda l: json.loads(l)[0]))      # the open tab, no reload
            assert on[1] in ("rgb(156, 203, 255)", "rgb(0, 53, 184)") and on != json.loads(before)
            await until(say, lambda t: "added by you and tested" in t)
            await shot(page, popup, "5-added")
            await page.goto(SITE, settle=2)                     # and on the next visit
            assert json.loads(await look())[:2] == on[:2]

            assert await press("Remove from Glass Mode")
            await until(look, lambda l: json.loads(l) == json.loads(before))
            await until(say, lambda t: "Add this site" in t)
            assert not (served / "data/sites/iana.org").exists()
    asyncio.run(go())


@pytest.mark.parametrize("scheme", SCHEMES)
def test_add_without_a_helper(xpi, home, tmp_path, scheme):  # noqa: F811
    """a stranger's copy: the button turns auto glass on for this site only, says it is untested, and Remove undoes it"""
    async def go():
        async with lab.session(xpi, tmp_path / "browser.log", scheme=scheme, extra_prefs=PREFS) as page:
            popup, settings = await tabs(page)
            say, press = lambda: page.b.eval(popup, TEXT), lambda t, c=popup: click(page, c, t)
            tier = lambda: page.eval("!!document.querySelector('[data-tz-tier]')")
            await shot(page, popup, "6-add-no-helper")
            assert await press("Add this site")
            await until(tier, bool)
            text = await until(say, lambda t: "not tested" in t)
            assert "Ask for a tested style on GitHub" in text
            await shot(page, popup, "7-auto")
            assert await press("Remove from Glass Mode")
            await until(say, lambda t: "No glass yet" in t)
            # allowed, but nobody there: says so, and nothing hangs
            assert await press("Connect the helper", settings)
            await until(lambda: page.b.eval(settings, "document.querySelector('#added-sites').innerText"), lambda t: "did not answer" in t)
    asyncio.run(go())
