import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { siteFor } from "./Registry.ts";

const sites = JSON.parse(readFileSync(new URL("../../data/ContentScripts.json", import.meta.url), "utf8")).supportedWebsites;
const name = (url: string) => siteFor(sites, url)?.name;

test("every pattern is anchored to the scheme: a URL inside another URL never picks the style", () => {
	for (const s of sites) for (const m of s.matches) assert.match(m, /^\^https\??:\/\//, `${s.name}: ${m}`);
});

test("sign-in and redirect pages keep their own style, not the one of the page they lead to", () => {
	const targets = ["https://mail.google.com/mail/u/0/", "https://calendar.google.com/calendar/r", "https://www.youtube.com/watch?v=x", "https://claude.ai/new", "https://open.spotify.com/", "https://substack.com/home"];
	for (const t of targets) {
		assert.notEqual(name(`https://accounts.google.com/ServiceLogin?continue=${t}`), name(t));
		assert.equal(name(`https://example.com/out?u=${t}`), undefined);
		assert.equal(name(`https://example.com/#${t}`), undefined);
	}
});

test("addresses people use reach their style", () => {
	const want: Record<string, string> = {
		"https://app.notion.com/p/abc": "Notion", "https://www.notion.so/abc": "Notion", "https://team.notion.site/abc": "Notion",
		"https://substack.com/home": "Substack", "https://nazza.substack.com/publish/home": "Substack", "https://www.youtube.com/watch?v=x": "YouTube",
		"https://mail.google.com/mail/u/0/#inbox": "Gmail", "https://calendar.google.com/calendar/r?authuser=0": "Google Calendar",
		"https://open.spotify.com/artist/x": "Spotify", "https://read.readwise.io/library": "Readwise Reader", "https://claude.ai/new": "Claude",
		"https://www.google.com/search?q=x": "Google",
	};
	for (const [url, site] of Object.entries(want)) assert.equal(name(url), site, url);
});

test("lookalike hosts are not the site", () => {
	for (const u of ["https://notsubstack.com/", "https://mail.google.com.evil.example/", "https://claude.ai.example.com/"]) assert.equal(name(u), undefined, u);
});
