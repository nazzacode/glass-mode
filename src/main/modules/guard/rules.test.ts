// readable-layer rules (node --test)
import assert from "node:assert/strict";
import { test } from "node:test";
import { cutsBlur, judge, lettersLost, toneFor } from "./rules.ts";

const menu = { through: 1, blurred: false, canBlur: true, kind: "popup" as const };
const plain = { backdropFilter: "none", filter: "none", opacity: "1", mixBlendMode: "normal", clipPath: "none", maskImage: "none", willChange: "auto" };

test("a clear menu over content frosts; a bar takes the bar tier", () => {
	assert.equal(judge(menu), "popup");
	assert.equal(judge({ ...menu, kind: "bar" }), "bar");
});
test("thin glass without blur still shows letters; near-solid doesn't", () => {
	assert.equal(judge({ ...menu, through: 0.2 }), "popup");
	assert.equal(judge({ ...menu, through: 0.08 }), null);
});
test("real blur may be thinner, not clear", () => {
	assert.equal(judge({ ...menu, blurred: true, through: 0.4 }), null);
	assert.equal(judge({ ...menu, blurred: true, through: 0.8 }), "popup");
});
test("where blur can't reach the page the pane goes solid", () => assert.equal(judge({ ...menu, canBlur: false }), "solid"));
test("what cuts a blur off from the page", () => {
	assert.equal(cutsBlur(plain), false);
	for (const s of [{ backdropFilter: "blur(24px)" }, { filter: "drop-shadow(0 0 4px #000)" }, { willChange: "transform, opacity" }, { clipPath: "inset(0)" }])
		assert.equal(cutsBlur({ ...plain, ...s }), true, JSON.stringify(s));
	assert.equal(cutsBlur({ ...plain, willChange: "transform" }), false);
});
test("a running fade cuts now, not once it's done", () => {
	assert.equal(cutsBlur({ ...plain, opacity: "0.4" }), true);
	assert.equal(cutsBlur({ ...plain, opacity: "0.4" }, true), false);
});
test("letters gone on their own pane", () => {
	assert.equal(lettersLost([3, 8, 90]), true);
	assert.equal(lettersLost([3, 80, 90]), false);
	assert.equal(lettersLost([3]), false);
});
test("tone follows the text", () => {
	const dark = [20, 20, 22] as [number, number, number], white = [250, 250, 250] as [number, number, number];
	assert.equal(toneFor([dark, dark], "dark"), "light");
	assert.equal(toneFor([white, white, dark], "dark"), null);
	assert.equal(toneFor([white, white, white], "light"), "dark");
	assert.equal(toneFor([], "dark"), null);
});
