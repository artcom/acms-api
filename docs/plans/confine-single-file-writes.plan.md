# Plan: confine single-file writes to the working tree

Spec: [confine-single-file-writes.spec.md](confine-single-file-writes.spec.md). Ticket: artcom/acms-api#18.

## Context and goal
- `replaceFile` (`src/repo.js:131`) writes `resolveFileTarget(workdir, path)` with no confinement.
- `resolveFileTarget` (`src/repo.js:204`) joins `path` blindly: `..`, `.git/…`, symlinks all escape.
- `replaceDirectory` already guards its target with `confineToWorkdir` (`src/repo.js:236`).
- Goal: `resolveFileTarget` reuses `confineToWorkdir` and refuses a symlinked target file.
- Rejections answer `400` with `Invalid path: '<path>'`, before any write or commit.
- No repo `CLAUDE.md` or `.claude/rules/`; conventions taken from existing code and tests.

## Acceptance criteria
1. `replaceFile` with `../<sibling>/x`, `a/../../<sibling>/x`, `..` rejects: `httpCode` 400, `Invalid path: '<path>'`.
2. HTTP `PUT /master/..%2F<sibling>%2Fx` with `fileContent` answers `400`, body `{ error: "Invalid path: '../<sibling>/x'" }`.
3. Same `400` over HTTP for `%2e%2e%2F<sibling>%2Fx` and a raw `/master/a/../../<sibling>/x`.
4. Dot segments `.git/foo`, `.git/refs/heads/evil`, `.hidden`, `dir/.hidden` reject with 400; no `*.json` created there.
5. `linkedDir/new`, `linkedDir` (outside) and `dotLink/refs` (into `.git`) reject with 400; outside dir unchanged.
6. Symlinked target file `dir/linked` (outside file) rejects with 400; target keeps its bytes.
7. Dangling symlink `dir/dangling` rejects with 400; `missing.json` is not created.
8. Symlinked `X/index.json` (pointing outside) rejects with 400; target keeps its bytes.
9. `insideLink/new` still succeeds and commits `dir/new.json`.
10. Every rejection: origin `master` unchanged, local `HEAD` unchanged, no `Git-Commit-Hash` header.
11. Every rejection releases the lock: a following valid `put("flat")` succeeds.
12. Existing valid-path tests (`replace file with node layouts`, route `fileContent` tests) pass unchanged.
13. Root path keeps its own `400` message; `both` pair keeps `409` (existing tests pass).
14. `replaceDirectory` rejected targets now carry `httpCode` 400; `Invalid file path` errors stay without `httpCode`.
15. Load: at most one extra `lstat` per write beyond `confineToWorkdir`'s bounded walk.

## Design
- `src/repo.js` only; `src/routes.js` unchanged (already passes `error.httpCode`).
- Add local helper `invalidPathError(path)` returning `Error("Invalid path: '…'")` with `httpCode = 400`.
- `confineToWorkdir`: replace its four `throw new Error(\`Invalid path…\`)` with `throw invalidPathError(path)`.
- `resolveFileTarget`: keep root check first, so its message wins over `confineToWorkdir`.
- Then call `confineToWorkdir(workdir, path)`; it rejects `..`, dot segments, symlinked `path`, bad ancestors.
- Keep the flat/index/409 selection as is.
- After choosing the target, `lstatOrNull(target)`; if `isSymbolicLink()`, throw `invalidPathError(path)`.
- Covers dangling links: `existsSync` misses them, but `lstat` sees them.
- Style: `stat && stat.isSymbolicLink()` like `src/repo.js:245`; no new module or dependency.
- Trade-off: no realpath of the target file; lstat rejection is stricter and simpler.
- Out of scope: `deleteFile`/`deleteDirectory` string concatenation (`src/repo.js:137-147`), follow-up issue.

## Test cases (write first; all except 9, 12, 13 must fail on 4.1.0)
- `test/repo.replaceData.test.js`, describe `replace file with node layouts`:
  - `test.each` escapes via a sibling temp dir: `../<sibling>/x`, `a/../../<sibling>/x`, `..`.
  - Assert 400, message, `<sibling>/x.json` absent, `originRev("master")` and `HEAD` unchanged, then `put("flat")` succeeds.
  - `test.each` dot paths `.git/foo`, `.git/refs/heads/evil`, `.hidden`, `dir/.hidden`.
  - Assert 400, message, `${repo.path}/<path>.json` absent, refs and `HEAD` unchanged, lock released.
