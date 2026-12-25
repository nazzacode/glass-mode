// "Add this site": the state shared by background (talks to the helper), popup and pages. Pure → AddSite.test.ts
import type { SupportedWebsite } from "../types/ContentScripts";

export const JOBS_KEY = "glassAdd"; // AddState
export const SITES_KEY = "glassUserSites"; // Array<UserSite>: what pages need to know; the CSS sits in its own key
export const cssKey = (host: string): string => `glassUserCss:${host}`;

export type UserSite = { host: string; hash: string };
export type Job = {
	host: string;
	state: "queued" | "running" | "passed" | "failed";
	step?: "look" | "test" | "fix" | "wide";
	round?: number;
	rounds?: number;
	ok?: number | null;
	total?: number | null;
	reason?: string;
	to?: string;
	started?: number; // seconds
	hash?: string;
};
/** off: not connected yet (no permission) · missing: connected, but no helper answers · ready */
export type AddState = { helper: "off" | "missing" | "ready"; jobs: Array<Job>; removed?: Array<string> };
export const NO_STATE: AddState = { helper: "off", jobs: [] };

/** www. is the same site */
export const siteOf = (host: string): string => host.replace(/^www\./, "");

/** the only thing the helper is told: https origin of a public site, no path, no query, no port */
export const originOf = (url: string | undefined): string | undefined => {
	if (!url?.startsWith("https://")) return undefined;
	const { hostname, port } = new URL(url);
	const privateName = /(^|\.)(local|localhost|localdomain|internal|intranet|lan|home|corp|private|test|example|invalid|onion|arpa)$|\.ts\.net$/;
	const locked = /^(addons|accounts|support|discovery\.addons|content\.cdn)\.(mozilla\.org|firefox\.com|mozilla\.net)$/; // Firefox lets no extension touch these
	return !port && !locked.test(hostname) && hostname.includes(".") && !/\.\d+$|:/.test(hostname) && !privateName.test(hostname) ? `https://${hostname}` : undefined;
};

export const userFile = (s: UserSite): string => `user:${s.host}:${s.hash}`;
export const userHost = (file: string | undefined): string | undefined => (file?.startsWith("user:") ? file.split(":")[1] : undefined);

/** bundled styles, then the ones added here. An unchanged site keeps its object: pages compare by identity, so adding one
 *  site never restyles another */
export const withUserSites = (now: Array<SupportedWebsite>, bundled: Array<SupportedWebsite>, user: Array<UserSite>): Array<SupportedWebsite> => [
	...bundled,
	...user.map(
		(s) =>
			now.find((w) => w.css?.[0] === userFile(s)) ?? {
				name: s.host,
				matches: [`^https://(www\\.)?${s.host.replaceAll(".", "\\.")}/`],
				css: [userFile(s)],
			},
	),
];

const score = (j: Job): string => (j.total ? `${j.ok ?? 0} of ${j.total} checks pass` : "");
export const live = (j: Job | undefined): boolean => j?.state === "queued" || j?.state === "running";

/** what a job is doing right now, one line */
export const jobLine = (j: Job, jobs: Array<Job>): string => {
	if (j.state === "queued") {
		const first = jobs.find((x) => x.state === "running");
		return first ? `Waiting for ${first.host} to finish.` : "Starting.";
	}
	if (j.step === "test") return "Testing pages and menus.";
	if (j.step === "fix") return `Fixing what failed, round ${j.round} of ${j.rounds}. ${score(j)}.`;
	if (j.step === "wide") return "Passed so far. Testing more pages.";
	return "Looking at the site.";
};

const REASONS: Record<string, string> = {
	wall: "The site blocks automated visits, so nothing could be tested.",
	unreachable: "The front page did not open.",
	blank: "Signed out, the front page shows nothing to style.",
	private: "Only public sites can be added.",
	agent: "The style writer did not run. Check that Claude Code is signed in.",
	timeout: "It took too long.",
	broke: "The test run broke off.",
};
/** why it was not added: what happened, and that the site is untouched */
export const failLine = (j: Job): string => {
	if (j.reason === "elsewhere") return `The front page leads to ${j.to}. Add it from there.`;
	const why = REASONS[j.reason ?? ""] ?? (j.total ? `Only ${score(j)}.`.replace("pass.", "passed.") : REASONS.broke);
	return `${why} The site stays as it was.`;
};

export const ago = (started: number | undefined, now: number): string => {
	const min = Math.max(0, Math.floor((now / 1000 - (started ?? now / 1000)) / 60));
	return min < 1 ? "Just started" : `Started ${min} min ago`;
};
