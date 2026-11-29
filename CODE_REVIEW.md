# Lydian Comprehensive Code Review

- **Review date:** 2026-11-29
- **Reviewed commit:** `604bba1f2e5ebdb87fabab5f4813be756e23c02c`
- **Branch:** `main`
- **Scope:** all tracked TypeScript/JavaScript source, Cucumber steps, tests, manifests, features, recorder extension, build/CLI configuration, project documentation, and the consumed `asf-v6` verification contract.
- **Method:** static review, targeted runtime probes, full local test suite, typecheck, lint, recorder build, dependency audit, and cross-repository contract inspection.
- **Change made by this review:** this report only. Application code was not modified.

## 1. Executive verdict

**No-Go for the documented MVP/PoC acceptance criteria.** The repository is a useful web-sandbox foundation, but it does not yet satisfy the central product promises: zero false-pass specification execution, manifest-driven multi-platform routing, complete per-step evidence, reliable recording-to-Gherkin compilation, and drop-in `asf-v6` verification.

The most serious problems are not stylistic:

1. The four-layer proof can pass without proving the required entity state.
2. Unknown targets silently become Playwright web targets, and actor permissions are not enforced.
3. `verify-asf` writes files where `asf-v6` does not read them and uses an incompatible defect schema.
4. The runtime-report trust boundary can accept malformed or internally inconsistent passing reports.

The review recorded **4 Critical, 12 High, 10 Medium, and 2 Low findings**. Several High findings are release blockers for the affected feature even though they are not globally exploitable in every configuration.

## 2. Verification receipts

| Check | Result | Notes |
|---|---|---|
| `npm test` | Pass | 30 files passed, 1 skipped; 52 tests passed, 1 skipped; approximately 35 seconds. The skipped test is the optional live Flutter smoke test. |
| `npm run typecheck` | Pass | Strict TypeScript configuration passes. |
| `npm run lint` | Pass | ESLint passes. |
| `npm run build:recorder` | Pass | All four recorder bundles build. |
| `npm audit --json` | Pass | 0 known vulnerabilities reported across 296 dependencies. |
| `doctor --manifest manifests/sandbox.manifest.yaml --json` | Pass | Manifest valid. `yek`, `whisper-server`, and `xa11y` are unavailable on this machine. |
| `bash -n scripts/launch-recorder-profile.sh` | Pass | Shell syntax valid. |
| `git diff --check` | Pass | No whitespace errors. |
| `node bin/lydian.ts --help` | **Fail** | `ERR_MODULE_NOT_FOUND` for `src/cli/index.js`; only the `tsx` wrapper works. |
| Compile `actor applicant uses target web_portal` | **Incorrect success** | Exit code 0 and a generated feature containing a step with no Cucumber definition. |
| `run --mode exploratory` | **Unsupported** | Exit code 2 despite being part of the documented CLI contract. |
| Direct XState applicant approval | **Invariant bypass** | Exported machine reaches `approved`. |
| `defectFingerprint(undefined)` | **Crash** | Throws instead of producing a deterministic value or validation error. |
| `pack-context --evidence tests` | **Fail** | `EISDIR`; the command treats an evidence directory as a text file. |

## 3. Requirement coverage

| Requirement | Current assessment | Evidence |
|---|---|---|
| FR-1: voice/text to reliable Gherkin with ambiguity questions | **Partial / unsafe** | Deterministic heuristics only; incomplete IR; accepted steps can be undefined; questions can be bypassed by removing a tag; ingest does not invoke compilation. |
| FR-2: shared context across platforms | **Partial** | `SharedTestContext` and interpolation exist, but production steps do not store or interpolate `$item_id`. |
| FR-3: isolated multi-actor sessions | **Web only** | Playwright contexts are isolated. Non-web session identity and per-actor device allocation are not implemented. |
| FR-4: model-based negative paths | **Not integrated** | Authorization lives in a wrapper, not the exported machine; the machine has no production caller. |
| FR-5: spec/exploratory modes and four-layer proof | **Fails core invariant** | Proof checks title/substrings rather than exact state; exploratory mode is rejected; malformed reports can pass. |
| FR-6: precision driver routing | **Not implemented** | The production registry starts empty and falls back to web for every unknown target. |
| FR-7: unified evidence and three-role loop | **Partial** | Evidence is actor-level and incomplete; non-web evidence is discarded; role separation is procedural rather than enforced. |
| ASF integration | **Incompatible** | Wrong output paths, wrong defect schema, incompatible fingerprint contract, and fabricated fallback routes. |
| Self-hosted and data-safe operation | **Partial** | Local defaults and no cloud-sharing code are strengths; ingest auth, redaction, recorder data handling, and reset safety are insufficient. |
| Reproducible acceptance | **Not demonstrated** | Seeded tests accept any nonzero child exit; real mobile/desktop/Spot acceptance is absent. |

