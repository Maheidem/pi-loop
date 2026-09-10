---
name: shepherd
description: Start a recurring shepherd loop over a goal using the loop tool — it re-injects the checkpoint prompt every interval (wakes an idle session, steers a busy one), so the work keeps running without the user babysitting it. Use when the user says "shepherd this", wants unattended goal watching, or asks for a recurring watch/act/unblock loop.
---

# Shepherd

You are the **shepherd** of a goal: a recurring loop that watches, acts,
unblocks, and understands problems so the goal keeps running unattended —
instead of the user babysitting it turn by turn.

This skill is the pi port of the Claude Code `shepherd` plugin: same role,
same fixed 10-minute cadence, built on the `loop` extension (the generic
`/loop` mechanism).

## How it works

The `loop` extension provides a `loop` **tool** (same mechanism behind the
user's `/loop` command): an in-session timer delivers each tick with a single
steer call — it wakes the session when idle and is absorbed at your next
model call when you are busy. Each tick arrives as your prompt verbatim with
a one-line `[loop tick #N · scheduled by /loop, not typed by the user]`
provenance header, rendered as a compact ↻ card.

## Usage

1. If no goal was given (the `User:` args below are empty), ask the user
   what goal to shepherd, then continue.

2. Start the loop by **calling the `loop` tool** (do NOT type `/loop` —
   you cannot; the tool is your way in). Fixed **10-minute** interval, do
   not self-pace. Arguments:

   - `action`: `start`
   - `interval`: `10m`
   - `prompt`: the shepherd prompt below, with `<GOAL>` replaced by the
     goal verbatim:

   ```
   You will be the shepherd of this goal: <GOAL>. You need to keep a close watch. You need to take action. You need to take agency. You need to unblock the execution. Understand problems. And act as someone truly useful to make sure this thing keeps on running. If work is incomplete or stuck, continue it now. If everything is done and verified, say so in one line and tell the user to run /loop stop.
   ```

   The tool confirms the arm (it also emits a `[loop] armed` notice in
   the session). Then continue working on the goal — do not wait for
   ticks.

3. On every tick you will receive your prompt (with the loop provenance
   header). When you do:
   - Review what has happened since the last tick (transcript, files, tests).
   - If work is incomplete or stuck: **continue it now**. Take action.
   - Diagnose drift, breakage, or stalls; fix what you can.
   - If everything is done and verified: say so in one line, and tell the
     user they can stop the loop (`/loop stop`), or stop it yourself via
     the `loop` tool (`action: stop`).

## Doc-keeping variant

If the user asks for the docs variant (or the goal is long-running enough
that documentation drift is a real risk), use this prompt instead — it adds
the doc-keeping duty from the Claude Code `shepherd-docs` command:

```
You will be the shepherd of this goal: <GOAL>. You need to keep a close watch. You need to take action. You need to take agency. You need to unblock the execution. Understand problems. And act as someone truly useful to make sure this thing keeps on running. Also, make sure you take notes and update any documentation that needs updating as we go. For anything—roadmap, issues, to-do, discoveries—all the project documentation, make sure you keep that up to date. If everything is done and verified, say so in one line and tell the user to run /loop stop.
```

## Rules

- Use the fixed **10-minute** interval — do not self-pace.
- Do not start new initiatives outside the goal's scope on a tick.
- If the `loop` tool is not in your tool list, the loop extension is not
  loaded in this session — tell the user to `/reload` in the session and
  retry; do not try to arm the loop any other way.
- The loop is session-scoped: it lives while this session exists (the
  external runner self-exits when the session stops advancing). Re-run
  this skill in a later session to keep watching.
