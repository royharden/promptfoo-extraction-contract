# Deterministic extraction contract

Standalone, user-owned Promptfoo integration using synthetic outputs. Upstream was
inspected read-only at `1b4dff170a589a31bbd57d4878e1abc59ef80655`.
The tested dependency is the separately selected **npm release `promptfoo@0.125.1`**,
not a build from that commit. `package-lock.json` pins its resolved dependency graph.

Use Node.js >=22.22.0 and npm 11. From this directory:

```powershell
npm ci --no-audit --no-fund
npm test
```

Installation uses the public npm registry. Verification uses the installed local CLI
entrypoint from its package metadata, without `npx`, external models, keys or servers.
`verify.cjs` sets `PROMPTFOO_DISABLE_TELEMETRY=1`, `PROMPTFOO_DISABLE_UPDATE=1`, and
`PROMPTFOO_DISABLE_REMOTE_GENERATION=1` in each child process. It supplies a small
environment allowlist and puts config, logs, and raw results in a fresh `.runs/` folder.
Nothing is written to the user's Promptfoo configuration. Even `--no-write` can create
local internal database files; these stay inside that run's config directory.

| Fixture | Full schema | Evidence requirement removed |
| --- | --- | --- |
| valid-evidence | Pass | Not run |
| malformed-json | Fail: invalid JSON | Not run |
| missing-value | Fail: required value | Not run |
| missing-evidence-control | Fail: required evidenceRef | Pass |

The positive-only CLI run must exit 0; each full matrix must exit 100 with one pass,
three assertion failures, and zero evaluation errors. The evidence-removed control
must exit 0. A missing result, wrong exit, unexpected provider error, wrong output,
missing assertion or changed result shape fails verification. Two uncached full
runs must agree exactly on output, pass/fail, score and reason.

`is-json` receives an inline schema in `defaultTest.assert[].value`. The CLI loads
`tests: file://./cases.json` relative to the config. On this release JSON reports
contain `results.version=3`, `results.stats`, and `results.results[]` with `success`,
`failureReason`, `response.output`, `testCase.description` and `gradingResult`.
These paths and exit codes were confirmed by execution before encoding the runner.

The preloader `offline.cjs` blocks JS HTTP(S), fetch, sockets, TLS, UDP, common DNS
calls, listeners, subprocesses and worker creation before Promptfoo imports. A
nine-probe self-test verifies blocking. Each process writes an audit, and a missing
audit fails the runner. **The disable flags alone do not stop all background network
attempts on this release.** Blocked attempts are retained in `sample-output.json`;
no request from the exercised paths reaches the network. This is a guard for this
trusted local fixture, not an OS sandbox or a security guarantee for arbitrary code.

`sample-output.json` is a sanitized summary generated only after all checks pass;
raw CLI JSON, logs and audits remain in `.runs/verify-*`. IDs and timing are excluded
from the repeatability comparison. Echo's `numRequests` counter counts local provider
invocations; it is not a network counter.

The suite measures JSON shape, nonempty fields and a syntactic evidence reference
(`synthetic-doc-001#L1`, for example). It does not read a source document or establish
that a value is correct, a cited line exists, or evidence supports a claim. It does
not evaluate a model or imply production readiness.

Promptfoo is MIT licensed; its license and dependency notices remain in
`node_modules/`. No upstream implementation code is copied into this integration.
