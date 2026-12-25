"""the add button's helper: takes a site's origin from the browser, runs `glasslab job` on it in the background, one at a
time, and keeps the result on this computer. Started by systemd when the browser connects (socket activation), gone again
when idle.

Browser → helper, one JSON object per message, nothing else accepted:
  {"cmd": "add" | "cancel" | "remove" | "style", "origin": "https://www.example.com"} · {"cmd": "status"}
Helper → browser: {"jobs": [{host, state, step, round, rounds, ok, total, reason, to, started, hash}]} after every change;
  {"style": {host, css, hash}} in answer to "style" (passed sites only).
state: queued → running → passed | failed; cancel and remove drop the job.

On disk (GLASS_MODE_HOME, default ~/.local/share/glass-mode):
  sites/<host>/        the styles in use: site.css
  attempts/<host>/     the last attempt, passed or not: site.css, report.md, look/ (pictures), log.txt, result.json
  jobs.json            the list above, so a restart picks up where it stopped"""
import asyncio, hashlib, json, os, shutil, signal, socket, sys, time
from pathlib import Path

from .origin import host_of, site_of
from .pipeline import ROOT, lint_css

NAME = "glass_mode_add"
EXTENSION = "transparent-zen@nazzacode"
HOME = Path(os.environ.get("GLASS_MODE_HOME", Path.home() / ".local/share/glass-mode"))
QUEUE, LINE = 20, 4096
TIMEOUT = 75 * 60
IDLE = 60
STEPS = {"look", "test", "fix", "wide"}
LIVE = ("queued", "running")


def parse(line):
    """a browser message → (cmd, host), or None: exact keys, known command, public https origin"""
    try:
        m = json.loads(line)
    except ValueError:
        return None
    if m == {"cmd": "status"}:
        return "status", None
    if not isinstance(m, dict) or set(m) != {"cmd", "origin"} or m["cmd"] not in ("add", "cancel", "remove", "style"):
        return None
    host = host_of(m["origin"])
    return (m["cmd"], host) if host else None


def digest(css):
    return hashlib.sha256(css.encode()).hexdigest()[:12]


def progress(line):
    """a job's "@@{…}" line → the few fields the browser may see: known names, numbers and step words only"""
    if not line.startswith("@@"):
        return None
    try:
        m = json.loads(line[2:])
    except ValueError:
        return None
    if m.get("step") not in STEPS:
        return None
    return {"step": m["step"], **{k: m[k] for k in ("round", "rounds", "ok", "total") if isinstance(m.get(k), int)}}


class Queue:
    """jobs by site, oldest first; `run(host, folder, on_progress)` does one and returns its result dict"""

    def __init__(self, home, run, changed=lambda: None):
        self.home, self.run, self.changed = Path(home), run, changed
        self.jobs, self.task, self.wake = {}, None, asyncio.Event()
        (self.home / "sites").mkdir(parents=True, exist_ok=True)
        try:
            self.jobs = {j["host"]: j for j in json.loads((self.home / "jobs.json").read_text())}
        except (OSError, ValueError):
            pass
        for j in self.jobs.values():        # the computer went down mid-job → start that one again
            if j["state"] == "running":
                j.update(state="queued")

    def save(self):
        tmp = self.home / "jobs.json.new"
        tmp.write_text(json.dumps(list(self.jobs.values()), indent=1))
        tmp.replace(self.home / "jobs.json")
        self.changed()

    def busy(self):
        return any(j["state"] in LIVE for j in self.jobs.values())

    def add(self, host):
        site = site_of(host)
        j = self.jobs.get(site)
        if (j and j["state"] in LIVE) or sum(x["state"] in LIVE for x in self.jobs.values()) >= QUEUE:
            return self.changed()
        self.jobs.pop(site, None)
        self.jobs[site] = {"host": site, "at": host, "state": "queued"}
        self.save()
        self.wake.set()

    def cancel(self, host):
        j = self.jobs.get(site_of(host))
        if j and j["state"] in LIVE:
            running = j["state"] == "running"
            del self.jobs[j["host"]]
            if running and self.task:
                self.task.cancel()
            self.save()

    def remove(self, host):
        """the style goes; the attempt and its report stay"""
        self.cancel(host)
        shutil.rmtree(self.home / "sites" / site_of(host), ignore_errors=True)
        self.jobs.pop(site_of(host), None)
        self.save()

    def style(self, host):
        p = self.home / "sites" / site_of(host) / "site.css"
        css = p.read_bytes().decode() if p.exists() else None
        return {"host": site_of(host), "css": css, "hash": digest(css)} if css and not lint_css(css) else None

    async def one(self, j):
        folder = self.home / "attempts" / j["host"]
        shutil.rmtree(folder, ignore_errors=True)
        folder.mkdir(parents=True)

        def on(state):
            j.update(state)
            self.save()
        res = await self.run(j["at"], folder, on)
        for k in ("step", "round", "rounds"):
            j.pop(k, None)
        css = folder / "site.css"
        if res.get("ok") and css.exists() and not lint_css(text := css.read_bytes().decode()):
            dest = self.home / "sites" / j["host"]
            dest.mkdir(parents=True, exist_ok=True)
            (dest / "site.css").write_bytes(text.encode())
            j.update(state="passed", hash=digest(text), ok=res.get("passed"), total=res.get("total"))
        else:
            j.update(state="failed", ok=res.get("passed"), total=res.get("total"), reason=res.get("reason") or "checks")
            if to := res.get("to"):
                j["to"] = str(to)[:253]

    async def work(self):
        while True:
            j = next((j for j in self.jobs.values() if j["state"] == "queued"), None)
            if not j:
                self.wake.clear()
                await self.wake.wait()
                continue
            j.update(state="running", step="look", started=int(time.time()))
            self.save()
            self.task = asyncio.ensure_future(self.one(j))
            try:
                await self.task
            except asyncio.CancelledError:
                if asyncio.current_task().cancelling():      # the helper itself is stopping: the job starts again next time
                    raise
            except Exception as e:
                print(f"{j['host']}: {type(e).__name__}: {e}", file=sys.stderr, flush=True)
                j.update(state="failed", reason="broke")
            self.task = None
            self.save()


