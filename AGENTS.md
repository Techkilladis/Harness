# Harness

## Agent skills

### Issue tracker

Issues and specs live as GitHub Issues in `Techkilladis/Harness` (via `gh`). See `docs/agents/issue-tracker.md`.

### Triage labels

Default five canonical labels (`needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`). See `docs/agents/triage-labels.md`.

### Domain docs

Single-context layout (`GLOSSARY.md` and `docs/adr/` at the repo root). See `docs/agents/domain.md`.

Design frames live in `design/` — see `design/README.md`.

## End-to-end tests

Tests must never take focus or appear on screen. Start Harness with `launchHarness()` or `openProject()`, and open any extra window with `openBackgroundWindow()`, all from `e2e/harness.ts`. `scripts/e2e-background.test.mjs` enforces this.
