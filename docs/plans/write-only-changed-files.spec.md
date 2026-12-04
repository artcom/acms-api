# Write only changed files in replaceDirectory

### Intent
- `replaceDirectory` stops rewriting the whole directory on every save (artcom/acms-api#2, part of artcom/acms-compose#1).
- Files the client did not change keep their bytes, so they cannot cause false merge conflicts.
- Needed so saves against a commit hash can merge cleanly with other people's changes.

### Done when
- Request tree equals the parent in content but files are formatted differently (indentation, no final newline, JSON5 syntax) → no new commit; the returned hash is the parent.
- Client on an old parent changed file A while the head changed file B → merge is clean and keeps both changes.
- Client on an old parent deleted a file that the head changed → `Merge conflict` error.
- A request file whose parsed JSON differs from the existing file → file is rewritten with `spaces: 2`.
- A request file that does not exist yet → file is created, with parent directories.
- An existing file under the target path that is missing from the request → deleted, also in subdirectories.
- Target path `""` and non-empty targets such as `dir` → same behaviour, paths compared in `path.join` form.
- Existing tests in `test/` still pass.

### Failed when
- A file with equal parsed JSON is rewritten, or its formatting changes.
- An existing file that is unreadable or invalid JSON is left as is instead of being overwritten.
- A file missing from the request survives, or a file in the request is deleted.
- `.git` or other dot entries are touched.
- A file outside the target path is changed.

### Limits
- Only `replaceDirectory` in `src/repo.js` changes; `replaceFile`, `deleteFile`, `deleteDirectory` stay as they are.
- Do not edit `src/routes.js` (branch-name guard is acms-api#3).
- No dependency updates; Node 18 and nodegit 0.27 stay.
- Existing file is parsed with JSON5, like `src/cache.js` does, so it counts as equal to the same data in strict JSON.
- Deep equality compares parsed values; key order does not matter.
- Files other than `.json` are not in a request; they are deleted if present, as the old `rimraf path/*` did (dot entries excepted).
- Tests: the three cases of the issue in `test/repo.replaceData.test.js`.
- Public repo: PR text has no internal details.

### Touches
- [acms-api: src/repo.js](../../src/repo.js) – `replaceDirectory` diffs against the checked-out tree, writes changed files, deletes missing ones
- [acms-api: test/repo.replaceData.test.js](../../test/repo.replaceData.test.js) – three new tests

### Affects
- [acms-api: src/routes.js](../../src/routes.js) – PUT with `files` calls `replaceDirectory(parent, branch, path, author, files)` → keeps working unchanged
- [acms-api: src/cache.js](../../src/cache.js) – reads `.json` files with JSON5 after the commit → keeps working unchanged
- [acms-api: test/repo.replaceData.test.js](../../test/repo.replaceData.test.js) – existing replace tests → keep working unchanged

### Load
- `replaceDirectory` – before: rimraf plus one write per request file; after: one directory walk plus one read and parse per request file – bounded by the size of the content tree, held under the repo lock as before
