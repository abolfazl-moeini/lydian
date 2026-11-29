# Lydian — Verified Remediation Plan

- **Input:** `CODE_REVIEW.md` (review of commit `604bba1`)
- **Verification date:** 2026-11-29
- **Verified against:** this checkout + `/Users/moeini/Dev/asf-v6` (`packages/asf-factory`)
- **Purpose:** remove invalid/mis-scoped findings, lock the design decisions, and give a cheap model a
  strictly ordered, test-first task list.
- **This file changes no code.** It is the execution contract for the follow-up agent.

---

## 0. Rules for the implementing model (read before every task)

1. Read `AGENTS.md`, then this file. `CODE_REVIEW.md` is historical input, not a requirement source:
   this file already contains the verified subset and supersedes it where they disagree.
2. Work **one task at a time, in the order given**. Do not start a task whose `Depends on` is not merged.
3. **TDD, always:** write the failing test first, run it, paste the failure reason, then implement the
   minimum code, then run the task's acceptance command. Commit the test before the implementation
   (`test(scope): ...` then `feat(scope): ...`), as required by `IMPLEMENTATION_PLAN.md`.
4. **Never** delete, skip, `it.skip`, loosen, or rewrite an existing assertion to make a task pass.
   The only test files you may delete are the ones a task explicitly names.
5. **Never** add a dependency that the task does not name. **Never** touch `recorder-extension/`,
   `src/adapters/mcp-client.ts`, `src/adapters/mobile-*.ts`, `src/adapters/desktop-*.ts`,
   `src/adapters/patrol-emitter.ts`, `src/adapters/web-devtools.ts`, `src/core/state-model.ts`,
   `src/compiler/stt-adapter.ts` unless the task is `T21`/`T22`.
6. File budget: ≤ 300 lines/file, ≤ 40 lines/function, ≤ 7 methods/interface. If a task forces you past
   a limit, extract a helper file rather than growing the file.
7. No network calls, no LLM calls, no `--no-verify`, no `git push`.
8. **Stop and report** (do not improvise) if: a test fails for a reason the task does not predict, a
   needed dependency is missing, a public/manifest format would change in a way the task does not
   specify, or you cannot make the task pass without weakening a test.
9. Update `docs/plan-progress.md` (created in `T00`) with one line per finished task:
   `T05 | done | <commit> | <one-line proof>`.
10. Report format per task: `what changed / files / red test output / green output / risks`.

**Do not start `T21` or `T22`.** They are behind a hardware/phase gate and are listed for completeness.

---

## 1. Verification of the review

### 1.1 Re-run receipts (this machine, this checkout)

| Check | Result | Note |
|---|---|---|
| `npm test` | **Pass** — 30 files, 52 tests, 1 skipped, ~33 s | matches the review |
| `node bin/lydian.ts --help` | **Fail** — `ERR_MODULE_NOT_FOUND .../src/cli/index.js` | confirmed |
| `compile --text` with `actor applicant uses target web_portal` | exit **0**, feature contains an undefined step | confirmed |
| `run --mode exploratory` | exit **2** | confirmed |
| `defectFingerprint(undefined)` | throws `The "data" argument must be of type string ...` | confirmed |
| `pack-context --evidence tests` | exit 2, `EISDIR` | confirmed |
| `createActor(workflowMachine)` + `approve {actor:'applicant'}` | reaches `approved` | confirmed |
| `redactSecrets` probes | cookie `{name:'session',value:...}`, `private_key`, `passwd`, `https://user:pw@h/x`, raw JWT all leak | confirmed |
| `trimEvidence(5 protected audio events, 'L0', 512)` | 20 281 chars returned, `omitted: 0` | confirmed |
| `new URL('//evil.com/x', 'http://127.0.0.1:4173')` | `http://evil.com/x` | confirmed |
| upstream `phase_verify` | reads `run_dir/logs/verify/browser-report.json`; `EXPLORATORY_REPORT_PATH` via gate env | confirmed |
| upstream `_save_defect_dossier` | **ASF itself writes** `logs/verify/defects.json` as `{fingerprint, cycle, report, routes}` | see 1.3 |
| upstream `shrink.fingerprint` | `sha1(normalized)[:16]` of the *report text*, not of a file | see 1.3 |
| upstream `Watchdog` | in-process ping/timeout, no `telemetry.jsonl` input | confirmed |

### 1.2 Finding-by-finding verdict

Legend: **confirmed** = reproduced; **partial** = the core is real but some sub-claims are wrong,
unreachable, or mis-scoped; **reframed** = the defect is real but belongs to a different finding.

| ID | Verdict | Note |
|---|---|---|
| C-01 | confirmed | title-substring proof; ID/status/audit not asserted; network evidence is whole-session |
| C-02 | confirmed | registry fallback to web; `allowed_targets`/target types never read |
| C-03 | **partial** | report path/schema/fabricated routes/heartbeat **confirmed**; dossier-schema and fingerprint sub-claims are **wrong** (see 1.3) |
| C-04 | confirmed | `null`/`false`/`0` skip validation; `passed:true` with empty `visited`/nonempty `errors` accepted; `RunSummarySchema` unused |
| H-01 | confirmed | evidence at teardown only; no step line/ID/attempt; non-web evidence discarded; trimmer unused |
| H-02 | confirmed | shared report path; passing retry overwrites the report; whole-report fingerprint; reset only on reconfirm |
| H-03 | confirmed | `networkClean`/`crossSessionMatches` hard-coded; mobile transport mutates backend via `fetch`; no feature executed |
| H-04 | **partial** | undefined-step acceptance, tag-only blocking, ingest-not-compiling **confirmed**; "low confidence raised *only* for missing actor/empty text" is **wrong** (unmapped steps also raise it in `compile-command.ts`) |
| H-05 | **reframed** | modules are unwired scaffolds (zero production callers); the reachable defect is C-02. Protocol details kept as phase-gated work (`T22`) |
| H-06 | **partial** | ingest half confirmed and reachable; STT half has **no caller** in `src/`/`bin/`, so "DoS/CPU abuse possible" is not currently reachable. Kept as hardening in `T12` |
| H-07 | **partial** | 5 leak classes reproduced + unredacted `defects.json` + raw runner stdout **confirmed**; "context packs can include repo secrets" and "compiled features preserve values" **removed** (see 1.3) |
| H-08 | confirmed | `sh -lc` without timeout/cwd/env; origin override; Spot hook destructive from the wrong cwd |
| H-09 | confirmed | adapter `coverage_gap` becomes `failed`; any message containing "blocked" becomes `blocked`; `ENOENT` always `blocked` |
| H-10 | confirmed | listener not reinstalled after navigation; `change`-only capture; tag-name selectors; bodies/headers/console text lost; volatile SW globals; no audio/size limits; shared `/tmp` profile; ~1.3 MB of captures in `recorder-ingest/` |
| H-11 | confirmed | any nonzero child exit accepted; no status/fingerprint/evidence assertions; bug 1b (prerequisite X) absent; audit has no timestamp |
| H-12 | confirmed | declared `bin` broken; `cucumber`/`playwright`/`xstate`/`tsx` are runtime imports in `devDependencies` |
| M-01 | confirmed | concurrent launch race; duplicate session overwrite/leak; close failures swallowed |
| M-02 | confirmed | fire-and-forget heartbeat; no child/reset deadline; no flush |
| M-03 | **partial** | no caller passes untrusted relative paths; symlink concern needs local write access. Demoted to **Low** hardening |
| M-04 | confirmed | top-level protection only; one link hop; protected overflow exceeds budget |
| M-05 | confirmed | free-form drivers; empty actors allowed; regex interpolation; Dart quoting |
| M-06 | confirmed | `--evidence` dir ⇒ `EISDIR`; `startsWith` containment accepts `/repo-evil` |
| M-07 | confirmed | documented `--mode spec\|exploratory` rejected; ProofGate identical for both modes |
| M-08 | confirmed | no CI, no coverage gate; live suite is in the default include list |
| M-09 | **partial** | reading-order conflict, `e2e` naming, BrowserSkill allowance, unchecked checklist confirmed; "README describes a documentation-only repo" is **wrong** — it also documents install/run |
| M-10 | confirmed | unknown flags ignored, first duplicate wins, missing `--mode` value defaults, ingest startup outside the error handler |
| L-01 | confirmed | private package declares a broken bin; no engines/build/prepack; pack contains source/tests (94 entries today, not 93 — immaterial) |
| L-02 | confirmed | `writeFile` replaces non-atomically; `0600` only on create |

