// readable layers: anything that lies over content and holds text (menu, dialog, tooltip, drawer, sticky bar; portals, top
// layer, shadow roots) must be frosted or solid enough for that text. Sites clear their panels, styles thin them, and a
// menu inside a blurred bar can't blur the page at all, so it's measured here, on every page with glass, instead of per site.
// When: the frame something changes (before it's painted: no flash), again as it settles, and while the page scrolls.
// What: rules.ts. Marks [data-tz-frost] + [data-tz-tone]; glass.css paints them.
import { type Rgb, type Rgba, apca } from "../autoglass/classify";
import { toRgba } from "../color";
import { type Kind, type Mark, PAGE_SHARE, cutsBlur, judge, lettersLost, toneFor } from "./rules";

const WATCH = ["class", "style", "hidden", "open", "aria-expanded", "aria-hidden", "data-state"];
const BUDGET = 400; // elements looked at per frame; the sweep after it finds what a huge change hid
const NX = 4; // points measured on a layer, across and down
const NY = 4;
const SETTLE = [160, 450]; // ms: panels that slide, grow or fade in are judged again on the way and once there
const REST = 150;
const SWEEP_EVERY = 250; // ms between sweeps while scrolling

// ── the page, through shadow roots (content scripts may open closed ones)
type Rooted = Element & { openOrClosedShadowRoot?: ShadowRoot | null };
const shadow = (e: Element) => (e as Rooted).openOrClosedShadowRoot ?? e.shadowRoot;
const up = (e: Element): Element | null => e.assignedSlot ?? e.parentElement ?? (e.getRootNode() as ShadowRoot).host ?? null;
const inside = (outer: Element, e: Element): boolean => {
	if (outer.contains(e)) return true;
	for (let x: Element | null = e; x; x = up(x)) if (x === outer) return true;
	return false;
};
const stackAt = (x: number, y: number, root: Document | ShadowRoot = document): Element[] =>
	root.elementsFromPoint(x, y).flatMap((e) => {
		const s = shadow(e);
		return s && s !== root ? [...stackAt(x, y, s).filter((i) => i.getRootNode() === s), e] : [e];
	});

const matches = (e: Element, sel: string) => {
	try {
		return e.matches(sel);
	} catch {
		return false; // :popover-open on an older engine
	}
};
const topLayer = (e: Element) => matches(e, ":modal, :popover-open");
const words = (e: Element) => [...e.childNodes].some((n) => n.nodeType === 3 && (n.textContent?.trim().length ?? 0) > 1);

