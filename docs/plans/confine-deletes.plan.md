# Plan: confine deleteFile and deleteDirectory to the working tree

## Context and goal
- Spec: [confine-deletes.spec.md](confine-deletes.spec.md); fixes [#22](https://github.com/artcom/acms-api/issues/22).
- `deleteFile`/`deleteDirectory` (`src/repo.js:137-147`) concatenate the path and call `rimraf.sync` unchecked.
- Goal: the same `400 Invalid path: '<path>'` as the PUT routes from PR #21.
- Reuse `confineToWorkdir`, `invalidPathError`, `isConfinedRelativePath`, `lstatOrNull` (`src/repo.js:254-308`).
- No rules files or CLAUDE.md in the repo; the only constraints are the spec Limits.

## Acceptance criteria
1. `deleteFile(.., "dir", .., "nestedFile1")` deletes and commits as on 4.1.0 (existing test stays green).
2. `deleteFile` with `file: "sub/x"` and `deleteDirectory` with nested `"a/b"` still delete and commit.
3. Delete through `insideLink` (symlinked dir resolving inside) still deletes the real file and commits.
4. Nonexistent file or directory returns the parent hash, no commit, as before.
5. `file`/`directory` escaping via `../` (`"../../<sibling>/x"`) gives 400 `Invalid path: '<path>/<name>'`.
6. HTTP `..%2F<sibling>`, `%2e%2e%2F<sibling>`, raw `a/../../<sibling>` give 400; sibling `x.json` survives.
7. Dot entries give 400: `.git`, `.git/refs`, `.hidden`, `dir/.hidden`, `file: ".hidden"`, `file: "x/"`.
8. `.git` contents (`.git/refs`) unchanged after every rejected request.
9. `linkedDir/...` (outside) and `dotLink/refs` (into `.git`) give 400; outside files untouched.
10. Target that is itself a symlink gives 400 and the link stays: `linkedDir`, `insideLink`, `dir/linked`, `dir/dangling`, `dir/insideFileLink`.
11. `directory: "."` and `directory: "dir/.."` at the root path give 400; tree not emptied.
12. No rejected request moves a ref on origin, the local HEAD, or sets `Git-Commit-Hash`.
13. Every rejection answers 400, never 500; message format equals the write routes.
14. After a rejection a later valid request succeeds (lock released by `change` catch, `src/repo.js:194`).
15. HTTP: `file` as an array escaping (`["../../<sibling>/x"]`) gives 400 (coerced string is confined).
16. PUT routes, `replaceDirectory`, `resolveFileTarget` tests stay green unchanged.
17. Load: only a few `lstat`/`realpath` calls per delete; no tree walk added.

## Design
- New helper `resolveDeleteTarget(workdir, path, name, suffix)` next to `resolveFileTarget`.
- `requested` = `name` when `path` is root (`""`/`.`), else `` `${path}/${name}` ``.
- Template literal keeps today's coercion of non-string `name`; `nodePath.join` would throw a 500.
- Root check: `relative(workdir, join(workdir, requested)) === ""` throws `invalidPathError(requested)`.
- Then `confineToWorkdir(workdir, requested)`: escape, dot segments, symlinked target and ancestors.
- `deleteFile`: target `join(workdir, requested + ".json")`; recheck `isConfinedRelativePath` (catches `x/` -> `x/.json`).
- `deleteFile`: `lstatOrNull(target)` symlink -> `invalidPathError(requested)`, as `resolveFileTarget:222`.
- `deleteDirectory`: target is `confineToWorkdir`'s return; `rimraf.sync(target)` unchanged.
- Root check applies to both; for `deleteFile` it is redundant but harmless (`.json` is a dot segment).
- `src/routes.js` unchanged: `httpCode = 400` flows through `deleteData` (`routes.js:121`).
- `../` that stays inside (`file: "../rootFile"` from `dir`) is accepted, like `..` in PUT paths.
- Trade-off: a symlink named like the file without `.json` (e.g. `insideLink` vs `insideLink.json`) blocks that delete; same as PUT.

## Edge cases (today -> planned)
- `file: "sub/x"`: deletes `dir/sub/x.json` -> unchanged.
- `file: ".hidden"`: deletes `dir/.hidden.json` -> 400 `Invalid path: 'dir/.hidden'`.
- `file: "x/"`: rimraf `dir/x/.json` -> 400 `Invalid path: 'dir/x/'`.
- `directory: "."` at root: empties the tree -> 400 `Invalid path: '.'`.
- `directory: "dir/.."` at root: empties the tree -> 400 `Invalid path: 'dir/..'`.
- `file` non-string: `if (file)` passes it, template coerces (`[object Object]`, `a,b`) -> still coerced, now confined.
- Throw inside `changeFunc` after `checkoutCommit`: `change` catch unlocks; tree untouched, next checkout is FORCE.

## Implementation steps
- Test command (Node 18): `GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=init.defaultBranch GIT_CONFIG_VALUE_0=master npx jest`.
- All fixtures in `createTempDir()` dirs and copied origins; outside targets are temp siblings only.
- Step 1, failing tests, `test/repo.deleteData.test.js`: add valid cases (AC 2, 4) to the existing describe.
- Step 1 cont.: new describe with symlink fixture copied from `test/repo.replaceData.test.js:570-603`, plus `dir/insideFileLink.json -> other.json`.
- Step 1 cont.: `expectDeleteRejected(call, requested, expectUntouched)` like `expectFileWriteRejected` (`:667`); covers AC 3, 5, 7-14.
- Step 2, failing tests, `test/routes.putData.test.js`: add `del`/`rawDelete` (copy `rawPut`, method `DELETE`).
- Step 2 cont.: `test.each` over AC 6, 7 (`.git` dir, `dir/.hidden`), 15, with sentinel and follow-up valid request.
- Step 3, `src/repo.js`: add `resolveDeleteTarget`; use it in `deleteFile`/`deleteDirectory` before `rimraf.sync`.
- Step 4, `CHANGELOG.md`: `### Fixed` bullet under `## Unreleased` for DELETE confinement (400, no commit).
- Step 4 cont.: `### Changed` bullet: deleting a path that is itself a symlink now 400; 4.1.0 removed the link.
- Step 5, `README.md:150-152`: one sentence: rejected paths (escape, dot, symlink, root) answer 400, no commit.
- Run full suite, `npm run lint`, `npm run format` before each commit.

## Risks and open questions
- Settled: the message shows the normalized join of path and `file`/`directory` (`'x'` at the root), as the spec's Limits say.
- Settled: a `../` that stays inside the tree is accepted, like PUT paths; the spec rejects what escapes the tree.
- Risk: `routes.putData.test.js` grows DELETE cases; a separate `routes.deleteData.test.js` is the alternative.
- Risk: fixture symlinks need a POSIX filesystem; CI runs Linux, local macOS, both fine.