## 4. Critical findings

### C-01 — Four-layer proof can pass without proving the required state

**Evidence:** `src/steps/common.steps.ts:42-59`, `src/adapters/web-playwright.ts:27-29,60-67`, `src/steps/world.ts:88-92`.

The UI and counterpart-session checks only ask whether the item title appears somewhere on the page. The API check performs substring matching against a response already filtered by the test. The proof does not assert the created item ID or `status: "approved"`, and it does not verify the audit trail.

Network evidence is cumulative for the whole browser session. A historical 403 can satisfy a negative proof even when the current unauthorized attempt behaved differently. Counterpart-session reload traffic is not included in the primary proof window.

**Impact:** stale `pending_review` state, duplicate titles, old matching records, or unrelated traffic can produce a false pass. This directly violates the project's most important invariant.

**Required fix:** carry the created entity ID through `SharedTestContext`; assert exact ID and state in scoped UI elements, parsed API JSON, audit records, and the opposite session; scope network/console evidence to the operation being proved.

### C-02 — Manifest-driven routing and actor authorization are absent

**Evidence:** `src/cli/run-command.ts:30-31,51-57`, `src/steps/world.ts:23-42`, `src/core/manifest.ts:17`.

`runScenario` extracts only the first web URL. The Cucumber world starts with an empty registry and creates a `WebPlaywrightAdapter` for every unknown target. Configured target types, drivers, actor roles, and `allowed_targets` are not used.

**Impact:** mobile, desktop, and HTTP targets can execute against the web application or fail unpredictably. Forbidden actor/target combinations are accepted. Evidence can be labeled as a platform that was never exercised.

**Required fix:** construct and inject a registry from the validated manifest, register concrete adapters by target type, enforce `allowed_targets`, support multiple targets per actor, and fail closed with `blocked` or `coverage_gap` for unsupported configurations.

### C-03 — ASF output paths, defect schema, and fingerprint contract are incompatible

**Evidence:** `src/cli/index.ts:130-153`, `src/integrations/asf-bridge.ts:28-30`, `../asf-v6/packages/asf-factory/src/asf_factory/loop/verify.py:91-98,263-266`, `../asf-v6/packages/asf-factory/src/asf_factory/loop/shrink.py:65-75`.

Lydian writes `<run-dir>/verify-report.json` and an array-valued `<run-dir>/defects.json`. ASF reads `<run-dir>/logs/verify/browser-report.json` and owns an object-shaped dossier at `logs/verify/defects.json`. ASF also computes its own normalized 16-character SHA-1 fingerprint; Lydian writes full `sha256:` fingerprints.

When route evidence is absent, `verify-asf` fabricates `['/']` for both `routes` and `visited` (`src/cli/index.ts:139-140`). The evidence heartbeat is not an ASF watchdog input; the upstream watchdog uses its own state/telemetry subsystem.

**Impact:** ASF can report missing evidence after a successful Lydian run, the defect circuit breaker receives no compatible dossier, and route evidence can be fictitious.

**Required fix:** honor `EXPLORATORY_REPORT_PATH`, write the exact upstream paths and schemas, remove fabricated routes, and add a cross-repository contract test against `_valid_browser_report()` and the defect dossier format.

### C-04 — Runtime-report validation permits false passes

**Evidence:** `src/cli/run-command.ts:67-70`, `src/core/status.ts:9-13`, `src/steps/world.ts:88-92`.

