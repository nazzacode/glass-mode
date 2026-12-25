"""the verifier-gated agent loop and the CSS lint. job.py runs them for one site.

An LLM edits ONLY the site's CSS from a fixed prompt (rules + current CSS + report); every round is measured again and
kept only if the score improves, otherwise reverted. Monotone by construction, so the agent can be anything
(`GLASSLAB_AGENT`, default Claude Code; e.g. `codex exec`).
Sandbox: the agent works in a temp copy holding only the docs, the shared tokens and its CSS (no .git, no build files, no
credentials); only that CSS comes back, and only if it passes `lint_css` (no url()/imports/attr() — a site style may only
map onto var(--g-…)). Its prompt carries selectors and numbers, never page text (logged-in pages, prompt injection)."""
import difflib, os, re, shlex, shutil, subprocess, tempfile
from pathlib import Path

from . import suite

ROOT = Path(__file__).resolve().parents[2]
DEFAULT = f".{int(suite.DEFAULT_ALPHA * 100)}"
SANDBOX = ("docs/GLASS.md", "styles/shared")     # what the agent may read besides its CSS
UNSAFE = re.compile(r"url\s*\(|image(-set)?\s*\(|src\s*\(|cross-fade\s*\(|element\s*\(|attr\s*\(|paint\s*\(|expression\s*\(|javascript:"
                    r"|-moz-binding|behavior\s*:|@(import|charset|namespace|font-face|-moz-document|document)|</", re.I)
SHARED_IMPORT = re.compile(r'^@import url\("\.\./shared/[\w-]+\.css"\);\s*$')
MAX_CSS = 200_000

RULES = """You are improving ONE liquid-glass site style for the Transparent Zen extension. Edit only {css}.
Rules (docs/GLASS.md):
- Map the site's own tokens/regions onto the shared glass tiers — never invent alphas or colours. Use only var(--g-…):
  surfaces var(--g-frame) / var(--g-content) / var(--g-content-abs) / var(--g-popover) (+ backdrop-filter: var(--g-blur)) /
  var(--g-fill) / var(--g-fill-hover) / var(--g-fill-selected) / var(--g-paper) / transparent;
  text var(--g-fg) / var(--g-fg-2) / var(--g-fg-3), status var(--g-red|orange|green|blue|purple), lines var(--g-line).
- Page/app background → transparent (glass.css tints body). Menus, dialogs, dropdowns, suggestion lists → var(--g-popover).
- Prefer the site's CSS custom properties (tokens) over selectors; selectors: ARIA role → id → data-testid → stable classes;
  never hashed classes. If you restyle a control's fill, also set its label colour.
- Text and what it stands on belong together. An element that keeps its own dark, coloured or photo background keeps its own
  text colour too: exclude it (and its descendants) from any broad `color` rule, or re-tier that background as well. White
  text on a dark card that the site draws itself → card var(--g-inverse) or a glass tier, never dark text on it. Coloured
  buttons (also links that look like buttons) keep fill and label.
- Never hide anything (display, visibility, opacity 0) and never take a site's pictures away.
- The same file serves dark and light glass; check every rule against both. Rules must hold on pages you have not seen.
- Failing rows below come from a headless test of every screen + every menu/dialog the explorer opened: `surface_foreign`
  = surfaces that are not glass tiers (map them), failing text = selector with its APCA contrast vs target (fix its colour
  or its background tier). Fix the largest failures first. "lost" = unreadable text; one lost label fails the row.
- "vanished" = readable on the site itself, not with this style: it stands on a photo or a panel that kept its own colour.
  Find that panel in the list after "inside" (nearest first) and give everything in it back its own colour: add
  `:not(PANEL *)` to the broad colour rule (`revert` and `revert-layer` don't bring the site's colour back). Text left in the site's
  colour on such a panel may be listed as foreign: that is fine. When a class is hashed (`_title_1x2y`), match its stable
  part: `[class*="_title_"]`.
- "logo or icon gone" = seen on the site itself, not on this ground. svg or mask drawn in one colour: give it var(--g-fg) (color,
  fill or background-color, whichever draws it). Dark one-colour artwork you can't recolour (img, background):
  `:root[data-tz-glass="dark"] X {{ filter: brightness(0) invert(1); }}`, on light glass for white artwork `brightness(0)`. Never on
  photos or many-coloured logos: put their strip on a pane that suits them instead.
- Text that already has var(--g-fg) and still fails: it is faded (opacity: 1) or stands on the bare page, which is too thin for
  long text. Put the page's main pane (`main`, `[role="main"]`, the article) on var(--g-content).
- Keep the file small and commented like the existing ones.
"""