async def run_job(host, folder, on_progress):
    """one `glasslab job` in its own process group; cancelled → that group ends, the lab browser with it"""
    job = json.loads(os.environ.get("GLASS_MODE_JOB") or "null") or [sys.executable, "-m", "tools.glasslab", "job"]   # tests: a stand-in
    cmd = [*job, f"https://{host}", "--out", str(folder)]
    if x := os.environ.get("GLASS_MODE_XPI"):
        cmd += ["--xpi", x]
    env = {**os.environ, "PYTHONUNBUFFERED": "1", "PYTHONPATH": str(ROOT)}
    with open(folder / "log.txt", "wb") as log:
        p = await asyncio.create_subprocess_exec(*cmd, stdin=asyncio.subprocess.DEVNULL, stdout=asyncio.subprocess.PIPE, stderr=log,
                                                 env=env, start_new_session=True, limit=2**20)
        try:
            async with asyncio.timeout(TIMEOUT):
                async for line in p.stdout:
                    log.write(line)
                    log.flush()
                    if state := progress(line.decode(errors="replace")):
                        on_progress(state)
                await p.wait()
        except TimeoutError:
            return {"ok": False, "reason": "timeout"}
        finally:
            if p.returncode is None:
                os.killpg(p.pid, signal.SIGTERM)
                try:
                    await asyncio.wait_for(asyncio.shield(p.wait()), 15)
                except (TimeoutError, asyncio.CancelledError):
                    os.killpg(p.pid, signal.SIGKILL)
    try:
        return json.loads((folder / "result.json").read_text())
    except (OSError, ValueError):
        return {"ok": False, "reason": "broke"}


async def service(sock, home=HOME, run=run_job, idle=IDLE):
    clients = set()

    def snapshot():
        return json.dumps({"jobs": [{k: v for k, v in j.items() if k != "at"} for j in q.jobs.values()]}).encode() + b"\n"

    def broadcast():
        for w in clients:
            w.write(snapshot())
    q = Queue(home, run, broadcast)

    async def client(r, w):
        clients.add(w)
        try:
            while line := await r.readline():
                if not (m := parse(line)):
                    continue
                cmd, host = m
                if cmd == "status":
                    w.write(snapshot())
                elif cmd == "style":
                    if s := q.style(host):
                        w.write(json.dumps({"style": s}).encode() + b"\n")
                else:
                    getattr(q, cmd)(host)
                await w.drain()
        except (ValueError, ConnectionError):       # a line over the limit, or the browser went away
            pass
        finally:
            clients.discard(w)
            w.close()
    server = await asyncio.start_unix_server(client, sock=sock, limit=LINE)
    worker = asyncio.ensure_future(q.work())
    stop = asyncio.Event()
    asyncio.get_running_loop().add_signal_handler(signal.SIGTERM, stop.set)
    quiet = time.monotonic()
    while not stop.is_set() and not worker.done():
        if clients or q.busy():
            quiet = time.monotonic()
        elif idle and time.monotonic() - quiet > idle:
            break
        try:
            await asyncio.wait_for(stop.wait(), 1)
        except TimeoutError:
            pass
    worker.cancel()
    await asyncio.gather(worker, return_exceptions=True)
    server.close()


def hosts_dir():
    return Path(os.environ.get("GLASS_MODE_HOSTS", Path.home() / ".mozilla/native-messaging-hosts"))


def serve():
    os.umask(0o077)
    if os.environ.get("LISTEN_FDS") == "1":     # systemd holds the socket
        sock, idle = socket.socket(fileno=3), IDLE
    else:
        path, idle = hosts_dir() / "glass-mode/helper.sock", 0
        path.parent.mkdir(parents=True, exist_ok=True)
        path.unlink(missing_ok=True)
        sock = socket.socket(socket.AF_UNIX)
        sock.bind(str(path))
        print(f"helper ready: {path}", flush=True)
    sock.setblocking(False)
    asyncio.run(service(sock, idle=idle))
    return 0


def install():
    """tell browsers about the helper: one manifest + the relay, copied (a sandboxed browser can't follow links out).
    Nix does the same, plus the service: nix/helper.nix. Without Nix keep `./glasslab helper serve` running"""
    d = hosts_dir()
    (d / "glass-mode").mkdir(parents=True, exist_ok=True)
    relay = d / "glass-mode/relay.py"
    relay.unlink(missing_ok=True)
    shutil.copyfile(Path(__file__).with_name("relay.py"), relay)
    relay.chmod(0o755)
    m = d / f"{NAME}.json"
    m.unlink(missing_ok=True)
    m.write_text(json.dumps({"name": NAME, "description": "Glass Mode: add a site", "path": str(relay), "type": "stdio",
                             "allowed_extensions": [EXTENSION]}, indent=1) + "\n")
    print(f"installed for browsers that read {d}")
    return 0


def uninstall():
    """browsers no longer find the helper; your added styles stay in GLASS_MODE_HOME"""
    (hosts_dir() / f"{NAME}.json").unlink(missing_ok=True)
    shutil.rmtree(hosts_dir() / "glass-mode", ignore_errors=True)
    return 0
