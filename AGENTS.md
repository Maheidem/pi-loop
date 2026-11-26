# AGENTS.md — @maheidem/pi-loop

This repo is the pi extension "loop". Its command is `/loop` (see `extensions/metadata.ts`). Its tool is `loop`.
It follows the pi extension standard of the `pi-extension-builder` skill.

## Rules for a change

- Keep `extensions/index.ts` as wiring only. Put pure behaviour in `extensions/state.ts` and the view model in `extensions/ui/loop-panel.ts`.
- Import UI parts from `@maheidem/pi-panel-kit`. Do not copy kit files into `extensions/ui/` or `extensions/lib/`.
- The extension has no config file. Do not add one. The loop state is a session entry.
- Put all tests in `tests/`. `npm test` runs `tests/run.mjs` and never starts a live pi. The live-pi test is `npm run test:e2e` (`tests/e2e.mjs`).
- Keep `.planning/` out of git.

## Release steps

1. Run `npm run typecheck` and `npm test`.
2. Run `npm version <minor|patch> --no-git-tag-version` and add a `## [x.y.z]` section to `CHANGELOG.md`.
3. Commit, then tag `vX.Y.Z`.
4. The owner pushes and runs `npm publish` with the OTP.
5. The owner runs `pi install npm:@maheidem/pi-loop@<x.y.z>` and checks the version of the store copy (`grep '"version"' ~/.pi/agent/npm/node_modules/@maheidem/pi-loop/package.json`). Then run `/reload`.

## Domain facts

- `/loop` is a generic recurring-prompt loop, in the style of the Claude Code `/loop`. The code knows nothing about the prompt text.
- Each tick is ONE delivery call: `pi.sendMessage({ customType: "loop-tick", ... }, { deliverAs: "steer", triggerTurn: true })`. Steer injects into a busy agent and wakes an idle agent. There is no idle check.
- On `agent_settled`, a tick that was due while the agent was busy fires at once (one catch-up tick, no backlog).
- Ticks render as collapsible `↻ loop tick #N` cards. Each tick has a one-line provenance header: `[loop tick #N · scheduled by /loop, not typed by the user]`. It is meta only, with no role text.
- The external runner was deleted in 0.7.0, because the old timer and runner pair fired two times each interval. Old state entries with a `runnerPid` are still read; the field is ignored.
- State persists as a `loop` custom entry (`pi.appendEntry`). Legacy `shepherd-loop` entries from versions before 0.5 are still read. `session_start` re-arms the timer, so `/resume` restores the loop.
- The `loop` tool (`start | status | stop`) is the only way for the model to arm a loop, because the model cannot type slash commands.
- The `shepherd` skill is a separate consumer of `/loop`. Its source is `skills/shepherd/SKILL.md`. It is installed by copy at `~/.pi/agent/skills/shepherd`; copy it again after an edit. The `pi` manifest has no `skills` key.
- Architecture rule (set by the owner): the loop code has no shepherd logic. The skill is the only shepherd part. Three strings remain in the code: the legacy entry type `shepherd-loop` (`extensions/state.ts`) and two "e.g. the shepherd skill" examples in the tool text and a comment (`extensions/index.ts`).
- `npm run test:e2e` needs a working default model. It leaves a session file in `/tmp/loop-e2e/`.