If the runner writes JSON `null`, `false`, or `0`, the truthiness guard skips validation and the run can remain `passed`. Objects with `passed: true`, empty `visited`, nonempty `errors`, or runtime-log evidence are also accepted. `RunSummarySchema` is defined but never applied to generated summaries.

**Impact:** a malformed or compromised runner report can cross the pass/fail trust boundary without four-layer evidence.

**Required fix:** parse into `unknown`, validate a strict schema and cross-field invariants, require nonempty bounded route evidence and completed proofs, and validate the final summary before persistence.

## 5. High findings

### H-01 — Evidence bundles do not satisfy the documented contract

**Evidence:** `src/steps/world.ts:44-92`, `src/cli/run-command.ts:111-120`, `src/steps/common.steps.ts:16-20,57`, `src/evidence/trimmer.ts:25-54`.

Evidence is collected at actor teardown rather than per Gherkin step. Feature line numbers, reliable step IDs, actor/target defect fields, proof layers, and before/after artifacts are missing or collide. Non-web widget trees, runtime errors, device logs, Electron stacks, and desktop logs are discarded. The L0-L3 trimmer has no production caller.

**Impact:** failures cannot be reliably reconstructed or investigated, and `Evidence Completeness = 100%` is not met.

**Required fix:** add Cucumber step hooks with pickle/step/line metadata, capture before/after evidence per step and attempt, persist every adapter evidence type, and generate the required L3 investigation view.

### H-02 — Reconfirmation overwrites the original failure and uses unstable fingerprints

**Evidence:** `src/cli/run-command.ts:84-105,113-120`, `src/core/status.ts:21-30`, `src/core/reconfirm.ts:7-11`.

Both attempts reuse the same report and evidence paths. A passing second attempt can leave `summary.json` as `inconclusive` while the retained runtime report says `passed: true`. Fingerprints include the whole runtime report and runner output; dynamic IDs, ports, timestamps, paths, and changing messages can make the same defect inconclusive. Normal runs do not execute `reset_hook`.

**Impact:** the evidence required to distinguish flakiness from a real defect is destroyed, and `confirmed_defect` is unreliable.

**Required fix:** use separate attempt directories, preserve both reports, fingerprint typed failure identity rather than whole reports, and define reset-before-every-deterministic-run semantics.

### H-03 — Cross-platform integration fabricates proof and does not exercise production context wiring

**Evidence:** `tests/integration/cross-platform-web-mobile.test.ts:21-39,72-85`, `src/core/context.ts:25-38`.

The fake mobile transport changes backend state with direct `fetch`, which is prohibited in Specification Mode. `networkClean` and `crossSessionMatches` are hard-coded to `true`. No `.feature` is executed and no mobile UI is used. Production steps never store `$item_id` or call `interpolate()`.

**Impact:** the test can remain green while the actual cross-platform requirement is broken.

**Required fix:** execute one real feature through production web and mobile adapters, perform approval through the UI transport, calculate every proof layer from observations, and mark unsupported live coverage as `coverage_gap`.

### H-04 — Compiler, linter, and low-confidence lifecycle do not satisfy FR-1

**Evidence:** `src/compiler/step-linter.ts:1-16`, `src/compiler/scenario-builder.ts:30-55`, `src/cli/compile-command.ts:40-78`, `src/cli/index.ts:111-121`, `PRD.md:34-36`.

The linter accepts generic `navigate`, `click`, `enter`, `verify`, and `actor ... uses target ...` patterns with no Cucumber definitions. The intermediate scenario lacks actors, applications, entities, states, and structured questions. Low confidence is raised only for a missing actor or empty text. Per-step confidence is reduced to a scenario-wide tag, and deleting the tag bypasses execution blocking because `questions.json` is not consulted. `ingest` only stores archives and never invokes compilation.

**Impact:** the compiler can return success for a feature that cannot execute, and ambiguous business rules can appear confident.

**Required fix:** use one typed step catalog for linting and Cucumber definitions, validate with a Cucumber dry-run, implement the required IR and question-resolution lifecycle, and wire ingest to compilation.

### H-05 — Non-web transports, debugging helpers, and state model are unintegrated scaffolding

