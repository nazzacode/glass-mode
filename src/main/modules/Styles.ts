import type { Browser } from "webextension-polyfill-ts";

declare const browser: Browser;

// Ask the worker to inject into *this* tab. Anything but a clear yes (no tab: headless/WebDriver contexts; worker not up,
// insertion refused) → a <link> to the packaged stylesheet, never silently no style.
export async function insertStyles(filePath?: string, domains?: Array<string>): Promise<void> {
	if (!filePath) return;
	const response = await browser.runtime.sendMessage({ action: "insertStyles", filePath, domains }).catch(() => null);
	if (response?.ok || document.querySelector(`link[data-tz-file="${filePath}"]`)) return;
	const link = document.createElement("link");
	link.rel = "stylesheet";
	link.href = browser.runtime.getURL(filePath);
	link.dataset.tzFile = filePath;
	const loaded = new Promise<void>((done) => link.addEventListener("load", () => done(), { once: true }));
	(document.head ?? document.documentElement).append(link);
	return loaded;
}

export function removeStyles(filePath: string): void {
	browser.runtime.sendMessage({ action: "removeStyles", filePath });
	document.querySelector(`link[data-tz-file="${filePath}"]`)?.remove();
}
