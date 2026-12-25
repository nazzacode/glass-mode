"""Headless browser driver over WebDriver BiDi. Never touches the user's session or focus.

GLASSLAB_BROWSER=zen (default): Zen Flatpak, throwaway profile inside the sandbox, extension sideloaded unsigned.
GLASSLAB_BROWSER=firefox: any Firefox ≥ 138 on PATH (or GLASSLAB_FIREFOX=path) — CI and contributors without Zen. Extension
  installed as a temporary add-on over BiDi (unsigned OK). Same engine (Gecko), same CSS.
Signed out unless GLASSLAB_LOGINS is set: `zen` = a copy of the live Zen profile's logins, a directory = those kept there too
(extra_logins). Never Google's: it ends a login it sees in several browsers at once (it did, 2026-12-25)."""
import asyncio, fcntl, base64, configparser, contextlib, io, itertools, json, os, shutil, sqlite3, subprocess, time
from pathlib import Path

import websockets
from PIL import Image

from .metrics import is_wall

APP = "app.zen_browser.zen"
SANDBOX = Path.home() / ".var/app" / APP
PORT = int(os.environ.get("GLASSLAB_PORT", 9333))  # one lab per port → parallel runs: GLASSLAB_PORT=9334 ./glasslab …
BROWSER = os.environ.get("GLASSLAB_BROWSER", "zen")
LAB = (SANDBOX / f"glasslab-{PORT}" if BROWSER == "zen"     # throwaway profile (the sandbox can only read its own dir)
       else Path.home() / ".cache/glasslab" / f"{BROWSER}-{PORT}")
EXT_ID = "transparent-zen@nazzacode"
PROBES = Path(__file__).parent / "probes"
KEY = {"Escape": "\uE00C", "Backspace": "\uE003", "Control": "\uE009", "Tab": "\uE004", "Enter": "\uE007",  # WebDriver key values
       "Shift": "\uE008", "Alt": "\uE00A", "ArrowUp": "\uE013", "ArrowDown": "\uE015"}
MODIFIERS = {KEY["Control"], KEY["Shift"], KEY["Alt"]}
WALL_MARKERS = ".ray-id, #challenge-form, #cf-wrapper, iframe[src*='captcha-delivery.com']"
PREFS = {
    "xpinstall.signatures.required": False,
    "extensions.autoDisableScopes": 0,
    "extensions.enabledScopes": 15,
    "browser.tabs.allow_transparent_browser": True,
    "widget.transparent_windows": True,
    "zen.widget.linux.transparency": True,
    "browser.shell.checkDefaultBrowser": False,
    "zen.welcome-screen.seen": True,
    "browser.aboutwelcome.enabled": False,
    "remote.prefs.recommended": True,
    "ui.systemUsesDarkTheme": 1,
    "devtools.console.stdout.content": True,
}


def live_profile():
    """the profile Zen actually launches (profiles.ini [Install…] Default=), not a hard-coded name; None if no Zen"""
    ini = configparser.ConfigParser(interpolation=None)
    ini.optionxform = str
    ini.read(SANDBOX / ".zen/profiles.ini")
    return next((SANDBOX / ".zen" / ini[s]["Default"] for s in ini.sections() if s.startswith("Install") and "Default" in ini[s]), None)


def command():
    common = ["--headless", "--no-remote", "--profile", str(LAB), f"--remote-debugging-port={PORT}"]
    if os.environ.get("GLASSLAB_SYSTEM"):  # script access to extension pages (popup test)
        common.append("-remote-allow-system-access")
    if BROWSER == "zen":
        env = ["--env=MOZ_REMOTE_ALLOW_SYSTEM_ACCESS=1"] if os.environ.get("GLASSLAB_SYSTEM") else []  # Zen 1.27: the flag alone no longer does
        if home := os.environ.get("GLASSLAB_HOME"):  # another HOME: native messaging hosts are looked up in ~/.mozilla
            env.append(f"--env=HOME={home}")
        return ["flatpak", "run", *env, "--command=/app/zen/zen", APP, *common]
    return [os.environ.get("GLASSLAB_FIREFOX", "firefox"), *common]


