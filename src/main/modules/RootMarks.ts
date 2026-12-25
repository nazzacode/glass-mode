// what the extension puts on <html>: classes (tz-initialized, tz-auto), data-tz-glass, --tz-glass-alpha, --g-body. Every
// glass rule hangs off them, and pages wipe them: SPAs assign html.className (Discord); React resets every attribute it
// didn't render when it recovers from a hydration mismatch (Next.js apps), or swaps the whole <html>. One observer puts
// back whatever is missing. Only missing: a changed value stays (the lab sets modes by hand). Content-script only.
const classes = new Set<string>();
const props = new Map<string, string>(); // custom properties on the root's style
let glass: string | undefined; // data-tz-glass
let root: HTMLElement | undefined;
let observer: MutationObserver | undefined;

const heal = () => {
	const el = document.documentElement;
	if (!el) return; // between two <html> elements
	for (const c of classes) if (!el.classList.contains(c)) el.classList.add(c);
	if (glass && !el.dataset.tzGlass) el.dataset.tzGlass = glass;
	for (const [k, v] of props) if (!el.style.getPropertyValue(k)) el.style.setProperty(k, v);
	if (el !== root) watch(el);
};

const watch = (el: HTMLElement) => {
	root = el;
	observer ??= new MutationObserver(heal);
	observer.disconnect();
	observer.observe(document, { childList: true }); // <html> itself replaced
	observer.observe(el, { attributes: true, attributeFilter: ["class", "style", "data-tz-glass"] });
};

export const mark = (...names: string[]): void => {
	for (const c of names) classes.add(c);
	heal();
};

export const unmark = (...names: string[]): void => {
	for (const c of names) classes.delete(c);
	document.documentElement.classList.remove(...names);
};

export const setGlass = (mode: string): void => {
	glass = mode;
	document.documentElement.dataset.tzGlass = mode;
	heal();
};

export const setProp = (name: string, value: string): void => {
	props.set(name, value);
	document.documentElement.style.setProperty(name, value);
	heal();
};

export const dropProp = (name: string): void => {
	props.delete(name);
	document.documentElement.style.removeProperty(name);
};