- `test/repo.replaceData.test.js`, describe `replace Data with symlinks in target` (reuse fixtures):
  - Add fixture `dir/linkedIdx/index.json` symlink to `${outsideDir}/secret.json`.
  - `test.each` `linkedDir/new`, `linkedDir`: 400, outside files unchanged, no `new.json`/`index.json` in `outsideTargetDir`.
  - `dotLink/refs`: 400, `.git/refs` listing unchanged, no `.git/refs.json`.
  - `dir/linked`, `dir/linkedIdx`: 400, `secret.json` bytes unchanged.
  - `dir/dangling`: 400, `${outsideDir}/missing.json` absent.
  - `insideLink/new` via `replaceFile`: success, `git show <hash>:dir/new.json` equals content.
- Existing `replaceDirectory` "reject target" tests (lines 358-377, 379-394, 605-633): add `expect(error.httpCode).toBe(400)`.
- Existing key tests (lines 343-356, 396-430): add `expect(error.httpCode).toBeUndefined()`.
- `test/routes.putData.test.js`:
  - `test.each` URLs `..%2F<sibling>%2Fx`, `%2e%2e%2F<sibling>%2Fx`, `.git/foo`, `dir/.hidden`.
  - Encode slashes: `fetch` collapses literal `..` and `%2e%2e` segments client-side.
  - Add raw `http.request` helper (`path` sent as is) for `/master/a/../../<sibling>/x`.
  - Assert `400`, JSON error body, `Git-Commit-Hash` null, all origin refs unchanged, no `<sibling>/x.json`.
  - Then `put("/master/rootFile", { fileContent })` answers `200` (lock released).

## Implementation steps
1. Add repo-level escape and dot-segment tests; run, confirm they fail (writes succeed).
2. Add symlink tests and the `dir/linkedIdx/index.json` fixture; confirm rejection tests fail.
3. Add HTTP tests in `routes.putData.test.js`; confirm they fail with `200`.
4. Add `httpCode` assertions to existing `replaceDirectory` tests; confirm target ones fail.
5. `src/repo.js`: add `invalidPathError`, use it in `confineToWorkdir`; step 4 tests pass.
6. `src/repo.js` `resolveFileTarget`: call `confineToWorkdir` after root check; add target `lstat` check.
7. Run full suite: `GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=init.defaultBranch GIT_CONFIG_VALUE_0=master npx jest`.
8. Run `npm run lint` and `npx prettier --check src test`.
9. Update `CHANGELOG.md` and `README.md` (text below).
- If each commit must be green, commit tests together with the fix that turns them green.

## CHANGELOG entry (insert above `## 4.1.0`)
```markdown
## Unreleased

### Fixed

- `PUT /:parentVersion/path` with `fileContent` can no longer write outside the working tree, into a dot entry like `.git`, or through a symlink. A path with `..` (also URL-encoded), a dot segment, a symlinked directory that points outside the tree or into a dot entry, or a symlinked target file is rejected with status `400` and `Invalid path: '<path>'`; no commit is created. A symlinked directory that resolves inside the tree still works.

### Changed

- `PUT /:parentVersion/path` with `files` to a rejected target path (`Invalid path: '<path>'`) now answers `400` instead of `500`. Rejected file keys (`Invalid file path`) still answer `500`.
```

## README sentence (`README.md:110`, after the root-path sentence)
```markdown
A write (`fileContent` or `files`) to a path that leaves the working tree, contains a dot segment (like `.git`), passes through a symlinked directory pointing outside the tree or into a dot entry, or (for `fileContent`) targets a symlinked file is rejected with status `400` and creates no commit.
```

## Risks
- A path that is itself a symlink (`PUT insideLink`) now gets 400; 4.1.0 wrote through it.
- A path `X` that is a symlink while `X.json` is regular now gets 400; unlikely in content repos.
- Rejection happens after fetch and checkout inside `change`; harmless, the lock is released in `catch`.
- `replaceDirectory` 500 to 400 is a status change; acms-ui does not depend on 500 (spec Affects).

## Open questions
- Should `PUT <symlinkedDir>` itself (resolving inside) stay allowed? Plan rejects it, matching `replaceDirectory`.
- Follow-up issue for `deleteFile`/`deleteDirectory`: open it now, or after this merges?