def default_rows(rows):
    return [r for r in rows if r["key"].endswith(DEFAULT)]


def progress(rows):
    """comparable score at the default slider: rows passing first, then summed metrics (contrast at worst bound), less what
    fails a row without showing in them: a leftover slab, unreadable labels, see-through layers"""
    rs = default_rows(rows)
    flaws = lambda r: r.get("slab", 0) + 0.05 * (r.get("lost", 0) + len(r.get("see_through", [])))
    return (sum(r["ok"] for r in rs), round(sum(min(r["contrast"]) + r["surface"] + r["text"] - flaws(r) for r in rs), 4))


def better(new, old):
    """keep an agent round? progress over the rows BOTH runs measured (live pages vary in explored states)"""
    common = {r["key"] for r in new} & {r["key"] for r in old}
    pick = lambda rows: [r for r in rows if r["key"] in common]
    return progress(pick(new)) > progress(pick(old))


def green(rows):
    return all(r["ok"] for r in default_rows(rows))


PAGE_WORDS = re.compile(r"""\[(aria-label|title|alt|placeholder|value|data-tooltip)[~|^$*]?=[^\]]*\]""")


def safe(selector, limit=160):
    """a selector or colour as it may reach the agent: attribute values that hold page words dropped, plain CSS characters
    only, capped. Class names are the site's too, so this narrows what a page can say to the agent; the lint and the
    sandbox bound what comes of it"""
    return re.sub(r"[^\w\s.#:\-\[\]=\"'>()*~+,/%]", "", PAGE_WORDS.sub("", str(selector)))[:limit]


def where_md(g, say):
    """what the text stands on, and the elements around it, so a rule can name the panel and not every `span`"""
    return ((f", on rgb({', '.join(map(str, g['on']))})" if g.get("on") else "") + (", faded by opacity: set opacity to 1" if g.get("faded") else "")
            + (" — inside " + " < ".join(f"`{say(n)}`" for n in g["near"]) if g.get("near") else ""))


