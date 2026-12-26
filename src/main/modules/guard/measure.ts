// one layer over content: what shows through it, whether a blur can hide that, and which box inside it is the pane to paint
import { type Rgb, type Rgba, apca } from "../autoglass/classify";
import { toRgba } from "../color";
import { area, inside, kindOf, look, scrolled, shadow, share, stackAt, topLayer, up } from "./page";
import { type Mark, PAGE_SHARE, cutsBlur, judge, lettersLost } from "./rules";

const NX = 4; // points measured, across and down
const NY = 4;

export type Found = { pane: HTMLElement; mark: Mark };

/** can: a blur on `pane` would reach the page. has: the page is blurred there already, by the pane or an ancestor */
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

/** controls, titles and ad cards on a film are its player's: frosting YouTube's text layer blurred the whole video (1.1.0) */
const onFilm = (layer: Element, r: DOMRect): boolean => {
	for (let x = up(layer), d = 0; x && x !== document.body && d < 12; x = up(x), d++) {
		const film = [...x.querySelectorAll("video")].find((v) => v.clientWidth > 160 && v.clientHeight > 90);
		if (!film) continue;
		// the player: about the film's size (a letterbox, a control row), and the layer lies within it
		const p = x.getBoundingClientRect();
		const within = r.left >= p.left - 2 && r.top >= p.top - 2 && r.right <= p.right + 2 && r.bottom <= p.bottom + 2;
		return within && area(p) <= 2 * area(film.getBoundingClientRect());
	}
	return false;
};

export const measuredAt = new WeakMap<Element, number>(); // on screen and measured, when: a panel that moves every frame is measured every REST ms

/** bad panes in a layer; null = nothing lies beneath it (yet: a page can scroll) */
export const measure = (layer: HTMLElement): Found[] | null => {
	const style = getComputedStyle(layer);
	const kind = kindOf(layer, style);
	if (!kind || style.visibility !== "visible" || style.display === "none") return null;
	const r = layer.getBoundingClientRect();
	const w = Math.min(r.right, innerWidth) - Math.max(r.left, 0);
	const h = Math.min(r.bottom, innerHeight) - Math.max(r.top, 0);
	if (w < 40 || h < 16 || !(layer.textContent?.trim() || shadow(layer))) return null;
	if (kind === "float" && onFilm(layer, r)) return [];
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
					const p = panes[panes.length - 1];
					if (p && (!outer || area(p.getBoundingClientRect()) > area(outer.getBoundingClientRect()))) outer = p; // the box, not a button in it
				}
				if (clear < 0.02) {
					if (mine) solid++; // by its own paint: an opaque page under a clear bar scrolls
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
