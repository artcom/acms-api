# Confine single-file writes to the working tree

### Intent
- A single-file write (`PUT` with `fileContent`) may only write a regular `.json` file inside the repo's working tree, outside dot entries; any other path is refused with `400` before anything is written or committed.
- It uses the same rules as `replaceDirectory` (`confineToWorkdir`), built into `resolveFileTarget` from #17, so both write paths agree. Closes artcom/acms-api#18; related to artcom/acms-compose#1.

### Done when
- `PUT /<parent>/../x` (also `..%2Fx`, `%2e%2e/x`, `a/../../x`) with `fileContent` → `400`, no commit, nothing written outside the working tree.
- `PUT` to a path with a dot segment (`.git/foo`, `dir/.hidden`) → `400`, no commit, nothing written under `.git`.
- `PUT` to a path through a symlinked directory that points outside, or into a dot entry (`linkedDir/new`, `dotLink/refs`) → `400`, no commit, the outside directory is untouched.
- `PUT` to a path whose target file is a symlink (`link` with `link.json` → outside file, also dangling) → `400`, no commit, the link target keeps its bytes.
- `PUT` to a path that is itself a symlink, also one pointing inside the tree (`insideLink` → `dir`) → `400`, no commit, same as `replaceDirectory`. This is a change from 4.1.0 and goes into the README and CHANGELOG.
- `PUT` through a symlinked directory that resolves inside the tree (`insideLink/new`) → still `200`, same as `replaceDirectory`.
- `PUT` to valid paths (existing `X.json`, existing `X/index.json`, new `X.json`, `dir` with child files → `dir/index.json`, nested new paths) → unchanged result, status and commit.
- The rejection message is `Invalid path: '<path>'`, the one `replaceDirectory` gives.
- The root path keeps its own `400` message and the `409` for a `X.json` + `X/index.json` pair is unchanged.

### Failed when
- A `fileContent` write creates or changes any file outside the working tree, in `.git`, or through a symlink.
- A path that worked in 4.1.0 now answers `400`, other than the ones the spec rejects on purpose: outside the tree, dot entries, and symlinks as the target or its file.
- A rejected request leaves a commit, a pushed branch update or a `Git-Commit-Hash` header.
- A rejected request leaves the lock held, so the next request hangs.

### Limits
- Rejected paths answer `400` (not `500`), for `fileContent` writes; `confineToWorkdir` gets `httpCode = 400`, which also changes `replaceDirectory`'s rejected target path from `500` to `400` (noted in the changelog). Its per-file key errors (`Invalid file path`) stay as they are.
- Reuse `confineToWorkdir` and `resolveFileTarget`; no new module, no new dependency, no new route behaviour.
- `deleteFile` and `deleteDirectory` build their path by string concatenation and have the same gap. Out of scope here; offered as a follow-up issue.
- No change to the request or response format. Dot names stay rejected on writes only; reads are untouched.
- CHANGELOG entry under a new `## Unreleased` heading; README sentence on rejected paths next to the root-path one.

### Touches
- [acms-api: src/repo.js](src/repo.js) – `resolveFileTarget` confines the path and rejects a symlinked target file; `confineToWorkdir` throws with `httpCode` 400.
- [acms-api: test/repo.replaceData.test.js](test/repo.replaceData.test.js) – rejected-path tests (repo level) and the changed code on `replaceDirectory` errors.
- [acms-api: test/routes.putData.test.js](test/routes.putData.test.js) – HTTP tests for `400`, no commit, no outside write.
- [acms-api: CHANGELOG.md](CHANGELOG.md) – `## Unreleased`, `### Fixed` / `### Changed`.
- [acms-api: README.md](README.md) – one sentence on the `400`.

### Affects
- [acms-api: src/routes.js](src/routes.js) – `putData` passes `error.httpCode` through and joins/normalises the path → keeps working unchanged.
- [acms-api: src/repo.js](src/repo.js) `replaceDirectory` – shares `confineToWorkdir` → keeps working, status for a rejected target changes `500` → `400`.
- [acms-ui: src/apis/acmsApi.js](https://github.com/artcom/acms-ui/blob/main/src/apis/acmsApi.js) – read on `main`. `save` is its only write: `PUT <version>/<contentPath>` with `files` (a whole-tree write), never `fileContent`; it has no delete call. `contentPath` comes from config (default `content`). → keeps working unchanged. The 500 → 400 for a bad `contentPath` only matters when the config is wrong; `save` rethrows any status except a merge conflict, so no UI code depends on 500.

### Load
- `resolveFileTarget` – up to a few extra `lstat`/`realpath` calls per single-file write → constant, bounded by the path depth.

**Measured exposure (reproduced on 4.1.0 with a throwaway test, not committed):**
- All four escapes succeed: `../x`, `.git/foo`, a symlinked file, a symlinked directory. Each answers `200` with a commit hash. Over HTTP too, with `..`, `..%2F` and `%2e%2e` in the URL.
- A write always ends in `.json` and its content is attacker-chosen JSON. So the reach is: create or overwrite any `*.json` file the service user can write (outside the clone, through committed symlinks, or inside `.git`, e.g. a `.json` file under `.git/refs/heads/` that makes a ref unreadable), not arbitrary file names or shell hooks.
- Not abused so far; this is not checked against production logs. Who can reach the API decides the risk.