**Evidence:** `src/adapters/mcp-client.ts:12-36`, `src/adapters/mobile-flutter.ts:8-14`, `src/adapters/desktop-native.ts:47-62`, `src/adapters/web-devtools.ts:6-10`, `src/core/state-model.ts:6-28`, `src/adapters/desktop-visual-fallback.ts:5-12`, `package.json:18-35`.

The MCP client sends arbitrary methods without the MCP initialization and `tools/call` handshake, does not consume stderr, and has no request deadline. Non-web adapters discard backend session/device identity. `Network.getResponseBody` is called without a request ID and `Runtime.consoleAPICalled` is treated as a command rather than an event. The exported state machine allows direct applicant approval; guards exist only in a wrapper. Visual fallback and Patrol emission have no production callers.

**Impact:** documented Flutter, native mobile, desktop, Electron, DevTools, and model-based capabilities are not operational.

**Required fix:** implement protocol-correct transports, retain backend session identity, allocate devices per actor, integrate runtime fallback and state guards, and gate unsupported targets explicitly until live acceptance exists.

### H-06 — Loopback ingest/STT services lack authentication and resource controls

**Evidence:** `src/compiler/ingest-server.ts:27-43,69`, `src/compiler/stt-adapter.ts:47-69`, `src/cli/compile-command.ts:34`, `recorder-extension/src/sidepanel.js:63-65`.

Binding to `127.0.0.1` does not authenticate callers. There is no token, Host/Origin validation, media-type enforcement, rate limit, or concurrency bound. A local process can impersonate ingest, and malicious web pages can issue blind POSTs. ZIP archives are fully inflated with `unzipSync()` before expanded-size checks; direct `compile --recording` has no archive limit. STT can launch unbounded concurrent `ffmpeg` processes.

**Impact:** local data exfiltration, denial of service, memory exhaustion, and CPU abuse are possible.

**Required fix:** require a random per-server token, validate Host/Origin and content type, pin the extension endpoint, bound concurrency and media size, and preflight or stream ZIP decompression with entry-count, per-entry, total-size, and ratio limits.

### H-07 — Redaction misses major secret formats and several sinks bypass it

**Evidence:** `src/evidence/redact.ts:1-22`, `src/integrations/asf-bridge.ts:25-30`, `src/cli/run-command.ts:64`, `src/cli/index.ts:95`, `src/cli/compile-command.ts:60-76`, `src/evidence/context-pack.ts:22-23`.

The redactor misses HAR cookie arrays, `private_key`, `passwd`, URL userinfo passwords, raw JWTs, and generic PII. `defects.json` is built from unredacted errors. Raw runner output is returned and printed. Compiled features/questions preserve raw text and recorded values. Context packs can include repository secrets.

**Impact:** credentials and test data can leak into files, CI logs, reports, or investigation context despite the documented safety rule.

**Required fix:** use schema-aware HAR/API redaction, cover cookies/query/userinfo/PEM/JWT/common credential fields, and route every file/stdout/stderr sink through a single sanitized persistence boundary.

### H-08 — `reset_hook` is arbitrary shell execution with unsafe defaults

**Evidence:** `src/cli/run-command.ts:124-131`, `src/core/manifest.ts:15`, `manifests/spot.manifest.yaml:2`.

Non-HTTP hooks execute through `sh -lc` with no timeout, environment allowlist, or project directory. The Spot hook runs destructive `migrate:fresh --seed` from Lydian's working directory. An absolute URL or `POST //host/path` overrides the configured reset origin.

**Impact:** a modified manifest can execute arbitrary commands, destructive reset can target the wrong environment, and reset URLs can enable unintended SSRF.

**Required fix:** replace shell strings with structured command/argument/cwd/environment configuration, enforce timeouts and test-environment guards, and constrain HTTP resets to the configured origin.

### H-09 — Official environment statuses collapse into generic failures

**Evidence:** `src/cli/run-command.ts:60-68`, `src/adapters/mobile-flutter.ts:13-15`, `src/adapters/desktop-native.ts:59-70`.