**Result: no finding is fabricated.** 6 are partial (`C-03`, `H-04`, `H-06`, `H-07`, `M-03`, `M-09`),
1 is reframed (`H-05`), and `M-03` is also demoted to Low. Everything else stands as written.

### 1.3 Findings removed, rewritten, or demoted

**R1 — C-03 "incompatible defect dossier / sha256 fingerprint" → removed; replace with "do not write ASF's dossier".**
`asf-v6` writes `logs/verify/defects.json` itself in `_save_defect_dossier()` (`verify.py:91-98`) using
its own `shrink.fingerprint()` (sha1[:16] of the report text). Any file Lydian writes there is
overwritten after the gate returns, and its fingerprint can never match. The correct fix is to **stop
writing that file**, not to reshape it. Keep Lydian's own typed fingerprint for local reconfirmation.
The remaining C-03 defects (path, report schema, fabricated routes, heartbeat claim) are confirmed.

**R2 — H-06 STT half → demoted out of the release gate.**
`startSttAdapter` has no caller: no CLI command starts it and nothing in `recorder-extension/` posts to
it. The security properties are still worth fixing before phase 5 wires it, but it is not a live
vulnerability today. Ingest is reachable (`lydian ingest`) and stays High.

**R3 — H-07 sub-claims removed.**
(a) "Context packs can include repository secrets" — not demonstrable; `buildContextPack` only packs
files named in a stack trace, and `yek` reads only those paths.
(b) "Compiled features/questions preserve raw text and recorded values" — the `.feature` is the user's
own executable input; redacting it would break replay. The real control is H-10 (do not record values
of sensitive fields), not a compiler-level redactor.
Everything else in H-07 is reproduced and stays.

**R4 — H-05 reframed.**
The five modules have **zero** production callers (`grep` in `src/bin` finds only tests). With no device
available, the protocol-level claims (Marionette session identity, xa11y behavior) are unverifiable.
The *reachable* defect is the silent web fallback (C-02). The verifiable protocol defects (no MCP
initialize handshake, no `tools/call`, stderr never drained, no call deadline, `Network.getResponseBody`
without `requestId`, `Runtime.consoleAPICalled` used as a command) move to `T22`, behind the phase gate.

**R5 — H-12 fix changed.**
The repo is `private`, has no publish pipeline, and every consumer runs from source. Moving
`cucumber`/`playwright`/`xstate`/`tsx` to `dependencies` would only matter for `npm ci --omit=dev`,
which nothing uses. The confirmed defect is the **declared** `bin` pointing at a non-existent module.
Fix = remove the `bin` declaration, keep a dev-only entry, and document the dev-only install. Revisit
if/when the package is published.

**R6 — M-03 demoted to Low.**
No current caller passes attacker-controlled relative paths to `EvidenceBundler`; step ids are literals.
The symlink concern requires local write access to the evidence directory. Keep the atomic/contained
writer (`T08`) as hardening, not as a release blocker.

**R7 — M-09 corrected.**
The README does document install/run commands; the real staleness is (i) its study order conflicting
with `AGENTS.md`, (ii) `PRD.md` still naming the system `e2e`, (iii) `RESEARCH_AND_TOOLING.md`
conditionally allowing the banned `BrowserSkill`, (iv) the unchecked phase checklist, (v) the ASF
watchdog/heartbeat claim.

**R8 — `M-09` "93 entries"** → `npm pack --dry-run` reports 94 today. Immaterial; no action.

### 1.4 Corrections to the review's recommended order

1. **C-01 cannot be fixed before H-01.** Operation-scoped network proof (the 403 from the *unauthorized
   attempt*) needs a per-step operation window. Doing C-01 first forces either a re-read of the whole
   session (the current bug) or a new parallel mechanism. Order: **T04 → T05**.
2. **C-04 is two problems:** accepting a malformed report, and classifying failure from log text.
   Fixing the schema without a typed status channel (H-09) still leaves `coverage_gap`/`blocked`
   collapsing into `failed`. Order: **T01 → T02**.
3. **C-03 depends on C-04** (a valid ASF report can only be produced from a validated runtime report).
   Keep C-03 in wave C, not before T02.
4. **H-11 is the gate for wave A**, not a P1 afterthought: the seeded acceptance test is the only
   machine-checkable proof that C-01/C-04/C-02 are actually fixed.

---

## 2. Locked decisions (the implementing model must not re-decide these)

| # | Decision |
|---|---|
| D1 | Status precedence stays `confirmed_defect > failed > blocked > coverage_gap > inconclusive > not_attempted > passed`. Exit codes: passed→0, failed/confirmed_defect→1, everything else→2. |
| D2 | Official status is transported **out of band** via `$LYDIAN_STATUS_PATH` (JSON written by the Cucumber `After` hook), never inferred from log text. A valid status file wins; the exit code is only used when the file is missing (T01, exact rules). |
| D3 | `LYDIAN_MANIFEST` is **required** for any feature run. Missing/invalid manifest ⇒ `blocked`. There is no implicit web target and no `activeTarget` default. |
| D4 | Non-web targets are registered as `UnavailableAdapter` that throw `CoverageGapError`. A feature that names one never produces evidence labelled as that platform. |
| D5 | Exactly one adapter implementation in this milestone: `web/playwright`. Everything else is phase-gated. |
| D6 | Entity identity flows through `SharedTestContext` (`item_id`), set by the step that creates the entity and read by the proof step. Proof asserts **id + exact state**, never title substrings. |
| D7 | Network/console proof is **operation-scoped**: per-step `AfterStep` deltas for the preceding operation, plus explicit `mark/delta` around operations the proof step performs itself. Cumulative session evidence is never used for a proof layer. |
| D8 | Evidence layout: `evidence/<runId>/summary.json`, `attempts/<n>/status.json`, `attempts/<n>/runtime-report.json`, `attempts/<n>/runner.log`, `attempts/<n>/defect.json`, `attempts/<n>/steps/<NN>-<slug>/<actor>-<target>/{meta.json,before.png,after.png,network.json,console.json}`, `attempts/<n>/steps/<NN>-<slug>/assertion.json`, `attempts/<n>/investigation.json`. |
| D9 | `--reconfirm` means: reset before **each** attempt (1 and 2), keep both attempt directories, `confirmed_defect` only when the typed fingerprint repeats. Without `--reconfirm`, no reset. |
| D10 | A passing retry never yields `passed`. First failure is `inconclusive` when the retry passes, and the ASF report for that run is `passed:false`. |
| D11 | ASF ownership: Lydian writes **only** `EXPLORATORY_REPORT_PATH` (fallback `<run-dir>/logs/verify/browser-report.json`) with `{passed,routes,visited,errors,runtime_log_evidence}`. It never writes `logs/verify/defects.json`. No fabricated routes: a pass with empty `visited` is `coverage_gap`. |
| D12 | Lydian's own defect record (`attempts/<n>/defect.json`) uses a typed fingerprint `{feature, step_text, feature_line, layer, adapter_status, message}` where `message` is normalized (no ports/paths/uuids/timestamps/request ids). ASF fingerprints its own report; we do not imitate it. |
| D13 | `reset_hook` manifest schema: `{http:{method:'POST',path:'/...'}}` or `{command,args?,cwd?,env?,timeout_ms?}`. The legacy string form is accepted **only** if it matches `POST /path`. Shell strings are rejected at manifest validation. Same-origin is enforced for HTTP resets. |
| D14 | Exploratory mode is **removed from the CLI contract** in this milestone (`--mode` is rejected as an unknown flag). `ProofGate.verify(proof)` loses its unused `mode` parameter. FR-5 exploratory work is re-planned, not silently advertised. |
| D15 | `compile` exits `3` when any question is unresolved. `run` blocks when the feature has `@low-confidence` **or** its sibling `*.questions.json` contains any unresolved entry. Recompiling regenerates `questions.json`, which is how questions get resolved. |
| D16 | The single source of truth for step matching is `src/steps/catalog.ts` (Cucumber Expression strings), consumed by both the step definitions and the linter. The authoritative gate is `cucumber-js --dry-run` on the generated feature. |
| D17 | Recorder default posture: record **no input values** for fields whose type/name/id/autocomplete/label/placeholder looks sensitive; no values at all unless the user opts in per run. |
| D18 | Repo posture: source-only, never published (`private: true`, no `bin`). `npm ci` includes dev dependencies; document it. |
| D19 | One sanitized persistence boundary: every write and every stdout/stderr emission of runner/report content goes through `redactString`/`redactSecrets` in `src/evidence/redact.ts`. |
| D20 | Evidence writes use `src/evidence/fs.ts` (`resolveInside`, `writeFileAtomic`). |

