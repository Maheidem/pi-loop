import assert from "node:assert/strict";
import test from "node:test";
import type { KeybindingsManager, Theme } from "@earendil-works/pi-coding-agent";
import { visibleWidth } from "@earendil-works/pi-tui";
import { buildLoopPanelSnapshot, formatCountdown } from "../extensions/ui/loop-panel.ts";
import { SettingsPanel, type PanelResult } from "../extensions/ui/settings-panel.ts";

const theme = {
  fg: (_color: string, text: string) => text,
  bg: (_color: string, text: string) => text,
  bold: (text: string) => text,
  italic: (text: string) => text,
  strikethrough: (text: string) => text,
} as unknown as Theme;

const keybindings = {
  matches: (data: string, binding: string) => ({
    "tui.select.up": "\x1b[A",
    "tui.select.down": "\x1b[B",
    "tui.select.confirm": "\r",
    "tui.select.cancel": "\x1b",
  } as Record<string, string>)[binding] === data,
  getKeys: () => [],
} as unknown as KeybindingsManager;

test("formats countdowns without noisy zero units", () => {
  assert.equal(formatCountdown(-1), "0s");
  assert.equal(formatCountdown(59_001), "1m");
  assert.equal(formatCountdown(61_000), "1m 1s");
  assert.equal(formatCountdown(3_600_000), "1h");
  assert.equal(formatCountdown(3_660_000), "1h 1m");
});

test("inactive dashboard offers creation without pretending to have a schedule", () => {
  const snapshot = buildLoopPanelSnapshot({
    active: false,
    interval: "10m",
    nextIn: "—",
    tickCount: 0,
    delivery: "—",
    prompt: "",
  });
  assert.match(snapshot.summaryLines?.join("\n") ?? "", /No recurring prompt/);
  assert.ok(snapshot.sections.some((section) => section.rows.some((row) => row.key === "start")));
  assert.ok(!snapshot.sections.some((section) => section.title === "Prompt"));
  assert.deepEqual(snapshot.shortcuts, [{ key: "s", label: "start", action: "start" }]);
});

test("active dashboard exposes schedule, prompt, edit, and destructive stop", () => {
  const snapshot = buildLoopPanelSnapshot({
    active: true,
    interval: "5m",
    nextIn: "2m 3s",
    tickCount: 4,
    delivery: "in-session steer",
    prompt: "Check progress\nand unblock it",
  });
  const text = JSON.stringify(snapshot);
  assert.match(text, /2m 3s/);
  assert.match(text, /Check progress ↵ and unblock it/);
  assert.match(text, /"key":"edit"/);
  assert.match(text, /"key":"stop"/);
  assert.match(text, /"valueStyle":"warning"/);
  assert.deepEqual(snapshot.shortcuts, [
    { key: "e", label: "edit", action: "edit" },
    { key: "x", label: "stop", action: "stop" },
  ]);
});

test("vendored panel renders the operational dashboard width-safely and returns actions", () => {
  let result: PanelResult | undefined;
  const panel = new SettingsPanel({
    theme,
    keybindings,
    initialKey: "edit",
    snapshot: () => buildLoopPanelSnapshot({
      active: true,
      interval: "10m",
      nextIn: "9m 59s",
      tickCount: 1,
      delivery: "in-session steer",
      prompt: "A deliberately long recurring prompt that must be clipped safely on narrow terminals without breaking its border",
    }),
    apply: () => null,
    activate: (key) => ({ kind: "close", action: key }),
    requestRender() {},
    done: (value) => { result = value; },
  });
  panel.focused = true;

  for (const width of [80, 62, 30, 1]) {
    assert.ok(panel.render(width).every((line) => visibleWidth(line) <= Math.max(1, width)));
  }
  const normal = panel.render(80);
  assert.match(normal[0] ?? "", /Recurring Loop ─+╮$/, "title border must continue horizontally");
  assert.match(normal.join("\n"), /enter select/);
  assert.ok(normal.length <= 23, "dashboard should fit the standard height budget");
  panel.handleInput("x");
  assert.deepEqual(result, { action: "stop" });
});
