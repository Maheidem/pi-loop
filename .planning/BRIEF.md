# loop — /loop for pi (extension) + shepherd skill (consumer)

Port of the Claude Code `shepherd` plugin (maheidem-plugins v0.2.0) to pi:
a generic `/loop` recurring-prompt mechanism + a `shepherd` skill that pins
the loop to a "watch, act, unblock" role.

## Requirements (from goal)

1. `/loop` command: user supplies interval + prompt; a recurring scheduler
   injects the prompt into the *current* conversation every X.
2. External-process design (user's explicit direction): a detached runner
   process injects prompts into the live session via `pi --mode rpc`
   (`--session <file>`), like Claude Code's CronCreate injects prompts.
3. `shepherd` skill: the shepherd role prompt (verbatim port of the CC
   plugin's wording), usable as `/skill:shepherd <goal>` and as a `/loop`
   prompt.
4. Deliverables: created, developed, documented (README + AGENTS.md note),
   planned (this file), tested (unit tests pass), validated (real pi session
   E2E: loop fires, tick appears in transcript, cancel works).

## Design decisions (evidence-backed)

- **In-process timer alone is NOT enough**: it dies with the pi process, and
  a frozen model that keeps the process alive would never be kicked. The CC
  plugin's whole point is an *external* scheduler (CronCreate) that survives
  the model's whims. So: in-session timer + detached `node runner.mjs` that
  re-injects via RPC. The runner is the "cron job"; it only dies with the
  machine, which matches CC's session-scoped semantics.
- **Runner protocol**: `pi --mode rpc --session <file>` → `get_state`
  (isStreaming?) → if idle: `prompt`; if streaming: `follow_up`. Idempotent
  tick (one prompt per interval). Runner exits on SIGTERM or when the
  session file's leaf stops advancing after N missed ticks (dead session).
- **State**: `pi.appendEntry("shepherd-loop", {...})` — persisted in the
  session JSONL, restored on `/resume` (re-arms runner). Mirrors CC's
  "restored on --resume if unexpired". Also a machine-readable state file
  under `<sessionDir>/.shepherd/` for the runner (pid, next fire time).
- **Commands**: `/loop [interval] [prompt...]`, `/loop status`, `/loop stop`.
  Interval formats: `30s` `5m` `2h` `1d`, default 10m (CC parity).
- **Kick-off guarantee**: on `agent_settled`, if a loop is armed and the
  next fire time has passed, fire immediately (catch-up, no backlog).
- **Safety**: max 1 active loop per session; runner pid tracked; orphaned
  runners cleaned on next arm; 7-day expiry (CC parity) — optional, default
  off for pi (documented).

## File layout

```
custom-extensions/loop/
├── index.ts          # extension: /loop commands, state, timer, runner mgmt
├── runner.mjs        # detached process: RPC re-injection loop (no deps)
├── state.ts          # appendEntry/restore helpers, interval parsing
├── package.json      # pi-package manifest (peer deps only)
├── README.md         # usage + architecture + differences vs CC
└── shepherd.skill/
    └── SKILL.md      # the shepherd skill (installed to ~/.pi/agent/skills)
```

- **Agnostic /loop** (user requirement, v0.2): the extension injects the
  user's prompt **verbatim** every tick — no shepherd framing. Role
  specialization lives in the skill, which builds the full shepherd prompt
  and hands it to /loop (exactly the CC plugin's split: /loop generic,
  shepherd thin wrapper).

## Test plan (executed)

- Unit: interval parsing, state restore from synthetic entries —
  `node --test` (9/9 pass; tick prompt is a verbatim passthrough, nothing
  to test).
- E2E (`e2e.test.mjs`, real pi session, local Qwen3.8-27B): seed with
  `pi -p`, start runner at 12s interval, verify 2 ticks (prompt + model
  response) land in the session file, SIGTERM → clean exit. PASS.
- RPC protocol verified live: `get_state.isStreaming` true during a run,
  false when idle; `prompt` accepted in both states.

## E2E findings (gotchas baked into the code)

1. `child.unref()` on a detached spawn left the runner unkillable by SIGTERM
   (macOS) — removed; the runner is a normal child, killed on pi exit.
2. Liveness must be measured by session-file message count, not leaf id:
   `readLeafId()` at the instant of a successful tick read is racy (the
   injected prompt may not be flushed yet), causing false "dead session".
3. `pi -p --session <file>` creates the file (verified); RPC
   `--session <file>` appends to it (verified).
4. Runner exits on SIGTERM via an explicit handler (`process.exit(0)`);
   plain `stopping = true` was not enough to break the event loop reliably.
5. `pi.sendUserMessage` throws when the agent is mid-run without a
   deliverAs — fireTick wraps it in try/catch and defers to the external
   runner's next tick (which uses follow_up while streaming). Catch-up on
   agent_settled is additionally gated on `ctx.isIdle()`.
6. session_shutdown kills the runner: on /new//resume it would otherwise
   become an orphaned child of the long-lived pi process.
