// readable layers: anything that lies over content and holds text (menu, dialog, tooltip, drawer, sticky bar; portals, top
// layer, shadow roots) must be frosted or solid enough for that text. Sites clear their panels, styles thin them, and a
// menu inside a blurred bar can't blur the page at all, so it's measured here, on every page with glass, instead of per site.
// When: the frame something changes (before it's painted: no flash), again as it settles, and while the page scrolls.
// What: rules.ts. Marks [data-tz-frost] + [data-tz-tone]; glass.css paints them.
import type { Rgb } from "../autoglass/classify";
import { toRgba } from "../color";
import { type Found, measure, measuredAt } from "./measure";
import { forget, kindOf, shadow, up, words } from "./page";
import { type Mark, toneFor } from "./rules";

const WATCH = ["class", "style", "hidden", "open", "aria-expanded", "aria-hidden", "data-state"];
const BUDGET = 400; // elements looked at per frame; the sweep after it finds what a huge change hid
const SETTLE = [160, 450]; // ms: panels that slide, grow or fade in are judged again on the way and once there
const REST = 150;
const SWEEP_EVERY = 250; // ms between sweeps while scrolling

// ── painting: attributes for glass.css; inside a shadow root its rules don't reach, so inline there
const TONE = { dark: "rgba(38, 38, 44, .95)", light: "rgba(255, 255, 255, .95)" };
/** letters that stand on the pane itself: not on a button's own fill, not hidden */
const onPane = (x: Element, pane: Element): boolean => {
	if (!x.getClientRects().length) return false;
	for (let e: Element | null = x; e && e !== pane; e = up(e)) if ((toRgba(getComputedStyle(e).backgroundColor)?.[3] ?? 0) > 0.5) return false;
	return true;
};
const textColors = (pane: Element): Rgb[] =>
	[pane, ...pane.querySelectorAll("*")].filter((x) => words(x) && onPane(x, pane)).slice(0, 12).flatMap((x) => {
		const c = toRgba(getComputedStyle(x).color);
		const n = Math.min(10, 1 + Math.floor((x.textContent?.trim().length ?? 0) / 40)); // a paragraph outvotes a label
		return c ? Array.from({ length: n }, () => [c[0], c[1], c[2]] as Rgb) : [];
	});

/** true = it changed something */
const paint = ({ pane, mark }: Found): boolean => {
	const was = `${pane.dataset.tzFrost} ${pane.dataset.tzTone}`;
	const glass = document.documentElement.dataset.tzGlass === "light" ? "light" : "dark";
	const tone = toneFor(textColors(pane), glass);
	// a site's own background transition would fade the pane in over the letters it's there to hide
	if (/all|background|backdrop/.test(getComputedStyle(pane).transitionProperty)) pane.dataset.tzStill = "";
	if (pane.dataset.tzFrost !== mark) pane.dataset.tzFrost = mark;
	if (tone) pane.dataset.tzTone = tone;
	else delete pane.dataset.tzTone;
	const changed = was !== `${pane.dataset.tzFrost} ${pane.dataset.tzTone}`;
	if (pane.getRootNode() === document) return changed;
	const solid = tone ? TONE[tone] : "rgba(var(--g-rgb-raised), max(var(--g-a-popover), .95))";
	pane.style.setProperty("background-color", mark === "solid" || tone ? solid : "var(--g-popover)", "important");
	pane.style.setProperty("backdrop-filter", mark === "solid" ? "none" : "var(--g-blur)", "important");
	return changed;
};

const wipe = (e: HTMLElement): void => {
	delete e.dataset.tzFrost;
	delete e.dataset.tzTone;
	delete e.dataset.tzStill;
	if (e.getRootNode() !== document) for (const p of ["background-color", "backdrop-filter"]) e.style.removeProperty(p);
};

/** judged and readable: not looked at again until it, or something in or around it, changes. For a while only: a stylesheet
 *  can land late and clear a bar without a change to its element */
const FRESH = 3000; // ms
class Judged {
	private at = new WeakMap<Element, number>();
	has = (e: Element): boolean => performance.now() - (this.at.get(e) ?? Number.NEGATIVE_INFINITY) < FRESH;
	add = (e: Element) => this.at.set(e, performance.now());
	delete = (e: Element) => this.at.delete(e);
}

// ── when
class Guard {
	private observer?: MutationObserver;
	private dirty = new Set<Element>();
	private marked = new Set<HTMLElement>();
	private done = new Judged();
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
		this.done = new Judged();
		for (const e of this.marked) if (e.isConnected) paint({ pane: e, mark: e.dataset.tzFrost as Mark }); // another theme, another tone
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
		this.done = new Judged();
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
		if (this.marked.size > 40) for (const e of this.marked) if (!e.isConnected) this.marked.delete(e); // closed menus
		forget();
		const { layers, all } = this.layersIn(roots);
		this.check(layers);
		const open = [...layers].filter((l) => !this.done.has(l));
		if (open.length) for (const ms of SETTLE) setTimeout(() => this.observer && this.recheck(open), ms);
		if (!all) this.sweepSoon();
	}

	private verify(l: HTMLElement): void {
		this.done.delete(l);
		for (const e of [l, ...l.querySelectorAll<HTMLElement>("[data-tz-frost]")]) if (e.dataset.tzFrost && e.isConnected) paint({ pane: e, mark: e.dataset.tzFrost as Mark });
		this.recheck([l]);
	}

	private recheck(layers: HTMLElement[]): void {
		forget();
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
				if (paint(f)) setTimeout(() => this.observer && this.verify(l), 600); // its letters may still be changing colour
				forget(f.pane);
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
	 *  the edges too: bars are 40–64 px, an even grid steps over them, and often two are stacked */
	private sweep(): void {
		forget();
		const seen = new Set<Element>();
		const layers = new Set<HTMLElement>();
		const top = (x: number, y: number, root: Document | ShadowRoot): Element | null => {
			const e = root.elementFromPoint(x, y);
			const s = e && shadow(e);
			if (!s || s === root) return e;
			this.follow(s);
			return top(x, y, s) ?? e;
		};
		for (const y of [12, 36, 80, ...[1, 2, 3, 4, 5].map((j) => (innerHeight * j) / 6), innerHeight - 36, innerHeight - 12])
			for (let i = 1; i <= 7; i++)
				for (let e = top((innerWidth * i) / 8, y, document); e && e !== document.body && !seen.has(e); e = up(e)) {
					seen.add(e);
					if (e instanceof HTMLElement && !this.done.has(e) && kindOf(e, getComputedStyle(e))) layers.add(e);
				}
		this.check(layers);
	}
}

const guard = new Guard();
/** a stylesheet of ours just landed, or the glass changed side */
export const restyled = (): void => guard.restyled();
export const setGuard = (on: boolean): void => (on ? guard.start() : guard.stop());
