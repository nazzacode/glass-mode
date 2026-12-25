// readable layers: anything that lies over content and holds text (menu, dialog, tooltip, drawer, sticky bar; portals, top
// layer, shadow roots) must be frosted or solid enough for that text. Sites clear their panels, styles thin them, and a
// menu inside a blurred bar can't blur the page at all, so it's measured here, on every page with glass, instead of per site.
// When: the frame something changes (before it's painted: no flash), again as it settles, and while the page scrolls.
// What: rules.ts. Marks [data-tz-frost] + [data-tz-tone]; glass.css paints them.
import type { Rgb } from "../autoglass/classify";
import { toRgba } from "../color";
import { type Kind, type Mark, PAGE_SHARE, cutsBlur, judge, toneFor } from "./rules";

const POPUP = "[role=menu], [role=listbox], [role=dialog], [role=alertdialog], [role=tooltip], dialog[open]";
const WATCH = ["class", "style", "hidden", "open", "aria-expanded", "aria-hidden", "data-state"];
const BUDGET = 400; // elements looked at per frame; the sweep after it finds what a huge change hid
const SETTLE = [120, 400]; // ms: panels that slide, grow or fade in are judged again on the way and once there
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
const alphaOf = (s: CSSStyleDeclaration) => (/url\(/.test(s.backgroundImage) ? 1 : (toRgba(s.backgroundColor)?.[3] ?? 0));
const looksLikePane = (s: CSSStyleDeclaration) =>
	alphaOf(s) > 0.02 || s.boxShadow !== "none" || s.backdropFilter !== "none" || Number.parseFloat(s.borderTopWidth) + Number.parseFloat(s.borderBottomWidth) > 0;
const words = (e: Element) => [...e.childNodes].some((n) => n.nodeType === 3 && (n.textContent?.trim().length ?? 0) > 1);
const content = (e: Element) => /^(IMG|VIDEO|CANVAS)$/.test(e.tagName) || words(e);
const area = (r: DOMRect) => r.width * r.height;
const share = (r: DOMRect) => area(r) / (innerWidth * innerHeight);
const scrolled = (e: Element) => {
	for (let a: Element | null = e; a; a = up(a)) if (a.scrollTop > 0) return true;
	return false;
};

const kindOf = (e: Element, s: CSSStyleDeclaration): Kind | null => {
	if (e.tagName.startsWith("TZ-")) return null; // our own panel and HUD
	if (topLayer(e) || matches(e, POPUP)) return "popup";
	// a wide or tall one is a bar, judged once content has scrolled under it: a clear header over a hero is the site's design
	if (s.position === "fixed" || s.position === "sticky") return e.clientWidth >= innerWidth / 2 || e.clientHeight >= innerHeight / 2 ? "bar" : "float";
	return s.position === "absolute" && (s.zIndex !== "auto" || looksLikePane(s)) ? "float" : null;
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

const measure = (layer: HTMLElement): Found[] => {
	const style = getComputedStyle(layer);
	const kind = kindOf(layer, style);
	if (!kind || style.visibility !== "visible" || style.display === "none") return [];
	const r = layer.getBoundingClientRect();
	const w = Math.min(r.right, innerWidth) - Math.max(r.left, 0);
	const h = Math.min(r.bottom, innerHeight) - Math.max(r.top, 0);
	if (w < 40 || h < 16 || !(layer.textContent?.trim() || shadow(layer))) return [];
	// a caption on its card is the site's own composition: for plain floats, content inside the same small container isn't "the page"
	const home = kind === "float" ? layer.offsetParent : null;
	const own = home && home !== document.body && share(home.getBoundingClientRect()) < 0.5 ? home : layer;
	const letters: Element[] = [];
	const bad: { top: Element; panes: Element[]; through: number }[] = [];
	for (let i = 1; i <= 5; i++) {
		for (let j = 1; j <= 4; j++) {
			const stack = stackAt(Math.max(r.left, 0) + (w * i) / 6, Math.max(r.top, 0) + (h * j) / 5);
			const k = stack.findIndex((e) => inside(layer, e));
			const at = k < 0 ? (style.pointerEvents === "none" ? 0 : -1) : k; // tooltips let the pointer through: not in the stack
			if (at < 0) continue;
			let clear = k < 0 ? 1 - alphaOf(style) : 1;
			const panes: Element[] = [];
			for (const e of stack.slice(at)) {
				const mine = inside(layer, e);
				if (mine && words(e)) letters.push(e);
				if (!mine && !inside(e, layer) && !inside(own, e) && content(e) && (kind !== "bar" || scrolled(e))) {
					bad.push({ top: panes[panes.length - 1] ?? layer, panes, through: clear });
					break;
				}
				const s = getComputedStyle(e);
				if (mine && looksLikePane(s)) panes.push(e); // last one = the outermost pane at this point
				clear *= 1 - alphaOf(s);
				if (clear < 0.02) break;
			}
		}
	}
	const found = new Map<HTMLElement, Found>();
	for (const b of bad.sort((x, y) => y.through - x.through)) {
		let pane: Element | null = b.panes.length ? b.top : null;
		if (!pane || share(pane.getBoundingClientRect()) > PAGE_SHARE) pane = b.panes.find((p) => p !== b.top && share(p.getBoundingClientRect()) <= PAGE_SHARE) ?? null;
		if (!pane) {
			// nothing painted: the layer itself, or, when that's a wide-open wrapper, the box its text sits in
			const text = common(letters);
			const loose = text && area(r) > 2.5 * area(text.getBoundingClientRect());
			pane = share(r) > PAGE_SHARE || loose ? text : layer;
		}
		if (!(pane instanceof HTMLElement) || found.has(pane) || pane === document.body || share(pane.getBoundingClientRect()) > PAGE_SHARE) continue;
		const blur = blurOf(pane);
		const mark = judge({ through: b.through, blurred: blur.has, canBlur: blur.can && !(kind === "bar" && holdsFixed(pane)), kind });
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
	if (e.getRootNode() !== document) for (const p of ["background-color", "backdrop-filter"]) e.style.removeProperty(p);
};

// ── when
class Guard {
	private observer?: MutationObserver;
	private dirty = new Set<Element>();
	private marked = new Set<HTMLElement>();
	private roots = new WeakSet<ShadowRoot>();
	private due = false;
	private swept = 0;
	private sweeper?: ReturnType<typeof setTimeout>;

	start(): void {
		if (this.observer) return;
		this.observer = new MutationObserver((ms) => {
			for (const m of ms) {
				if (m.type === "attributes") this.dirty.add(m.target as Element);
				else for (const n of m.addedNodes) if (n.nodeType === 1) this.dirty.add(n as Element);
			}
			if (this.dirty.size) this.soon();
		});
		this.observer.observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: WATCH });
		for (const e of ["pointerover", "focusin", "transitionrun", "transitionend", "animationstart", "animationend"]) addEventListener(e, this.touched, { capture: true, passive: true });
		for (const e of ["scroll", "click", "keyup"]) addEventListener(e, this.sweepSoon, { capture: true, passive: true });
		addEventListener("resize", this.again, { passive: true });
		if (document.body) this.dirty.add(document.body);
		this.soon();
	}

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

	// menus shown by :hover / :focus-within change no attribute: look around the element the pointer or focus reached
	private touched = (e: Event): void => {
		const at = e.composedPath()[0];
		if (!(at instanceof Element)) return;
		let root = at;
		if (e.type === "pointerover" || e.type === "focusin") for (let i = 0; i < 3 && root.parentElement && root.parentElement !== document.body; i++) root = root.parentElement;
		this.dirty.add(root);
		this.soon();
	};

	private again = (): void => {
		this.marked.forEach(wipe); // another width, another layout: judge afresh
		this.marked.clear();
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
		const layers = this.layersIn(roots);
		this.check(layers);
		if (layers.size) for (const ms of SETTLE) setTimeout(() => this.observer && this.check(layers), ms);
		this.sweepSoon();
	}

	/** layers in or around what changed, looking at no more than BUDGET elements */
	private layersIn(roots: Element[]): Set<HTMLElement> {
		const out = new Set<HTMLElement>();
		let left = BUDGET;
		const look = (e: Element) => {
			left--;
			if (e instanceof HTMLElement && kindOf(e, getComputedStyle(e))) out.add(e);
			const s = shadow(e);
			if (s) {
				this.follow(s);
				for (const c of s.children) down(c);
			}
		};
		const down = (e: Element) => {
			if (left <= 0) return;
			look(e);
			for (const c of e.children) down(c);
		};
		for (const root of roots) {
			if (left <= 0) break;
			for (let x = up(root), d = 0; x && x !== document.body && x !== document.documentElement && d < 8; x = up(x), d++) if (x instanceof HTMLElement && kindOf(x, getComputedStyle(x))) out.add(x);
			down(root);
		}
		return out;
	}

	private follow(s: ShadowRoot): void {
		if (this.roots.has(s)) return;
		this.roots.add(s);
		this.observer?.observe(s, { subtree: true, childList: true, attributes: true, attributeFilter: WATCH });
	}

	private check(layers: Iterable<HTMLElement>): void {
		for (const l of layers) {
			if (!l.isConnected) continue;
			for (const f of measure(l)) {
				paint(f);
				this.marked.add(f.pane);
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
		const layers = new Set<HTMLElement>();
		for (const y of [12, 36, ...[1, 2, 3, 4, 5].map((j) => (innerHeight * j) / 6), innerHeight - 36, innerHeight - 12])
			for (let i = 1; i <= 7; i++)
				for (let e: Element | null = stackAt((innerWidth * i) / 8, y)[0] ?? null; e && e !== document.body; e = up(e)) {
					const s = shadow(e);
					if (s) this.follow(s);
					if (e instanceof HTMLElement && !layers.has(e) && kindOf(e, getComputedStyle(e))) layers.add(e);
				}
		this.check(layers);
	}
}

const guard = new Guard();
export const setGuard = (on: boolean): void => (on ? guard.start() : guard.stop());