def setup(xpi, scheme="dark", extra_prefs=None, also=()):
    shutil.rmtree(LAB, ignore_errors=True)
    (LAB / "extensions").mkdir(parents=True)
    if xpi and BROWSER == "zen":  # None → plain browser (fixture pages carry their own style); firefox: BiDi install
        shutil.copy(xpi, LAB / "extensions" / f"{EXT_ID}.xpi")
    for ext_id, path in also if BROWSER == "zen" else ():
        shutil.copy(path, LAB / "extensions" / f"{ext_id}.xpi")
    prefs = {**PREFS, "ui.systemUsesDarkTheme": int(scheme == "dark"), **(extra_prefs or {})}  # the SITE's theme (prefers-color-scheme), not glass mode
    (LAB / "user.js").write_text("".join(f'user_pref("{k}", {json.dumps(v)});\n' for k, v in prefs.items()))
    live = live_profile() if os.environ.get("GLASSLAB_LOGINS") else None
    if live is None and os.environ.get("GLASSLAB_LOGINS"):
        print("glasslab: no Zen profile → logged-out pages", flush=True)
    if live is None:
        return
    # live Zen holds an exclusive lock → copy raw db + WAL, then fold the WAL in on the copy
    for ext in ("", "-wal"):
        if (live / f"cookies.sqlite{ext}").exists():
            shutil.copy(live / f"cookies.sqlite{ext}", LAB / f"cookies.sqlite{ext}")
    if (LAB / "cookies.sqlite").exists():
        db = sqlite3.connect(LAB / "cookies.sqlite")
        db.execute("pragma wal_checkpoint(truncate)")
        drop_google(db)
        db.close()
    site_storage(live)
    extra_logins()


def drop_google(db):
    """kept: the cookie-choice cookies (no login in them), or every page is "Before you continue" instead of the site"""
    db.execute("delete from moz_cookies where name not in ('SOCS', 'CONSENT') and (host like '%.google.com' or "
               "host like '%.google.co.uk' or host like '%.youtube.com' or host in ('google.com', 'youtube.com'))")
    db.commit()


STORAGE_CACHE = SANDBOX / "glasslab-storage"  # next to LAB: same filesystem → hardlinks


def site_storage(live):
    """SPAs keep the session in IndexedDB/localStorage, not cookies (Linear: cookie-only lab = login page on every app
    screen). Delta-sync the live profile's site storage into a cache (minus extension data, Cache API, big offline
    blobs), then hardlink it into the fresh lab profile → logged in, seconds per run."""
    src = live / "storage/default"
    if not src.exists() or not shutil.which("rsync"):
        return
    STORAGE_CACHE.mkdir(parents=True, exist_ok=True)
    lock = open(STORAGE_CACHE.with_suffix(".lock"), "w")
    fcntl.flock(lock, fcntl.LOCK_EX)  # labs on other ports share this cache: two syncs at once left half-copied logins
    subprocess.run(["rsync", "-a", "--delete", "--max-size=50M", "--exclude=moz-extension*", "--exclude=/*/cache/", "--exclude=*google*", "--exclude=*youtube*", "--delete-excluded",
                    f"{src}/", f"{STORAGE_CACHE}/"], check=False)
    (LAB / "storage").mkdir(exist_ok=True)
    subprocess.run(["cp", "-al", str(STORAGE_CACHE), str(LAB / "storage/default")], check=False)


def extra_logins():
    """GLASSLAB_LOGINS=dir: logins kept on another machine — dir holds a Zen profile's cookies.sqlite + storage/default/<origin>
    (apps that keep the session in IndexedDB/localStorage). Its cookies are merged over the live ones, its origins copied."""
    src = os.environ.get("GLASSLAB_LOGINS")
    if not src or src == "zen":
        return
    src = Path(src).expanduser()
    if (src / "cookies.sqlite").exists() and (LAB / "cookies.sqlite").exists():
        db = sqlite3.connect(LAB / "cookies.sqlite")
        db.execute("attach ? as x", (str(src / "cookies.sqlite"),))
        cols = [c[1] for c in db.execute("pragma table_info(moz_cookies)") if c[1] != "id"]
        hosts = [h for (h,) in db.execute("select distinct host from x.moz_cookies")]
        db.executemany("delete from moz_cookies where host = ?", [(h,) for h in hosts])
        db.execute(f"insert into moz_cookies ({','.join(cols)}) select {','.join(cols)} from x.moz_cookies")
        drop_google(db)
        db.close()
    for origin in (src / "storage/default").glob("*") if (src / "storage/default").exists() else []:
        shutil.copytree(origin, LAB / "storage/default" / origin.name, dirs_exist_ok=True)


