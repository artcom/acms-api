# Unknown branch or commit answers 404 (acms-api#15)

### Intent
- A request naming an unknown branch or commit in the URL answers `404`, not `500`.
- Clients can tell their own stale or wrong ref from a server fault.
- Error tests check status and body, not only the success path.

### Done when
- `PUT /<unknown 40-hex hash>` with `files` → `404 {"error":"Branch or commit not found: '<hash>'"}`, no commit, origin unchanged.
- `PUT /<unknown hash>/<path>` with `fileContent` → same `404` and body, no commit.
- `DELETE /<unknown hash>/<path>` with `file` or `directory` → same `404` and body, no commit.
- `GET /<unknown branch or hash>` → same `404` and body (reads and writes consistent).
- Write with known hash but unknown `updateBranch` → `400 {"error":"Invalid or missing update branch"}`, no commit.
- Valid hash and existing branch still answer `200`, for GET, PUT and DELETE.
- Repo-level tests assert `error.httpCode` and message; route-level tests assert status and body.

### Failed when
- Any message text changes (clients may match on it).
- Merge conflict stops answering `409`, branch-name guard stops answering `409`, or `fileContent` path rules change.
- Another error (push failure, invalid file path, missing body fields) changes from `500`.
- A `404` write leaves a commit, a moved ref or a dirty workdir that breaks the next write.

### Limits
- Only `resolveVersion` and `getCommitForUpdateBranch` in `src/repo.js` get an `httpCode`; `routes.js` already uses `error.httpCode || 500`.
- Unknown `updateBranch` → `400`: it is a body field, not the URL resource. (Choice for review: `404` is the alternative.)
- Not touched: merge conflict `409` (#19), branch guard `409`, `fileContent` handling (#17), path confinement (#18).
- No acms-ui change; a nicer UI message for `404` is a possible follow-up only.
- CHANGELOG entry under "Unreleased" → "Changed"; existing entries for #14 and #16 untouched.
- Existing test `routes.jsonMerge.test.js` "an unknown commit hash still answers 500" changes to `404`: behaviour deliberately replaced.

### Touches
- [acms-api: src/repo.js](../../src/repo.js) – `resolveVersion` error gets `httpCode = 404`; `getCommitForUpdateBranch` error gets `httpCode = 400`.
- [acms-api: test/](../../test/) – new error-status tests (repo and routes); `routes.jsonMerge.test.js` 500 → 404.
- [acms-api: README.md](../../README.md) – document `404` for unknown branch/commit and `400` for unknown update branch.
- [acms-api: CHANGELOG.md](../../CHANGELOG.md) – entry under "Unreleased".

### Affects
- [acms-api: src/routes.js](../../src/routes.js) – `getData`, `putData`, `deleteData` send `error.httpCode || 500` → keeps working unchanged.
- [acms-ui: src/apis/acmsApi.js](https://github.com/artcom/acms-ui/blob/main/src/apis/acmsApi.js) – `isMergeConflict` checks only `409` + "Merge conflict"; no 5xx branch → keeps working unchanged.
- [acms-ui: src/actions/data.js](https://github.com/artcom/acms-ui/blob/main/src/actions/data.js) – `saveWithMerge` merges onto the head before PUT, so an unknown loaded hash is replaced by the head; a remaining error shows "Failed to save Data", edits kept → keeps working unchanged (stack text says 404 instead of 500).
- Other GET clients (exhibits reading config by branch) – unknown branch now `404` instead of `500` → keeps working unless a client retries only on 5xx; not visible from these repos.

### Load
- none
