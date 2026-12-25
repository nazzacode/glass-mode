"""the add button's helper without a browser: what it accepts, one job at a time, cancel, restart, and the relay's frames"""
import asyncio, json, os, shutil, socket, struct, subprocess, sys, tempfile, time
from pathlib import Path

import pytest

from tools.glasslab import helper, origin, relay

CSS = '@import url("../shared/glass.css");\n.x { color: var(--g-fg) !important; }'


@pytest.mark.parametrize("bad", [
    "http://example.org", "https://example.org/", "https://example.org/path", "https://example.org?q", "https://example.org:8443", "https://user@example.org",
    "https://localhost", "https://addons.mozilla.org", "https://box", "https://192.168.0.1", "https://10.0.0.1.", "https://[::1]", "https://nas.local", "https://box.tail1.ts.net", "https://a.test",
    "https://-a.org", "https://a..org", "https://EXAMPLE.org", "https://exa mple.org", "https://example.org\n", "https://ex$(id).org", "https://" + "a" * 64 + ".org", "", None, 5, ["https://example.org"]])
def test_only_public_https_origins(bad):
    assert origin.host_of(bad) is None


def test_origins_people_use():
    assert origin.host_of("https://www.example.co.uk") == "www.example.co.uk"
    assert origin.host_of("https://xn--bcher-kva.example.org") and origin.host_of("https://4chan.org")


def test_a_public_name_pointing_home_is_refused():
    at = lambda ip: lambda *a, **k: [(2, 1, 6, "", (ip, 443))]
    assert origin.public("example.org", at("93.184.216.34"))
    assert not any(origin.public("example.org", at(ip)) for ip in ("127.0.0.1", "192.168.1.2", "100.100.1.1", "169.254.169.254", "::1"))


def test_messages_need_exact_shape():
    assert helper.parse('{"cmd": "status"}') == ("status", None)
    assert helper.parse('{"cmd": "add", "origin": "https://example.org"}') == ("add", "example.org")
    for bad in ('{"cmd": "add"}', '{"cmd": "add", "origin": "https://example.org", "title": "x"}', '{"cmd": "run", "origin": "https://example.org"}',
                '{"cmd": "add", "origin": "https://example.org/?q=1"}', '[]', 'x', '{"cmd": ["add"], "origin": "https://example.org"}'):
        assert helper.parse(bad) is None, bad


def test_progress_lines_carry_only_known_fields():
    assert helper.progress('@@{"step": "fix", "round": 1, "ok": 3, "total": 8, "note": "page text"}') == {"step": "fix", "round": 1, "ok": 3, "total": 8}
    assert helper.progress('@@{"step": "<b>"}') is None and helper.progress("a log line") is None


def fake(trace, ok=True, wait=0.05, css=CSS):
    async def run(host, folder, on):
        trace.append(("start", host))
        on({"step": "test"})
        try:
            await asyncio.sleep(wait)
        except asyncio.CancelledError:
            trace.append(("cancelled", host))
            raise
        (folder / "site.css").write_text(css)
        trace.append(("end", host))
        return {"ok": ok, "passed": 3, "total": 4 if not ok else 3}
    return run


async def until(f, limit=5):
    t = time.monotonic()
    while not f():
        assert time.monotonic() - t < limit
        await asyncio.sleep(0.01)


def scene(tmp_path, run, steps):
    async def go():
        q = helper.Queue(tmp_path, run)
        w = asyncio.ensure_future(q.work())
        try:
            await steps(q)
        finally:
            w.cancel()
            await asyncio.gather(w, return_exceptions=True)
        return q
    return asyncio.run(go())


def test_one_at_a_time_in_order_and_twice_is_once(tmp_path):
    trace = []

    async def steps(q):
        for h in ("www.a.org", "b.org", "a.org"):
            q.add(h)
        await until(lambda: not q.busy())
    q = scene(tmp_path, fake(trace), steps)
    assert trace == [("start", "www.a.org"), ("end", "www.a.org"), ("start", "b.org"), ("end", "b.org")]
    assert q.jobs["a.org"]["state"] == "passed" and q.style("a.org")["css"] == CSS


def test_a_failed_site_gets_no_style_but_keeps_the_attempt(tmp_path):
    async def steps(q):
        q.add("a.org")
        await until(lambda: not q.busy())
    q = scene(tmp_path, fake([], ok=False), steps)
    assert q.jobs["a.org"]["state"] == "failed" and q.jobs["a.org"]["reason"] == "checks" and q.style("a.org") is None
    assert (tmp_path / "attempts/a.org/site.css").exists()


def test_a_passing_job_with_unsafe_css_is_still_refused(tmp_path):
    async def steps(q):
        q.add("a.org")
        await until(lambda: not q.busy())
    q = scene(tmp_path, fake([], css=".x{background:url(//evil.example)}"), steps)
    assert q.jobs["a.org"]["state"] == "failed" and q.style("a.org") is None