def kill():
    """by profile path, anchored on the binary (an unanchored pattern also matches ssh/editor argv mentioning the path)"""
    binary = "/app/zen/zen" if BROWSER == "zen" else r"\S*firefox\S*"
    subprocess.run(["pkill", "-f", f"^{binary} .*--profile {LAB}"], check=False)


class Bidi:
    def __init__(self, ws):
        self.ws, self.ids = ws, itertools.count(1)

    async def call(self, method, **params):
        i = next(self.ids)
        await self.ws.send(json.dumps({"id": i, "method": method, "params": params}))
        while True:
            m = json.loads(await self.ws.recv())
            if m.get("id") == i:
                if m.get("type") == "error":
                    raise RuntimeError(f"{method}: {m.get('message')}")
                return m["result"]

    async def eval(self, ctx, expr):
        r = await self.call("script.evaluate", expression=expr, target={"context": ctx}, awaitPromise=True)
        if r.get("type") == "exception":  # page script threw → None, but say so (silent Nones hid broken probes)
            print(f"  eval: {r.get('exceptionDetails', {}).get('text', '?')[:120]}", flush=True)
        return r.get("result", {}).get("value")


class Page:
    """one browsing context + helpers used by every command"""

    def __init__(self, b, ctx):
        self.b, self.ctx = b, ctx
        self.wait, self.arrived = "complete", None      # job.py: don't wait for the last tracker; answer cookie notices

    async def eval(self, expr):
        return await self.b.eval(self.ctx, expr)

    async def probe(self, name, *args):
        """run probes/<name>.js (a function expression) with JSON args; probes return JSON strings"""
        lib, src = (PROBES / "_lib.js").read_text(), (PROBES / f"{name}.js").read_text()
        call = f"(() => {{ {lib}\nreturn ({src})({', '.join(json.dumps(a) for a in args)}); }})()"
        return json.loads(await self.eval(call) or "null")

    async def actions(self, *sources):
        """real (trusted) input via BiDi: sources = input.performActions sources"""
        await self.b.call("input.performActions", context=self.ctx, actions=list(sources))
        await self.b.call("input.releaseActions", context=self.ctx)

    async def click(self, x, y):
        await self.actions({"type": "pointer", "id": "mouse", "parameters": {"pointerType": "mouse"}, "actions": [
            {"type": "pointerMove", "x": int(x), "y": int(y)}, {"type": "pointerDown", "button": 0}, {"type": "pointerUp", "button": 0}]})

    async def keys(self, *keys):
        """press keys in order (each = one key value: 'a', KEY['Escape'] …); KEY['Control'] etc. stay held until the end"""
        mods = [k for k in keys if k in MODIFIERS]
        acts = [{"type": "keyDown", "value": k} for k in mods]
        for k in keys:
            if k not in MODIFIERS:
                acts += [{"type": "keyDown", "value": k}, {"type": "keyUp", "value": k}]
        acts += [{"type": "keyUp", "value": k} for k in reversed(mods)]
        await self.actions({"type": "key", "id": "kbd", "actions": acts})

    async def goto(self, url, settle=7, act=None, wait=None):
        try:
            await asyncio.wait_for(self.b.call("browsingContext.navigate", context=self.ctx, url=url, wait=wait or self.wait), 60)
        except (RuntimeError, TimeoutError) as e:
            print(f"  nav: {e or 'still loading after 60 s'}")
        await asyncio.sleep(settle)
        if self.arrived:
            await self.arrived(self)
        if act:
            await self.eval(act)
            await asyncio.sleep(4)

    async def wall(self):
        """is this a bot check / block page rather than the site? (metrics.is_wall)"""
        got = await self.eval(f"JSON.stringify([document.title, !!document.querySelector({json.dumps(WALL_MARKERS)}), (document.body?.innerText ?? '').slice(0, 1000)])")
        return is_wall(*json.loads(got))

    async def open(self, sc):
        """a screens.json screen: navigate, `act` (JS), `keys` (real keypresses: apps that ignore synthetic events),
        `after` (JS once the keys are done)"""
        await self.goto(sc["url"], sc.get("settle", 7), sc.get("act"))
        for k in sc.get("keys", []):  # "Control+k" = chord (modifiers held)
            await self.keys(*[KEY.get(x, x) for x in (k.split("+") if len(k) > 1 and "+" in k else [k])])
            await asyncio.sleep(0.6)
        if sc.get("after"):
            await self.eval(sc["after"])
            await asyncio.sleep(1)

    async def shot(self, backdrop=None):
        """screenshot; backdrop via CSSOM (Google pages enforce Trusted Types + CSP: no injected <style>). The backdrop goes
        UNDER whatever <html> paints (auto glass tints the root): background = linear-gradient(own, own), backdrop."""
        if backdrop:
            await self.eval("(h => { const c = h.dataset.glOwn ??= getComputedStyle(h).backgroundColor;"   # own paint, read once
                            " h.style.setProperty('transition', 'none', 'important');"
                            f"h.style.setProperty('background', `linear-gradient(${{c}}, ${{c}}), {backdrop}`, 'important'); }})(document.documentElement)")
            await asyncio.sleep(0.35)
        s = await self.b.call("browsingContext.captureScreenshot", context=self.ctx)
        return Image.open(io.BytesIO(base64.b64decode(s["data"])))

    async def clear_backdrop(self):
        # drop the backdrop while transitions are still off (flush), then restore them — no 250 ms fade back mid-probe
        await self.eval("(h => { h.style.removeProperty('background'); getComputedStyle(h).backgroundColor;"
                        " h.style.removeProperty('transition'); delete h.dataset.glOwn; })(document.documentElement)")

    async def glass(self, mode, alpha):
        await self.eval(f"document.documentElement.dataset.tzGlass='{mode}';"
                        f"document.documentElement.style.setProperty('--tz-glass-alpha','{alpha}')")
        await asyncio.sleep(0.4)
        await self.settle()

    async def settle(self, limit=2.0):
        """wait out running CSS/WAAPI animations (modal fade-ins: Linear's new-project dialog measured at α .25 mid-fade)"""
        t = time.monotonic()
        while time.monotonic() - t < limit and await self.eval(
                "document.getAnimations().some(a => a.playState === 'running' && isFinite(a.effect?.getTiming?.().iterations ?? 1))"):
            await asyncio.sleep(0.15)

    async def detach_styles(self):
        """native render: remove the extension's stylesheets (headless → <link data-tz-file>), remember them"""
        await self.eval("window.__tz=[...document.querySelectorAll('link[data-tz-file]')];window.__tz.forEach(l=>l.remove());"
                        "window.__tzOn=document.documentElement.classList.contains('tz-initialized');document.documentElement.classList.remove('tz-initialized')")
        await asyncio.sleep(0.6)

    async def attach_styles(self):
        await self.eval("(window.__tz||[]).forEach(l=>document.head.append(l));if(window.__tzOn)document.documentElement.classList.add('tz-initialized');"
                        "dispatchEvent(new Event('resize'))")  # the guard judged the bare page meanwhile: look again
        await asyncio.sleep(0.8)


