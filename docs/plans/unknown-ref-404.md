# Plan: unknown branch or commit answers 404 (acms-api#15)

Spec: `docs/plans/unknown-ref-404.spec.md`

### Goal
- Unknown URL ref answers `404`; unknown `updateBranch` answers `400`; messages unchanged.
- Only `src/repo.js` changes in code; `routes.js` already sends `error.httpCode || 500` (`routes.js:34,80,121`).

### Code checks
- DELETE reaches `resolveVersion` like PUT: `deleteFile`/`deleteDirectory` → `change` (`repo.js:158`).
- GET reaches it via `getData` → `getCommitByVersion` (`repo.js:74,354`), same error, so GET gets 404 too.
- `getCommitForUpdateBranch` is reachable with an unknown branch: body `updateBranch` overrides default `"master"` (`routes.js:47,89`).
- It is also reached when `updateBranch` is `""` or `null`: `updateBranch || parentVersion` (`repo.js:164`).
- A hash as fallback fails `refs/remotes/origin/<hash>`, so that gives `400` too.
- Order in `change`: resolve (158), reject branch (159), update branch (164), only then `checkoutCommit` (166).
- Both new errors throw before checkout, commit and push; HEAD and workdir stay untouched.
- `catch` in `change` unlocks (`repo.js:195`), so the next write is not blocked.
- `fetch` at 153 runs first but only updates remote refs; origin is not written.

### Implementation steps
1. `src/repo.js:348`: set `error.httpCode = 404` on the `resolveVersion` error, same message.
2. `src/repo.js:335`: in the `.catch`, set `error.httpCode = 400`, same message.
3. `README.md`: document `404` (unknown branch or commit) under GET (line ~38), PUT (~100) and DELETE (~152).
4. `README.md`: document `400` for unknown `updateBranch` next to the `updateBranch` property (line ~146).
5. `CHANGELOG.md`: add a bullet under `Unreleased` → `### Changed` (after line 17); leave the #14/#16 entries alone.

### Tests needed (QA, later)
- Repo, unknown hash/branch, `httpCode` 404 plus message: `getData`, `replaceDirectory`, `replaceFile`, `deleteFile`, `deleteDirectory`.
- Repo, `updateBranch` unknown or `undefined`: `httpCode` 400 plus message.
- Route, status and body: GET, PUT `files`, PUT `fileContent`, DELETE `file`, DELETE `directory`, each with unknown hash: 404.
- Route, known hash with unknown `updateBranch`: PUT and DELETE give 400.
- Route: no commit and `originRev` unchanged on every error; a following valid write still gives 200.
- Route: valid hash and existing branch still give 200 for GET, PUT, DELETE.
- Change `test/routes.jsonMerge.test.js:96-102` from 500 to 404 and rename it.
- Keep `409` tests, and `routes.putData.test.js:163` (missing body fields still 500).

### PR description: why tests missed it
- Repo test `test/repo.getData.test.js:188-191` asserts only the message, not `httpCode`.
- Repo test `test/repo.replaceData.test.js:177-187` asserts only the message too.
- Its sibling `test/repo.replaceData.test.js:173` asserts `httpCode` only for the 409 branch case.
- The only route-level unknown-ref test, `test/routes.jsonMerge.test.js:96-102`, asserted `500` as intended.
- So no test pinned a 4xx, and the 500 passed unnoticed.

### Risks and open questions
- Clients retrying only on 5xx now see 404 on unknown branch GET; not visible from these repos.
- No open questions; spec's 400 vs 404 for `updateBranch` is flagged "choice for review".

### Commits
1. `Answer 404 for an unknown branch or commit` (steps 1-2)
2. `Document 404 and 400 for unknown refs` (steps 3-5)
