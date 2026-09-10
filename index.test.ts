import assert from "node:assert/strict";
import test from "node:test";
import type { KeybindingsManager, Theme } from "@earendil-works/pi-coding-agent";
import loopExtension from "./index.ts";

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

interface Command {
  description: string;
  getArgumentCompletions(prefix: string): Array<{ value: string; label: string }> | null;
  handler(args: string, ctx: any): Promise<void>;
}

interface SentMessage {
	message: { customType: string; content: unknown; display: boolean; details: unknown };
	options: Record<string, unknown> | undefined;
}

function registeredExtension() {
	const commands = new Map<string, Command>();
	const events = new Map<string, Function>();
	const sent: SentMessage[] = [];
	const renderers = new Map<string, Function>();
	let toolRegistered = false;
	loopExtension({
		registerCommand: (name: string, command: Command) => commands.set(name, command),
		registerTool: () => { toolRegistered = true; },
		registerMessageRenderer: (type: string, renderer: Function) => renderers.set(type, renderer),
		on: (name: string, handler: Function) => events.set(name, handler),
		appendEntry() {},
		sendMessage: (message: SentMessage["message"], options?: Record<string, unknown>) => {
			sent.push({ message, options });
		},
	} as any);
	assert.equal(toolRegistered, true, "loop tool must register so the LLM can arm it");
	return { commands, events, sent, renderers };
}

function registeredLoopCommand() {
	const commands = new Map<string, Command>();
	const events = new Map<string, Function>();
	let toolRegistered = false;
	loopExtension({
		registerCommand: (name: string, command: Command) => commands.set(name, command),
		registerTool: () => { toolRegistered = true; },
		registerMessageRenderer: () => {},
		on: (name: string, handler: Function) => events.set(name, handler),
		appendEntry() {},
		sendMessage() {},
	} as any);
	assert.deepEqual([...commands.keys()], ["loop"]);
	assert.equal(toolRegistered, true, "loop tool must register so the LLM can arm it");
	return commands.get("loop")!;
}

function context(mode: "tui" | "print", interact?: (component: any) => void) {
  let overlayOptions: unknown;
  const notifications: string[] = [];
  return {
    notifications,
    get overlayOptions() { return overlayOptions; },
    value: {
      mode,
      hasUI: mode === "tui",
      isIdle: () => true,
      sessionManager: {
        getEntries: () => [],
        getSessionFile: () => undefined,
      },
      ui: {
        notify: (message: string) => notifications.push(message),
        confirm: async () => false,
        input: async () => undefined,
        editor: async () => undefined,
        custom: async (factory: any, options: unknown) => {
          overlayOptions = options;
          let result: unknown;
          const component = factory(
            { requestRender() {} },
            theme,
            keybindings,
            (value: unknown) => { result = value; },
          );
          component.focused = true;
          interact?.(component);
          return result;
        },
      },
    },
  };
}

test("LR1: fireTick delivers with exactly one steer + triggerTurn sendMessage call", async (t) => {
	t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
	const { commands, sent } = registeredExtension();
	await commands.get("loop")!.handler("15s do the thing", context("tui").value);
	assert.equal(sent.length, 0, "arming must not deliver anything");
	t.mock.timers.tick(15_000);
	assert.equal(sent.length, 1, "a tick is exactly ONE delivery call");
	const { message, options } = sent[0]!;
	assert.equal(message.customType, "loop-tick");
	assert.equal(message.display, true);
	assert.equal(
		message.content,
		"[loop tick #1 · scheduled by /loop, not typed by the user]\ndo the thing",
		"content is the provenance header + prompt, byte-identical to loopTickMessage",
	);
	assert.deepEqual(message.details, { tickCount: 1, intervalMs: 15_000, scheduledAt: Date.now() });
	assert.deepEqual(options, { deliverAs: "steer", triggerTurn: true });
});

test("LR2: renderer card — collapsed one line, expanded full content", async () => {
	const { commands, renderers } = registeredExtension();
	assert.ok(renderers.has("loop-tick"), "loop-tick renderer must register");
	const render = renderers.get("loop-tick")!;
	await commands.get("loop")!.handler("15s check the build", context("tui").value);
	const message = {
		customType: "loop-tick",
		content: "[loop tick #3 · scheduled by /loop, not typed by the user]\ncheck the build",
		display: true,
		details: { tickCount: 3, intervalMs: 15_000, scheduledAt: 0 },
	};
	const collapsed = render(message, { expanded: false, outputPad: 0 }, theme);
	assert.equal(collapsed.text ?? collapsed.toString?.(), "↻ loop tick #3 · check the build");
	const expanded = render(message, { expanded: true, outputPad: 0 }, theme);
	assert.equal(
		expanded.text ?? expanded.toString?.(),
		"↻ loop tick #3 · check the build\n[loop tick #3 · scheduled by /loop, not typed by the user]\ncheck the build",
	);
});

test("LR4: restore re-arms the timer only — no runner, no extra state writes", async (t) => {
	t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
	let appended: Array<Record<string, unknown>> = [];
	const events = new Map<string, Function>();
	let sentCount = 0;
	loopExtension({
		registerCommand: () => {},
		registerTool: () => {},
		registerMessageRenderer: () => {},
		on: (name: string, handler: Function) => events.set(name, handler),
		appendEntry: (_t: string, data: Record<string, unknown>) => { appended.push(data); },
		sendMessage: () => { sentCount += 1; },
	} as any);
	// Old-style entry carrying a runnerPid: must restore fine, field ignored.
	const ctx = {
		hasUI: false,
		ui: { notify: () => {} },
		sessionManager: {
			getEntries: () => [
				{ type: "custom", customType: "loop", data: { intervalMs: 15_000, prompt: "p", createdAt: 1, lastTickAt: 0, tickCount: 2, runnerPid: 42 } },
			],
			getSessionFile: () => undefined,
		},
	};
	await events.get("session_start")!(undefined, ctx);
	assert.equal(appended.length, 0, "restore writes no new state entries");
	t.mock.timers.tick(15_000);
	assert.equal(sentCount, 1, "restored timer fires exactly one steer delivery");
});

test("bare /loop opens the workbench dashboard in TUI mode", async () => {
  const command = registeredLoopCommand();
  const ctx = context("tui", (component) => component.handleInput("q"));
  await command.handler("", ctx.value);
  assert.deepEqual(ctx.overlayOptions, {
    overlay: true,
    overlayOptions: {
      anchor: "center",
      width: 76,
      minWidth: 44,
      maxHeight: "90%",
      margin: 1,
    },
  });
});

test("nested status remains scriptable and autocomplete advertises stable forms", async () => {
  const command = registeredLoopCommand();
  const ctx = context("tui");
  await command.handler("status", ctx.value);
  assert.match(ctx.notifications.join("\n"), /no active loop/);
  const completions = command.getArgumentCompletions("") ?? [];
  assert.ok(["status", "stop", "5m "].every((value) => completions.some((item) => item.value === value)));
});

test("bare /loop reports status rather than opening UI outside TUI mode", async () => {
  const command = registeredLoopCommand();
  const output: string[] = [];
  const original = console.log;
  console.log = (...parts: unknown[]) => { output.push(parts.join(" ")); };
  try {
    await command.handler("", context("print", () => { throw new Error("panel opened in print mode"); }).value);
  } finally {
    console.log = original;
  }
  assert.match(output.join("\n"), /no active loop/);
});