@contextlib.asynccontextmanager
async def session(xpi, log_path, viewport=(1400, 1000), scheme="dark", extra_prefs=None, also=()):
    """start the headless browser with a fresh lab profile → Page; always cleaned up. scheme = the sites' own theme; also = [(id, xpi)]: more extensions"""
    kill()
    time.sleep(1)
    setup(xpi, scheme, extra_prefs, also)
    proc = subprocess.Popen(command(), env={**os.environ, "HOME": os.environ.get("GLASSLAB_HOME") or str(Path.home())} if BROWSER != "zen" else None, stdout=open(log_path, "w"), stderr=subprocess.STDOUT)
    try:
        for _ in range(60):
            try:
                ws = await websockets.connect(f"ws://127.0.0.1:{PORT}/session", max_size=2**27)
                break
            except OSError:
                await asyncio.sleep(1)
        else:
            raise SystemExit(f"glasslab: {BROWSER} did not open the BiDi port (log: {log_path})")
        b = Bidi(ws)
        await b.call("session.new", capabilities={})
        if xpi and BROWSER != "zen":
            await b.call("webExtension.install", extensionData={"type": "archivePath", "path": str(Path(xpi).resolve())})
        for _, path in also if BROWSER != "zen" else ():
            await b.call("webExtension.install", extensionData={"type": "archivePath", "path": str(Path(path).resolve())})
        ctx = (await b.call("browsingContext.getTree"))["contexts"][0]["context"]
        if BROWSER != "zen":  # Firefox's first context needs -remote-allow-system-access to resize → use a fresh tab
            ctx = (await b.call("browsingContext.create", type="tab"))["context"]
        await b.call("browsingContext.setViewport", context=ctx, viewport={"width": viewport[0], "height": viewport[1]})
        yield Page(b, ctx)
        await ws.close()
    finally:
        proc.terminate()  # zen: reaches only the flatpak wrapper; the sandboxed zen lives on → kill by profile
        kill()