/** what makes an element a layer; null for nearly everything, so the cheap tests come first */
const POPUP_ROLE = /^(menu|listbox|dialog|alertdialog|tooltip)$/;
const kindOf = (e: Element, s: CSSStyleDeclaration): Kind | null => {
	if (e.tagName === "DIALOG" ? e.hasAttribute("open") : e.hasAttribute("popover") ? topLayer(e) : POPUP_ROLE.test(e.getAttribute("role") ?? "")) return "popup";
	const p = s.position;
	if (p === "static" || p === "relative" || e.tagName.startsWith("TZ-")) return null; // TZ-: our own panel and HUD
	// a wide or tall one is a bar, judged once content has scrolled under it: a clear header over a hero is the site's design
	if (p !== "absolute") return e.clientWidth >= innerWidth / 2 || e.clientHeight >= innerHeight / 2 ? "bar" : "float";
	return s.zIndex !== "auto" || isPane(s) ? "float" : null;
};
const alphaOf = (s: CSSStyleDeclaration) => (/url\(/.test(s.backgroundImage) ? 1 : (toRgba(s.backgroundColor)?.[3] ?? 0));
const isPane = (s: CSSStyleDeclaration) =>
	alphaOf(s) > 0.02 || s.boxShadow !== "none" || s.backdropFilter !== "none" || Number.parseFloat(s.borderTopWidth) + Number.parseFloat(s.borderBottomWidth) > 0;

// styles are read through Xray wrappers (slow), and neighbouring points share most of their stack → one look per element and frame
type Look = { color: Rgb | null; alpha: number; pane: boolean; words: boolean; content: boolean };
let looks = new Map<Element, Look>();
const look = (e: Element): Look => {
	const known = looks.get(e);
	if (known) return known;
	const s = getComputedStyle(e);
	const text = words(e);
	const c = toRgba(s.backgroundColor);
	const l = { color: c && s.backgroundImage === "none" ? ([c[0], c[1], c[2]] as Rgb) : null, alpha: alphaOf(s), pane: isPane(s), words: text, content: text || /^(IMG|VIDEO|CANVAS)$/.test(e.tagName) };
	looks.set(e, l);
	return l;
};
const area = (r: DOMRect) => r.width * r.height;
const share = (r: DOMRect) => area(r) / (innerWidth * innerHeight);
const scrolled = (e: Element) => {
	for (let a: Element | null = e; a; a = up(a)) if (a.scrollTop > 0) return true;
	return false;
};

// ── measuring one layer
type Found = { pane: HTMLElement; mark: Mark };

/** a blur on `pane` would reach the page; with `covers`: the page is already blurred there by the pane or an ancestor */
const blurOf = (pane: Element): { can: boolean; has: boolean } => {
	const chain: Element[] = [];
	for (let x: Element | null = pane; x && x !== document.body && x !== document.documentElement; x = topLayer(x) ? null : up(x)) chain.push(x);
	const p = pane.getBoundingClientRect();
	let cut = false;
	let has = false;
	for (const x of chain.reverse()) {
		const s = getComputedStyle(x);
		if (s.backdropFilter !== "none" && !cut) {
			const r = x.getBoundingClientRect();
			if (r.left <= p.left + 2 && r.top <= p.top + 2 && r.right >= p.right - 2 && r.bottom >= p.bottom - 2) has = true;
		}
		if (x !== pane && cutsBlur(s, x.getAnimations().length > 0)) cut = true;
	}
	return { can: !cut, has };
};

/** a blurred box holds its fixed children: a slide-out menu inside the bar would be cut to the bar */
const holdsFixed = (e: Element) => [...e.querySelectorAll("*")].slice(0, 200).some((c) => getComputedStyle(c).position === "fixed");

const common = (els: Element[]): Element | null =>
	els.reduce<Element | null>((a, b) => {
		let x = a;
		while (x && !inside(x, b)) x = up(x);
		return x;
	}, els[0] ?? null);

const measuredAt = new WeakMap<Element, number>(); // on screen and measured, when: a panel that moves every frame is measured every REST ms

/** bad panes in a layer; null = nothing lies beneath it (yet: a page can scroll) */
const measure = (layer: HTMLElement): Found[] | null => {
	const style = getComputedStyle(layer);
	const kind = kindOf(layer, style);
	if (!kind || style.visibility !== "visible" || style.display === "none") return null;
	const r = layer.getBoundingClientRect();
	const w = Math.min(r.right, innerWidth) - Math.max(r.left, 0);
	const h = Math.min(r.bottom, innerHeight) - Math.max(r.top, 0);
	if (w < 40 || h < 16 || !(layer.textContent?.trim() || shadow(layer))) return null;
	// a caption on its card is the site's own composition: for plain floats, content inside the same small container isn't "the page"
	const home = kind === "float" ? layer.offsetParent : null;
	const own = home && home !== document.body && share(home.getBoundingClientRect()) < 0.5 ? home : layer;
	const wide = w > innerWidth / 2; // on a scrolled page whatever is under a top bar now, letters pass there next
	measuredAt.set(layer, performance.now());
	const fade = layer.getAnimations().length ? 1 : Number(style.opacity); // see-through by design (Bootstrap tooltips: .9), unless it is still arriving
	const letters: Element[] = [];
	const bad: { top: Element; panes: Element[]; through: number }[] = [];
	const grounds: number[] = []; // how well letters stand out from what is painted right under them
	let solid = 0;
	let outer: Element | null = null;
	for (let i = 1; i <= NX; i++) {
		for (let j = 1; j <= NY; j++) {
			const stack = stackAt(Math.max(r.left, 0) + (w * i) / (NX + 1), Math.max(r.top, 0) + (h * j) / (NY + 1));
			const k = stack.findIndex((e) => inside(layer, e));
			const at = k < 0 ? (style.pointerEvents === "none" ? 0 : -1) : k; // tooltips let the pointer through: not in the stack
			if (at < 0) continue;
			let clear = k < 0 ? 1 - look(layer).alpha * fade : 1;
			const panes: Element[] = [];
			let letter: Rgb | null = null;
			let ground: Rgb = [0, 0, 0]; // colours met so far, weighted by how much of each shows
			for (const e of stack.slice(at)) {
				const mine = inside(layer, e);
				const l = look(e);
				if (mine && l.words) {
					letters.push(e);
					const c: Rgba | null = letter ? null : toRgba(getComputedStyle(e).color);
					if (c && panes.length === 0) letter = [c[0], c[1], c[2]];
				}
				if (!mine && !inside(e, layer) && !inside(own, e) && (kind === "bar" ? scrolled(e) && (l.content || (wide && e !== document.body && e !== document.documentElement)) : l.content)) {
					bad.push({ top: panes[panes.length - 1] ?? layer, panes, through: clear });
					break;
				}
				if (mine && l.pane) panes.push(e); // last one = the outermost pane at this point
				if (l.alpha > 0 && !l.color) letter = null; // on a picture: can't tell
				if (l.color) ground = ground.map((v, n) => v + clear * l.alpha * (l.color as Rgb)[n]) as Rgb;
				clear *= 1 - (mine ? l.alpha * fade : l.alpha);
				if (clear < 0.15 && letter) {
					grounds.push(apca(letter, ground.map((v) => v / (1 - clear)) as Rgb));
					letter = null;
					if (panes.length) outer = panes[panes.length - 1];
				}
				if (clear < 0.02) {
					solid++;
					break;
				}
			}
		}
	}
	if (!bad.length && outer instanceof HTMLElement && lettersLost(grounds) && share(outer.getBoundingClientRect()) <= PAGE_SHARE) return [{ pane: outer, mark: "solid" }];
	if (!bad.length) return solid === NX * NY ? [] : null; // solid all over, or nothing beneath it yet
	const found = new Map<HTMLElement, Found>();
	const text = common(letters);
	const textArea = text ? area(text.getBoundingClientRect()) : 0;
	const strip = kind === "bar" && Math.min(w / innerWidth, h / innerHeight) < 0.35; // not a window-sized wrapper holding a toast
	// a bordered button in a bar isn't the bar's pane
	const control = (e: Element) => {
		const c = e.getBoundingClientRect();
		return strip ? Math.max(c.width / w, c.height / h) < 0.5 || area(c) < 0.4 * area(r) : area(c) < 0.5 * textArea;
	};
	for (const b of bad.sort((x, y) => y.through - x.through)) {
		let pane: Element | null = b.panes.length && !control(b.top) ? b.top : null;
		if (!pane || share(pane.getBoundingClientRect()) > PAGE_SHARE) pane = b.panes.find((p) => p !== b.top && !control(p) && share(p.getBoundingClientRect()) <= PAGE_SHARE) ?? null;
		if (!pane) {
			// nothing painted: the layer itself, or, when that's a wide-open wrapper, the box its text sits in
			const loose = !strip && text && area(r) > 2.5 * textArea;
			pane = share(r) > PAGE_SHARE || loose ? text : layer;
		}
		if (!(pane instanceof HTMLElement) || found.has(pane) || pane === document.body || share(pane.getBoundingClientRect()) > PAGE_SHARE) continue;
		const blur = blurOf(pane);
		const mark = judge({ through: b.through - (1 - fade), blurred: blur.has, canBlur: blur.can && !(kind === "bar" && holdsFixed(pane)), kind });
		if (mark) found.set(pane, { pane, mark });
	}
	return [...found.values()];
};

// ── painting: attributes for glass.css; inside a shadow root its rules don't reach, so inline there
const TONE = { dark: "rgba(38, 38, 44, .95)", light: "rgba(255, 255, 255, .95)" };
const textColors = (e: Element): Rgb[] =>
	[e, ...e.querySelectorAll("*")].filter((x) => words(x)).slice(0, 12).flatMap((x) => {
		const c = toRgba(getComputedStyle(x).color);
		return c ? [[c[0], c[1], c[2]] as Rgb] : [];
	});

const paint = ({ pane, mark }: Found): void => {
	const glass = document.documentElement.dataset.tzGlass === "light" ? "light" : "dark";
	const tone = toneFor(textColors(pane), glass);
	// a site's own background transition would fade the pane in over the letters it's there to hide
	if (/all|background|backdrop/.test(getComputedStyle(pane).transitionProperty)) pane.dataset.tzStill = "";
	if (pane.dataset.tzFrost !== mark) pane.dataset.tzFrost = mark;
	if (tone) pane.dataset.tzTone = tone;
	if (pane.getRootNode() === document) return;
	const solid = tone ? TONE[tone] : "rgba(var(--g-rgb-raised), max(var(--g-a-popover), .95))";
	pane.style.setProperty("background-color", mark === "solid" || tone ? solid : "var(--g-popover)", "important");
	pane.style.setProperty("backdrop-filter", mark === "solid" ? "none" : "var(--g-blur)", "important");
};

const wipe = (e: HTMLElement): void => {
	delete e.dataset.tzFrost;
	delete e.dataset.tzTone;
	delete e.dataset.tzStill;
	if (e.getRootNode() !== document) for (const p of ["background-color", "backdrop-filter"]) e.style.removeProperty(p);
};

// ── when
class Guard {
	private observer?: MutationObserver;
	private dirty = new Set<Element>();
	private marked = new Set<HTMLElement>();
	private done = new WeakSet<Element>(); // judged and readable: not looked at again until it, or something in or around it, changes
	private roots = new WeakSet<ShadowRoot>();
	private due = false;
	private swept = 0;
	private sweeper?: ReturnType<typeof setTimeout>;

	start(): void {
		if (this.observer) return;
		this.observer = new MutationObserver((ms) => {
			for (const m of ms) {
				if (m.type === "attributes") this.changed(m.target as Element);
				else for (const n of m.addedNodes) if (n.nodeType === 1) this.changed(n as Element);
			}
			if (this.dirty.size) this.soon();
		});
		this.observer.observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: WATCH });
		for (const e of ["pointerover", "focusin", "transitionrun", "transitionend", "animationstart", "animationend"]) addEventListener(e, this.touched, { capture: true, passive: true });
		for (const e of ["scroll", "click", "keyup"]) addEventListener(e, this.sweepSoon, { capture: true, passive: true });
		addEventListener("resize", this.again, { passive: true });
		if (document.body) this.dirty.add(document.body);
		this.soon();
		// styles land after the first look (ours are injected, the site's own load late): what was solid then may be clear now
		for (const ms of [600, 2000, 5000]) setTimeout(this.restyled, ms);
	}

	restyled = (): void => {
		if (!this.observer) return;
		this.done = new WeakSet();
		this.sweepSoon();
	};

	stop(): void {
		if (!this.observer) return;
		this.observer.disconnect();
		this.observer = undefined;
		for (const e of ["pointerover", "focusin", "transitionrun", "transitionend", "animationstart", "animationend"]) removeEventListener(e, this.touched, { capture: true });
		for (const e of ["scroll", "click", "keyup"]) removeEventListener(e, this.sweepSoon, { capture: true });
		removeEventListener("resize", this.again);
		this.marked.forEach(wipe);
		this.marked.clear();
	}

	private changed(e: Element): void {
		this.dirty.add(e);
		for (let x: Element | null = e, d = 0; x && d < 8; x = up(x), d++) this.done.delete(x);
	}

	// menus shown by :hover / :focus-within change no attribute: look around the element the pointer or focus reached
	private touched = (e: Event): void => {
		const at = e.composedPath()[0];
		if (!(at instanceof Element)) return;
		let root = at;
		if (e.type.endsWith("end") || e.type.endsWith("run") || e.type.endsWith("start")) this.changed(at);
		if (e.type === "pointerover" || e.type === "focusin") for (let i = 0; i < 3 && root.parentElement && root.parentElement !== document.body; i++) root = root.parentElement;
		this.dirty.add(root);
		this.soon();
	};

	private again = (): void => {
		this.marked.forEach(wipe); // another width, another layout: judge afresh
		this.marked.clear();
		this.done = new WeakSet();
		this.sweepSoon();
	};

	/** this frame, before it's painted; a hidden tab has no frames, so a timer stands in */
	private soon(): void {
		if (this.due) return;
		this.due = true;
		const run = () => {
			if (!this.due) return;
			this.due = false;
			this.flush();
		};
		requestAnimationFrame(run);
		setTimeout(run, 100);
	}

	private flush(): void {
		if (!this.observer) return;
		const roots = [...this.dirty].filter((e) => e.isConnected);
		this.dirty.clear();
		looks = new Map();
		const { layers, all } = this.layersIn(roots);
		this.check(layers);
		const open = [...layers].filter((l) => !this.done.has(l));
		if (open.length) for (const ms of SETTLE) setTimeout(() => this.observer && this.recheck(open), ms);
		if (!all) this.sweepSoon();
	}

	private recheck(layers: HTMLElement[]): void {
		looks = new Map();
		this.check(layers.filter((l) => !this.done.has(l)));
	}

	/** layers in or around what changed, looking at no more than BUDGET elements (`all` = that was enough) */
	private layersIn(roots: Element[]): { layers: Set<HTMLElement>; all: boolean } {
		const out = new Set<HTMLElement>();
		let left = BUDGET;
		const visit = (e: Element) => {
			left--;
			const style = getComputedStyle(e);
			if (style.display === "none") return false;
			if (e instanceof HTMLElement && !this.done.has(e) && kindOf(e, style)) out.add(e);
			const s = shadow(e);
			if (s) {
				this.follow(s);
				for (const c of s.children) down(c);
			}
			return true;
		};
		const down = (e: Element) => {
			if (left <= 0) return;
			if (visit(e)) for (const c of e.children) down(c);
		};
		for (const root of roots) {
			if (left <= 0) break;
			for (let x = up(root), d = 0; x && x !== document.body && x !== document.documentElement && d < 8; x = up(x), d++) if (x instanceof HTMLElement && !this.done.has(x) && kindOf(x, getComputedStyle(x))) out.add(x);
			down(root);
		}
		return { layers: out, all: left > 0 };
	}

	private follow(s: ShadowRoot): void {
		if (this.roots.has(s)) return;
		this.roots.add(s);
		this.observer?.observe(s, { subtree: true, childList: true, attributes: true, attributeFilter: WATCH });
	}

	private check(layers: Iterable<HTMLElement>): void {
		for (const l of layers) {
			if (!l.isConnected || performance.now() - (measuredAt.get(l) ?? Number.NEGATIVE_INFINITY) < REST) continue;
			const found = measure(l);
			if (found?.length === 0) this.done.add(l);
			for (const f of found ?? []) {
				paint(f);
				looks.delete(f.pane);
				this.marked.add(f.pane);
				if (f.pane === l) this.done.add(l);
			}
			// a fixed panel inside a bar we blurred would be cut to that bar
			const bar = getComputedStyle(l).position === "fixed" && l.parentElement?.closest<HTMLElement>("[data-tz-frost]:not([data-tz-frost=solid])");
			if (bar) paint({ pane: bar, mark: "solid" });
		}
		this.observer?.takeRecords(); // our own marks aren't the site's changes
	}

	private sweepSoon = (): void => {
		if (this.sweeper) return;
		const wait = Math.max(0, SWEEP_EVERY - (performance.now() - this.swept));
		this.sweeper = setTimeout(() => {
			this.sweeper = undefined;
			this.swept = performance.now();
			if (this.observer) this.sweep();
		}, wait);
	};

	/** what a change didn't name (a class on <body>, content sliding under a bar): hit-test the window on a grid. Rows hug
	 *  the edges too: bars are 40–64 px, an even grid steps over them */
	private sweep(): void {
		looks = new Map();
		const seen = new Set<Element>();
		const layers = new Set<HTMLElement>();
		const top = (x: number, y: number, root: Document | ShadowRoot): Element | null => {
			const e = root.elementFromPoint(x, y);
			const s = e && shadow(e);
			if (!s || s === root) return e;
			this.follow(s);
			return top(x, y, s) ?? e;
		};
		for (const y of [12, 36, ...[1, 2, 3, 4, 5].map((j) => (innerHeight * j) / 6), innerHeight - 36, innerHeight - 12])
			for (let i = 1; i <= 7; i++)
				for (let e = top((innerWidth * i) / 8, y, document); e && e !== document.body && !seen.has(e); e = up(e)) {
					seen.add(e);
					if (e instanceof HTMLElement && !this.done.has(e) && kindOf(e, getComputedStyle(e))) layers.add(e);
				}
		this.check(layers);
	}
}

const guard = new Guard();
/** a stylesheet of ours just landed */
export const restyled = (): void => guard.restyled();
export const setGuard = (on: boolean): void => (on ? guard.start() : guard.stop());
