/**
 * loop — E2E test (real pi session, in-session steer delivery).
 *
 * The external runner is gone (spec LR3): the only delivery path is the
 * in-session timer's single `pi.sendMessage(..., { deliverAs: "steer",
 * triggerTurn: true })` call. So this test drives a real pi session:
 *
 *  1. seed a session with `pi -p` (SEEDED),
 *  2. append a `loop` custom entry by hand (15s interval) — exactly what
 *     armLoop persists, so session_start/restoreFromSession re-arms it,
 *  3. open the session headless via `pi --mode rpc` (extensions load; the
 *     timer arms on session_start) and watch the session JSONL for:
 *       - a `custom_message` entry with customType "loop-tick" (LR1/LR2),
 *       - a following assistant turn containing E2E-TICK (triggerTurn woke
 *         the idle agent — the steer call both lands and starts a turn).
 *
 * The busy-steer half of the spec (no throw while streaming) is covered by
 * the unit test on the delivery-call shape; arranging a deterministic busy
 * window across a live model is flaky by construction.
 *
 * Run: npm run test:e2e   (takes ~40-60s; needs a working default model)
 * `npm test` does not run this file. It starts a live pi and a model.
 *
 * The pi binary is PI_BIN when set, else ~/.local/bin/pi when it exists,
 * else `pi` from PATH. Each pi call has a time limit. On a timeout the
 * script kills the pi child and exits with a FAIL.
 */

