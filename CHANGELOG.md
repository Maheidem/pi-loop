# Changelog

## [Unreleased]

- Move the runtime code to `extensions/` and all tests to `tests/`.
- Import the shared UI parts from `@maheidem/pi-panel-kit`.
- `npm test` runs `tests/run.mjs` and does not start a live pi. The live-pi test is `npm run test:e2e`, with time limits.
- Add `@earendil-works/pi-tui` as a peer, because the code imports it.
