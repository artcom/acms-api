# Plan: JSON-level merge and 409 for real conflicts

Spec: `docs/plans/json-level-merge.spec.md`. Ticket: acms-api#16. No CLAUDE.md or `.claude/rules/` exist in the worktree.

## Context and goal
- `commitAndMerge` (`src/repo.js:372`) fails on edits to neighbouring lines, via git's line-based merge.
- Real conflicts throw a plain `Error`, so routes answer `500`.
- Goal: three-way merge JSON per key after git reports conflicts.
- Real conflicts answer `409` with the unchanged `Merge conflict\n\n<report>` message.

## Acceptance criteria
1. Single-file write `fieldC` plus stale whole-tree write `fieldD`, on consecutive lines (`fieldB`, `fieldC`, `fieldD`), gives 200 with both changes.
2. Same two edits in the other order, and single-file writes on both sides, give 200 with both changes.
3. Same key changed to different values gives 409, body `{"error":"Merge conflict\n\n…"}`, no ref moved.
4. Both sides add different keys: both kept. Same key with equal value: one key.
5. Nested objects merge per key recursively (`a.b` and `a.c`).
6. Edit vs delete of a key gives 409. Delete vs untouched applies the deletion.
7. Arrays are atomic: both differ gives 409; one side changed, that side wins. Object vs scalar type change gives 409.
8. Two files edited, one conflicting only by line, still merge. Non-JSON files and file-delete vs edit still give 409 with the git report.
9. The report lists unresolved paths only. The merged file is valid 2-space JSON with no markers.
10. `PUT /:hash/…` real conflict gives route status 409 and a `Merge conflict` body. Adjacent edits give 200 with `Git-Commit-Hash`.
11. `DELETE` real conflict gives 409. Whole-tree write against a branch still gives 409, unknown hash still gives 500, and clean git merges are untouched.

## nodegit 0.27 API (checked in headers only)
- `node_modules/nodegit/build/Release` holds only `git2.a`, `acquireOpenSSL.node` and `configureLibssh2.node`. No `nodegit.node` exists, so the build is unfinished and no call below was run.
- Declared in `node_modules/nodegit/include/*.h`: `Index.conflictGet(path)`, `Index.conflictRemove(path)`, `Index.add(entry)`, `Index.hasConflicts()`, `Index.writeTreeTo(repo)`, `Index.entries()`, `Index.entryIsConflict`, `Index.entryStage`.
- Declared: `Blob.lookup(repo, oid)`, `Blob.createFromBuffer(repo, buf, len)`, `blob.rawcontent()`, `IndexEntry` getters/setters `id`, `flags`, `mode`, `path`.
- Not present: `Index.addFromBuffer`, so the entry route is `createFromBuffer` + `add`.
- `conflictGet` returns `{ancestor_out, our_out, their_out}` (`src/index.cc:1223`); a missing side is probably absent or null, so guard it.
- Flow: lookup blobs by `entry.id`, merge, `createFromBuffer`, `conflictRemove(path)`, set `entry.id` and `entry.flags &= ~0x3000` (stage 0), `index.add(entry)`.
- Unverified: whether entry mutation works. Whether `add` accepts an in-memory index without a repo. Whether `conflictRemove` frees the entry memory, so copy `path` and `mode` first.
- Fallback if `add` fails: `Git.Merge.commits` with `Git.Merge.FILE_FAVOR`, no. Ask the caller, since this blocks the design.

### Increment 1 results (run with the built `nodegit.node`, Node 18)
- The spike test (neighbouring-line edits) fails red with `Merge conflict` as expected.
- A scratch script on a real repo ran the whole flow on the in-memory index from `Git.Merge.commits`; it works.
- `await index.conflictGet(path)` returns `{ancestor_out, our_out, their_out}`; a missing side is `null` (checked with delete vs edit).
- `(await Git.Blob.lookup(repo, entry.id)).content()` returns a `Buffer` (no deprecation warning, unlike `rawcontent().toBuffer`).
- `await Git.Blob.createFromBuffer(repo, buf, buf.length)` returns the blob oid.
- Used flow: copy `mode` from `our_out`, `index.conflictRemove(path)`, then `index.add(entry)` with a fresh `new Git.IndexEntry()` (`path`, `mode`, `id`, `flags = 0`, `flagsExtended = 0`). No mutation of the conflict entry needed.
- After that `index.hasConflicts()` is `0`, and `index.writeTreeTo(repo)` writes a tree with the merged blob at mode `100644`.

## Design
- `src/repo.js`: `commitAndMerge` resolves conflicts after `index.hasConflicts()`.
  - `resolveJsonConflicts(repo, index)` returns the unresolved paths.
  - Candidate: unique conflicted paths, ending `.json`, with all three stages.
  - Parse each stage with strict `JSON.parse` (not JSON5, which would drop comments), else unresolved.
  - On success write `JSON.stringify(merged, null, 2) + "\n"` (what `fse.outputJson` writes) via the flow above.