import { spawn, execFileSync } from "node:child_process";
import { readFileSync, writeFileSync, existsSync, rmSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { homedir } from "node:os";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";

const LOCAL_PI = join(homedir(), ".local", "bin", "pi");
const PI = process.env.PI_BIN || (existsSync(LOCAL_PI) ? LOCAL_PI : "pi");
const SEED_TIMEOUT_MS = 180_000;
const TOTAL_TIMEOUT_MS = 240_000;
console.log(`pi binary: ${PI}`);
// Load the repo copy only. `-ne` stops discovery, so the npm-installed loop
// package does not load; `-e` loads this source tree.
const EXT = fileURLToPath(new URL("../extensions/index.ts", import.meta.url));
const EXT_ARGS = ["-ne", "-e", EXT];
console.log(`pi extension args: ${EXT_ARGS.join(" ")}`);

const session = "/tmp/loop-e2e/e2e-session.jsonl";
mkdirSync(dirname(session), { recursive: true });
if (existsSync(session)) rmSync(session);

// 1. seed the session
try {
	execFileSync(PI, [...EXT_ARGS, "-p", "Reply with exactly: SEEDED", "--session", session], {
		stdio: "inherit",
		timeout: SEED_TIMEOUT_MS,
		killSignal: "SIGKILL",
	});
} catch (e) {
	console.log(`FAIL: seed call did not finish (${e instanceof Error ? e.message : String(e)})`);
	process.exit(1);
}

// 2. append a loop arm entry (v0.7 schema — no runnerPid)
{
	const lines = readFileSync(session, "utf8").split("\n").filter(Boolean);
	const leaf = JSON.parse(lines[lines.length - 1]);
	const entry = {
		type: "custom",
		customType: "loop",
		data: {
			intervalMs: 15_000,
			prompt: "Reply with exactly: E2E-TICK",
			createdAt: Date.now(),
			lastTickAt: 0,
			tickCount: 0,
		},
		id: randomUUID().slice(0, 8),
		parentId: leaf.id,
		timestamp: new Date().toISOString(),
	};
	writeFileSync(session, lines.map((l) => l + "\n").join("") + JSON.stringify(entry) + "\n");
}

const readEntries = () =>
	readFileSync(session, "utf8").split("\n").filter(Boolean).map((l) => {
		try { return JSON.parse(l); } catch { return null; }
	}).filter(Boolean);

const tickMessages = () => readEntries().filter((e) => e.type === "custom_message" && e.customType === "loop-tick");
const assistantSaid = () => readEntries().filter((e) => e.type === "message" && e.message?.role === "assistant")
	.map((e) => JSON.stringify(e));

// 3. live session via RPC; the extension arms the timer on session_start
const child = spawn(PI, [...EXT_ARGS, "--mode", "rpc", "--session", session], { stdio: ["pipe", "pipe", "pipe"] });
let buf = "";
child.stdout.on("data", (chunk) => {
	buf += chunk.toString("utf8");
	while (true) {
		const nl = buf.indexOf("\n");
		if (nl === -1) break;
		const line = buf.slice(0, nl).replace(/\r$/, "");
		buf = buf.slice(nl + 1);
		if (!line) continue;
		let ev;
		try { ev = JSON.parse(line); } catch { continue; }
		if (ev.type === "response" && ev.command === "get_state" && ev.success) {
			console.log(`rpc: session open (streaming=${ev.data?.isStreaming})`);
		} else if (ev.type === "response" && ev.command === "get_commands" && ev.success) {
			const loop = ev.data?.commands?.find((c) => c.name === "loop");
			console.log(`rpc: /loop loaded from ${loop?.sourceInfo?.path ?? "(not found)"}`);
		} else if (ev.type === "extension_ui_request") {
			// Headless: auto-cancel any dialog so the session never blocks.
			child.stdin.write(JSON.stringify({ type: "extension_ui_response", id: ev.id, cancelled: true }) + "\n");
		}
	}
});
child.stderr.on("data", (c) => process.stderr.write("[rpc:err] " + c));
child.stdin.write(JSON.stringify({ type: "get_state" }) + "\n");
child.stdin.write(JSON.stringify({ type: "get_commands" }) + "\n");

let finished = false;
function finish(ok, message) {
	if (finished) return;
	finished = true;
	console.log(`${ok ? "PASS" : "FAIL"}: ${message}`);
	try { child.kill("SIGTERM"); } catch { /* gone */ }
	setTimeout(() => {
		try { child.kill("SIGKILL"); } catch { /* gone */ }
		process.exit(ok ? 0 : 1);
	}, 500);
}

// An outer kill (for example `timeout 600`) must not leave the pi child alive.
for (const signal of ["SIGINT", "SIGTERM"]) {
	process.on(signal, () => {
		try { child.kill("SIGKILL"); } catch { /* gone */ }
		process.exit(1);
	});
}

// Hard limit for the whole RPC phase. The poll below can wait forever when a
// tick lands but no reply comes. This timer stops that.
setTimeout(() => {
	clearInterval(iv);
	finish(false, `no tick reply after ${TOTAL_TIMEOUT_MS / 1000}s (ticks=${tickMessages().length}, assistant=${assistantSaid().length})`);
}, TOTAL_TIMEOUT_MS).unref();

// 4. wait for the tick custom message AND the turn it triggered
const t0 = Date.now();
const iv = setInterval(() => {
	try {
	check();
	} catch (e) {
		clearInterval(iv);
		finish(false, `poll error: ${e instanceof Error ? e.message : String(e)}`);
	}
}, 2000);

function check() {
	const ticks = tickMessages();
	if (ticks.length >= 1) {
		const tick = ticks[ticks.length - 1];
		const contentOk = typeof tick.content === "string" && tick.content.startsWith("[loop tick #");
		const detailsOk = tick.details && typeof tick.details.tickCount === "number";
		// The steer call must trigger a turn: wait for an assistant reply
		// that appears AFTER the tick entry.
		const entries = readEntries();
		const tickIdx = entries.findIndex((e) => e.type === "custom_message" && e.customType === "loop-tick");
		const after = entries.slice(tickIdx + 1);
		const woke = after.some((e) => e.type === "message" && e.message?.role === "assistant" && JSON.stringify(e).includes("E2E-TICK"));
		if (woke) {
			clearInterval(iv);
			finish(
				contentOk && detailsOk,
				`tick #${ticks.length} landed as loop-tick custom message (content=${contentOk}, details=${detailsOk}) and triggered a turn with E2E-TICK after ${((Date.now() - t0) / 1000).toFixed(1)}s`,
			);
		}
	} else if (Date.now() - t0 > 120_000) {
		clearInterval(iv);
		finish(false, `no loop-tick message after 120s (ticks=${tickMessages().length}, assistant=${assistantSaid().length})`);
	}
}
