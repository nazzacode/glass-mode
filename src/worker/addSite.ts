// "Add this site", background half: talks to the helper (tools/glasslab/helper.py) over native messaging, keeps what it says in
// storage (the popup only reads that) and holds the styles it built. The helper is told a site's origin and nothing else.
import type { Browser, Runtime } from "webextension-polyfill-ts";
import { type AddState, JOBS_KEY, type Job, NO_STATE, SITES_KEY, type UserSite, cssKey, live, siteOf, userHost } from "../shared/AddSite";
import { serial } from "../shared/Glass";
import { checkedStyle } from "../shared/lint";

declare const browser: Browser;

const NATIVE = "glass_mode_add";
let port: Runtime.Port | undefined;

const read = async <T>(key: string, none: T): Promise<T> => ((await browser.storage.local.get(key))[key] as T) ?? none;
const state = (): Promise<AddState> => read(JOBS_KEY, NO_STATE);
// read-modify-write, one at a time: helper messages come in bursts
const update = serial(async (f: (s: AddState) => AddState) => {
	const next = f(await state());
	await browser.storage.local.set({ [JOBS_KEY]: next });
	browser.browserAction.setBadgeText({ text: next.jobs.some(live) ? "…" : "" });
	return next;
});
const sites = (): Promise<Array<UserSite>> => read(SITES_KEY, []);
const editSites = serial(async (f: (s: Array<UserSite>) => Array<UserSite>) => browser.storage.local.set({ [SITES_KEY]: f(await sites()) }));

const allowed = (): Promise<boolean> => browser.permissions.contains({ permissions: ["nativeMessaging"] });
const send = (message: object): void => port?.postMessage(message);

/** ask the helper (add a site, else how things stand), opening the connection if the user allowed it → did it answer */
export async function connect(add?: string): Promise<boolean> {
	const ask = add ? { cmd: "add", origin: add } : { cmd: "status" };
	if (port) {
		send(ask);
		return true;
	}
	if (!(await allowed())) {
		await update((s) => ({ ...s, helper: "off" }));
		return false;
	}
	return new Promise((resolve) => {
		const p = browser.runtime.connectNative(NATIVE);
		port = p;
		let answered = false;
		p.onMessage.addListener((m) => {
			if (!m.error && !answered) {
				answered = true;
				resolve(true);
			}
			onHelper(m);
		});
		p.onDisconnect.addListener(async () => {
			if (port !== p) return; // we hung up
			port = undefined;
			if (answered) {
				setTimeout(() => connect(), 5000); // the helper restarted: its queue is on disk, ask again
				return;
			}
			await update((s) => ({ ...s, helper: "missing", jobs: s.jobs.filter((j) => !live(j)) })); // unknown now: claim nothing
			resolve(false);
		});
		send(ask);
	});
}

async function onHelper(m: { jobs?: Array<Job>; style?: { host: string; css: string; hash: string }; error?: string }): Promise<void> {
	if (m.jobs) {
		const jobs = m.jobs;
		const { removed = [] } = await update((s) => ({ ...s, helper: "ready", jobs: jobs.filter((j) => !s.removed?.includes(j.host)) }));
		for (const host of removed) {
			if (jobs.some((j) => j.host === host)) send({ cmd: "remove", origin: `https://${host}` });
			else await update((s) => ({ ...s, removed: s.removed?.filter((h) => h !== host) }));
		}
		const have = await sites();
		const news = jobs.filter((j) => j.state === "passed" && !removed.includes(j.host) && !have.some((s) => s.host === j.host && s.hash === j.hash));
		for (const j of news) send({ cmd: "style", origin: `https://${j.host}` });
		if (!news.length && !removed.length && !jobs.some(live)) hangUp();
	}
	if (m.style) {
		const { host, css, hash } = m.style;
		const wanted = (await state()).jobs.some((j) => j.host === host && j.state === "passed" && j.hash === hash);
		if (!wanted) return;
		if (checkedStyle(css)) {
			await browser.storage.local.set({ [cssKey(host)]: css });
			await editSites((list) => [...list.filter((s) => s.host !== host), { host, hash }]); // open pages follow this key
		} else await update((s) => ({ ...s, jobs: s.jobs.map((j) => (j.host === host ? { ...j, state: "failed", reason: "broke" } : j)) }));
		send({ cmd: "status" });
	}
}

// nothing left to hear: let the helper go to sleep (the next press connects again)
function hangUp(): void {
	const p = port;
	port = undefined;
	p?.disconnect();
}

/** false: no helper answered, nothing was started */
export async function addSite(origin: string): Promise<boolean> {
	const host = siteOf(new URL(origin).hostname);
	const others = (s: AddState): Array<Job> => s.jobs.filter((j) => j.host !== host);
	await update((s) => ({ ...s, jobs: [...others(s), { host, state: "queued" }], removed: s.removed?.filter((h) => h !== host) }));
	if (!(await connect(origin))) {
		await update((s) => ({ ...s, jobs: others(s) }));
		return false;
	}
	return true;
}

export async function cancelSite(origin: string): Promise<void> {
	if (await connect()) send({ cmd: "cancel", origin });
}

/** the style goes at once, helper or not; the helper is told now or when it next answers */
export async function removeSite(origin: string): Promise<void> {
	const host = siteOf(new URL(origin).hostname);
	await editSites((list) => list.filter((s) => s.host !== host));
	await browser.storage.local.remove(cssKey(host));
	await update((s) => ({ ...s, jobs: s.jobs.filter((j) => j.host !== host), removed: [...new Set([...(s.removed ?? []), host])] }));
	if (port) send({ cmd: "remove", origin });
	else await connect();
}

// what each tab was given, so exactly that is taken out again after the style changed or went
const given = new Map<string, Array<{ file: string } | { code: string }>>();

export async function insertUserStyle(tabId: number, frameId: number | undefined, file: string): Promise<{ ok: boolean }> {
	const style = checkedStyle(await read(cssKey(userHost(file) ?? ""), ""));
	if (!style?.code) return { ok: false };
	const parts = [...style.shared.map((f) => ({ file: `/${f}` })), { code: style.code }];
	given.set(`${tabId}:${file}`, parts);
	for (const part of parts) await browser.tabs.insertCSS(tabId, { ...part, frameId, runAt: "document_start" });
	return { ok: true };
}

export function removeUserStyle(tabId: number, frameId: number | undefined, file: string): void {
	for (const part of given.get(`${tabId}:${file}`) ?? []) browser.tabs.removeCSS(tabId, { ...part, frameId });
	given.delete(`${tabId}:${file}`);
}
browser.tabs.onRemoved.addListener((id) => {
	for (const k of given.keys()) if (k.startsWith(`${id}:`)) given.delete(k);
});

// after a browser start: pick up jobs that carried on or finished meanwhile
allowed().then((yes) => yes && connect());
