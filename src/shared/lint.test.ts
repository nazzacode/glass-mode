import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { checkedStyle } from "./lint.ts";

const cases = JSON.parse(readFileSync(new URL("../../tools/glasslab/fixtures/lint.json", import.meta.url), "utf8"));

test("styles that only map onto the glass tokens pass", () => {
	for (const css of cases.ok) assert.ok(checkedStyle(css), css);
});

test("anything that loads or leaks is refused, also behind escapes and comments", () => {
	for (const css of cases.bad) assert.equal(checkedStyle(css), null, css);
});

test("shared imports become the packaged files", () => {
	assert.deepEqual(checkedStyle(cases.ok[0]), { shared: ["styles/shared/glass.css"], code: ".x { color: var(--g-fg) !important; }" });
});
