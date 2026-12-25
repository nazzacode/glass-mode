// what the guard sees of a page: through shadow roots (content scripts may open closed ones), each element read once per frame
import type { Rgb } from "../autoglass/classify";
import { toRgba } from "../color";
import type { Kind } from "./rules";

type Rooted = Element & { openOrClosedShadowRoot?: ShadowRoot | null };
export const shadow = (e: Element) => (e as Rooted).openOrClosedShadowRoot ?? e.shadowRoot;
export const up = (e: Element): Element | null => e.assignedSlot ?? e.parentElement ?? (e.getRootNode() as ShadowRoot).host ?? null;
export const inside = (outer: Element, e: Element): boolean => {
	if (outer.contains(e)) return true;
	for (let x: Element | null = e; x; x = up(x)) if (x === outer) return true;
	return false;
};
export const stackAt = (x: number, y: number, root: Document | ShadowRoot = document): Element[] =>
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
export const topLayer = (e: Element) => matches(e, ":modal, :popover-open");
export const words = (e: Element) => [...e.childNodes].some((n) => n.nodeType === 3 && (n.textContent?.trim().length ?? 0) > 1);

/** what makes an element a layer; null for nearly everything, so the cheap tests come first */
const POPUP_ROLE = /^(menu|listbox|dialog|alertdialog|tooltip)$/;
export const kindOf = (e: Element, s: CSSStyleDeclaration): Kind | null => {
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
/** a new frame, or an element we just painted */
export const forget = (e?: Element): void => {
	if (e) looks.delete(e);
	else looks = new Map();
};
export const look = (e: Element): Look => {
	const known = looks.get(e);
	if (known) return known;
	const s = getComputedStyle(e);
	const text = words(e);
	const c = toRgba(s.backgroundColor);
	const l = { color: c && s.backgroundImage === "none" ? ([c[0], c[1], c[2]] as Rgb) : null, alpha: alphaOf(s), pane: isPane(s), words: text, content: text || /^(IMG|VIDEO|CANVAS)$/.test(e.tagName) };
	looks.set(e, l);
	return l;
};
export const area = (r: DOMRect) => r.width * r.height;
export const share = (r: DOMRect) => area(r) / (innerWidth * innerHeight);
export const scrolled = (e: Element) => {
	for (let a: Element | null = e; a; a = up(a)) if (a.scrollTop > 0) return true;
	return false;
};
