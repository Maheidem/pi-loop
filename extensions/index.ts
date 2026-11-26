/**
 * loop — generic /loop for pi.
 *
 * Recurring scheduled prompts, modeled on Claude Code's /loop (CronCreate).
 * The extension knows nothing about what the prompt says: whatever you give
 * it fires verbatim every interval. Role/specialization (skills that use
 * /loop) are consumers of the loop, not part of it.
 *
 * One mechanism: an in-session timer that fires each tick as a single
 * `pi.sendMessage` call with `deliverAs: "steer", triggerTurn: true` — steer
 * injects-when-busy and wakes-when-idle in one call, so there is no idle
 * check to race. Dies with the session, same lifetime as a CC in-session
 * cron. (An earlier external runner was removed; state entries carrying a
 * `runnerPid` are still read, the field is ignored.)
 *
 * State persists as a `loop` custom entry in the session, so /resume
 * re-arms the timer. (Legacy entry types from earlier versions are still
 * read for compatibility.)
 */

import type { ExtensionAPI, ExtensionCommandContext, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { Text } from "@earendil-works/pi-tui";
import { Type } from "typebox";
import {
	CUSTOM_TYPE,
	DEFAULT_INTERVAL_MS,
	formatInterval,
	loopTickMessage,
	parseInterval,
	readLoopState,
	type LoopState,
} from "./state.ts";
import { buildLoopPanelSnapshot, formatCountdown } from "./ui/loop-panel.ts";
import { SettingsPanel, type PanelResult } from "@maheidem/pi-panel-kit";
import { COMMAND_NAME } from "./metadata.ts";
import { loopVersion } from "./version.ts";

const TAG = "[loop]";
const TICK_CUSTOM_TYPE = "loop-tick";

interface Runtime {
	timer: NodeJS.Timeout | null;
	nextFireAt: number;
	state: LoopState | null;
}

function say(ctx: ExtensionContext, msg: string, level: "info" | "warning" | "error" = "info"): void {
	if (ctx.hasUI) ctx.ui.notify(msg, level);
	else console.log(msg);
}

export default function (pi: ExtensionAPI) {
	const rt: Runtime = { timer: null, nextFireAt: 0, state: null };

	/** Parse `/loop` args. Returns { intervalMs, prompt } or an error string. */
	function parseArgs(args: string): { intervalMs: number; prompt: string } | string {
		const tokens = args.trim().split(/\s+/).filter(Boolean);
		if (tokens.length === 0) {
			return "usage: /loop <interval> <prompt...>   (e.g. /loop 5m check the build)";
		}
		let intervalMs = NaN;
		let rest = tokens;
		const first = tokens[0];
		if (/^\d/.test(first)) {
			intervalMs = parseInterval(first);
			if (Number.isNaN(intervalMs)) {
				return `invalid interval "${first}" — use e.g. 30s, 5m, 2h, 1d`;
			}
			rest = tokens.slice(1);
		} else {
			// Trailing-clause form: "check the build every 5m"
			const m = /(?:^|\s)every\s+(\d+(?:\.\d+)?[smhd])(?=\s|$)/i.exec(args);
			if (m) intervalMs = parseInterval(m[1]);
		}
		if (Number.isNaN(intervalMs)) intervalMs = DEFAULT_INTERVAL_MS;
		const prompt = rest.join(" ").trim();
		if (!prompt) {
			return "no prompt given — /loop <interval> <prompt...>";
		}
		return { intervalMs, prompt };
	}

	function loopStatusText(): string {
		if (!rt.state) return `${TAG} no active loop. Start one from /loop or use /loop 5m <prompt>.`;
		const state = rt.state;
		return [
			`${TAG} active`,
			`version: v${loopVersion()}`,
			`interval: ${formatInterval(state.intervalMs)}`,
			`next tick: ${formatCountdown(rt.nextFireAt - Date.now())}`,
			`ticks sent: ${state.tickCount}`,
			`delivery: in-session steer`,
			`prompt: ${state.prompt}`,
		].join("\n");
	}

	function panelView() {
		const state = rt.state;
		return {
			active: Boolean(state),
			interval: state ? formatInterval(state.intervalMs) : formatInterval(DEFAULT_INTERVAL_MS),
			nextIn: state ? formatCountdown(rt.nextFireAt - Date.now()) : "—",
			tickCount: state?.tickCount ?? 0,
			delivery: state ? "in-session steer" : "—",
			prompt: state?.prompt ?? "",
		};
	}

	function fireTick(ctx: ExtensionContext) {
		if (!rt.state) return;
		const s = rt.state;
		s.tickCount += 1;
		s.lastTickAt = Date.now();
		// ADVANCE the schedule on every fire. Without this, `due` in
		// scheduleNext() goes negative after the first interval and the timer
		// collapses into a 1-second re-fire storm.
		rt.nextFireAt = Date.now() + s.intervalMs;
		pi.appendEntry(CUSTOM_TYPE, { ...s });
		say(ctx, `${TAG} tick #${s.tickCount} — sent (steer)`, "info");
		// The prompt fires verbatim. The one-line meta prefix
		// (loopTickMessage) only carries provenance — that this is a
		// scheduled tick, not something the user typed — so the model
		// doesn't misread the repetition as a fresh intent. What the tick does
		// is entirely the prompt's own business.
		const content = loopTickMessage(s.prompt, s.tickCount);
		// ONE delivery call: steer injects when busy and triggers a turn when
		// idle, so there is no isIdle() check to race against a submission.
		pi.sendMessage(
			{
				customType: TICK_CUSTOM_TYPE,
				content,
				display: true,
				details: { tickCount: s.tickCount, intervalMs: s.intervalMs, scheduledAt: Date.now() },
			},
			{ deliverAs: "steer", triggerTurn: true },
		);
		scheduleNext(ctx);
	}

	function scheduleNext(ctx: ExtensionContext) {
		if (rt.timer) clearTimeout(rt.timer);
		rt.timer = null;
		if (!rt.state) return;
		const due = rt.nextFireAt - Date.now();
		rt.timer = setTimeout(() => fireTick(ctx), Math.max(1000, due));
		rt.timer.unref?.();
	}

	function stopLoop(ctx: ExtensionContext, reason: string, announce = true) {
		if (rt.timer) clearTimeout(rt.timer);
		rt.timer = null;
		const s = rt.state;
		if (s) {
			pi.appendEntry(CUSTOM_TYPE, { ...s, stopped: true });
		}
		rt.state = null;
		if (announce) say(ctx, `${TAG} loop stopped (${reason})`, "info");
	}

	function armLoop(ctx: ExtensionContext, intervalMs: number, prompt: string) {
		const state: LoopState = {
			intervalMs,
			prompt,
			createdAt: Date.now(),
			lastTickAt: 0,
			tickCount: 0,
		};
		rt.state = state;
		rt.nextFireAt = Date.now() + intervalMs;
		pi.appendEntry(CUSTOM_TYPE, { ...state });
		scheduleNext(ctx);

		say(
			ctx,
			`${TAG} armed: every ${formatInterval(intervalMs)} — "${prompt.slice(0, 80)}${prompt.length > 80 ? "…" : ""}"`,
			"info",
		);
		say(ctx, `${TAG} in-session steer active. Stop with /loop stop.`, "info");
	}

	function restoreFromSession(ctx: ExtensionContext) {
		const entries = ctx.sessionManager.getEntries();
		const s = readLoopState(entries);
		if (!s) return;
		rt.state = s;
		rt.nextFireAt = Date.now() + s.intervalMs; // re-arm: next tick one interval from now
		say(ctx, `${TAG} restored (every ${formatInterval(s.intervalMs)}, tick #${s.tickCount}) — re-arming`, "info");
		scheduleNext(ctx);
	}

	async function editSchedule(ctx: ExtensionCommandContext, editing: boolean): Promise<boolean> {
		const existing = editing ? rt.state : null;
		let intervalMs: number | undefined;
		let proposed = existing ? formatInterval(existing.intervalMs) : formatInterval(DEFAULT_INTERVAL_MS);
		while (intervalMs === undefined) {
			const raw = await ctx.ui.input("Loop interval", proposed);
			if (raw === undefined) return false;
			const parsed = parseInterval(raw.trim());
			if (Number.isNaN(parsed)) {
				say(ctx, `${TAG} Interval must look like 30s, 10m, 2h, or 1d.`, "error");
				proposed = raw;
				continue;
			}
			intervalMs = parsed;
		}

		const editedPrompt = await ctx.ui.editor("Recurring prompt", existing?.prompt ?? "");
		if (editedPrompt === undefined) return false;
		const prompt = editedPrompt.trim();
		if (!prompt) {
			say(ctx, `${TAG} Recurring prompt cannot be empty.`, "error");
			return false;
		}

		if (editing && rt.state) stopLoop(ctx, "schedule replaced", false);
		armLoop(ctx, intervalMs, prompt);
		return true;
	}

	async function openLoopPanel(ctx: ExtensionCommandContext): Promise<void> {
		if (ctx.mode !== "tui") {
			say(ctx, loopStatusText());
			return;
		}

		let initialKey = rt.state ? "edit" : "start";
		for (;;) {
			let refreshTimer: ReturnType<typeof setInterval> | undefined;
			let result: PanelResult | undefined;
			try {
				result = await ctx.ui.custom<PanelResult>(
					(tui, theme, keybindings, done) => {
						const panel = new SettingsPanel({
							theme,
							keybindings,
							initialKey,
							snapshot: () => buildLoopPanelSnapshot(panelView()),
							apply: () => "This row is read-only",
							activate: (key) => ["start", "edit", "stop"].includes(key)
								? { kind: "close", action: key }
								: { kind: "error", message: `Unknown loop action: ${key}` },
							requestRender: () => tui.requestRender(),
							done,
						});
						refreshTimer = setInterval(() => {
							panel.refresh();
							tui.requestRender();
						}, 1_000);
						return panel;
					},
					{
						// MOUNT MODEL (UX-STANDARD §4): control panels mount INLINE —
						// no overlay options (pi-delegate dashboard pattern).
						onCancel: () => ({ /* esc closes */ }),
					} as unknown as Record<string, never>,
				);
			} finally {
				if (refreshTimer) clearInterval(refreshTimer);
			}

			if (!result?.action) return;
			if (result.action === "start" || result.action === "edit") {
				await editSchedule(ctx, result.action === "edit");
				initialKey = rt.state ? "edit" : "start";
				continue;
			}
			if (result.action === "stop") {
				const confirmed = await ctx.ui.confirm("Stop recurring loop?", "No further scheduled ticks will be delivered.");
				if (confirmed && rt.state) stopLoop(ctx, "stopped from control panel");
				initialKey = rt.state ? "edit" : "start";
			}
		}
	}

	// LR2: ticks render as collapsible cards — collapsed shows the tick
	// number + the prompt's first line (after the provenance header),
	// expanded shows the full content byte-for-byte.
	pi.registerMessageRenderer(TICK_CUSTOM_TYPE, (message, options) => {
		const d = (message.details ?? {}) as { tickCount?: number };
		const raw = message.content;
		const text =
			typeof raw === "string" ? raw
			: Array.isArray(raw) ? raw.map((b) => (b as { text?: string })?.text ?? "").join("\n")
			: "";
		const firstLine = text.split("\n").slice(1).find((l) => l.trim().length > 0) ?? "";
		const header = `↻ loop tick #${d.tickCount ?? "?"}${firstLine ? ` · ${firstLine}` : ""}`;
		return new Text(options.expanded ? `${header}\n${text}` : header, options.outputPad, 0);
	});

	pi.on("session_start", async (_event, ctx) => {
		restoreFromSession(ctx);
	});

	pi.on("agent_settled", async (_event, ctx) => {
		// Catch-up: if a tick's fire time passed while we were busy, fire now
		// (no backlog — at most one catch-up tick). Same single steer call;
		// no isIdle gate — steer handles busy and idle alike.
		if (rt.state && rt.nextFireAt <= Date.now()) {
			fireTick(ctx);
		}
	});

	pi.on("session_shutdown", async () => {
		if (rt.timer) clearTimeout(rt.timer);
		rt.timer = null;
	});

	pi.registerCommand(COMMAND_NAME, {
			description:
				"Open recurring-loop controls or schedule with /loop <interval> <prompt...>. Verbs: status (scriptable status), edit (TUI-only interval/prompt editor), stop.",
		getArgumentCompletions: (prefix) => {
			const values = ["status", "edit", "stop", "30s ", "5m ", "10m ", "1h "];
			const matches = values.filter((value) => value.startsWith(prefix));
			return matches.length ? matches.map((value) => ({ value, label: value })) : null;
		},
		handler: async (args, ctx) => {
			const a = (args ?? "").trim();
			if (!a) {
				await openLoopPanel(ctx);
				return;
			}
			if (a === "status") {
				say(ctx, loopStatusText());
				return;
			}
			if (a === "stop") {
				stopLoop(ctx, "user requested");
				return;
			}
			if (a === "edit") {
				if (ctx.mode !== "tui") {
					say(ctx, `${TAG} /loop edit opens the TUI interval/prompt editor and is panel/TUI-only — in print mode re-arm instead: /loop stop then /loop <interval> <prompt...>. /loop status shows the current schedule.`);
					return;
				}
				await editSchedule(ctx, true);
				return;
			}
			const parsed = parseArgs(a);
			if (typeof parsed === "string") {
				say(ctx, `${TAG} ${parsed}`, "error");
				return;
			}
			if (rt.state) {
				say(ctx, `${TAG} a loop is already active — stop it first with /loop stop`, "warning");
				return;
			}
			armLoop(ctx, parsed.intervalMs, parsed.prompt);
		},
	});

	// The model cannot type slash commands — this tool is how the LLM arms
	// or stops a loop (e.g. the shepherd skill). Same code path as /loop.
	pi.registerTool({
		name: "loop",
		label: "Loop",
		description:
			"Arm or stop a recurring /loop in this session: re-runs a prompt verbatim on a fixed interval via an in-session steer delivery (one call — wakes an idle agent, injects into a busy one). Use it to start unattended periodic work (e.g. the shepherd skill) or to stop it. action: start (needs interval + prompt), status, stop.",
		parameters: Type.Object({
			action: Type.Union([
				Type.Literal("start"),
				Type.Literal("status"),
				Type.Literal("stop"),
			]),
			interval: Type.Optional(Type.String({ description: "e.g. 30s, 5m, 2h, 1d. Default 10m, min 15s." })),
			prompt: Type.Optional(Type.String({ description: "The prompt to fire each tick, verbatim. Required for action=start." })),
		}),
		promptGuidelines: [
			"Use this tool for unattended recurring work at a fixed cadence — the prompt re-fires every interval without anyone typing it.",
			"The prompt fires verbatim on each tick, prefixed with a one-line provenance header ([loop tick #N · scheduled by /loop, not typed by the user]).",
			"The interval is fixed at arm time; to change it, stop (action: stop) and re-arm with the new interval.",
			"Stop the loop once the goal is reached — leftover loops keep firing until stopped or the session ends.",
		],
		async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
			if (params.action === "start") {
				const parsed = parseArgs(`${params.interval ?? ""} ${params.prompt ?? ""}`.trim());
				if (typeof parsed === "string") {
					return { content: [{ type: "text" as const, text: `Cannot start loop: ${parsed}` }], details: {} };
				}
				if (rt.state) {
					return { content: [{ type: "text" as const, text: "A loop is already active. Stop it first (action: stop)." }], details: {} };
				}
				armLoop(ctx, parsed.intervalMs, parsed.prompt);
				return {
					content: [{
						type: "text" as const,
						text: `Loop armed: every ${formatInterval(parsed.intervalMs)}, prompt "${parsed.prompt}". It re-fires in this session via steer delivery. Stop with action "stop".`,
					}],
					details: {},
				};
			}
			if (params.action === "stop") {
				if (!rt.state) {
					return { content: [{ type: "text" as const, text: "No active loop." }], details: {} };
				}
				stopLoop(ctx, "stopped via loop tool");
				return { content: [{ type: "text" as const, text: "Loop stopped." }], details: {} };
			}
			return { content: [{ type: "text" as const, text: loopStatusText() }], details: {} };
		},
	});
}