---

## 3. Waves and tasks

| Task | Findings | Wave | Depends on | Prod LOC | Gate |
|---|---|---|---|---|---|
| T00 Baseline + test harness | — | A | — | ~40 | `npm test` green |
| T01 Status transport | H-09 | A | T00 | ~120 | unit + integration |
| T02 Strict runtime/summary validation | C-04 | A | T01 | ~90 | unit table |
| T03 Manifest registry + actor auth + fail-closed targets | C-02, H-05*, H-03 | A | T02 | ~150 | integration |
| T04 Per-step evidence + operation windows | H-01 | A | T01, T03 | ~180 | integration |
| T05 Exact entity/state/audit proof | C-01, H-03 | A | T04 | ~150 | seeded features green |
| T06 Structured reset hook | H-08 | A | T03 | ~110 | unit + integration |
| T07 Attempt isolation + typed fingerprint | H-02 | A | T05, T06 | ~130 | unit flaky-executor |
| T18 Seeded acceptance suite | H-11 | A | T05, T06, T07 | ~200 (test-only) | **wave A gate** |
| T08 Atomic/contained FS | M-03, L-02 | B | T04 | ~80 | unit |
| T09 Web session lifecycle | M-01 | B | T03 | ~60 | integration |
| T10 Telemetry/process supervision | M-02 | B | T01 | ~90 | unit |
| T11 Redaction completion | H-07 | B | T08 | ~100 | unit leak table |
| T12 Ingest hardening | H-06 | B | T08, T11 | ~140 | unit HTTP |
| T13 Step catalog + dry-run + question lifecycle | H-04 | C | T03 | ~170 | integration |
| T14 Manifest/generator constraints | M-05 | C | T13 | ~90 | unit |
| T15 `pack-context` dir + containment | M-06 | C | T08 | ~70 | unit |
| T16 Strict CLI options | M-10 | C | — | ~110 | unit |
| T17 Trimmer hardening | M-04 | C | T04 | ~80 | unit |
| T19 ASF contract | C-03 | C | T02, T07 | ~120 | contract test |
| T20 CI, suites, packaging | M-08, H-12, L-01 | D | — | ~60 + yml | CI green |
| T23 Docs + contracts | M-07, M-09 | D | all | docs | review |
| T21 Recorder fidelity | H-10 | **gated** | T12, T20 | — | do not start |
| T22 Non-web transports | H-05* | **gated** | T21, device | — | do not start |

\* H-05 is split: the reachable part is in T03; the transport/protocol part is T22.

---

## 4. Task cards

### T00 — Baseline, harness, progress ledger

**Files:** `docs/plan-progress.md` (new), `tests/support/manifest.ts` (new), `tests/support/run.ts` (new).

1. Create `docs/plan-progress.md` with a table: `Task | Status | Commit | Proof`.
2. Create `tests/support/manifest.ts`:
   ```ts
   export async function writeSandboxManifest(baseUrl: string): Promise<{ path: string; cleanup(): Promise<void> }>
   ```
   It writes a temp YAML equivalent to `manifests/sandbox.manifest.yaml` with `base_url: <baseUrl>`
   and `reset_hook: POST /__test/reset` (T06 updates the hook form).
3. Create `tests/support/run.ts`:
   ```ts
   export async function runFeature(baseUrl: string, feature: string, reconfirm?: boolean): Promise<RunResult>
   ```
   Writes the temp manifest, calls `runScenario(...)` into a temp evidence dir, returns the result plus
   helpers `readSummary(dir)` and `readStatusFile(dir)`.
4. Acceptance: `npm test` still 52/1. No production change.

---

### T01 — Official status transport (H-09)

**Files:** `src/core/errors.ts` (new), `src/core/status.ts`, `src/core/run-status-file.ts` (new),
`src/steps/world.ts`, `src/steps/common.steps.ts`, `src/cli/run-command.ts`, `src/cli/attempt.ts` (new).

**Contract**
```ts
// errors.ts
export class OfficialStatusError extends Error { constructor(readonly status: RunStatus, message: string) }
export class CoverageGapError extends OfficialStatusError { constructor(message: string) }  // status 'coverage_gap'
export class BlockedError extends OfficialStatusError { constructor(message: string) }       // status 'blocked'
export class AssertionError extends OfficialStatusError { constructor(message: string) }     // status 'failed'
export function officialStatus(error: unknown): RunStatus   // OfficialStatusError → its status; else 'failed'
```
```ts
// run-status-file.ts
export const StepResultSchema = z.object({ step_index, step_text, feature_line, status, layers, message?, actors, targets })
export const RunStatusFileSchema = z.object({ status: RunStatusSchema, steps: z.array(StepResultSchema).max(500) }).strict()
export function writeRunStatusFile(path: string, value: RunStatusFile): Promise<void>   // redacted, 0600
export function readRunStatusFile(path: string): Promise<RunStatusFile | undefined>      // invalid → undefined
```

**World**
- `readonly failures: Array<{status: RunStatus; message: string}>`
- `async step<T>(fn: () => Promise<T>): Promise<T>` — records `officialStatus(error)` and rethrows.
- `After`: `const status = aggregateStatus(this.failures.map(f => f.status))`; `status === 'passed' && proofsRun === 0` ⇒ `coverage_gap`; write `RunStatusFile` to `process.env.LYDIAN_STATUS_PATH` when set.
- Step bodies wrap in `this.step(async () => { ... })`; non-`passed` adapter results throw
  `new OfficialStatusError(result.status, String(result.value))` instead of a bare `Error`.

**Runner**
- `executeAttempt` writes `LYDIAN_STATUS_PATH = <attemptDir>/status.json`, passes the manifest path.
- Status resolution (exactly this order — do not "aggregate" exit code and file):
  1. a **valid** status file wins;
  2. a status file that says `passed` while the child exited ≠ 0 ⇒ `failed` (defense in depth);
  3. no status file + exit 0 ⇒ `not_attempted` (the runner never executed a scenario);
  4. no status file + exit ≠ 0 ⇒ `failed`.
  Do **not** let the exit code override a file that says `coverage_gap`/`blocked`: Cucumber exits 1 for
  any failed step, so `exit !== 0` must not turn a typed `coverage_gap` into `failed`.
- Read the feature file and the manifest **before** spawning the child: a missing/invalid feature or
  manifest ⇒ `blocked` (configuration), never `ENOENT`-driven classification.
- Remove the `/blocked/i` message heuristic. `ENOENT` from `execFile` (missing runner binary) ⇒
  `coverage_gap`. A child timeout ⇒ `inconclusive` (T10).
- `RunResult` gains `statusFile?: RunStatusFile` (T02 adds `runtimeReport?: AsfReport`).
- `RunStatusFile.steps` stays `[]` until T04 fills it.

**Tests (red first)**
- `tests/unit/run-status-file.test.ts`: valid round-trip; invalid JSON / unknown status / extra field ⇒ `undefined`.
- `tests/integration/status-transport.test.ts` (fake executor writes `$LYDIAN_STATUS_PATH`, never a real
  browser): file says `blocked` + child exit 1 ⇒ `blocked`; file says `coverage_gap` + exit 1 ⇒
  `coverage_gap`; file says `passed` but the executor throws ⇒ `failed`; no file + exit 0 ⇒
  `not_attempted`; no file + exit 1 ⇒ `failed`.
- Real-adapter coverage for `coverage_gap` via an unsupported target comes in T03.
- Existing tests must stay green.

**Do not:** keep message-based classification, or treat a missing status file plus exit 0 as `passed`.

---

### T02 — Strict runtime report + summary validation (C-04)

**Files:** `src/integrations/asf-report.ts` (new), `src/integrations/asf-bridge.ts`,
`src/cli/attempt.ts`, `src/cli/run-command.ts`.

```ts
// asf-report.ts
export const AsfReportSchema = z.object({
  passed: z.boolean(),
  routes: z.array(z.string().startsWith('/').max(2048)).max(32),
  visited: z.array(z.string().startsWith('/').max(2048)).max(32),
  errors: z.array(z.string().max(500)).max(50),
  runtime_log_evidence: z.array(z.string().max(500)).max(50),
}).strict()
export type AsfReport = z.infer<typeof AsfReportSchema>
export function parseAsfReport(value: unknown): AsfReport
// throws on: non-object (incl. null/false/0/'x'), unknown keys, >limits, non-'/'-prefixed routes,
// passed===true with empty routes or visited, or nonempty errors/runtime_log_evidence.
```