def test_cancel_stops_the_running_job_and_the_next_one_starts(tmp_path):
    trace = []

    async def steps(q):
        q.add("a.org")
        q.add("b.org")
        await until(lambda: trace)
        q.cancel("www.a.org")
        await until(lambda: ("start", "b.org") in trace)
        q.cancel("b.org")
        await until(lambda: ("cancelled", "b.org") in trace)
    q = scene(tmp_path, fake(trace, wait=30), steps)
    assert trace == [("start", "a.org"), ("cancelled", "a.org"), ("start", "b.org"), ("cancelled", "b.org")] and not q.jobs


def test_remove_takes_the_style_and_keeps_the_attempt(tmp_path):
    async def steps(q):
        q.add("a.org")
        await until(lambda: not q.busy())
        q.remove("a.org")
    q = scene(tmp_path, fake([]), steps)
    assert q.style("a.org") is None and not q.jobs and (tmp_path / "attempts/a.org").exists()


def test_a_job_cut_off_by_a_restart_runs_again(tmp_path):
    async def first(q):
        q.add("a.org")
        await until(lambda: q.jobs["a.org"]["state"] == "running")
    scene(tmp_path, fake([], wait=30), first)
    trace = []

    async def second(q):
        await until(lambda: not q.busy())
    q = scene(tmp_path, fake(trace), second)
    assert trace[0] == ("start", "a.org") and q.jobs["a.org"]["state"] == "passed"


def test_cancel_ends_the_whole_process_group(tmp_path, monkeypatch):
    pid = tmp_path / "pid"
    monkeypatch.setenv("GLASS_MODE_JOB", json.dumps(["sh", "-c", f"sleep 300 & echo $! > {pid}; wait"]))

    async def steps(q):
        q.add("a.org")
        await until(lambda: pid.exists() and pid.read_text().strip())
        q.cancel("a.org")
        await until(lambda: not q.busy() and not Path(f"/proc/{pid.read_text().strip()}").exists())
    scene(tmp_path / "home", helper.run_job, steps)


# ---- the whole way: native messaging frames → relay → socket → helper → fake job ----
JOB = """import json, sys, pathlib
out = pathlib.Path(sys.argv[sys.argv.index("--out") + 1])
print('@@{"step": "fix", "round": 1, "rounds": 3, "ok": 3, "total": 8}', flush=True)
(out / "site.css").write_text(%r)
(out / "result.json").write_text(json.dumps({"ok": True, "passed": 8, "total": 8}))
""" % CSS


def ask(p, m):
    data = json.dumps(m).encode()
    p.stdin.write(struct.pack("@I", len(data)) + data)
    p.stdin.flush()


@pytest.fixture
def short():
    """a socket path must stay under 108 characters; pytest's own folders don't"""
    d = tempfile.mkdtemp(prefix="gm-", dir="/tmp")
    yield Path(d)
    shutil.rmtree(d)


def test_installed_relay_talks_to_the_helper(short):
    tmp_path = short
    job = tmp_path / "job.py"
    job.write_text(JOB)
    env = {**os.environ, "GLASS_MODE_HOSTS": str(tmp_path / "hosts"), "GLASS_MODE_HOME": str(tmp_path / "home"),
           "GLASS_MODE_JOB": json.dumps([sys.executable, str(job)]), "PYTHONPATH": str(helper.ROOT)}
    me = [sys.executable, "-m", "tools.glasslab", "helper"]
    subprocess.run([*me, "install"], env=env, check=True)
    manifest = json.loads((tmp_path / "hosts/glass_mode_add.json").read_text())
    assert manifest["allowed_extensions"] == [helper.EXTENSION] and manifest["type"] == "stdio"
    start = lambda: subprocess.Popen([manifest["path"]], stdin=subprocess.PIPE, stdout=subprocess.PIPE)
    p = start()
    assert json.loads(relay.read_frame(p.stdout)) == {"error": "not-running"}
    srv = subprocess.Popen([*me, "serve"], env=env, stdout=subprocess.PIPE)
    try:
        srv.stdout.readline()
        assert oct((tmp_path / "hosts/glass-mode/helper.sock").stat().st_mode)[-3:] == "700"
        p = start()
        ask(p, {"cmd": "add", "origin": "https://example.org/private?x=1"})      # refused, silently
        ask(p, {"cmd": "add", "origin": "https://www.example.org"})
        seen = []
        while not seen or seen[-1]["state"] != "passed":
            seen += json.loads(relay.read_frame(p.stdout))["jobs"]
        assert {"queued", "running", "passed"} == {j["state"] for j in seen} and all(j["host"] == "example.org" for j in seen)
        ask(p, {"cmd": "style", "origin": "https://example.org"})
        s = json.loads(relay.read_frame(p.stdout))["style"]
        assert s["css"] == CSS and s["hash"] == seen[-1]["hash"]
        p.stdin.close()
        assert p.wait(5) == 0
    finally:
        srv.terminate()
        assert srv.wait(10) == 0


def test_socket_activated_helper_ends_when_idle(tmp_path, monkeypatch):
    monkeypatch.setattr(helper, "IDLE", 1)
    s = socket.socket(socket.AF_UNIX)
    s.bind(str(tmp_path / "s"))
    s.setblocking(False)
    asyncio.run(asyncio.wait_for(helper.service(s, tmp_path / "home", fake([]), idle=1), 10))
