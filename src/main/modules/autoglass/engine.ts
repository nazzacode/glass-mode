// auto glass engine: measures painted boxes + text in the page, applies classify.ts decisions as data attributes that
// styles/shared/auto-glass.css maps onto glass.css tiers. One pass at start, then only mutated subtrees.
// It follows the page's own side (dark or light), never turns it, and checks its own work: when text got harder to read than
// the site made it, it steps down: full → tint (page background only) → native (nothing).
import { toRgba } from "../color";
import { dropProp, mark, setProp, unmark } from "../RootMarks";
import { type Rgb, type Rgba, type Side, type Tier, apca, classify, foreignInk, inkFor, inkRanks, neutral, pageBase, statusInk } from "./classify";

const SKIP = new Set(["SCRIPT", "STYLE", "LINK", "META", "NOSCRIPT", "TEMPLATE", "IMG", "VIDEO", "CANVAS", "IFRAME", "SVG", "PICTURE", "svg"]);
const POPUP = "dialog, [popover], [role=dialog], [role=alertdialog], [role=menu], [role=listbox], [role=tooltip]";
const WATCH = ["class", "style", "hidden", "open", "aria-expanded", "aria-hidden", "data-theme", "data-color-mode", "data-bs-theme"];

const rgb = (c: string): Rgb | null => {
	const p = toRgba(c);
	return p ? [p[0], p[1], p[2]] : null;
};

// the site's own colours, cached per element until its class/style changes (state classes recolour: re-read then).
// Our marks change the computed colours → lift the mark while reading.
const sig = (el: HTMLElement) => `${el.getAttribute("class") ?? ""}|${el.getAttribute("style") ?? ""}`;
const siteValue = (el: HTMLElement, mark: "tzTier" | "tzInk", read: () => string): string => {
	const held = el.dataset[mark];
	if (held !== undefined) delete el.dataset[mark];
	const v = read();
	if (held !== undefined) el.dataset[mark] = held;
	return v;
};
const own = (el: HTMLElement): Rgba | null => {
	if (el.dataset.tzBg !== undefined && el.dataset.tzSig === sig(el)) return el.dataset.tzBg ? (JSON.parse(el.dataset.tzBg) as Rgba) : null;
	const c = toRgba(siteValue(el, "tzTier", () => getComputedStyle(el).backgroundColor));
	el.dataset.tzBg = c ? JSON.stringify(c) : "";
	el.dataset.tzSig = sig(el);
	return c;
};

export type Level = "full" | "tint" | "native";
const LOST = 0.05; // share of the visible characters that may read worse than on the bare page before the engine steps down
const GLASS: Record<Side, { tint: Rgb; walls: Rgb[] }> = {
	dark: { tint: [22, 22, 26], walls: [[222, 222, 222]] }, // light text's worst wallpaper is a bright one
	light: { tint: [246, 246, 248], walls: [[0, 0, 0]] },
};
const mix = (top: Rgb | Rgba, a: number, under: Rgb): Rgb => [0, 1, 2].map((i) => top[i] * a + under[i] * (1 - a)) as Rgb;

export class AutoGlass {
	/** told which side the page is on (glass follows it) and how far the engine dares to go */
	constructor(private tell: (side: Side, level: Level) => void) {}
	private canvasOurs = false;
	private base: Rgb = [255, 255, 255];
	private side: Side = "light";
	private level: Level = "full";
	private timers: ReturnType<typeof setTimeout>[] = [];
	private inks = new Map<string, string>(); // site text colour → ink
	private queue = new Set<Element>();
	private walked = 0; // elements walked by the last flush (lab: tzAutoWalked)
	private observer?: MutationObserver;

