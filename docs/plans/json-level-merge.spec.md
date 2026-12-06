# JSON-level merge and 409 for real conflicts

### Intent
- Edits to different fields of the same file merge cleanly, also on neighbouring lines (acms-api#16).
- A real conflict (same field changed on both sides) answers `409`, not `500`.
- Real conflicts keep the `Merge conflict` message prefix.

### Done when
- Commit 1 changes `fieldC` (single-file write), commit 2 changes `fieldD` (whole-tree write, stale hash); `fieldB`, `fieldC`, `fieldD` on consecutive lines → `200`, merged file has both changes.
- Same two edits in the other order and with single-file writes on both sides → `200`, both changes kept.
- Both sides change the same key to different values → `409`, body `{"error":"Merge conflict\n\n…"}`, no ref moved.
- Both sides add different new keys → merged, both kept.
- Both sides add the same key with equal value → merged, one key.
- Nested objects merge per key, recursively (`a.b` and `a.c` changed by different sides → merged).
- Key changed on one side, deleted on the other → `409` (the edit is not silently dropped).
- Key deleted on one side, untouched on the other → deletion applied.
- Arrays are atomic: both sides changed the same array differently → `409`; only one side changed it → that side wins.
- Value changed on one side, object↔scalar type change on the other → `409`.
- Same file edited twice with a changed file elsewhere → files merge as before.
- Files not JSON-parsable, or one side deletes the file the other changed → still `409` with the git conflict report.
- Router: `PUT /:hash/…` real conflict → status `409` and `Merge conflict` body; adjacent-field edits → `200` with `Git-Commit-Hash`.

### Failed when
- Adjacent-field edits still conflict.
- A real conflict silently merges or loses one side's value.
- A real conflict answers `500`, or the message no longer starts with `Merge conflict`.
- Whole-tree write against a branch name no longer answers `409` (v4 guard).
- Unknown commit hash answers anything but today's `500` (acms-api#15 is separate).
- Merged file keeps conflict markers or is invalid JSON.
- `fileContent` path resolution (#17) changes.

### Limits
- Resolution runs for every `.json` file both sides changed relative to the merge base, with a base, ours and theirs version; ours and theirs must be strict-JSON-parsable, the base may be JSON5 since it is never written back, whether git's line merge of it was clean or not; it replaces git's result, since a clean line merge can duplicate keys or mix array elements. Other files keep git's merge.
- Merge rule: per key, recursive for plain objects; arrays and scalars are atomic; edit-vs-delete is a conflict.
- Merged JSON is written pretty-printed with 2 spaces, like every other write.
- No change to request bodies, the `Git-Commit-Hash` header, or other error statuses.
- Unknown commit hash stays `500` (acms-api#15); the UI change is a separate task.
- Release/version bump is done by the user after merge.
- Coupling: acms-ui 2.23.0 treats only `500` + `Merge conflict…` as a conflict; with `409` it shows a generic error and no retry.
- Upgrade order: acms-ui 2.23.1 (accepts `409`) must be live first or together with this API release (deployed together).
- Stale-tab caveat: a tab still running UI 2.23.0 shows a generic error on a real conflict until reloaded.
- PR description documents the coupling, the upgrade order and why existing tests missed the bug.

### Touches
- [acms-api: src/repo.js](../../src/repo.js) – `commitAndMerge`: resolve JSON conflicts, throw `httpCode = 409` on real ones; new JSON three-way merge helper.
- [acms-api: src/routes.js](../../src/routes.js) – `deleteData` hardcodes `500`; use `error.httpCode || 500` so a real conflict on a delete answers `409`.
- [acms-api: CHANGELOG.md](../../CHANGELOG.md) – "Unreleased" entries (Fixed + Changed with the 409 and upgrade order).
- [acms-api: README.md](../../README.md) – merge and conflict behaviour of `PUT` and `DELETE`.
- [acms-api: test/](../../test) – merge tests at repo and route level.

### Affects
- [acms-api: src/routes.js](../../src/routes.js) – uses `error.httpCode || 500` → keeps working unchanged (`putData`, `getData`).
- [acms-ui: src/apis/acmsApi.js](https://github.com/artcom/acms-ui/blob/master/src/apis/acmsApi.js) – `isMergeConflict` accepts only `500` + `Merge conflict…` → must change too (UI 2.23.1, separate task).
- [acms-ui: src/actions/data.js](https://github.com/artcom/acms-ui/blob/master/src/actions/data.js) – save flow retries once on `MergeConflictError` → must change too (via 2.23.1).
- Other API clients – may treat `500` as conflict → must handle `409`.

### Load
- Conflict resolution – two tree diffs against the merge base, plus one blob read ×3 and one parse per JSON file changed on both sides – only when the branch moved since the parent.
- Merged file written once per resolved file – one blob each, no loops over the whole tree.
