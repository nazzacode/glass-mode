"""pure scoring maths shared by `test` (whole screens) and `explore` (hidden UI layers). No browser, unit-tested."""
import re

import numpy as np
from PIL import Image

TARGETS = {"contrast": 0.9, "surface": 0.9, "text": 0.85, "exempt_max": 0.1, "slab_max": 0.02}
BLUR_ALPHA = 0.5        # frosted layer: blur hides the shapes beneath, the tint only has to carry contrast
LAYER_ALPHA = 0.89      # menus/dialogs/suggestions: below this the page behind bleeds through their text (the guard: ≥ .9)
CLEAR = 0.97            # a pixel counts as glass (desktop shows through) below this alpha


# bot checks and block pages: what was measured isn't the site. A pass here would ship a style for a page nobody saw
WALL_TITLE = re.compile(r"^(just a moment|attention required|access denied|verify you are human|are you a robot|pardon our interruption)", re.I)
WALL_TEXT = re.compile(r"performing security verification|verifying you are human|checking your browser|(verify|confirm) you are human|rate limit exceeded", re.I)


def is_wall(title, marker=False, text=""):
    """page title, whether a wall's own element is present (lab.WALL_MARKERS), start of the page text"""
    return bool(marker or WALL_TITLE.search((title or "").strip()) or WALL_TEXT.search(text or ""))


def alpha_map(black, white):
    """exact per-pixel alpha from the page captured over pure black and pure white: α = 1 − (W − B)/255"""
    B = np.asarray(black.convert("RGB"), dtype=np.float32)
    W = np.asarray(white.convert("RGB"), dtype=np.float32)
    return np.clip(1 - (W - B).mean(axis=2) / 255, 0, 1)


def region_alpha(alpha, rect):
    """mean alpha inside rect [x, y, w, h] (clipped to the image)"""
    x, y, w, h = (int(round(v)) for v in rect)
    a = alpha[max(0, y):max(0, y + h), max(0, x):max(0, x + w)]
    return round(float(a.mean()), 3) if a.size else 1.0


def glass_share(alpha):
    """share of the window where the desktop shows through (is the page actually glass?)"""
    return round(float((alpha < CLEAR).mean()), 3)


def composite(black, white, wall):
    """exact: out = B + (1 − α)·wall"""
    B = np.asarray(black.convert("RGB"), dtype=np.float32)
    a = alpha_map(black, white)[..., None]
    bg = np.asarray(wall.convert("RGB").resize(black.size), dtype=np.float32)
    return Image.fromarray(np.clip(B + (1 - a) * bg, 0, 255).astype("uint8"))


def lightness(img):
    """APCA screen luminance per pixel"""
    a = (np.asarray(img, dtype=np.float32)[..., :3] / 255) ** 2.4
    y = a @ np.array([0.2126729, 0.7151522, 0.072175], dtype=np.float32)
    return np.where(y > 0.022, y, y + np.clip(0.022 - y, 0, None) ** 1.414)


def pixel_contrast(y, rect):
    """|Lc| between a box's ground (its median) and what is drawn on it (the pixels furthest from it)"""
    x0, y0, w, h = rect
    box = y[y0:y0 + h, x0:x0 + w]
    if not box.size:
        return 0.0
    bg = float(np.median(box))
    lo, hi = (float(v) for v in np.percentile(box, (3, 97)))
    dark, light = (bg ** 0.56 - lo ** 0.57) * 1.14 if bg > lo else 0, (hi ** 0.62 - bg ** 0.65) * 1.14 if hi > bg else 0
    v = max(dark, light)
    return 0.0 if v < 0.1 else (v - 0.027) * 100


def legible(boxes, native, black, white, bounds, still=None, floor=60, big=45, icon=40, keep=0.8, seen=35):
    """what could be read on the native page and still can on glass, from pixels alone: → {text, marks, lost}. A box counts when
    the native render shows it (≥ `seen`) and it holds still (`still` = the native page again, later); it passes at ≥ `floor`
    (`big` for large type, `icon` for line art) or ≥ `keep` of native, over the darkest and brightest wallpaper"""
    a = alpha_map(black, white)[..., None]
    B = np.asarray(black.convert("RGB"), dtype=np.float32)
    was, now = lightness(native.convert("RGB")), [lightness(B + (1 - a) * np.array(b, dtype=np.float32)) for b in bounds]
    later = lightness(still.convert("RGB")) if still else was
    got, tot, lost = {"text": 0, "mark": 0}, {"text": 0, "mark": 0}, []
    for b in boxes:
        n = pixel_contrast(was, b["rect"])
        if n < seen or abs(pixel_contrast(later, b["rect"]) - n) > 8:
            continue
        g = min(pixel_contrast(y, b["rect"]) for y in now)
        tot[b["kind"]] += b["n"]
        least = icon if b["kind"] == "mark" else big if b["rect"][3] >= 26 else floor
        if g >= min(least, n * keep):
            got[b["kind"]] += b["n"]
        else:
            lost.append({"sel": b["sel"], "t": b["t"], "kind": b["kind"], "n": b["n"], "native": round(n), "glass": round(g), "rect": b["rect"]})
    share = lambda k: round(got[k] / tot[k], 3) if tot[k] else 1.0
    return {"text": share("text"), "marks": share("mark"), "lost": sorted(lost, key=lambda l: -l["n"])[:12]}