	start(): number {
		const t0 = performance.now();
		const root = document.documentElement;
		this.level = "full";
		this.readPage();
		mark("tz-initialized", "tz-auto");
		this.process(document.body);
		// UI shown by stylesheet/animation changes produces no mutation (cookie banners, lazy panels) → two cheap re-scans,
		// each followed by a look at the result
		this.timers = [400, 1500, 4000].map((ms) => setTimeout(() => this.observer && this.review(ms > 400), ms));
		this.observer = new MutationObserver((ms) => {
			// observer callbacks are already batched per microtask; rAF would stall in background/headless tabs
			// only what changed: added elements (not their whole parent), attribute targets; text → its parent
			for (const m of ms) {
				if (m.target === root || m.target === document.body) {
					if (m.type === "attributes" && m.attributeName !== "style") this.themed(); // the site's own theme switch
					if (m.target === root) continue; // <body> swapped: its new one is queued below
				}
				if (m.type !== "childList") this.queue.add(m.target as Element);
				else for (const n of m.addedNodes) this.queue.add(n.nodeType === 1 ? (n as Element) : (n.parentElement as Element));
			}
			if (document.body && document.body !== body) {
				body = document.body; // Turbo, htmx boosts: every link swaps the whole <body>
				this.queue.add(body);
			}
			this.flush();
		});
		let body = document.body;
		this.observer.observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: WATCH });
		const ms = performance.now() - t0;
		root.dataset.tzAutoMs = ms.toFixed(1);
		root.dataset.tzAuto = this.level;
		return ms;
	}

	/** the page's side and base colour, read without our own paint on the root */
	private readPage(): void {
		const root = document.documentElement;
		const ours = ["tz-auto", "tz-initialized", "tz-opaque", "tz-tint"].filter((c) => root.classList.contains(c));
		this.canvasOurs = root.classList.contains("tz-opaque"); // the plain canvas is an image layer: not a picture
		root.classList.remove(...ours);
		const still = [root, document.body];
		const held = still.map((e) => [e.style.getPropertyValue("transition"), e.style.getPropertyPriority("transition")]);
		for (const e of still) e.style.setProperty("transition", "none", "important"); // else a fading background is read halfway
		const probe = document.body.appendChild(document.createElement("i"));
		probe.style.cssText = "position:fixed;left:-9px;width:1px;height:1px;background:Canvas";
		const canvas = (toRgba(getComputedStyle(probe).backgroundColor)?.[0] ?? 255) < 128 ? "dark" : "light";
		probe.remove();
		setProp("--tz-scheme", canvas); // the site's own: form controls and unstyled text were designed for it
		const seen: (Rgba | null)[] = [];
		for (let i = 1; i <= 7; i++)
			for (let j = 1; j <= 7; j++) {
				const c = this.surfaceAt((innerWidth * i) / 8, (innerHeight * j) / 8);
				if (c !== undefined) seen.push(c);
			}
		root.classList.add(...ours);
		for (const e of still) void getComputedStyle(e).backgroundColor; // settle before transitions come back
		still.forEach((e, i) => (held[i][0] ? e.style.setProperty("transition", held[i][0], held[i][1]) : e.style.removeProperty("transition")));
		const page = pageBase(seen, canvas);
		const turned = page.side !== this.side;
		this.side = page.side;
		this.base = page.base;
		if (turned || this.level !== "native") this.tell(this.side, this.level);
	}

	/** topmost colour at a point; null = bare canvas; undefined = a picture */
	private surfaceAt(x: number, y: number): Rgba | null | undefined {
		for (const e of document.elementsFromPoint(x, y)) {
			if (/^(IMG|VIDEO|CANVAS|IFRAME)$/.test(e.tagName)) return undefined;
			if (!(e instanceof HTMLElement)) continue;
			const root = e === document.documentElement;
			if (getComputedStyle(e).backgroundImage !== "none" && !(root && this.canvasOurs)) return undefined;
			const c = root || e === document.body ? toRgba(getComputedStyle(e).backgroundColor) : own(e);
			if (c && c[3] > 0.6 && neutral(c)) return c;
		}
		return null;
	}

	private themeTimer?: ReturnType<typeof setTimeout>;
	private themed(): void {
		clearTimeout(this.themeTimer);
		this.themeTimer = setTimeout(() => {
			if (!this.observer) return;
			const was = this.side;
			this.readPage();
			this.observer.takeRecords(); // reading lifts our own classes: not the site's change
			if (was === this.side) return;
			this.clear();
			this.inks.clear();
			this.process(document.body);
			this.observer.takeRecords();
		}, 300);
	}

	/** rescan, then read the page as a person would; worse than the bare page → do less */
	private review(rescan: boolean): void {
		if (this.level === "native") return;
		if (rescan && this.level === "full") this.process(document.body);
		if (this.lost() > LOST) this.step(this.level === "full" ? "tint" : "native");
		this.observer?.takeRecords();
	}

	private step(level: Level): void {
		this.level = level;
		this.clear();
		if (level === "tint") mark("tz-tint");
		else unmark("tz-tint", "tz-auto");
		document.documentElement.dataset.tzAuto = level;
		this.tell(this.side, level);
		if (level === "tint") this.review(false);
	}

	/** share of the characters on screen that read worse than on the site's own page. Colours only: where a picture lies under
	 *  the text both sides are unknown, and it counts as lost only if we changed its colour */
	private lost(): number {
		const { tint, walls } = GLASS[this.side];
		const texts = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
		const done = new Set<Element>();
		let all = 0;
		let lost = 0;
		for (let n = texts.nextNode(); n && done.size < 150; n = texts.nextNode()) {
			const el = n.parentElement;
			const chars = Math.min(200, n.textContent?.trim().length ?? 0);
			if (chars < 2 || !el || done.has(el)) continue;
			const r = el.getBoundingClientRect();
			if (r.width < 4 || r.height < 6 || r.top < 0 || r.left < 0 || r.top > innerHeight || r.left > innerWidth) continue;
			const cs = getComputedStyle(el);
			if (cs.visibility !== "visible") continue;
			done.add(el);
			const stack = document.elementsFromPoint(Math.min(innerWidth - 1, r.left + Math.min(r.width / 2, 12)), Math.min(innerHeight - 1, r.top + r.height / 2));
			const at = stack.findIndex((e) => e === el || el.contains(e));
			if (at < 0) continue; // under something else
			let picture = false;
			let before: Rgb = this.base;
			let after: Rgb = mix(tint, this.level === "tint" ? 0.92 : 0.86, walls[0]);
			for (const e of stack.slice(at).reverse()) {
				if (!(e instanceof HTMLElement) || e === document.documentElement || e === document.body) continue;
				const s = getComputedStyle(e);
				const was = e.dataset.tzTier !== undefined && e.dataset.tzBg ? (JSON.parse(e.dataset.tzBg) as Rgba) : toRgba(s.backgroundColor);
				const now = toRgba(s.backgroundColor);
				if (/^(IMG|VIDEO|CANVAS)$/.test(e.tagName) || s.backgroundImage !== "none") picture = true;
				if (was) before = mix(was, was[3], before);
				if (now) after = mix(now, now[3], after);
				if (now && now[3] > 0.9) picture = s.backgroundImage !== "none";
			}
			const ink = rgb(cs.color) ?? [0, 0, 0];
			const site = (el.dataset.tzInk !== undefined && el.dataset.tzFg ? rgb(el.dataset.tzFg) : null) ?? ink;
			all += chars;
			if (picture) lost += site.join() === ink.join() ? 0 : chars;
			else if (apca(site, before) >= 35 && apca(ink, after) < Math.min(45, 0.7 * apca(site, before))) lost += chars;
		}
		return all ? lost / all : 0;
	}

	stop(): void {
		this.observer?.disconnect();
		this.observer = undefined;
		this.timers.forEach(clearTimeout);
		unmark("tz-auto", "tz-tint");
		dropProp("--tz-scheme");
		this.clear();
	}

	private clear(): void {
		for (const el of document.querySelectorAll<HTMLElement>("[data-tz-tier], [data-tz-ink], [data-tz-bg], [data-tz-fg]")) {
			for (const k of ["tzTier", "tzInk", "tzBg", "tzFg", "tzSig", "tzFgSig"]) delete el.dataset[k];
		}
	}

	private flush(): void {
		// outermost roots only, O(n·depth): shallowest first, skip any whose ancestor is already taken
		const depth = (e: Element) => {
			let d = 0;
			for (let x: Element | null = e; x; x = x.parentElement) d++;
			return d;
		};
		const roots = new Set<Element>();
		for (const e of [...this.queue].filter((e) => e?.isConnected).sort((a, b) => depth(a) - depth(b))) {
			let inside = false;
			for (let x = e.parentElement; x && !inside; x = x.parentElement) inside = roots.has(x);
			if (!inside) roots.add(e);
		}
		this.queue.clear();
		this.walked = 0;
		for (const r of roots) this.process(r);
		document.documentElement.dataset.tzAutoWalked = String(this.walked);
		this.observer?.takeRecords(); // our own attribute writes aren't site mutations
	}

	private process(root: Element): void {
		if (this.level !== "full") return;
		const ctx = this.context(root);
		this.walk(root, ctx.tier, ctx.bg, ctx.keep, ctx.lifted);
	}

	/** what walk() would carry into a re-walked subtree: nearest surface ancestor (tier + its colour); keep only if a
	 *  kept surface (image, brand fill) sits between the subtree and that surface — same rules as the first pass */
	private context(root: Element): { tier: Tier | "page"; bg: Rgba; keep: boolean; lifted: boolean } {
		let keep = false;
		let lifted = false;
		let painted = false;
		for (let e = root.parentElement; e; e = e.parentElement) {
			const t = (e as HTMLElement).dataset?.tzTier as Tier | undefined;
			painted ||= t !== undefined;
			lifted ||= !painted && e.matches(POPUP);
			if (t === "keep") keep = true;
			else if (t && t !== "clear") return { tier: t, bg: JSON.parse((e as HTMLElement).dataset.tzBg || "null") ?? [...this.base, 1], keep, lifted };
		}
		return { tier: "page", bg: [...this.base, 1] as Rgba, keep, lifted };
	}

	private walk(el: Element, parentTier: Tier | "page", parentBg: Rgba, inKeep: boolean, lifted = false): void {
		if (SKIP.has(el.tagName) || !(el instanceof HTMLElement)) return;
		this.walked++;
		const cs = getComputedStyle(el);
		if (cs.display === "none") {
			delete el.dataset.tzTier; // re-classified with real geometry when shown (attribute mutation)
			return;
		}
		let tier = parentTier, bg = parentBg, keep = inKeep;
		const image = cs.backgroundImage !== "none";
		const own_ = own(el);
		// a popup root is often clear and its child the panel: whatever paints first inside it is the popup
		const lift = lifted || el.matches(POPUP);
		let up = lift;
		if (image) {
			el.dataset.tzTier = "keep"; // images and gradients are content: untouched, and so is text drawn on them
			keep = true;
		} else if (own_) {
			const r = el.getBoundingClientRect();
			const floating = lift || ((cs.position === "fixed" || cs.position === "absolute") && (cs.boxShadow !== "none" || Number(cs.zIndex) > 0));
			const page = el === document.body;
			// on a picture or a kept colour everything stays the site's, but a menu opened there is ours
			const t = keep && !floating ? "keep" : classify({ bg: own_, w: r.width, h: r.height, floating, page, parentTier, parentBg, side: this.side }, innerWidth, innerHeight);
			up = false;
			if (!page) el.dataset.tzTier = t; // body keeps glass.css's frame tint
			if (t === "keep") keep = true;
			else if (t !== "clear") {
				tier = t;
				bg = own_;
				keep = false;
			}
		}
		this.ink(el, cs, keep, tier);
		for (const c of el.children) this.walk(c, tier, bg, keep, up);
	}

	/** text colour → shared ink (neutral, ranked) or status ink (chromatic); text on kept surfaces stays the site's */
	private ink(el: HTMLElement, cs: CSSStyleDeclaration, keep: boolean, surface: Tier | "page"): void {
		const text = [...el.childNodes].reduce((n, c) => n + (c.nodeType === 3 ? (c.textContent?.trim().length ?? 0) : 0), 0);
		if (keep || !text) return;
		const fresh = el.dataset.tzFg === undefined || el.dataset.tzFgSig !== sig(el);
		const key = fresh ? siteValue(el, "tzInk", () => getComputedStyle(el).color) : (el.dataset.tzFg as string);
		el.dataset.tzFg = key;
		el.dataset.tzFgSig = sig(el);
		const ink = this.inks.get(key) ?? this.rank(key);
		el.dataset.tzInk = /^[123]$/.test(ink) ? String(inkFor(Number(ink), surface, Number.parseFloat(cs.fontSize))) : ink;
	}

	private rank(key: string): string {
		const c = rgb(key);
		if (!c) return "1";
		const { tint, walls } = GLASS[this.side];
		// the site's own: colours that read on glass as they are, and text that must be sitting on something we can't see
		if (foreignInk(c, this.side, this.base) || (!neutral(c) && apca(c, mix(tint, 0.86, walls[0])) >= 60)) {
			this.inks.set(key, "own");
			return "own";
		}
		if (!neutral(c)) {
			this.inks.set(key, statusInk(c));
			return this.inks.get(key) as string;
		}
		// re-rank all neutral colours seen so far (ranks are relative); earlier elements keep theirs
		const keys = [...this.inks.keys()].filter((k) => /^[123]$/.test(this.inks.get(k) as string)).concat(key);
		const ranks = inkRanks(keys.map((k) => rgb(k) as Rgb), this.base);
		keys.forEach((k, i) => this.inks.set(k, String(ranks[i])));
		return this.inks.get(key) as string;
	}
}
