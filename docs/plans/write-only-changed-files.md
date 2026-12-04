# Plan: write only changed files in replaceDirectory

## Context and goal
- Spec: `docs/plans/write-only-changed-files.spec.md`; issue artcom/acms-api#2.
- `replaceDirectory` (`src/repo.js:82`) rimrafs the dir, rewrites every file.
- Unchanged files must keep their bytes so merges stay clean.
- No CLAUDE.md or `.claude/rules/` in the repo; none apply.

## Acceptance criteria
1. Reformatted but equal tree: no commit, returned hash is the parent.
2. Old parent changes A, head changes B: clean merge, both kept.
3. Old parent deletes a file the head changed: `Merge conflict` error.
4. Differing parsed JSON: file rewritten with `spaces: 2`.
5. New request file created, with parent dirs.
6. Existing file missing from request deleted, also in subdirs; emptied dirs pruned.
7. Targets `""` and `dir` behave the same; keys compared in `path.join` form.
8. Unreadable or invalid existing file is overwritten.
9. Dot entries and files outside the target path untouched.
10. Non-`.json` files present are deleted.
11. Existing tests in `test/` pass; `routes.js`, `cache.js`, other methods unchanged.

## Design
- Only `replaceDirectory` in `src/repo.js` changes; the `change()` callback stays.
- Drop `rimraf` use only there; `rimraf` stays for other methods.
- Add `require("util").isDeepStrictEqual` and `require("json5")` (already a dependency via `src/cache.js`).
- Target dir is `path.join(workdir, path)`; the walk skips entries starting with `.`.
- Walk recursively, build relative path from target; a `.json` entry maps to key `path.join(dir, name)`.
- A key in `files` (normalised with `path.join`): read, `JSON5.parse`, compare; try/catch means rewrite.
- Equal: skip. Differs or unreadable: `fse.outputJsonSync(..., { spaces: 2 })`.
- Not in request, or non-`.json`: `fse.removeSync`; then prune emptied subdirs bottom-up (never the target itself).
- Request files not seen in the walk: `outputJsonSync` creates them.
- Trade-off: `isDeepStrictEqual` ignores key order, as the spec requires; no new dependency.

## Implementation steps
1. Add three failing tests to `test/repo.replaceData.test.js`; run them against the old code to confirm each fails.
2. Reformat test: write the same data with 4-space indent, no final newline, then expect parent hash.
3. Merge test: two saves from `masterCommitHash`, A then B, expect both changes.
4. Conflict test: head changes `rootFile`; old parent omits it; expect `Merge conflict`.
5. Rewrite `replaceDirectory` per the design in `src/repo.js`.
6. Run the full suite and lint.

## Risks and open questions
- Test 1 needs the helper files written with other formatting, e.g. via the helper-repo commit or a direct write.
- Test 2 may already pass on old code; the engineer must verify and pick data that fails first.
- Open: none beyond the spec.