Adapter statuses are converted into generic exceptions. The runner classifies failures from `details.message` only, not structured stdout/stderr or adapter outcomes. Explicit `coverage_gap` errors can become `failed`, while any message containing "blocked" becomes `blocked`; missing files are also treated as environment blocks.

**Impact:** reports confuse infrastructure limitations with product defects and violate the seven-status contract.

**Required fix:** preserve typed adapter and runner errors through Cucumber and classify configuration, environment, assertion, and defect outcomes structurally.

### H-10 — Recorder fidelity and data-safety controls are insufficient

**Evidence:** `recorder-extension/src/background.js:28-59,67-113`, `recorder-extension/src/sidepanel.js:42-68`, `recorder-extension/src/offscreen.js:31-51`, `scripts/launch-recorder-profile.sh:6,15-18`.

The page listener is injected once and is not restored after navigation. Typing is observed only through `change`; fallback selectors are not replay-unique. Network bodies, headers, timing, console text, and exception stacks are discarded. MV3 service-worker globals are volatile. Audio and archives are assembled in memory without duration/size limits. Sensitivity detection ignores labels and placeholders, screenshots/audio are stored raw, and the profile uses a predictable shared `/tmp` path.

Ignored `recorder-ingest/` artifacts already contain screenshots, HAR files, and approximately 429 KB of audio from prior sessions. Their semantic contents were not audited during this review.

**Impact:** recordings can silently lose actions, cannot support deep investigation, and may retain sensitive real-world data contrary to the synthetic-data policy.

**Required fix:** persist and restore recorder lifecycle state, reinject after navigation, capture stable selectors and complete technical evidence, default to not recording values, mask sensitive regions, enforce limits, use a secure per-user profile directory, and quarantine/remove existing captures through the appropriate data-handling process.

### H-11 — Seeded-bug acceptance counts any child failure as detection

**Evidence:** `tests/integration/cucumber-runner.test.ts:30-48`, `tests/fixtures/sandbox-web/server.ts:54-59`, `tests/fixtures/sandbox-web/store.ts:6,15-20`.

The seeded tests invoke Cucumber directly and accept any nonzero exit. They do not assert `failed` versus `confirmed_defect`, fingerprint, failing proof layer, or evidence completeness. Missing browsers, timeouts, and runner errors therefore count as detected defects. Seeded bug 1 does not implement the documented prerequisite-X/page-C bypass, and the audit record has no approval timestamp. The planned `seeded-bugs-acceptance.test.ts` is absent.

**Impact:** the reported 5/5 seeded failure result is not proof of the PRD's Bug Recall or Zero False-Pass metrics.

**Required fix:** preflight the runner, execute through `runScenario`, assert exact official statuses and complete evidence, implement the missing prerequisite scenario, and add audit identity/time assertions.

### H-12 — The declared npm executable is broken and runtime dependencies are dev-only

**Evidence:** `package.json:6-16,18-35`, `bin/lydian.ts:1-4`, `cucumber.mjs:1-5`.

`bin/lydian.ts` imports `../src/cli/index.js`, which does not exist in a source checkout. `node bin/lydian.ts --help` fails; `npm run lydian` masks the problem through `tsx`. Cucumber, Playwright, XState, and `tsx` are runtime imports but devDependencies. TypeScript Cucumber loading depends on ad hoc `NODE_OPTIONS`.

**Impact:** the package's declared executable and production-only installation are not usable.

**Required fix:** build JavaScript artifacts and point `bin` at a built wrapper, or provide a portable TS-loading wrapper; move runtime imports to dependencies and add build/prepack/engine smoke tests.

## 6. Medium findings

### M-01 — Web session lifecycle has races and cleanup leaks

**Evidence:** `src/adapters/web-playwright.ts:22-32,81-90`, `src/core/context.ts:13-22`, `src/steps/world.ts:73-79`.

Concurrent first sessions can each launch a browser; one reference is overwritten. Repeating `actor:target` overwrites maps without closing the old session. Failure after context creation can leak the context, and teardown suppresses close failures.

**Fix:** serialize browser startup, reject or close duplicate sessions, clean partial startup in `finally`, and propagate teardown failures.

### M-02 — Telemetry and subprocess supervision can hide hangs

**Evidence:** `src/cli/run-command.ts:36-38,57,107-120,131`.

