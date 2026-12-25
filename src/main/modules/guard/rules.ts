// readable layers, pure decisions (no DOM). guard.ts measures, this decides, glass.css paints ([data-tz-frost]).
import type { Rgb } from "../autoglass/classify";

export const SHARP = 0.1; // unblurred: more than this of what's beneath and its letters mix with the layer's own
export const SOFT = 0.5; // blurred: shapes are gone, the tint only has to carry the text's contrast
export const PAGE_SHARE = 0.85; // bigger is a page or a modal's scrim, not a pane: never frosted (a veil over the window)

export type Kind = "popup" | "bar" | "float";
export type Mark = "popup" | "bar" | "solid";
export type Pane = {
	through: number; // share of what's beneath that shows, 0–1
	blurred: boolean; // blurred for real (see cutsBlur)
	canBlur: boolean; // a backdrop-filter set on it would reach the page
	kind: Kind;
};

export const judge = (p: Pane): Mark | null => {
	if (p.through <= (p.blurred ? SOFT : SHARP)) return null;
	if (!p.canBlur) return "solid";
	return p.kind === "bar" ? "bar" : "popup";
};

export type BlurStyle = { backdropFilter: string; filter: string; opacity: string; mixBlendMode: string; clipPath: string; maskImage: string; willChange: string };

/** an ancestor like this is a backdrop root: a backdrop-filter inside it sees only what that ancestor paints, so the page
 *  under a menu stays sharp. Checked in a real render; transform, isolation and overflow don't cut. A running fade
 *  (opacity) cuts too but passes: `settled` = ignore it */
export const cutsBlur = (s: BlurStyle, settled = false): boolean =>
	s.backdropFilter !== "none" || s.filter !== "none" || s.mixBlendMode !== "normal" || s.clipPath !== "none" || s.maskImage !== "none" ||
	(!settled && Number(s.opacity) < 0.98) || /opacity|filter|clip-path|mask/.test(s.willChange);

/** letters all but gone on their own pane (a cookie box a style tinted, its text left behind) */
export const LOST_LC = 25;
export const lettersLost = (lcs: number[]): boolean => lcs.length >= 2 && lcs.filter((lc) => lc < LOST_LC).length >= 0.6 * lcs.length;

export const luma = ([r, g, b]: Rgb): number => 0.2126 * (r / 255) ** 2.2 + 0.7152 * (g / 255) ** 2.2 + 0.0722 * (b / 255) ** 2.2;

/** the pane's text decides the pane's tone: dark letters on dark glass are as lost as letters over letters */
export const toneFor = (texts: Rgb[], glass: "dark" | "light"): "dark" | "light" | null => {
	if (!texts.length) return null;
	const light = texts.filter((c) => luma(c) > 0.3).length / texts.length;
	if (glass === "dark" && light < 0.3) return "light";
	if (glass === "light" && light > 0.7) return "dark";
	return null;
};