def report_md(rows, page_text=True):
    """what to fix, worst first: per failing row its foreign surfaces + failing text (page text only for humans: visible
    text, and the names of the controls that opened a menu)"""
    say = str if page_text else safe
    out = [f"{sum(r['ok'] for r in default_rows(rows))}/{len(default_rows(rows))} rows pass at the default slider.\n"]
    for r in sorted((r for r in default_rows(rows) if not r["ok"]), key=lambda r: min(r["contrast"]) + r["surface"]):
        opened = r.get("state") is not None
        where = f"{r['key']}" + ((f" (opened: {r['state']})" if page_text else " (an opened menu or dialog)") if opened else "")
        out.append(f"## {where}\ncontrast {min(r['contrast']):.0%} · surface {r['surface']:.0%} · text {r['text']:.0%}"
                   + (f" · opacity {r['opacity']:.2f}{' over page content' if r.get('over_content') else ''}" if "opacity" in r else ""))
        if r.get("wall"):
            out.append("- a bot check or block page, not the site")
        if r.get("veil"):
            out.append("- veil: a full-window element of this layer is frosted or tinted; only its panel may be glass")
        if "opacity" in r and not r["ok"] and r.get("over_content") and r["opacity"] < 0.8 and not r.get("blur"):
            out.append("- see-through over page content: give the panel var(--g-popover) + backdrop-filter: var(--g-blur)")
        if r.get("slab", 0) >= 0.02:
            out.append(f"- slab: one foreign element covers {r['slab']:.0%} of the window: `{say(r.get('slab_el') or '')}`")
        out += [f"- layer `{say(l['label'])}` lets {l['through']:.0%} of the page beneath through ({l['when']}): var(--g-popover) + backdrop-filter: var(--g-blur)"
                for l in r.get("see_through", [])]
        if r.get("lost"):
            out.append(f"- {r['lost']} lost: unreadable text or artwork, listed below")
        out += [f"- vanished: `{say(u['sel'])}` {u['ratio']}:1{f" (the site itself: {u['was']}:1)" if 'was' in u else ''}{where_md(u, say)}" for u in r.get("unseen", [])[:8]]
        out += [f"- logo or icon gone: `{say(u['sel'])}` ({u['kind']}) {u['native']}:1 on the site itself, {u['glass']}:1 now{where_md(u, say)}" for u in r.get("marks_lost", [])[:8]]
        out += [f"- form field `{say(f['sel'])}`: {f['what']} has contrast {f['ratio']}:1 on its own background; set the field's fill (var(--g-fill)) and colour (var(--g-fg)) together"
                for f in r.get("fields", [])]
        if r.get("exempt_img_share", 0) > 0.1:
            out.append(f"- {r['exempt_img_share']:.0%} of the text sits on images or gradients (limit 10%): a gradient behind text must go")
        out += [f"- foreign surface `{say(f)}` ×{n}" for f, n in r.get("surface_foreign", [])]
        out += [f"- foreign text colour `{say(f)}` ×{n}" for f, n in r.get("text_foreign", [])]
        out += [f"- text `{say(g['sel'])}`" + (f" “{g['t']}”" if page_text else "") + f" Lc {min(g['lc'])} < {g['target']} (fg {say(g['fg'])}){where_md(g, say)}"
                for g in r.get("failing", [])]
        out.append("")
    return "\n".join(out)


def prompt(css, css_text, report, notes=""):
    return f"{RULES.format(css=css)}\n# Current {css}\n```css\n{css_text}\n```\n\n# Test report\n{report}\n{notes}"


STALE = 2       # rounds in a row that brought nothing → stop


def improve(lab, agent, read, write, rounds=4, css="site.css", rows=None, notes="", tell=lambda **k: None):
    """verifier-gated loop → (final rows, log). lab() → rows; agent(prompt) edits via write(); read() → css text.
    A reverted round is described to the next one, or the agent makes the same edit again"""
    rows, log, tried = rows if rows is not None else lab(), [], ""
    for i in range(rounds):
        if green(rows) or (len(log) >= STALE and not any(l["kept"] for l in log[-STALE:])):
            break
        tell(step="fix", round=i + 1, rounds=rounds, ok=progress(rows)[0], total=len(default_rows(rows)))
        before = read()
        agent(prompt(css, before, report_md(rows, page_text=False), notes + tried))
        after = read()
        if hides(after) > hides(before):    # unreadable text and stray panels are gone when hidden; so is the page
            write(before)
            log.append({"round": i + 1, "before": progress(rows), "after": None, "kept": False})
            tried = "\n# Last round\nTaken back: it hid part of the page (display, visibility, opacity 0). Restyle things, never hide them.\n"
            continue
        if after == before:      # lint refused it, or the agent changed nothing: no reason to measure again
            log.append({"round": i + 1, "before": progress(rows), "after": None, "kept": False})
            tried = "\n# Last round\nNo usable edit came back. Edit the file; only var(--g-…) values, no url(), imports or attr().\n"
            continue
        new = lab()
        kept = better(new, rows)
        log.append({"round": i + 1, "before": progress(rows), "after": progress(new), "kept": kept})
        print(f"agent round {i + 1}: {progress(rows)} → {progress(new)} {'kept' if kept else 'reverted'}", flush=True)
        if kept:
            rows, tried = new, ""
        else:
            write(before)
            diff = "\n".join(l for l in difflib.unified_diff(before.splitlines(), after.splitlines(), "before", "after", lineterm="", n=0))
            tried = f"\n# Last round (made things worse, taken back: do something else)\n```diff\n{diff[:6000]}\n```\n"
    return rows, log


