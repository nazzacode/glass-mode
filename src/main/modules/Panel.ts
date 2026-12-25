// The glass panel (Alt+Shift+G): opacity slider + Auto/Dark/Light + report link, inside the page. It exists because
// web-app windows have no toolbar, so the popup can't be reached there. Shadow DOM: the site's CSS can't touch it.
import glass from "../../../styles/shared/glass.css?inline";
import { type GlassTheme, OPACITY } from "../../shared/Glass";
import controls from "../../shared/controls.css?inline";

const TAG = "tz-glass-panel";
type State = { opacity: number; theme: GlassTheme; report: string; reportLabel: string; enabled: boolean; siteOff: boolean; host: string };
type Change = { opacity?: number; theme?: GlassTheme; enabled?: boolean; siteOff?: boolean };

// the pages' own tokens and the popup's own controls, re-rooted on this element: a page without glass has neither
const TOKENS = glass.replaceAll(/:root\[data-tz-glass="?light"?\]/g, ":host([data-mode=light])").replaceAll(/:root\b/g, ":host");
const CSS = `${TOKENS}${controls}
:host { all: initial; position: fixed; z-index: 2147483647; top: 72px; right: 20px; font: 13px/1.4 system-ui, sans-serif; }
:host([hidden]) { display: none; }
.card { width: 260px; padding: 14px 16px 12px; border-radius: 8px; display: grid; gap: 10px; color: var(--g-fg);
  background: var(--g-popover); backdrop-filter: var(--g-blur); box-shadow: var(--g-shadow), var(--g-highlight); }
.head { display: flex; justify-content: space-between; align-items: center; font-weight: 600; }
.x { all: unset; cursor: pointer; color: var(--g-fg-2); padding: 0 4px; }
.lab { display: flex; justify-content: space-between; }
.val { color: var(--g-fg-2); }
.sw { display: flex; justify-content: space-between; align-items: center; }
.dim { opacity: .45; }
.foot { display: flex; justify-content: space-between; color: var(--g-fg-2); font-size: 12px; }
a { color: inherit; }
`;

let host: HTMLElement | null = null;

const render = (root: ShadowRoot, s: State) => {
	const [all, site] = root.querySelectorAll<HTMLButtonElement>(".toggle");
	all.setAttribute("aria-checked", String(s.enabled));
	site.setAttribute("aria-checked", String(!s.siteOff));
	site.disabled = !s.enabled;
	(root.querySelector(".sw.site span") as HTMLElement).textContent = `On ${s.host}`;
	(root.querySelector(".tune") as HTMLElement).classList.toggle("dim", !s.enabled || s.siteOff);
	const slider = root.querySelector("input") as HTMLInputElement;
	slider.value = String(s.opacity);
	slider.style.setProperty("--at", String((s.opacity - OPACITY.min) / (OPACITY.max - OPACITY.min)));
	(root.querySelector(".val") as HTMLElement).textContent = `${s.opacity}%`;
	for (const b of root.querySelectorAll<HTMLElement>("[data-theme]")) b.setAttribute("aria-pressed", String(b.dataset.theme === s.theme));
	const a = root.querySelector("a") as HTMLAnchorElement;
	a.href = s.report;
	a.textContent = s.reportLabel;
};

const build = (onChange: (c: Change) => Promise<State>) => {
	const el = document.createElement(TAG);
	const root = el.attachShadow({ mode: "open" });
	const style = document.createElement("style");
	style.textContent = CSS;
	const card = document.createElement("div");
	card.className = "card";
	const node = (tag: string, props: Record<string, string> = {}, text = "") => {
		const n = document.createElement(tag);
		for (const [k, v] of Object.entries(props)) n.setAttribute(k, v);
		n.textContent = text;
		return n;
	};
	const head = node("div", { class: "head" }, "Glass");
	const close = node("button", { class: "x", "aria-label": "Close" }, "×");
	head.append(close);
	const sw = (cls: string, label: string, change: (on: boolean) => Change) => {
		const row = node("div", { class: `sw ${cls}` });
		const b = node("button", { class: "toggle", role: "switch", "aria-label": label });
		b.addEventListener("click", () => apply(change(b.getAttribute("aria-checked") !== "true")));
		row.append(node("span", {}, label), b);
		return row;
	};
	const switches = [sw("all", "Glass", (on) => ({ enabled: on })), sw("site", "On this site", (on) => ({ siteOff: !on }))];
	const tune = node("div", { class: "tune" });
	tune.style.cssText = "display: grid; gap: 10px";
	const lab = node("div", { class: "lab" });
	lab.append(node("span", {}, "Opacity"), node("span", { class: "val" }));
	const slider = node("input", { class: "range", type: "range", min: String(OPACITY.min), max: String(OPACITY.max), step: String(OPACITY.step), "aria-label": "Opacity" });
	const seg = node("div", { class: "segments", role: "group", "aria-label": "Mode" });
	for (const t of ["auto", "dark", "light"]) seg.append(node("button", { "data-theme": t }, t[0].toUpperCase() + t.slice(1)));
	const foot = node("div", { class: "foot" });
	foot.append(node("a", { target: "_blank", rel: "noopener" }), node("span", {}, "Alt+Shift+↑↓"));
	tune.append(lab, slider, seg);
	card.append(head, ...switches, tune, foot);
	root.append(style, card);
	const apply = async (c: Change) => render(root, await onChange(c));
	slider.addEventListener("input", () => apply({ opacity: Number((slider as HTMLInputElement).value) }));
	seg.addEventListener("click", (e) => {
		const t = (e.target as HTMLElement).dataset?.theme as GlassTheme | undefined;
		if (t) apply({ theme: t });
	});
	close.addEventListener("click", () => hide());
	return el;
};

const onKey = (e: KeyboardEvent) => {
	if (e.key === "Escape") hide();
};

export const hide = (): void => {
	if (!host || host.hidden) return;
	host.hidden = true;
	removeEventListener("keydown", onKey, true);
};

/** open (or close) the panel; mode = the glass mode in effect (panel matches it), state = current settings */
export const togglePanel = (state: State, mode: "dark" | "light", onChange: (c: Change) => Promise<State>): void => {
	if (host && !host.hidden) return hide();
	host ??= build(onChange);
	if (!host.isConnected) document.documentElement.append(host);
	host.dataset.mode = mode;
	render(host.shadowRoot as ShadowRoot, state);
	host.hidden = false;
	addEventListener("keydown", onKey, true);
};

export const panelMode = (mode: "dark" | "light"): void => {
	if (host) host.dataset.mode = mode;
};