def rkey(r):
    """identity of a text run across native/glass renders: selector + text + position (layout is identical)"""
    return (r["sel"], r["t"], r.get("x", 0) // 4, r.get("y", 0) // 4)


def neutral_text_conformance(runs, fgs, tol=10):
    """share of neutral text chars whose colour is a glass foreground (saturated text = accent/status, ignored)"""
    ok = tot = 0
    foreign = {}
    for r in runs:
        c = [float(x) for x in re.findall(r"[\d.]+", r["fg"])[:3]]
        if len(c) < 3 or max(c) - min(c) > 24:
            continue
        tot += r["n"]
        if any(f and all(abs(c[i] - f[i]) <= tol for i in range(3)) for f in fgs):
            ok += r["n"]
        else:
            k = f"{r['fg']} {r['sel']}"
            foreign[k] = foreign.get(k, 0) + r["n"]
    return (ok / tot if tot else 1.0), sorted(foreign.items(), key=lambda x: -x[1])[:6]


def score(runs, native, fgs, unity):
    """split exempt runs, set per-run targets (size floor, relaxed to native ×0.9), contrast pass per bound + unity"""
    def exempt(r):
        nv = native.get(rkey(r))
        return (r.get("chip") or r.get("img")) and nv is not None and nv[1] == r["fg"]
    ex = [r for r in runs if exempt(r)]
    sc = [r for r in runs if not exempt(r)]
    for r in sc:
        nv = native.get(rkey(r))
        r["native"] = nv and nv[0]
        r["target"] = r["need"] if nv is None else min(r["need"], nv[0] * 0.9)
    tot = sum(r["n"] for r in sc) or 1
    nb = len(sc[0]["cr"]) if sc else 0
    contrast = [sum(r["n"] for r in sc if r["cr"][k] >= r["target"]) / tot for k in range(nb)] or [1.0]
    text, text_foreign = neutral_text_conformance(sc, fgs)
    failing = {}
    for r in sc:
        if min(r["cr"]) < r["target"]:
            g = failing.setdefault(r["sel"], {"sel": r["sel"], "chars": 0, "lc": r["cr"], "target": round(r["target"]), "fg": r["fg"], "t": r["t"]})
            g["chars"] += r["n"]
    img_exempt = sum(r["n"] for r in ex if r.get("img") and not r.get("chip")) / max(1, sum(r["n"] for r in runs))
    return {"texts": len(sc), "exempt": len(ex), "exempt_img_share": round(img_exempt, 3), "contrast": [round(v, 3) for v in contrast],
            "surface": round(unity.get("surface", 0), 3), "slab": unity.get("slab", 0), "slab_el": unity.get("slab_el"),
            "text": round(text, 3), "tiers": unity.get("tiers", {}),
            "surface_foreign": unity.get("foreign", []), "text_foreign": text_foreign,
            "failing": sorted(failing.values(), key=lambda g: -g["chars"])[:10]}


def verdict(m):
    return (min(m["contrast"]) >= TARGETS["contrast"] and m["surface"] >= TARGETS["surface"]
            and m["text"] >= TARGETS["text"] and m["exempt_img_share"] <= TARGETS["exempt_max"] and m.get("slab", 0) < TARGETS["slab_max"])


def layer_ok(m):
    """hidden-UI layer (menu, dialog, suggestions): screen verdict, never a veil over the whole window, and — where there
    is page beneath (over_content) — blurred or solid: frosted (backdrop-filter, judged from style: headless pixels show no
    blur) at ≥ BLUR_ALPHA, else opaque ≥ LAYER_ALPHA. A drawer over clear glass is frame glass and may be thin."""
    covered = m["opacity"] >= LAYER_ALPHA or (m.get("blur") and m["opacity"] >= BLUR_ALPHA) or not m.get("over_content", True)
    return verdict(m) and covered and not m.get("veil")
