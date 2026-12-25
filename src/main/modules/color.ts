// any computed CSS colour → [r, g, b, a] | null (null = nothing painted). Firefox keeps oklch()/lab()/color() in computed
// styles (Tailwind v4 default) → those go through a 1×1 canvas, cached.
import { type Rgba, parseColor } from "./autoglass/classify";

let ctx: CanvasRenderingContext2D | null | undefined;
const converted = new Map<string, Rgba | null>();
export const toRgba = (c: string): Rgba | null => {
	if (c === "transparent" || /^rgba?\(/.test(c)) return parseColor(c);
	if (converted.has(c)) return converted.get(c) ?? null;
	if (ctx === undefined) {
		const cv = document.createElement("canvas");
		cv.width = cv.height = 1;
		ctx = cv.getContext("2d", { willReadFrequently: true });
	}
	let out: Rgba | null = null;
	if (ctx) {
		ctx.clearRect(0, 0, 1, 1);
		ctx.fillStyle = c;
		ctx.fillRect(0, 0, 1, 1);
		const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
		out = a > 5 ? [r, g, b, Math.round((a / 255) * 1000) / 1000] : null;
	}
	converted.set(c, out);
	return out;
};
