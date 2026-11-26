import test from "node:test";
import assert from "node:assert/strict";
import {
	formatInterval,
	loopTickMessage,
	parseInterval,
	readLoopState,
	CUSTOM_TYPE,
} from "../extensions/state.ts";

test("parseInterval: unit suffixes", () => {
	assert.equal(parseInterval("30s"), 30_000);
	assert.equal(parseInterval("5m"), 300_000);
	assert.equal(parseInterval("2h"), 7_200_000);
	assert.equal(parseInterval("1d"), 86_400_000);
});

test("parseInterval: defaults and invalid", () => {
	assert.equal(parseInterval(undefined), 600_000);
	assert.equal(parseInterval(""), 600_000);
	assert.equal(parseInterval("whenever"), NaN);
	assert.equal(parseInterval("5x"), NaN);
});

test("parseInterval: minimum clamp", () => {
	assert.equal(parseInterval("5s"), 15_000); // clamped to MIN_INTERVAL_MS
});

test("formatInterval", () => {
	assert.equal(formatInterval(300_000), "5m");
	assert.equal(formatInterval(7_200_000), "2h");
	assert.equal(formatInterval(86_400_000), "1d");
	assert.equal(formatInterval(90_000), "90s");
});

test("loopTickMessage: one provenance line + prompt verbatim", () => {
	const msg = loopTickMessage("tell me the time", 7);
	const lines = msg.split("\n");
	assert.equal(lines.length, 2);
	assert.equal(lines[0], "[loop tick #7 · scheduled by /loop, not typed by the user]");
	assert.equal(lines[1], "tell me the time");
	// multi-line prompts stay verbatim after the meta line
	assert.equal(loopTickMessage("a\nb", 1), "[loop tick #1 · scheduled by /loop, not typed by the user]\na\nb");
});

test("readLoopState: no entries → null", () => {
	assert.equal(readLoopState([]), null);
});

test("readLoopState: active loop", () => {
	const entries = [
		{ type: "message" },
		{ type: "custom", customType: CUSTOM_TYPE, data: { intervalMs: 300_000, prompt: "p", createdAt: 1, lastTickAt: 0, tickCount: 2, runnerPid: 42 } },
	];
	const s = readLoopState(entries);
	assert.ok(s);
	assert.equal(s!.tickCount, 2);
	assert.equal(s!.runnerPid, 42);
});

test("readLoopState: stopped entry closes the loop", () => {
	const entries = [
		{ type: "custom", customType: CUSTOM_TYPE, data: { intervalMs: 300_000, prompt: "p", createdAt: 1, lastTickAt: 0, tickCount: 2, runnerPid: 42 } },
		{ type: "custom", customType: CUSTOM_TYPE, data: { intervalMs: 300_000, prompt: "p", createdAt: 1, lastTickAt: 5, tickCount: 3, runnerPid: 42, stopped: true } },
	];
	assert.equal(readLoopState(entries), null);
});

test("readLoopState: re-arm after stop wins", () => {
	const entries = [
		{ type: "custom", customType: CUSTOM_TYPE, data: { intervalMs: 300_000, prompt: "old", createdAt: 1, lastTickAt: 0, tickCount: 1, runnerPid: 1 } },
		{ type: "custom", customType: CUSTOM_TYPE, data: { intervalMs: 300_000, prompt: "old", createdAt: 1, lastTickAt: 2, tickCount: 2, runnerPid: 1, stopped: true } },
		{ type: "custom", customType: CUSTOM_TYPE, data: { intervalMs: 60_000, prompt: "new", createdAt: 9, lastTickAt: 0, tickCount: 0, runnerPid: 2 } },
	];
	const s = readLoopState(entries);
	assert.ok(s);
	assert.equal(s!.prompt, "new");
});

test("readLoopState: ignores other custom types", () => {
	const entries = [
		{ type: "custom", customType: "other", data: { intervalMs: 1, prompt: "x" } },
	];
	assert.equal(readLoopState(entries), null);
});

test("readLoopState: v0.7 entries omit runnerPid entirely", () => {
	const entries = [
		{ type: "custom", customType: CUSTOM_TYPE, data: { intervalMs: 300_000, prompt: "p", createdAt: 1, lastTickAt: 0, tickCount: 0 } },
	];
	const s = readLoopState(entries);
	assert.ok(s);
	assert.equal(s!.prompt, "p");
	assert.equal(s!.runnerPid, undefined);
});

test("readLoopState: legacy entry type still restores", () => {
	const entries = [
		{ type: "custom", customType: "shepherd-loop", data: { intervalMs: 60_000, prompt: "old", createdAt: 1, lastTickAt: 0, tickCount: 3, runnerPid: 9 } },
	];
	const s = readLoopState(entries);
	assert.ok(s);
	assert.equal(s!.prompt, "old");
	assert.equal(s!.tickCount, 3);
});
