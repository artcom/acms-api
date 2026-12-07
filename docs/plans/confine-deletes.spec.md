# Confine deleteFile and deleteDirectory to the working tree

### Intent
- A `DELETE` can only remove files and directories inside the clone's working tree, never `.git` or other dot entries, and never through a symlink that leaves the tree.
- Same rules and same answer as the `fileContent` and `files` writes (#17, #18, PR #21): `400 Invalid path: '<path>'`, nothing deleted, no commit.
- Fixes [#22](https://github.com/artcom/acms-api/issues/22); part of 4.1.1 with #21, tracking issue artcom/acms-compose#1.

### Done when
- `DELETE /master/dir` with `{ file: "nestedFile1" }` or `{ directory: "sub" }` on a normal tree → deleted and committed exactly as before (also nested `directory: "a/b"`, also through a symlinked directory that resolves inside the tree).
- `DELETE` whose URL path escapes the tree (`..`, `..%2F<sibling>%2Fx`, `%2e%2e%2F...`, `a/../../x`), `file` or `directory` with a `../` that leaves the tree → `400`, error `Invalid path: '<path>'`, no `Git-Commit-Hash`, no commit, no ref moved, files outside the clone untouched.
- `DELETE` of a dot entry (`.git`, `.git/refs`, `.hidden`, `dir/.hidden`, `file: ".hidden"`, `file: "x/"`) → `400`, `.git` intact.
- `DELETE` through a symlinked directory that points outside the tree or into a dot entry (e.g. `dotLink`) → `400`, target files untouched.
- `DELETE` of a path that is itself a symlink (file or directory, dangling or pointing inside) → `400`, the link stays.
- `directory` that resolves to the root (`"."`, `"dir/.."`) → `400`; the working tree is not emptied.
- All of the above hold on the repo layer (`deleteFile`, `deleteDirectory`) and over HTTP.
- After a rejected request the lock is released: a later valid request works.

### Failed when
- Any rejected request creates a commit, pushes, or changes a file outside the tree or in `.git`.
- A valid delete (existing file, nested directory, nonexistent target) answers differently than on 4.1.0.
- A rejected path answers `500` instead of `400`.
- The error message differs in format from the write routes (`Invalid path: '<path>'`).

### Limits
- Reuse `confineToWorkdir` and `invalidPathError` from #21; keep the change small, no new dependency.
- Error message names the requested path joined with `file` or `directory` (no `.json` suffix), so a bad `file` is visible in it. Status `400`, same as writes.
- Deleting a symlink itself is rejected even when it stays inside the tree. This follows the issue ("symlinked targets") and the write routes; it is a change from 4.1.0, where `rimraf` removed the link.
- A target that does not exist keeps working as a no-op (no commit, `parentCommit` hash returned), as before.
- `rimraf` expands globs (`{.git,zz}`, `*`, `[d]ir`) in the path it gets, past every check. Delete with glob expansion off, so `file` and `directory` are literal names; a name with glob characters that does not exist is a no-op, as before. Valid deletes stay the same.
- No change to the request body, the routes, merge behaviour or other statuses.
- CHANGELOG entry under `## Unreleased` next to the #21 entries (4.1.1); README `DELETE` section gets one sentence on rejected paths.
- Not in scope: reads (`GET`), `updateBranch` validation, who may reach the API.

### Touches
- [acms-api: src/repo.js](../../src/repo.js) – `deleteFile` and `deleteDirectory` confine the target with `confineToWorkdir` before `rimraf.sync`; root directory is refused.
- [acms-api: test/repo.deleteData.test.js](../../test/repo.deleteData.test.js) – repo-layer tests for escapes, dot entries, symlinks, root, valid deletes.
- [acms-api: test/routes.putData.test.js](../../test/routes.putData.test.js) or a new routes test file – HTTP tests (`..%2F`, `%2e%2e`, raw dot segments, `.git`).
- [acms-api: CHANGELOG.md](../../CHANGELOG.md) – entry under Unreleased.
- [acms-api: README.md](../../README.md) – DELETE section: rejected paths answer `400`, no commit.

### Affects
- [acms-api: src/routes.js](../../src/routes.js) – `deleteData` passes `file`, `directory` and the normalized path to the repo and answers `error.httpCode || 500` → keeps working unchanged (the new `httpCode = 400` flows through).
- [acms-api: src/repo.js `change`](../../src/repo.js) – runs the delete function after checkout and releases the lock on throw → keeps working unchanged.
- [acms-api: src/repo.js `replaceDirectory`, `resolveFileTarget`](../../src/repo.js) – share `confineToWorkdir` → keeps working unchanged (no change to the shared helper).
- acms-ui and other `DELETE` clients (other repos, not read for this spec) – send valid tree paths → keep working unchanged; a request with `..`, a dot entry or a symlink now gets `400`.

### Load
- none – a delete adds a few `lstat`/`realpath` calls on the target path, no loops over the tree, no storage.
