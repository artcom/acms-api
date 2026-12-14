# Plan: fix log calls

## Context and goal
- Spec: `docs/plans/fix-log-calls.spec.md`; ticket artcom/acms-api#25.
- Nine log calls use bunyan order `(meta, message)`; `@artcom/logger` wants `(message, meta)`.
- `log.fatal` does not exist; `log.critical` does (2.0.0, on main).
- Branch is cut from origin/main (8dd9289). No repo CLAUDE.md or `.claude/rules/` found in this worktree.
- Only log calls change; no `package.json`, version or response changes.

## Acceptance criteria
- 1. PUT and DELETE `info`: `log.info` gets message first, then flat meta with `providedAuthor, ip, parentVersion, providedPath, updateBranch`.
- 2. Failed get/put/delete: one `log.error("<Get|Put|Delete> request failed", { error })`, `error` being the Error itself (message, stack, `httpCode`).
- 3. `main().catch`: `log.error("Failed to start server", { error })`.
- 4. `REPO_URI` unset: `log.critical("REPO_URI environment variable must be set")`, exit code 1, no `TypeError`.
- 5. Clone retry: `log.info("Query failed. Retrying in 10000ms...", { error: error.message })`.
- 6. No object-first log call and no `fatal/warn/http/verbose/silly` in `src`.
- 7. New route assertions fail on the old order; response, status and commit tests and `routes.jsonMerge` stay unchanged.
- 8. CHANGELOG entry under `## Unreleased`; `npm test` and `npm run lint` pass.

## Design: the 9 calls
- `src/routes.js:25` Get info: unchanged, already correct.
- `src/routes.js:33` becomes `log.error("Get request failed", { error })`.
- `src/routes.js:50` becomes `log.info("Put request received", { providedAuthor, ip, parentVersion, providedPath, updateBranch })`.
- `src/routes.js:79` becomes `log.error("Put request failed", { error })`.
- `src/routes.js:91` becomes `log.info("Delete request received", { …same meta… })`.
- `src/routes.js:120` becomes `log.error("Delete request failed", { error })`.
- `src/index.js:36` becomes `log.critical("REPO_URI environment variable must be set")`; the `process.exit(1)` stays.
- `src/index.js:62` becomes `log.error("Failed to start server", { error })`.
- `src/repo.js:52` becomes `log.info(`Query failed. Retrying in ${QUERY_RETRY_DELAY}ms...`, { error: error.message })`.
- Existing `{ info, error }` mocks never reach `critical`: it sits in `index.js` only, and routes call only `info` and `error`.

## Tests
- Hoist `const log = {...}` from `beforeEach` to a describe-level `let log` in the three route test files; the mock shape stays `{ info, error }`.
- `test/routes.putData.test.js`: a successful `fileContent` PUT asserts `log.info` with `("Put request received", { providedAuthor: undefined, ip: expect.any(String), parentVersion: "master", providedPath: "rootFile", updateBranch: "master" })`.
- Same file: the 409 whole-tree test asserts `log.error` with `("Put request failed", { error: expect.objectContaining({ message: EXPECTED_ERROR, httpCode: 409 }) })`.
- `test/routes.deleteData.test.js`: a successful delete asserts `("Delete request received", …)`; a 400 case asserts `("Delete request failed", { error: objectContaining({ message, httpCode: 400 }) })`.
- `test/routes.unknownRef.test.js`: GET unknown version asserts `("Get request failed", { error: objectContaining({ message: NOT_FOUND(v), httpCode: 404 }) })`.
- Same file, GET path: assert `log.info` `("Get request received", …)` once, so all three route handlers are covered.
- Old order fails these because the first argument is an object, not a string.
- `repo.init` retry: new `test/repo.init.test.js`, about 15 lines, no real git.
- It uses `jest.useFakeTimers()`, `jest.spyOn(Git.Clone, "clone")` rejecting once with `new Error("boom")` then resolving, then `await jest.advanceTimersByTimeAsync(10000)`; jest is 29.7, so that exists.
- It asserts `log.info` called with `("Query failed. Retrying in 10000ms...", { error: "boom" })`; `repo.init(log)` is called with a mock, unlike the other tests, which call `init()` without a logger.
- Decision: write it; it is small and needs no clone.
- `log.critical`: not covered by the existing tests, because `index.js` has no test.
- Recommend one spawn test, `test/index.test.js`: `execFileSync("node", ["src/index.js"], { env without REPO_URI })` expects exit 1 and output containing `critical` and the message (stdout+stderr combined).
- It costs about 10 lines and about 1 s (nodegit load), and covers the only path that crashed before; worth it, but it is a new test file beyond the spec Limits (see open questions).

## Implementation steps
- 1. Tests first, on the unchanged `src`: hoist `log`, add the route assertions, run `npm test`, confirm they fail on the old order.
- 2. Add `test/repo.init.test.js`; confirm it fails on the old second argument.
- 3. Fix the six calls in `src/routes.js`; route tests pass.
- 4. Fix `src/repo.js:52`; init test passes.
- 5. Fix both `src/index.js` calls; run `REPO_URI= node src/index.js` by hand, expect a critical line and exit 1, or add the spawn test if approved.
- 6. CHANGELOG, then `npm run lint` and `npm test`.

## CHANGELOG
- Under `## Unreleased`, add `### Fixed` (after any existing `### Changed`; keep section order Keep a Changelog style).
- Text: "Log lines now show their message text, and error lines show the error `message`, `stack` and `httpCode` under `error` instead of `{}`. Output changes on purpose: `message` was an object before."
- Second bullet: "The retry line of the initial clone shows the failure reason as `error`."
- Third bullet: "Starting without `REPO_URI` logs a `critical` line and exits with code 1 instead of failing with a `TypeError`."

## Risks and open questions
- Question: add `test/index.test.js` (spawn)? Spec allows new assertions only in route tests plus one `repo.init` test; default is a manual check in step 5.
- Risk: the CHANGELOG here (feature branch) has a `### Changed` logger bullet under `## Unreleased`; origin/main (8dd9289) may differ, so recheck the file after cutting the branch.
- Risk: `log.critical` field layout is verified only by existence; the exact output of the spawn check is unverified.
- Not checked: the `ip` value is `127.0.0.1` or `::ffff:127.0.0.1`, hence `expect.any(String)`.
- Not checked: I could not run `gh` or git; the ticket was read via its web page.