def hides(css):
    """how many declarations make content disappear"""
    css = re.sub(r"/\*.*?\*/", "", css, flags=re.S)
    return len(re.findall(r"display\s*:\s*none|visibility\s*:\s*(?:hidden|collapse)|(?<![\w-])opacity\s*:\s*0?(?:\.0+)?\s*[;!}]|font-size\s*:\s*0", css))


def unescaped(text):
    """CSS escapes read as the browser reads them: \\75rl( is url("""
    text = re.sub(r"\\([0-9a-fA-F]{1,6})\s?", lambda m: chr(int(m[1], 16)) if 0 < int(m[1], 16) < 0x110000 else " ", text)
    return re.sub(r"\\(.)", r"\1", text)


def lint_css(text):
    """problems that make a site style unsafe: anything that loads or leaks (url(), imports other than the shared tokens,
    attr() content, legacy script hooks), also when hidden behind CSS escapes. src/shared/lint.ts is the same check in the
    extension; both run fixtures/lint.json"""
    probs = [] if len(text) <= MAX_CSS else [f"over {MAX_CSS} characters"]
    rest = ["" if SHARED_IMPORT.match(l.strip()) else l for l in re.split(r"\r\n|\r|\n|\f", text)]
    probs += [f"{i}: {m.group(0)} not allowed" for i, l in enumerate(rest, 1) if (m := UNSAFE.search(l))]
    if not probs and (m := UNSAFE.search(unescaped("\n".join(rest)))):     # whole text: an escape may end in a line break
        probs.append(f"{m.group(0)} not allowed (written with escapes)")
    return probs


def sandboxed(agent, root, css, rel=None):
    """agent(prompt, cwd) runs in a temp copy (docs + shared tokens + its CSS); only lint-clean CSS is copied back.
    rel: where the CSS sits in that copy (default: where it sits in the repo)"""
    rel = rel or css.relative_to(root)

    def run(text):
        with tempfile.TemporaryDirectory(prefix="glasslab-agent-") as tmp:
            tmp = Path(tmp)
            for item in SANDBOX:
                src = root / item
                if src.is_dir():
                    shutil.copytree(src, tmp / item)
                elif src.exists():
                    (tmp / item).parent.mkdir(parents=True, exist_ok=True)
                    shutil.copy(src, tmp / item)
            (tmp / rel).parent.mkdir(parents=True, exist_ok=True)
            (tmp / rel).write_bytes(css.read_bytes())
            agent(text, tmp)
            new = (tmp / rel).read_bytes().decode()
        if probs := lint_css(new):
            print("agent CSS rejected:", *probs, sep="\n  ", flush=True)
        else:
            css.write_bytes(new.encode())
    return run


# Claude Code with nothing of the user's: no settings, hooks, CLAUDE.md or MCP servers; Read and Edit only, in cwd only
CLAUDE = "claude -p --setting-sources= --strict-mcp-config --no-session-persistence --permission-mode acceptEdits --tools Read,Edit --model sonnet"


class AgentFailed(RuntimeError):
    pass


def cli_agent():
    """GLASSLAB_AGENT (default Claude Code) with the prompt as last argument, in cwd"""
    cmd = shlex.split(os.environ.get("GLASSLAB_AGENT", CLAUDE))

    def run(text, cwd):
        try:
            r = subprocess.run([*cmd, text[:120_000]], cwd=cwd, check=False, timeout=900, stdin=subprocess.DEVNULL)
        except FileNotFoundError as e:
            raise AgentFailed(str(e))
        except subprocess.TimeoutExpired:
            return      # what it wrote so far still goes through the lint and the lab
        if r.returncode:
            raise AgentFailed(f"{cmd[0]} exited with {r.returncode}")
    return run
