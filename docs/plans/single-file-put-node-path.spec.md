# Single-file PUT writes the file a read returns

### Intent
- A single-file write (`fileContent`) to path `X` updates the file that a GET of `X` returns, instead of creating `X.json` next to an existing `X/index.json`.
- A single-file write never leaves one node stored as both `X.json` and `X/index.json`.
- For API clients that use `fileContent`; acms-ui writes whole trees and is not affected.

### Done when
- Tree has `X/index.json`, PUT `X` with `fileContent` → `X/index.json` holds the new content, `X.json` does not exist, GET `X` returns the new content.
- Tree has flat `X.json` (no `X/`), PUT `X` → `X.json` is updated, no `X/index.json` is created.
- Tree has nothing at `X`, PUT `X` → new flat `X.json` (unchanged behaviour).
- Tree has `X/child.json` but no `X/index.json` and no `X.json`, PUT `X` → `X/index.json` is created, `X.json` does not exist, `X/child.json` is untouched.
- Nested path, e.g. `a/b/X` with `a/b/X/index.json` → the same rules apply at depth.
- PUT `X/index` → `X/index.json` is written, as before.
- Tree has both `X.json` and `X/index.json`, PUT `X` → status `409`, an error naming both files, no commit, no ref moved.
- After any accepted single-file PUT, the resulting tree holds at most one of `X.json` and `X/index.json` per node that the PUT touched, for both layouts.

### Failed when
- A single-file PUT to an existing `X/index.json` node leaves `X.json` in the tree.
- A PUT to an existing flat `X.json` node moves or duplicates the file.
- A refused PUT (both files exist) creates a commit or changes a file.
- A write to an unrelated path, a sibling node or a child changes file bytes.
- Existing PUT behaviour changes: whole-tree `files` writes, the `409` for a branch parent on whole-tree writes, merge-conflict and unknown-hash errors keep their status codes and messages.

### Limits
- Only the `fileContent` write path changes; `replaceDirectory`, delete and read paths stay as they are.
- Do not change the `409` guard in `Repo.change` or any status code for merge conflicts or unknown hashes (acms-api#15, acms-api#16).
- The new refusal for an existing pair uses status `409`, via `error.httpCode` like the other route errors.
- No migration or repair of existing pairs; they are fixed by a whole-tree write.
- Not a v4 regression: `replaceFile` has written `<path>.json` since 2019 (`9b29fe4`, "Refactor replace API"); folding `index.json` into its parent on read came later in 2020 (`cbadc3a`). The bug exists in v3 and v4.
- Add regression tests for both layouts, plus a test that the tree never ends up with both files. Answer in the PR why the tests missed it: existing `replaceFile` tests only use flat fixtures (`rootFile.json`, `dir/nestedFile*.json`), none uses `<path>/index.json`.
- CHANGELOG.md gets an entry under an "Unreleased" heading. No version bump, tag or release.

### Touches
- [acms-api: src/repo.js](../../src/repo.js) – `replaceFile` resolves the target file (`X/index.json`, `X.json`, or new) and refuses an existing pair.
- [acms-api: test/repo.replaceData.test.js](../../test/repo.replaceData.test.js) – regression tests for both layouts, nested path, no-pair check, refusal.
- [acms-api: test/routes.putData.test.js](../../test/routes.putData.test.js) – route test for the `409` refusal with no commit.
- [acms-api: CHANGELOG.md](../../CHANGELOG.md) – Unreleased entry.
- [acms-api: README.md](../../README.md) – document where `fileContent` writes, if the section needs it.

### Affects
- [acms-api: src/routes.js](../../src/routes.js) – `putData` calls `repo.replaceFile` and maps `error.httpCode || 500` → keeps working unchanged.
- [acms-api: src/cache.js](../../src/cache.js) – folds `index.json` into its parent on read → keeps working unchanged.
- [acms-ui](https://github.com/artcom/acms-ui) – writes whole trees with `files`, does not use `fileContent` → keeps working unchanged (stated in the hand-over, not re-checked in its code).
- Other API clients using `fileContent` – a write to an existing `X/index.json` node now updates that file, and a write to a node with both files now gets `409` → client must handle the new `409`.

### Load
- `replaceFile` – 0 → 2 to 3 filesystem existence checks per write, in the already checked-out workdir – bounded by a fixed number of checks, independent of tree size.