- `JSON.parse` into `unknown`; `parseAsfReport`. A malformed report when the child passed ⇒
  `coverage_gap` (never `passed`). A missing report when the child passed ⇒ `coverage_gap`.
- `AsfVerifyBridge.write` keeps its bounds but delegates the shape check to `parseAsfReport`.
- `RunSummarySchema.parse(summary)` before persistence; a validation failure is a programmer error and
  must throw (test it).
- `summary.defects` entries: `{feature_file, status, fingerprint, step, layer}`.

**Tests:** `tests/unit/asf-report.test.ts` — table: `null`, `false`, `0`, `[]`, `'{}'`,
`{...passed:true, visited:[], routes:['/'], ...}` ⇒ throw; valid passing report ⇒ ok. Integration:
executor writes `null` ⇒ `coverage_gap`; writes `{passed:true, visited:[], ...}` ⇒ `coverage_gap`.

**Do not:** use truthiness (`if (report && ...)`) or re-derive ASF rules in the CLI.

---

### T03 — Manifest-driven registry, actor authorization, fail-closed targets (C-02, H-03)

**Files:** `src/adapters/factory.ts` (new), `src/adapters/unavailable.ts` (new),
`src/adapters/web-playwright.ts`, `src/adapters/registry.ts`, `src/steps/world.ts`,
`src/steps/common.steps.ts`, `src/cli/attempt.ts`,
`tests/integration/cross-platform-web-mobile.test.ts` (**delete**), `tests/integration/unsupported-target.test.ts` (new).

```ts
// unavailable.ts
export class UnavailableAdapter implements TargetAdapter { /* all six methods throw CoverageGapError */ }
// factory.ts
export function createRegistry(manifest: AppManifest, options: { correlationId: string }): AdapterRegistry
// web/playwright → new WebPlaywrightAdapter({ targetId, baseUrl: target.base_url, correlationId })
// http | mobile_flutter | mobile_native | desktop_native | desktop_electron → UnavailableAdapter(targetId, reason)
```
- `WebPlaywrightAdapter` gains `targetId?: string` (default `'web'`) and `baseUrl?: string`; session
  navigation uses `config.options?.baseUrl ?? this.baseUrl`, so existing unit tests keep working.
- `registry.get(unknownId)` in a feature must surface as `CoverageGapError` (wrap the lookup in the
  world): an id absent from the manifest is a coverage gap, not an assertion failure.

**World**
- `LYDIAN_MANIFEST` required. Load synchronously (`readFileSync` + `parseManifest`); on failure set
  `configError` and throw `BlockedError` from the first step (so `After` still writes `blocked`).
- `adapter(targetId)` = `registry.get(targetId)`; **no fallback**.
- `sessionFor(actor, targetId)`: actor must exist and `allowed_targets` must include `targetId`,
  else `BlockedError`. `activeTarget(actor)` throws `BlockedError` instead of defaulting to `web_portal`.
- `Given {actor} is using web target {target}`: manifest target must be `type: 'web'`, else
  `CoverageGapError`; duplicate `actor:target` in the same scenario ⇒ `BlockedError`.
- Remove `LYDIAN_WEB_URL`; the base URL comes from the manifest.

**Runner:** drop the `find(web)` + `LYDIAN_WEB_URL` injection; set `LYDIAN_MANIFEST`.

**Tests**
- Delete the fabricated `cross-platform-web-mobile.test.ts` (hard-coded proof booleans + direct `fetch`
  state mutation).
- New `unsupported-target.test.ts`: manifest with `mobile_app: {type: mobile_flutter, driver: ...}` +
  a feature naming it ⇒ `coverage_gap`, and `evidence/**/steps/**` contains no `mobile_app` directory.
- Actor authorization: manifest where `applicant.allowed_targets` excludes a declared target ⇒ `blocked`.
- Unknown target in the feature ⇒ `coverage_gap`.
- `web_portal` still passes `features/sandbox-workflow.feature` through `runScenario` with a temp
  manifest. Rewrite **all** direct `cucumber-js` invocations in `cucumber-runner.test.ts` to go through
  `tests/support/run.ts` (temp manifest + `LYDIAN_MANIFEST`); keep the 3-run stability test. The
  seeded-exit-code assertions there are intentionally weak and are replaced by T18 — do not delete the
  file in T03.

---

### T04 — Per-step evidence and operation windows (H-01)

**Files:** `src/steps/evidence.steps.ts` (new), `src/steps/world.ts`, `src/steps/step-location.ts` (new),
`cucumber.mjs`, `src/evidence/bundler.ts`, `src/adapters/web-playwright.ts` (three query types).

**World additions**
```ts
interface OperationWindow { network: NetworkEntry[]; console: string[] }
async events(actor, target): Promise<OperationWindow>            // queryState({type:'events'})
async mark(actor, target): Promise<{network:number; console:number}>
async delta(actor, target, mark): Promise<OperationWindow>
lastDelta(actor, target): {window: OperationWindow; stepIndex:number; stepText:string} | undefined
```
- Add `queryState` type `'events'` to `WebPlaywrightAdapter` returning
  `{network: [...session.network], console: [...session.errors]}` with **no** screenshot.
- Add `queryState` type `'textContent'` (`selector`) and `'json'` (`selector`; parse textContent,
  throw on invalid JSON). Playwright only; other adapters throw `CoverageGapError`.

**Hooks (`evidence.steps.ts`)**
- The World owns `bundler = new EvidenceBundler(<evidence root>, <runId>)` when
  `LYDIAN_EVIDENCE_DIR` is set; hooks keep everything else in memory.
- `BeforeStep({pickle, pickleStep})`: `step_index = pickle.steps.indexOf(pickleStep)`; resolve
  `feature_line` from `this.gherkinDocument` via `pickleStep.astNodeIds[0]` (`step-location.ts`,
  scenario/background only); capture `before.png` and `mark()` every open session →
  `this.beginStep({...})`.
- `AfterStep({pickleStep, result})`: capture `after` screenshots and deltas (post-count − the
  `BeforeStep` mark) for every open session; write via the bundler to
  `steps/<NN>-<slug>/<actor>-<target>/{meta.json,before.png,after.png,network.json,console.json}`;
  store `lastDelta` for each session; record the step in `RunStatusFile.steps` with
  `{step_index, step_text, feature_line, status, layers, actors, targets, message?}`.
- If the step body pushed an assertion (`this.assertions`), `AfterStep` writes it to
  `steps/<NN>-<slug>/assertion.json` — the step body must **not** write files itself.
- `meta.json` = `{uri, feature_line, step_index, step_text, attempt, status, started_at, duration_ms,
  actors, targets}`. `attempt` comes from `LYDIAN_ATTEMPT` env.
- `<NN>` = zero-padded step index; `<slug>` = lowercased step text, non-alphanumerics → `-`, 40 chars.
- Register `evidence.steps.ts` in `cucumber.mjs` **before** `world.ts`.

**Teardown:** `captureAndClose` no longer writes evidence; it only closes sessions. The `After` hook
writes `investigation.json` = `trimEvidence(allStepEvents, 'L2', 24_000)`.

**Tests**
- `tests/integration/step-evidence.test.ts`: run the sandbox feature through `runScenario`; assert each
  executed step has a directory, `meta.json.feature_line` matches the `.feature` line, both PNGs are
  non-empty, `network.json` is a JSON array, and the proof step's `assertion.json` exists.
- Leaf-level evidence is a **delta**: the create step's `network.json` must not contain the sign-in
  request.

---

### T05 — Exact entity/state/audit proof (C-01)

**Files:** `tests/fixtures/sandbox-web/server.ts`, `tests/fixtures/sandbox-web/store.ts`,
`src/steps/common.steps.ts`, `src/steps/proof-helpers.ts` (new), `src/core/proof-gate.ts` (signature only),
`features/*.feature` (unchanged).

