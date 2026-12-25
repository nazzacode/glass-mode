// which hand-made style a page gets. Pure → src/shared/Registry.test.ts
import type { SupportedWebsite } from "../types/ContentScripts";

/** scheme + host + path only: a sign-in page carries the address it returns to in its query (accounts.google.com/…?continue=
 *  https://mail.google.com/…) and used to get Gmail's style */
export const pageAddress = (url: string): string => url.replace(/[?#].*$/s, "");

export const siteFor = (sites: Array<SupportedWebsite>, url: string): SupportedWebsite | undefined => {
	const address = pageAddress(url);
	return sites.find((s) => s.matches.some((m) => new RegExp(m).test(address)));
};