Heartbeat writes are fire-and-forget; rejected writes can become unhandled rejections. Heartbeats continue while a child is hung. Cucumber and reset hooks have no overall deadline, and in-flight telemetry writes are not explicitly flushed.

**Fix:** serialize and await telemetry, handle write failures, add child-process cancellation and hard timeouts, and make heartbeats progress-aware.

### M-03 — Evidence filesystem boundaries, atomicity, and integrity are incomplete

**Evidence:** `src/evidence/bundler.ts:7-30`, `src/steps/world.ts:67-92`, `src/cli/compile-command.ts:73-77`, `src/compiler/ingest-server.ts:46-61`.

Paths are joined without containment checks. Predictable temporary names can collide or follow pre-created symlinks. Most screenshots, HAR, assertions, compiler outputs, and ingest files are written directly. There is no final hash manifest, and archive/screenshot names can collide.

**Fix:** use contained path resolution, random exclusive temporary files, one atomic writer, staged multi-file publication, collision-free names, and a SHA-256 evidence manifest.

### M-04 — The trimmer does not guarantee its budget or protection rules

**Evidence:** `src/evidence/trimmer.ts:7-14,27-53`.

Protection checks only top-level fields, misses nested HAR/console errors, and follows only one request-link hop. If protected events alone exceed `maxChars`, the result remains oversized.

**Fix:** classify protected content recursively, compute transitive links, and define bounded representations or explicit overflow status for indispensable evidence.

### M-05 — Manifest, regex, and code-generation inputs are insufficiently constrained

**Evidence:** `src/core/manifest.ts:5-18`, `src/compiler/scenario-builder.ts:9-10,38`, `src/adapters/patrol-emitter.ts:3-12`.

Drivers are arbitrary strings and actors may be empty. Actor/target names are interpolated into regular expressions without escaping. Patrol quoting does not escape Dart `$` interpolation, newlines, or control characters.

**Fix:** enumerate supported drivers, require usable actors/targets, validate identifiers, escape or avoid regex interpolation, and use safe structured code generation.

### M-06 — `pack-context` mishandles directories and repository containment

**Evidence:** `src/cli/index.ts:99-108`, `src/evidence/context-pack.ts:15-23`.

The CLI reads `--evidence` as a file, so an evidence directory fails with `EISDIR`. Containment uses `startsWith(repoRoot)`, allowing sibling paths such as `/repo-evil` and symlink escapes.

**Fix:** discover stack/runtime files inside the bundle and use resolved `path.relative()` containment with regular-file and symlink checks.

### M-07 — Exploratory mode is documented but rejected; proof mode has no effect

**Evidence:** `src/cli/index.ts:87-92`, `src/core/proof-gate.ts:7-17`.

The CLI rejects `--mode exploratory`. `ProofGate.verify()` returns identical logic for both modes, making the mode contract misleading.

**Fix:** implement and propagate exploratory semantics or remove the unsupported public contract.

### M-08 — Test separation, CI enforcement, and coverage gates are absent

**Evidence:** `vitest.config.ts:5`, `package.json:10,16`, `IMPLEMENTATION_PLAN.md:30,225`.

`npm test` includes unit, integration, browser, and live paths. If Flutter variables are present, normal CI can start a real device test. No GitHub Actions workflow or coverage threshold enforces the phase-0 100% core coverage requirement.

**Fix:** create separate unit/integration/live projects and scripts, add CI for typecheck/lint/tests/audit/recorder build, and enforce coverage on core modules.

### M-09 — Documentation and governance are stale or contradictory

**Evidence:** `README.md:3,13`, `PRD.md:70`, `RESEARCH_AND_TOOLING.md:57`, `IMPLEMENTATION_PLAN.md:459-465`.

The README still describes a documentation-only repository and gives a study order that conflicts with `AGENTS.md`. PRD still calls the system `e2e`. Research conditionally permits BrowserSkill despite the absolute repository ban. The implementation checklist remains unchecked despite substantial implementation.

**Fix:** update documentation to reflect actual scope, remove conflicting tool guidance, and maintain an evidence-backed phase checklist.

