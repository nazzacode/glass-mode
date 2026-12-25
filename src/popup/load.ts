import type { Browser } from "webextension-polyfill-ts";
import { type AddState, JOBS_KEY, NO_STATE, SITES_KEY, type UserSite } from "../shared/AddSite";
import { DEFAULT_SETTINGS } from "../shared/Constants";
import { getContentScripts, loadSettings } from "../shared/StorageHelper";
import type { SupportedWebsite } from "../types/ContentScripts";
import type { ExtensionSettings } from "../types/ExtensionSettings";

declare const browser: Browser;
export type Settings = ExtensionSettings["transparentZenSettings"];
export type Start = { url?: string; settings: Settings; bundled: Array<SupportedWebsite>; add: AddState; userSites: Array<UserSite> };

/** one failed read costs that piece only, never the whole popup */
const or = <T, F>(read: Promise<T>, fallback: F): Promise<T | F> =>
	read.catch((error) => {
		console.error("Glass Mode:", error);
		return fallback;
	});

export const load = async (): Promise<Start> => {
	const [tabs, saved, scripts, stored] = await Promise.all([
		or(browser.tabs.query({ active: true, currentWindow: true }), []),
		or(loadSettings(), null),
		or(getContentScripts(), null),
		or(browser.storage.local.get([JOBS_KEY, SITES_KEY]), {} as Record<string, unknown>),
	]);
	return {
		url: tabs[0]?.url,
		settings: { ...DEFAULT_SETTINGS, ...saved },
		bundled: scripts?.supportedWebsites ?? [],
		add: (stored[JOBS_KEY] as AddState) ?? NO_STATE,
		userSites: (stored[SITES_KEY] as Array<UserSite>) ?? [],
	};
};
