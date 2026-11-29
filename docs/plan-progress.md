# Plan Progress

| Task | Status | Commit | Proof |
|------|--------|--------|-------|
| T00 | done | b6c992a | typecheck clean, unit sample green, no prod change |
| T01 | done | db9769d | 11 tests green (status-file + transport + run-command) |
| T02 | done | 5162d64 | 18 tests green (asf-report strict + validation) |
| T03 | done | 0dfdb4a | unsupported-target + cucumber-runner green, fail-closed registry |
| T04+ | pending | — | next task per `REMEDIATION_PLAN.md` §3 |

## Review fixes (2026-11-29)

| Issue | Fix |
|---|---|
| `asf-bridge.test` red: Zod JSON message no longer matched | `parseAsfReport` now throws a readable `Error`; refine message restored the "visited routes" phrase |
| Failed run + schema-invalid report became `coverage_gap` | malformed report only downgrades `passed`/`not_attempted` |
| Missing/invalid manifest threw instead of `blocked` | `runScenario` returns a blocked summary/`RunResult` (exit 2) |
| `world.adapter()` converted manifest/config errors into `coverage_gap` | registry lookup is outside the catch; only unknown targets are gaps |
| Unknown target reported as `blocked` via the actor check | `manifestTarget` runs before `requireActor`; added regression test |
| Actor/target authorization checked only at session creation | `world.session()` re-checks on every access |
| Duplicate cucumber invocation path (`attempt.ts` branch + `defaultExecutor`) | `executeAttempt` is the single child owner; success stdout is captured into `runner.log` |