**Fixture**
- `store.audit` entries gain `at: string` (ISO, `new Date().toISOString()`).
- `GET /api/items/:id` → 200 `{id,title,status}` or 404.
- `#items` keeps rendering `JSON.stringify(items)` (the UI's rendered state).

**Create step**
- Before the click: `const before = (await queryState(handle,{type:'json',selector:'#items'})).length`.
- After the click: read `#items` again, `const fresh = items.slice(before)`; require **exactly one**
  new item (so duplicate titles are unambiguous), `setVar('item_id', fresh[0].id)` and
  `setVar('item_created_at', new Date().toISOString())`. Throw if `fresh.length !== 1`.

**Proof step (sandbox-workflow)**
```ts
const id = this.context.vars.get('item_id')            // required, else failed
const mark = await this.mark(actor, target); await reload
const ui     = await this.uiItem(actor, target, id)     // '#items' JSON → {id,status}
const api    = await this.apiItem(actor, target, id)    // GET /api/items/<id>
const audit  = await this.auditEntry(actor, target, id) // GET /api/audit
const other  = await this.reloadAndRead(otherActor, otherTarget, id)
const own    = await this.events(actor, target); const otherEv = await this.events(otherActor, otherTarget)
```
- `uiAfterReload` = `ui?.status === 'approved'` (exact state, exact id).
- `apiMatches` = `api?.status === 'approved'` **and** `audit` has
  `{itemId:id, action:'approved', actor:'reviewer', at: ISO}` with `Date.parse(at)` valid and within
  ±5 s of `item_created_at` (server and client share a clock; a strict `>=` is flaky because the
  client timestamp is taken after the POST returns).
- Put `uiItem/apiItem/auditEntry/reloadAndRead` in `src/steps/proof-helpers.ts` (pure functions over
  an adapter + handle), so both proof steps and unit tests can use them.
- `crossSessionMatches` = `other?.status === 'approved' && other.id === id`.
- `networkClean` = the **last delta of the approving actor** and this step's own window have no
  status ≥ 400 and no console errors.
- `assertions.push({actor, stepId:'proof', layers, item_id:id})` (written to `assertion.json` by
  `AfterStep`, T04).
- `$item_id` travels as a typed `SharedTestContext` variable. Do **not** add placeholder `interpolate()`
  calls with a single platform; interpolation gets its production caller in `T22` when a second
  platform exists.

**Denied-approval step**
- Use `lastDelta(actor, target)` (the applicant's approval attempt): exactly one 403, everything else
  `< 400`; assert `apiItem(id).status === 'pending'`; audit has no `approved` entry for `id`;
  both sessions show `pending`.
- `networkClean` must use **that** delta, not the whole session.

**Empty-item step**
- Create with `""`; last delta has exactly one 422; `#items` JSON is `[]`; `GET /api/items` is `[]`;
  audit is `[]`; both sessions show `[]`.
- Replace `getByText('[]')` with `queryState({type:'json',selector:'#items'})` deep-equal `[]`.

**ProofGate:** delete the `mode` parameter (D14). Four booleans, unchanged semantics.

**Tests**
- `tests/unit/fixture-audit.test.ts`: audit has `at`; `/api/items/:id` 200/404.
- `tests/integration/exact-proof.test.ts` (the wave-A gate): the three sandbox features pass through
  `runScenario`; a duplicate-title run (`Request 42` created twice, the *first* approved) must **fail**
  because the proof asserts the id of the last-created item, which is still `pending`. A title-based
  proof would have returned `passed` here — this test is the regression for C-01.
- Negative: a fake executor/backend that leaves the item `pending` while the title is present on the
  page ⇒ `failed`, and the failed-layer list includes `apiMatches` (it will usually also include
  `uiAfterReload`/`crossSessionMatches`; assert membership, not an exact list).

---

### T06 — Structured reset hook (H-08)

**Files:** `src/core/manifest.ts`, `src/cli/reset-hook.ts` (new), `src/cli/attempt.ts`,
`manifests/sandbox.manifest.yaml`, `manifests/spot.manifest.yaml`, `tests/unit/manifest.test.ts`,
`tests/unit/reset-hook.test.ts` (new), `tests/support/manifest.ts`.

```ts
const resetHookSchema = z.union([
  z.object({ http: z.object({ method: z.literal('POST'), path: z.string().startsWith('/').refine(p => !p.startsWith('//')) }) }).strict(),
  z.object({ command: z.string().min(1), args: z.array(z.string()).default([]), cwd: z.string().optional(),
             env: z.record(z.string(), z.string()).default({}), timeout_ms: z.number().int().positive().max(600_000).default(30_000) }).strict(),
])
```
- Legacy string accepted only when `/^POST\s+(\/(?!\/)\S*)$/` (single leading slash); otherwise the
  manifest is invalid with a message naming the structured form.
- `executeReset(hook, {manifestPath, webBaseUrl})`: HTTP resets are resolved against the manifest's web
  `base_url` and **must** stay same-origin (`URL.origin` equality, no `//host` path). Command resets use
  `execFile` (no shell), `timeout`, `cwd` resolved relative to the manifest directory, and an env
  allowlist `PATH`, `HOME`, `TMPDIR` plus explicit `env`.
- Update both manifests. Spot: `{command: php, args: [artisan, migrate:fresh, --seed], env: {APP_ENV: testing}, cwd: ../spot}`.
- Update `tests/support/manifest.ts` to emit the object form.

**Tests:** origin override (`http://evil`, `//evil`) rejected; timeout kills the child and returns a
typed error; sandbox reset still works before attempt 1/2.

---

### T07 — Attempt isolation and typed fingerprint (H-02)

**Files:** `src/cli/attempt.ts` (new), `src/cli/run-command.ts`, `src/core/reconfirm.ts`,
`src/core/status.ts`, `tests/unit/reconfirm.test.ts`, `tests/integration/reconfirm.test.ts` (new).

- `executeAttempt(runDir, attempt: 1|2)` → `{status, output, runtimeReport, statusFile, defect?}`.
  Each attempt owns `attempts/<n>/` with `runtime-report.json`, `runner.log`, `steps/`, `status.json`.
  **Never** reuse a path between attempts (no `rm` of attempt 1).
- `defectFingerprint` input becomes
  `{feature, step_text, feature_line, layer, adapter_status, message: normalizeForFingerprint(message)}`.
  Normalization must also strip ports (`:\d{2,5}`), absolute paths (`/.../`), timestamps, and request ids.
- `reconfirmFailures(originalFingerprint, reset, reproduce)` unchanged in signature; `run-command`
  runs reset before **both** attempts when `--reconfirm` (D9).
- Outcomes: retry passes ⇒ `inconclusive`; same fingerprint ⇒ `confirmed_defect`; different ⇒ `failed`
  (do not claim `inconclusive` for a different failure). A retry that ends `blocked`/`coverage_gap`
  ⇒ that status (do not swallow into `blocked` generically).
- `summary.json` keeps `status`, plus `attempts: [{index, status, fingerprint?}]`.
- The ASF report is produced from attempt 2 when it exists (D10); `passed` is true only if attempt 1
  passed.

**Tests**
- Flaky executor (fail, then pass) ⇒ `inconclusive`, both attempt dirs exist, attempt 1's report is
  intact, `verify-asf` output is `passed:false`.
- Stable failing executor (same typed failure, different UUID/port) ⇒ `confirmed_defect`.
- Different failure on retry ⇒ `failed`.
- Reset called twice with `--reconfirm`, zero times without.

---

### T18 — Seeded-bug acceptance suite (H-11) — **wave A gate**

**Files:** `tests/integration/seeded-bugs-acceptance.test.ts` (new), `tests/fixtures/sandbox-web/server.ts`,
`features/prerequisite-access.feature` (new), `manifests/sandbox.manifest.yaml` (unchanged shape).

**Fixture additions**
- `POST /api/prerequisite` → marks the calling actor (cookie role) as having completed X.
- `GET /api/prerequisite` → `{complete: boolean}` for the calling actor.
- `GET /page-c` → 403 `{error:'prerequisite X required'}` unless X is complete (or bug 1 is active);
  200 HTML containing `Page C` otherwise.
- The sandbox page gains `<button id="prerequisite">Complete prerequisite</button>` that POSTs
  `/api/prerequisite` (so the flow stays UI-driven).
- Bug 1 becomes "approve by applicant **or** page C without X".

**New step definitions** (add them directly to `src/steps/common.steps.ts` in this task; T13 later
moves every definition into `catalog.ts` — do not introduce `catalog.ts` here)
```gherkin
When {word} opens page {string}
Then {word} is denied page {string} and is asked for prerequisite {string}
When {word} completes prerequisite {string}
Then {word} is allowed page {string} and every other session is denied
```
- `opens page` → `navigate('/page-c')` and record the operation window.
- `is denied…` → last delta has exactly one 403; page body contains `Prerequisite X required`;
  `GET /api/prerequisite` is `{complete:false}`; navigate **every other open session** to `/page-c`
  and require a 403 with the same denial text (`crossSessionMatches`).
- `completes prerequisite` → click `Complete prerequisite`; assert the next `GET /api/prerequisite`
  is `{complete:true}`.
- `is allowed…` → page body contains `Page C`; delta has a 200 and no 5xx/console error; every other
  session still gets 403.

`features/prerequisite-access.feature`:
```gherkin
Feature: Prerequisite gating
  Scenario: Page C requires prerequisite X
    Given applicant is using web target "web_portal"
    And reviewer is using web target "web_portal"
    When applicant opens page "C"
    Then applicant is denied page "C" and is asked for prerequisite "X"
    When applicant completes prerequisite "X"
    And applicant opens page "C"
    Then applicant is allowed page "C" and every other session is denied
```

**Tests (per bug, through `runScenario`, never raw `cucumber-js`)**
| Bug | Feature | Expected |
|---|---|---|
| 1a | `unauthorized-approval.feature` | `failed`, failed layer `networkClean`/`uiAfterReload` |
| 1b | `prerequisite-access.feature` | `failed`, failed layer `uiAfterReload` (page C was served without X) |
| 2 | `sandbox-workflow.feature` | `failed` (500) |
| 3 | `empty-item-rejection.feature` | `failed` |
| 4 | `sandbox-workflow.feature` | `failed` |
| 5 | `sandbox-workflow.feature` | `failed` |
| none | all four features | `passed` |

Also assert for each failure:
- `summary.status === 'failed'` (not `blocked`, not `coverage_gap`),
- a `defect.json` with `step` and `layer`,
- evidence completeness: `steps/<...>/meta.json` with a real `feature_line`, non-empty `after.png`,
  `network.json`, and `assertion.json` for proof steps,
- for passing runs, the audit entry has `actor: 'reviewer'` and a parseable `at`.
- `--reconfirm` on bug 2 ⇒ `confirmed_defect` despite the random `requestId`.

**Gate:** `npx vitest run tests/integration/seeded-bugs-acceptance.test.ts` green.

---

### T08 — Atomic, contained evidence filesystem (M-03, L-02)

**Files:** `src/evidence/fs.ts` (new), `src/evidence/bundler.ts`, `src/integrations/asf-bridge.ts`,
`src/compiler/ingest-server.ts`, `src/steps/evidence.steps.ts`.

```ts
export function resolveInside(root: string, relativePath: string): string   // throws on .., absolute
export async function writeFileAtomic(path: string, data: string|Uint8Array, mode?: number): Promise<void>
```
- `writeFileAtomic`: `open(tmp, 'wx', mode ?? 0o600)` with `randomUUID()` in the same directory,
  write, `fsync`, `rename`, then `chmod(path, mode)` so an existing permissive file is tightened.
- Bundler and step writer use both helpers; step directory names are slugged (no `:` in paths).
- Ingest screenshot labels get a collision suffix (`<label>-<n>.png`) instead of overwriting.

**Tests:** `tests/unit/evidence-fs.test.ts` — traversal (`../x`, `/abs`, `a/../../b`) rejected;
a pre-existing `0644` file becomes `0600`; 50 concurrent writes to one path all succeed and leave
exactly one file; no `.tmp` residue.

---

### T09 — Web session lifecycle (M-01)

**Files:** `src/adapters/web-playwright.ts`, `tests/integration/web-playwright.test.ts`.

- `private browserPromise?: Promise<Browser>`; `startSession` awaits it (single launch under concurrency).
- `closeSession`: on the last session, `await browser.close()`; only then clear the promise. Propagate
  close failures (no `.catch(() => {})` inside the adapter).
- If `context.newPage()` throws, close the context before rethrowing.
- Duplicate `actor:target` is rejected in the world (T03), not silently overwritten.

**Tests:** start 4 sessions concurrently against one fixture ⇒ one browser process, four contexts;
close 3 ⇒ browser alive; close all ⇒ `queryState` on a stale handle throws; a forced close failure
surfaces.

---

### T10 — Telemetry and process supervision (M-02)

**Files:** `src/evidence/heartbeat.ts` (new), `src/cli/attempt.ts`, `src/cli/reset-hook.ts`,
`tests/unit/heartbeat.test.ts` (new).

- `Heartbeat` serializes writes (`inFlight` promise chain), records write failures, `stop()` awaits the
  tail. `attempt` reads `heartbeat.failures` after `stop()`: if the attempt otherwise passed and the
  heartbeat failed, downgrade the attempt to `inconclusive` (a run we could not observe is not a pass).
- `execFile(..., { timeout: Number(env.LYDIAN_RUN_TIMEOUT_MS ?? 600_000), killSignal: 'SIGKILL' })`;
  timeout ⇒ `inconclusive` with the message `child timed out after <n> ms`.
- Reset hook timeout ⇒ typed `blocked` (reset is infrastructure, not the product).

**Tests:** fake writer rejecting every 3rd call ⇒ no unhandled rejection, `failures.length > 0`;
fake child that sleeps 5 s with `timeout: 100` ⇒ `inconclusive`.

---

### T11 — Redaction completion (H-07)

**Files:** `src/evidence/redact.ts`, `src/cli/index.ts`, `src/integrations/asf-bridge.ts`,
`tests/unit/redact.test.ts`.

Required behaviour (each gets a test with the exact value I reproduced):
| Input | Output |
|---|---|
| `{log:{entries:[{request:{cookies:[{name:'session',value:'S'}]}}]}}` | `value: '[REDACTED]'` |
| `{private_key:'PEM'}` | `'[REDACTED]'` |
| `{passwd:'P'}` | `'[REDACTED]'` |
| `'https://user:pw@host/x'` | `'https://user:[REDACTED]@host/x'` |
| raw JWT `eyJ...` | `[REDACTED]` |
| `{headers:[{name:'X-Api-Key',value:'k'}]}` | value redacted (existing) |

- `redactSecrets(input, parentKey?)`: cookie arrays (`parentKey` ∈ `cookies`, or an item with
  `name`+`value` under `cookies`) always redact `value`; extend `SECRET_KEY` with
  `private[_-]?key|passwd|pwd|credential`.
- CLI prints `redactString(output)` for `run` and `verify-asf`.
- `defects`/`defect.json` are built from the redacted report only.

**Tests:** the table above + `defectFingerprint(undefined)` must return a deterministic value or throw a
*typed* `TypeError` with a stable message (no crypto crash). Pick: throw `TypeError('defectFingerprint requires an object')`.

---

### T12 — Ingest hardening (H-06)

**Files:** `src/compiler/ingest-server.ts`, `src/cli/index.ts`, `recorder-extension/src/sidepanel.js`
(header + token field only; no recorder logic), `tests/unit/ingest-server.test.ts`.

- `startIngestServer(port, out, options)` generates `token = randomUUID()`; returns it; CLI writes
  `$out/.ingest-token` (0600) and prints the endpoint. Require `x-lydian-token` on POST.
- Validate `Host` ∈ `127.0.0.1:<port>`, `localhost:<port>`; reject others with 403.
- Require `content-type: application/zip` (415 otherwise).
- Concurrency 1 (`busy` flag → 429) and a body limit (existing 25 MB).
- `unzipSync(bytes, { filter: ({name, originalSize}) => ... })` with: ≤ 64 entries, per-entry
  ≤ 20 MB, total ≤ 25 MB, ratio ≤ 100× (compressed → original), reject traversal names **before**
  inflation. Map failures to 400 with a bounded message.
- Handle `OPTIONS /api/ingest` with `Access-Control-Allow-Origin: *`,
  `Access-Control-Allow-Headers: content-type,x-lydian-token`, `Access-Control-Allow-Methods: POST`.
- Recorder: add a token input, send the header, and default the ingest field to
  `http://127.0.0.1:8765/api/ingest`.

**Tests:** 401 without token; 403 foreign Host; 415 wrong content-type; 413 oversized entry;
400 zip-bomb ratio; OPTIONS preflight; valid archive still 201; `recorder-ingest/` is untouched.

---

### T13 — Step catalog, dry-run gate, question lifecycle (H-04)

**Files:** `src/steps/catalog.ts` (new), `src/steps/common.steps.ts`, `src/compiler/step-linter.ts`,
`src/compiler/scenario-builder.ts`, `src/cli/compile-command.ts`, `src/cli/run-command.ts`,
`tests/unit/compiler.test.ts`, `tests/integration/compile-gate.test.ts` (new).
Dependency: `@cucumber/cucumber-expressions` (already installed transitively; declare it in
`devDependencies`).

```ts
// catalog.ts
export const STEP_EXPRESSIONS = [
  '{word} is using web target {string}',
  '{word} creates item {string} through the UI',
  '{word} approves the first item through the UI',
  '{word} proves item {string} after reload at API path {string} and in {word} session',
  ...
] as const
```
- `common.steps.ts` iterates `STEP_EXPRESSIONS` with `Given/When/Then` per a `STEP_DEFINITIONS`
  table `{expression, keyword, handler}` — one source of truth. No bare regexes.
- `step-linter.ts` uses `new CucumberExpression(expr, new ParameterTypeRegistry())` to match; delete
  the `navigate|click|enter|verify|actor ... uses target ...` patterns (they have no definitions).
- `compileContent`: after emitting the feature to `<out>/scenario.feature`, run
  `node_modules/.bin/cucumber-js --dry-run --format json:stdout <file>` with `NODE_OPTIONS=--import tsx`
  and `LYDIAN_MANIFEST` set (the explicit `json:stdout` must win over `cucumber.mjs`'s
  `format: ['progress']`; assert that in the test); any step with `status === 'undefined'` ⇒ exit 3,
  add a question `{step, question: 'No step definition matches: <text>', resolved: false}` and mark
  `@low-confidence`.
- `questions.json` entries gain `resolved: false`; `run` blocks when the feature has
  `@low-confidence` **or** `<feature>.questions.json` has any `resolved !== true`.
- `compile` regenerates `questions.json` (so fixing the text removes the question).

**Tests**
- `compile "actor applicant uses target web_portal"` ⇒ exit 3, question written, feature tagged.
- `compile` of a fully mapped feature ⇒ exit 0, `questions.json === []`, dry-run has no `undefined`.
- Remove the tag but keep an unresolved `questions.json` ⇒ `run` returns `blocked` without invoking
  the runner.
- `navigate to X` ⇒ exit 3 (no definition).

---

### T14 — Manifest and generator constraints (M-05)

**Files:** `src/core/manifest.ts`, `src/compiler/scenario-builder.ts`, `src/adapters/patrol-emitter.ts`,
`tests/unit/manifest.test.ts`, `tests/unit/typical-inputs.test.ts` (new or existing).

- `driver` is an enum per target type: web `[playwright, webdriverio, devtools]`; mobile_flutter
  `[marionette_mcp]`; mobile_native `[agent_device]`; desktop_native `[xaia11y, peekaboo]`; electron
  `[webdriverio_electron]`; http has no driver.
- `actors` must have ≥ 1 key; each `allowed_targets` ≥ 1 entry; ids match `^[a-z][a-z0-9_-]{0,63}$`.
- Replace regex interpolation in `scenario-builder` with token matching
  (`text.split(/\s+/).map(lower)` + `Set`), so `a.b` or `a+` cannot break matching.
- Patrol `quote`: escape `\`, `'`, `$` → `\$`, `\n` → `\\n`, `\r` → `\\r`, and strip other control chars.

**Tests:** each invalid manifest rejected with a precise message; actor/target names with regex
metacharacters compile; Patrol output has no raw `$`/newline.

---

### T15 — `pack-context` directory + containment (M-06)

**Files:** `src/evidence/context-pack.ts`, `src/cli/index.ts`, `tests/unit/context-pack.test.ts`.

- `--evidence` may be a directory: pick `<dir>/attempts/2/runner.log` → `attempts/1/runner.log` →
  any `steps/**/runner.log` → any `**/*.log`; none ⇒ `coverage_gap` with a clear reason.
- Containment: `const rel = relative(realpath(repoRoot), realpath(file))`; reject `rel.startsWith('..')`
  or `isAbsolute(rel)`; require `lstat(file).isFile()`.
- The CLI maps `EISDIR`/missing to `coverage_gap` (exit 2), never a stack trace.

**Tests:** evidence dir works; `/repo-evil` sibling rejected; symlink escape rejected; no `.log` ⇒
`coverage_gap`.

---

### T16 — Strict CLI options and error handling (M-10)

**Files:** `src/cli/options.ts` (new), `src/cli/index.ts`, `tests/unit/cli.test.ts`.

```ts
const SPEC: Record<Command, Record<string, 'value' | 'flag'>> = { ... }
export function parseOptions(command, args): Record<string, string | true>
```
- Unknown flag, duplicate flag, missing value, or `--flag` where a value is required ⇒ exit 2 with
  `Unknown option --x for run` / `Duplicate option --out` / `Missing value for --out`.
- `parseCliArgs` keeps command detection + `--help`.
- Wrap the whole `main` body per command in one try/catch that prints `error.message` (redacted) and
  returns 2; `ingest` startup included.

**Tests:** table for each malformed invocation; `doctor --json=x` rejected; `run --out` rejected;
ingest bind error returns 2 without an uncaught stack.

---

### T17 — Trimmer budget and protection (M-04)

**Files:** `src/evidence/trimmer.ts`, `tests/unit/trimmer.test.ts`.

- Protection is recursive: a nested HTTP error (`response.status >= 400`), a nested console error, a
  transcript/audio field anywhere in the tree.
- `linkedRequestId` closure to a fixpoint (BFS over `id`/`linkedRequestId`).
- At L2/L3 truncate string fields of essential events to 2 000 chars; if still > `maxChars`, drop
  non-essential first, then the oldest essential, and set `overflow: true` with an accurate `omitted`.
- The function must never return more than `maxChars` when `overflow` is false.

**Tests:** the reproduced 20 281-char case ⇒ ≤ 512 with `overflow: true` and an exact `omitted`;
a nested HAR 500 is protected; a 2-hop link is kept.

---

### T19 — ASF contract (C-03)

**Files:** `src/integrations/asf-bridge.ts`, `src/cli/index.ts` (`verify-asf`), `src/cli/attempt.ts`,
`tests/integration/asf-bridge.test.ts`, `tests/integration/asf-contract.test.ts` (new).

- `AsfVerifyBridge(runDir, runId)`:
  - `reportPath = process.env.EXPLORATORY_REPORT_PATH ?? join(runDir, 'logs/verify/browser-report.json')`;
  - write the report with `writeFileAtomic` (T08), `parseAsfReport` first;
  - **stop writing `defects.json`** (D11); keep `telemetry.jsonl` as local observability only.
- `verify-asf`: use `result.runtimeReport` from `runScenario` (no re-read of a guessed path).
  - `status !== 'passed'` ⇒ write `passed:false` + one bounded error, exit 1/2 per D1.
  - `status === 'passed'` but `visited` empty ⇒ write `passed:false`, return `coverage_gap`, exit 2,
    **never** `['/']`.
  - No `['/']` fabrication anywhere.
- Remove the "heartbeat keeps ASF's watchdog alive" claim from code comments.
- `asf-contract.test.ts`: `it.skipIf(!process.env.ASF_V6_REPO)`; spawn `python3 -c` that puts
  `<repo>/packages/asf-factory/src` on `sys.path`, imports `asf_factory.loop.verify`, and calls
  `_valid_browser_report(Path(report), 32)` on Lydian's output; assert `stdout.trim() === 'True'`.
  Skip (not fail) if the interpreter/deps are unavailable.

**Tests:** report lands at the exact path; schema matches; failing run writes `passed:false`; empty
visited ⇒ exit 2 and no passing report; `defects.json` is not created by Lydian.

---

### T20 — CI, suites, packaging (M-08, H-12, L-01)

**Files:** `vitest.config.ts`, `package.json`, `bin/lydian.ts`, `.github/workflows/ci.yml` (new),
`README.md` (install section only; full rewrite in T23), `tests/live/flutter-smoke.test.ts` (unchanged).

- `vitest.config.ts` → projects: `unit` (`tests/unit`), `integration` (`tests/integration`),
  `live` (`tests/live`). Scripts: `test` = unit+integration, `test:unit`, `test:integration`,
  `test:live`, `test:coverage`.
- Add `@vitest/coverage-v8` to `devDependencies`; thresholds for `src/core/**`: lines/statements/
  functions 100, branches 90.
- `package.json`: remove the **`bin` map only**; add `"engines": {"node": ">=22"}`; keep
  `private: true`. The `bin/lydian.ts` file itself stays as a dev entry and imports
  `../src/cli/index.ts` (do not delete it).
- `.github/workflows/ci.yml`: node 22, `npm ci`, typecheck, lint, `test:unit`,
  `npx playwright install --with-deps chromium`, `test:integration`, `build:recorder`,
  `npm audit --audit-level=high`.
- Document: "development-only tool; install with dev dependencies; no published executable".

**Tests/acceptance:** `npm run test:unit` succeeds with the network/browser suites excluded;
`npm run test:integration` succeeds locally; `npx tsx bin/lydian.ts --help` works; `node bin/lydian.ts`
is no longer claimed to work anywhere.

---

### T23 — Documentation and contracts (M-07, M-09)

**Files:** `README.md`, `PRD.md`, `RESEARCH_AND_TOOLING.md`, `IMPLEMENTATION_PLAN.md`, `ARCHITECTURE.md`,
`docs/STATUS.md` (new), `TOOLS.md` (only if the BrowserSkill ban needs restating).

1. `README.md`: what Lydian is, the 5-step loop, the verified quickstart (sandbox + run + compile),
   a status table with one row per wave (`done` only where `docs/STATUS.md` quotes a green command),
   and the same reading order as `AGENTS.md`.
2. `PRD.md`: rename `e2e` → `lydian`; mark exploratory mode **deferred** (remove it from FR-5's current
   promise); replace the watchdog sentence with "ASF's watchdog is in-process; `telemetry.jsonl` is
   local observability".
3. `RESEARCH_AND_TOOLING.md`: remove the conditional BrowserSkill allowance (it contradicts `AGENTS.md`).
4. `IMPLEMENTATION_PLAN.md`: checklist becomes evidence-backed (`[x]` only where the acceptance command
   is quoted); mark phases 3–6 as not started; update the ASF contract description (paths, ownership,
   no dossier writing, no fingerprint imitation).
5. `docs/STATUS.md`: per wave, the exact commands run and their output summary.
6. `ARCHITECTURE.md`: evidence layout (D8), status transport (D2), manifest-driven registry (D3/D4).

**Acceptance:** no doc claims a behaviour that is not covered by a green test command; grep for
`exploratory`, `BrowserSkill`, `e2e` in the docs and justify each remaining hit.

---

### T21 — Recorder fidelity (H-10) — **PHASE 5, DO NOT START**

Prerequisites: T12 merged, a throwaway Chrome profile, and the user's explicit go-ahead.

Checklist (each is a separate commit):
1. Reinject the page listener on `tabs.onUpdated` (`status === 'complete'`) and after in-page
   navigations; keep `window.__lydianRecorder` idempotent.
2. Capture `input` (debounced 300 ms) as well as `change`; record `value` only when the user enables
   "record values" (default **off**), and never for sensitive fields (D17).
3. Stable selectors: `[data-testid]` → `#id` → `name` → an `nth-of-type` path from the nearest id.
4. Capture `Network.getResponseBody` by `requestId` (skip binary/large), request/response headers,
   timing, console `text`/level, `Runtime.exceptionThrown` stacks; bound each item.
5. Persist `activeTabId/events/network/screenshots` in `chrome.storage.session` and rehydrate.
6. Limits: audio ≤ 10 min / 50 MB, archive ≤ 50 MB, abort with a message (no silent truncation).
7. Sensitivity from label/placeholder/aria + type/name/id/autocomplete; masking rectangles in
   screenshots for sensitive fields.
8. Profile: `~/Library/Application Support/Lydian/recorder-profile` (0700); no shared `/tmp`.
9. Quarantine: move `recorder-ingest/**` to `~/.lydian/quarantine/<timestamp>/` and add
   `recorder-ingest/` to `.gitignore`; report what was moved (do not inspect contents).

---

### T22 — Non-web transports (H-05) — **PHASE 3/4, DO NOT START**

Prerequisites: T03/T19 green, a real device/emulator/desktop app available, and an explicit go-ahead.

1. `McpStdioClient`: `initialize` → `notifications/initialized` → `tools/call`; drain stderr into a
   bounded ring buffer; per-call deadline (default 30 s) that rejects and deletes the pending entry;
   reject on `exit` and `error`.
2. `WebDevToolsEvidence`: `Network.getResponseBody` with a real `requestId`; subscribe to
   `Runtime.consoleAPICalled`/`Runtime.exceptionThrown` as events, not commands.
3. `FlutterMobileAdapter`: keep the transport-provided session/device identity (no `randomUUID` as the
   remote session); allocate one device per actor; map adapter failures to `OfficialStatusError`.
4. `DesktopNativeAdapter`: same identity rule; keep the accessibility-permission → `blocked` mapping.
5. Patrol: escape/validate before emission; wire the emitter into the Flutter regression path.
6. Visual fallback: wire `@visual` into the Cucumber step (`src/adapters/desktop-visual-fallback.ts`
   gains a production caller) and persist before/after snapshots through the bundler.
7. State model: move the actor guard into the machine (`guard: ({event}) => event.actor === 'reviewer'`)
   and delete the wrapper's duplicated check.
8. `startSttAdapter` (H-06 STT half): token auth, Host/Origin checks, one concurrent transcription,
   a body limit, and an `ffmpeg` timeout. Wire it to the recorder only after the limits exist.

---

## 5. Coverage matrix (kept finding → task)

| Finding | Task(s) |
|---|---|
| C-01 | T05 (enabled by T04) |
| C-02 | T03 |
| C-03 | T19 (report/convention); T07 (fingerprint separation); T23 (docs) |
| C-04 | T02 (enabled by T01) |
| H-01 | T04 |
| H-02 | T07 |
| H-03 | T03 (delete fabricated test) + T05 (real proof) + T18 |
| H-04 | T13 |
| H-05 | T03 (reachable part) + T22 (gated) |
| H-06 | T12 (+ T22 for STT when wired) |
| H-07 | T11 |
| H-08 | T06 |
| H-09 | T01 |
| H-10 | T21 (gated) |
| H-11 | T18 |
| H-12 | T20 |
| M-01 | T09 |
| M-02 | T10 |
| M-03 | T08 |
| M-04 | T17 |
| M-05 | T14 |
| M-06 | T15 |
| M-07 | T23 (+ T16 rejects the flag) |
| M-08 | T20 |
| M-09 | T23 |
| M-10 | T16 |
| L-01 | T20 |
| L-02 | T08 |

---

## 6. Definition of done per wave

**Wave A — trust restored (the only wave that changes the Go/No-Go verdict for web)**

```sh
npm run typecheck && npm run lint && npm test
npx vitest run tests/integration/seeded-bugs-acceptance.test.ts
npx vitest run tests/integration/exact-proof.test.ts
npx vitest run tests/integration/reconfirm.test.ts
```

- all 5 seeded bug ids (6 variants: 1a, 1b, 2, 3, 4, 5) produce `failed`; bug 2 with `--reconfirm`
  ⇒ `confirmed_defect`;
- every failure has step/line/attempt evidence and a typed fingerprint;
- `coverage_gap` never appears where a real assertion failed, and `passed` never appears for a
  malformed report, a duplicate title, a stale state, or an unsupported target;
- no fabricated route or proof boolean remains in `tests/`.

**Wave B — safe to accept real recordings**: T08–T12 green; the redaction table is fully green; the
ingest rejects unauthenticated/cross-origin/bomb archives.

**Wave C — contract + compiler**: T13–T19 green; `verify-asf` output passes the upstream validator
(contract test) or the test is skipped with a printed reason; `compile` can no longer exit 0 on an
undefined step.

**Wave D — operable repo**: CI green on a fresh clone; `docs/STATUS.md` matches the commands.

---

## 7. Stop-and-ask list (the model must not decide these alone)

1. Changing the `reset_hook` manifest format in a way that breaks an existing external manifest
   (other than `sandbox`/`spot`).
2. Adding or removing a published package entry point or license.
3. Deleting anything under `recorder-ingest/` or touching user data (T21 quarantines only).
4. Choosing to implement exploratory mode instead of deferring it.
5. Any need to weaken `AGENTS.md` rule 2 (no false pass) to make a test green.

---

## 8. Paste-ready kickoff prompt

> You are implementing `REMEDIATION_PLAN.md` in `/Users/moeini/Dev/lydian`. Read `AGENTS.md`, then
> `REMEDIATION_PLAN.md` sections 0–2 and the card for the next unfinished task in
> `docs/plan-progress.md`. Follow the task exactly: red test first (show the failure), minimal
> implementation, task acceptance command, one commit per step, update the progress ledger. Do not
> start `T21`/`T22`. If a test fails for a reason the card does not predict, stop and report instead of
> improvising. Report: files, red output, green output, risks.