- `mergeJson(base, ours, theirs)` returns `{ok, value}`, with a `MISSING` sentinel for absent keys:
  - If ours deep-equals theirs, take ours.
  - Else if ours deep-equals base, take theirs.
  - Else if theirs deep-equals base, take ours.
  - Else if all three are plain objects, recurse per key (ours key order, then theirs-added keys).
  - Else conflict. This covers edit-vs-delete, arrays, scalars, type changes, and differing adds.
  - Build objects with `Object.fromEntries` so a `__proto__` key stays an own property.
  - Top-level non-object files fall into the atomic rule.
- Unresolved paths remain: throw an error with `httpCode = 409` and `Merge conflict\n\n${report}`.
  - `createConflictReport` runs on unresolved paths only, with `Git.Checkout.index` limited to them (`paths` option) so resolved files are not rewritten.
  - The format is unchanged.
- No unresolved paths: continue to `index.writeTreeTo(repo)` and the merge commit as now.
- `src/routes.js:~120`: `deleteData` catch uses `error.httpCode || 500`.
- Trade-off: resolve in the in-memory index, not by editing text, so git stays authoritative and clean merges are untouched.
- Load: per conflicted JSON file three blob reads, one parse, one blob write. No tree walk.

## Increments
1. Spike test in `test/repo.replaceData.test.js`: neighbouring-line edits, expected 200. Run it red, then try the API flow in a scratch script and record which calls work in this plan.
2. Add `mergeJson` (pure, exported for unit test) plus `test/mergeJson.test.js` for AC 4 to 7.
3. Add `resolveJsonConflicts`, wire it into `commitAndMerge`, and throw the 409 error. Spike test green.
4. Restrict the report to unresolved paths. Keep the existing `return merge conflict error` test but add `httpCode` 409 to its assertion (`replaceData.test.js:139`, `:261`).
5. `routes.js` `deleteData` uses `error.httpCode || 500`. Add a route test.
6. Repo tests, base `{fieldA..}` file, for AC 1 to 9.
7. Route tests in `test/routes.putData.test.js` (409 body, adjacent edits 200 with header), a `DELETE` conflict test, and the unchanged guards (branch 409, unknown hash 500).
8. README and CHANGELOG.

## Tests (spec "Done when")
- Repo: `fieldC` single-file then `fieldD` whole-tree stale hash (consecutive lines); reverse order; two single-file writes.
- Same key differing gives 409, `httpCode` 409, and the branch ref is unchanged.
- Different new keys; same new key equal; nested `a.b` and `a.c`.
- Edit vs delete gives 409. Delete vs untouched applies. Array both differ gives 409; array one side changed wins.
- Object vs scalar gives 409. Two files, one needing JSON merge, other plain git merge.
- Invalid JSON file stays on the git report, file delete vs edit gives 409 with the git report, and the merged file has no markers and parses.
- Routes: 409 plus `Merge conflict` prefix; adjacent edits 200 with `Git-Commit-Hash`; `DELETE` conflict 409.
- Run: `GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=init.defaultBranch GIT_CONFIG_VALUE_0=master npx jest` (Node 18).

## Docs wording
- README under `PUT` and `DELETE`: "Concurrent edits to the same JSON file are merged per key (nested objects recursively; arrays and scalars as a whole). If both sides changed the same key, or one side changed a key the other deleted, the request is rejected with status `409`; the error starts with `Merge conflict` and lists the conflicting files. Files that are not valid JSON are merged line by line, with the same `409` on conflict."
- CHANGELOG Fixed: "Edits to different fields of the same JSON file no longer conflict, also on neighbouring lines (#16). They are merged per key."
- CHANGELOG Changed: "A real merge conflict (same field changed on both sides) now answers `409` instead of `500`; the message still starts with `Merge conflict`. Clients treating `500` as a conflict must handle `409`. Upgrade acms-ui to 2.23.1 first or together with this release; acms-ui 2.23.0 shows a generic error on `409`."
- PR description: coupling, upgrade order, stale-tab caveat, and why tests missed it (conflicts only on far-apart lines, `500` asserted).

## Risks and decisions
- The nodegit flow is unverified until `nodegit.node` is built; increment 1 confirms it.
- Decided: strict `JSON.parse`; a file that only JSON5 parses stays a line-merge conflict (409), so comments are never lost.
- Decided: same key added on both sides with different objects is a conflict, matching acms-ui's "same entity id created on both sides" fallback.
- Decided: merged key order is ours (branch head) first, then keys only theirs added.
- Decided: existing conflict tests (`replaceData.test.js:139`, `:261`) additionally assert `httpCode` 409; deliberate change.
