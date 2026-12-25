import assert from "node:assert/strict";
import { test } from "node:test";
import { type Job, ago, failLine, jobLine, originOf, userHost, withUserSites } from "./AddSite.ts";
import { siteFor } from "./Registry.ts";

test("the helper is told an origin, never a path or query", () => {
	assert.equal(originOf("https://www.example.org/a/private/page?token=1#x"), "https://www.example.org");
	assert.equal(originOf("https://name:pass@example.org/"), "https://example.org");
});

test("only public https sites can be added", () => {
	for (const url of ["http://example.org/", "https://localhost/", "https://192.168.1.4/", "https://[::1]/", "https://box.lan/", "https://example.org:8443/", "https://addons.mozilla.org/", "about:blank", undefined]) assert.equal(originOf(url), undefined, String(url));
});

test("added sites come after the bundled ones and match only their own host", () => {
	const bundled = [{ name: "B", matches: ["^https?://b\\.org/"], css: ["./b.css"] }];
	const sites = withUserSites([], bundled, [
		{ host: "a.org", hash: "1" },
		{ host: "b.org", hash: "2" },
	]);
	assert.equal(siteFor(sites, "https://www.a.org/x")?.css?.[0], "user:a.org:1");
	assert.equal(siteFor(sites, "https://b.org/")?.name, "B");
	assert.equal(siteFor(sites, "https://evil.example/?u=https://a.org/"), undefined);
	assert.equal(siteFor(sites, "https://a.org.evil.example/"), undefined);
	assert.equal(userHost("user:a.org:1"), "a.org");
});

test("adding one site keeps the others' entries; a new version of a style is a new entry", () => {
	const one = withUserSites([], [], [{ host: "a.org", hash: "1" }]);
	const two = withUserSites(
		one,
		[],
		[
			{ host: "a.org", hash: "1" },
			{ host: "c.org", hash: "1" },
		],
	);
	assert.equal(two[0], one[0]);
	assert.notEqual(withUserSites(two, [], [{ host: "a.org", hash: "2" }])[0], one[0]);
});

test("progress and failure say what is known, nothing more", () => {
	const running: Job = { host: "a.org", state: "running", step: "fix", round: 2, rounds: 3, ok: 31, total: 40 };
	assert.equal(jobLine(running, []), "Fixing what failed, round 2 of 3. 31 of 40 checks pass.");
	assert.equal(jobLine({ host: "b.org", state: "queued" }, [running]), "Waiting for a.org to finish.");
	assert.equal(failLine({ host: "a.org", state: "failed", ok: 31, total: 40, reason: "checks" }), "Only 31 of 40 checks passed. The site stays as it was.");
	assert.equal(failLine({ host: "a.org", state: "failed", reason: "elsewhere", to: "b.org" }), "The front page leads to b.org. Add it from there.");
	assert.match(failLine({ host: "a.org", state: "failed", reason: "wall" }), /blocks automated visits.*stays as it was/);
	assert.equal(ago(1000, 1_000_000 + 6 * 60_000), "Started 6 min ago");
});
