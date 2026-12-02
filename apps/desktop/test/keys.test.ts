// Terminal encoding of key presses for extension surfaces.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { type KeyPress, terminalKey } from "../src/renderer/model/keys.ts";

function press(key: string, modifiers: Partial<KeyPress> = {}): KeyPress {
	return { key, ctrlKey: false, altKey: false, shiftKey: false, metaKey: false, ...modifiers };
}

describe("terminalKey", () => {
	it("encodes named keys as terminal escape sequences", () => {
		assert.equal(terminalKey(press("Enter")), "\r");
		assert.equal(terminalKey(press("Escape")), "\x1b");
		assert.equal(terminalKey(press("ArrowUp")), "\x1b[A");
		assert.equal(terminalKey(press("Backspace")), "\x7f");
		assert.equal(terminalKey(press("Tab", { shiftKey: true })), "\x1b[Z");
	});

	it("encodes control, alt and plain characters", () => {
		assert.equal(terminalKey(press("c", { ctrlKey: true })), "\x03");
		assert.equal(terminalKey(press("x", { altKey: true })), "\x1bx");
		assert.equal(terminalKey(press("中")), "中");
	});

	it("sends nothing for lone modifiers and command shortcuts", () => {
		assert.equal(terminalKey(press("Shift", { shiftKey: true })), undefined);
		assert.equal(terminalKey(press("c", { metaKey: true })), undefined);
	});
});
