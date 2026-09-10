/**
 * loop — state helpers.
 *
 * Pure, pi-free logic: interval parsing, the tick provenance line, and
 * reading the loop state out of session entries. Kept dependency-free so it
 * can be unit-tested with `node --test` without loading the extension
 * runtime.
 */

export const CUSTOM_TYPE = "loop";
/** Earlier versions used a different entry type; still read for compat. */
export const LEGACY_CUSTOM_TYPES = ["shepherd-loop"];
const KNOWN_TYPES: string[] = [CUSTOM_TYPE, ...LEGACY_CUSTOM_TYPES];

export const DEFAULT_INTERVAL_MS = 10 * 60 * 1000;
export const MIN_INTERVAL_MS = 15 * 1000;

/** Parse an interval token like `30s`, `5m`, `2h`, `1d` into milliseconds. */
export function parseInterval(token: string | undefined, fallback = DEFAULT_INTERVAL_MS): number {
	if (!token) return fallback;
	const m = /^\s*(\d+(?:\.\d+)?)\s*([smhd])\s*$/i.exec(token);
	if (!m) return NaN;
	const n = parseFloat(m[1]);
	const unit = m[2].toLowerCase();
	const mult = { s: 1000, m: 60_000, h: 3_600_000, d: 86_400_000 }[unit]!;
	return Math.max(MIN_INTERVAL_MS, Math.round(n * mult));
}

/** Human-readable form of a millisecond interval (for confirmations). */
export function formatInterval(ms: number): string {
	if (ms % 86_400_000 === 0) return `${ms / 86_400_000}d`;
	if (ms % 3_600_000 === 0) return `${ms / 3_600_000}h`;
	if (ms % 60_000 === 0) return `${ms / 60_000}m`;
	return `${Math.round(ms / 1000)}s`;
}

/**
 * Build the message injected on each tick: a single provenance meta line +
 * the prompt verbatim. This is meta, NOT role framing: it tells the model
 * the message is a scheduled /loop tick (and which one) so it doesn't
 * misread the repetition as a fresh user intent. What the tick should DO is
 * entirely up to the prompt.
 */
export function loopTickMessage(prompt: string, tickNumber: number): string {
	return `[loop tick #${tickNumber} · scheduled by /loop, not typed by the user]\n${prompt}`;
}

export interface LoopState {
	/** interval in ms */
	intervalMs: number;
	/** the user's prompt, verbatim */
	prompt: string;
	/** when this loop was armed (epoch ms) */
	createdAt: number;
	/** last tick fired (epoch ms), 0 if none yet */
	lastTickAt: number;
	/** number of ticks fired so far */
	tickCount: number;
	/** legacy field from the removed external runner (≤0.6). Read-compat only: ignored on restore, never written. */
	runnerPid?: number;
}

export const isLoopState = (v: unknown): v is LoopState => {
	if (!v || typeof v !== "object") return false;
	const o = v as Record<string, unknown>;
	return (
		typeof o.intervalMs === "number" &&
		typeof o.prompt === "string" &&
		typeof o.createdAt === "number"
	);
};

/**
 * Extract the most recent active loop state from session entries.
 * Entries are append-ordered; an entry with `data.stopped === true` (or
 * missing data) closes the loop. Accepts the current entry type plus the
 * legacy one (read-only compat, see LEGACY_CUSTOM_TYPES).
 */
export function readLoopState(entries: Array<{ type?: string; customType?: string; data?: unknown }>): LoopState | null {
	let active: LoopState | null = null;
	for (const e of entries) {
		if (e.type !== "custom" || !KNOWN_TYPES.includes(e.customType ?? "")) continue;
		const d = e.data as (LoopState & { stopped?: boolean }) | undefined;
		if (!d || d.stopped) {
			active = null;
		} else if (isLoopState(d)) {
			active = d;
		}
	}
	return active;
}
