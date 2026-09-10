# loop — cron-parity rebuild spec v2 (2026-09-10)

Status: APPROVED — design decisions via user Qu0026A 2026-09-10 (delete runner; rendered card; steer-only delivery). Shipped as 0.7.0.
discipline applied to a fire-and-forget cron; de-scoped after user review — keep
the steer fix + runner deletion + one cosmetic, bin the guards/detection/config).
Baseline: loop @ current main (index.ts 432L, runner.mjs 179L, state.ts, e2e).
Model: Claude Code /loop = a cron that injects the prompt into the session each
interval. Our equivalent is ONE API call — pi's steer delivery does inject-when-
busy and wake-when-idle simultaneously.

## Requirements (normative)

**LR1 — One delivery call.** `fireTick` delivers with exactly:
`pi.sendMessage(message, { deliverAs: "steer", triggerTurn: true })`. The
`isIdle()` branch is DELETED (check-then-act race: submission between check and
send throws "Agent is already processing"). Busy → absorbed at the next model
call; idle → immediate turn. The `agent_settled` catch-up drops its isIdle gate
and uses the same call.

**LR2 — Ticks as rendered cards.** Ticks become `loop-tick` custom messages:
`{ customType: "loop-tick", content: <provenance header, byte-identical to
today's loopTickMessage> + "\n" + prompt verbatim, display: true, details:
{ tickCount, intervalMs, scheduledAt } }`. Registered renderer: collapsed =
`↻ loop tick #N · <first line of prompt>`; expanded = full content. The
provenance header bytes are unchanged (shepherd SKILL.md compatibility).

**LR3 — Runner deleted.** runner.mjs, armRunner, runner kill/SIGTERM plumbing,
and the runnerPid lifecycle are REMOVED. The in-session steer call is the only
delivery path (dies with the session — same lifetime as a CC cron in-session).
State schema stays read-compatible with old entries (runnerPid ignored on
restore; not written on arm). If a real stall case ever appears, a recovery
path gets designed then, with evidence — not preemptively.

**LR4 — Restore + status.** restoreFromSession re-arms the timer (one interval
from now, no runner). Status text and the panel drop runner references; they
show interval, tickCount, next tick, and delivery mode `in-session steer`.

## Non-goals (explicitly binned from v1)

Generation guards, tree pause, serialized tail, wedge detection, on-demand
runner, tickRender config, catch-up-once semantics beyond the existing overdue
path. A mistimed tick is an annoyance, not data corruption.

## Testing

Unit: the delivery call shape (steer + triggerTurn, single call, no isIdle),
renderer card bytes (collapsed/expanded), restore without runner, state
read-compat with runnerPid-bearing entries. E2E (existing harness): idle wake
(custom message lands AND a turn starts), busy steer (no throw, absorbed),
stop disarms cleanly.

## Ship

Loop ships from this repo (loaded by path from settings — no npm publish).
Version → 0.7.0 in its package.json; commit + push; `/reload` picks it up.