### M-10 — CLI option parsing and top-level error handling are lax

**Evidence:** `src/cli/index.ts:9-14,38-44,111-121`.

Unknown flags are ignored, duplicate flags use the first value, and a missing `--mode` value silently defaults to `spec`. Ingest startup errors occur outside the command's error handler and can print an uncaught stack trace.

**Fix:** use strict option schemas, reject unknown/duplicate/missing values, and wrap every command in consistent error handling and exit-code mapping.

## 7. Low findings

### L-01 — Package and repository metadata do not match the declared executable

**Evidence:** `package.json`, `npm pack --dry-run --json`, repository root.

The package is private but declares a bin and has no `engines`, `files`, build/prepack pipeline, license, security policy, or contribution guide. A dry-run package contains 93 entries, including source, tests, and documentation.

**Fix:** decide whether Lydian is source-only or distributable, then align metadata and packaging with that decision.

### L-02 — ASF report persistence is not atomic and does not tighten existing permissions

**Evidence:** `src/integrations/asf-bridge.ts:24-30`.

`writeFile` replaces the report directly. The `0600` mode applies only when creating a new file; an existing permissive file is not chmodded.

**Fix:** use the shared atomic writer and explicitly enforce restrictive permissions on existing sensitive files.

## 8. Strengths worth preserving

- Strict TypeScript settings, clean lint/typecheck, small focused source files, and a six-method `TargetAdapter` contract.
- Independent Playwright `BrowserContext`s for web actors and a shared correlation header.
- Manifest parsing rejects unknown fields and invalid actor-target references.
- Unresolved `@low-confidence` features are blocked before execution, although the question lifecycle needs strengthening.
- `ProofGate` correctly requires all four boolean inputs; the problem is the quality of the observations supplied to it.
- Evidence JSON uses temporary-file-plus-rename, restrictive creation modes, and basic recursive redaction.
- ASF report bounds and passing-report invariants are explicitly validated in the bridge.
- No forbidden runtime dependencies were found, and `npm audit` reports no known vulnerabilities.
- Local-only defaults, loopback server binding, and absence of cloud-sharing code are good foundations.
- Primitive unit tests cover context, status, proof, manifest, redaction, trimmer, adapters, and compiler behavior.

## 9. Recommended remediation order

### P0: restore trust in pass/fail and integration contracts

1. Fix C-04 with strict runtime and summary schemas.
2. Fix C-01 with exact entity/state/audit assertions and operation-scoped network evidence.
3. Fix C-02 with manifest-driven adapters and actor authorization.
4. Fix C-03 with the real ASF paths, schemas, fingerprints, and a cross-repository contract test.
5. Fix H-06 and H-07 before accepting real recordings or sensitive evidence.
6. Replace H-08 shell hooks with structured, bounded, test-only reset commands.

### P1: make the documented workflow real

7. Implement per-step, per-attempt evidence and preserve reconfirmation artifacts.
8. Connect `SharedTestContext` to production steps and replace the fabricated cross-platform test.
9. Unify compiler/linter/Cucumber definitions and implement the question-resolution lifecycle.
10. Implement real MCP/platform transports or explicitly mark those targets unsupported.
11. Repair recorder navigation/evidence fidelity and remove or quarantine existing captures.
12. Replace seeded exit-code tests with exact status/evidence acceptance tests.

### P2: make the repository operable and maintainable

13. Fix the npm executable and runtime dependency classification.
14. Separate unit/integration/live suites and add CI plus coverage gates.
15. Harden evidence paths, atomic writes, process supervision, and `pack-context`.
16. Reconcile documentation, phase status, tool policy, and package metadata.

## 10. Review limitations

- No real Flutter device, native mobile device, desktop application, Electron application, Whisper server, `yek`, or `xa11y` was available for live validation.
- The Spot reference remains an intentionally blocked placeholder; no real Spot workflow was executed.
- Existing recorder screenshots/audio were not semantically inspected for secrets or PII.
- ASF compatibility was verified by inspecting the actual upstream Python implementation; the Python validator was not invoked as part of this review.
- The local test suite passes, but passing tests do not compensate for the missing production wiring and weak acceptance assertions described above.
