# Reject whole-tree writes against a branch name

### Intent
- acms-api v4 refuses a `files` (whole-tree) PUT whose parent is a branch name, so an outdated ACMS UI tab cannot overwrite content saved since it loaded.
- The 409 message tells the user to reload the ACMS UI.
- Part of artcom/acms-compose#1; ships only together with the acms-ui changes that save against commit hashes.

### Done when
- `PUT /master/<path>` with `files` (any existing branch as parent) → HTTP 409, JSON `{"error":"Outdated client: whole-tree writes need a commit hash as parent. Reload the ACMS UI."}`, no commit, no ref change.
- `PUT /<commit-hash>/<path>` with `files` → behaves as today (commit created, `Git-Commit-Hash` header).
- `PUT /<branch>/<path>` with `fileContent` → behaves as today.
- `GET`, `DELETE` and all other errors → unchanged (other PUT errors stay HTTP 500).
- README and CHANGELOG document the rule and that v4 needs an acms-ui saving against commit hashes, marked as a breaking change.

### Failed when
- A `files` PUT against a branch name creates a commit or moves a ref.
- A `files` PUT against a commit hash is rejected, or a `fileContent` PUT against a branch is rejected.
- A commit hash that is not a branch is mistaken for a branch.
- The guard is behind a config flag.

### Limits
- Logic lives in `src/routes.js` only; `src/repo.js` is not touched (rewritten by merged #2).
- Branch test is "`refs/remotes/origin/<parentVersion>` exists", as `getCommitByVersion` does, so branch wins over a same-named hash exactly as in the write path.
- The check reads refs as last fetched (before the write's own fetch); a branch created on origin since the last fetch is not caught. Accepted.
- No version bump (`4.0.0` at release); no `package.json` change.
- No CHANGELOG file exists yet: add a minimal `CHANGELOG.md` (keep-a-changelog style) with one `Unreleased (4.0.0)` entry marking this as breaking; also note it in the README and PR description.
- Node 18, nodegit 0.27; no dependency changes.

### Touches
- [acms-api: src/routes.js](../../src/routes.js) – `putData` rejects `files` + branch parent with 409.
- [acms-api: README.md](../../README.md) – PUT section: rule, 409 error, v4 breaking note.
- [acms-api: test/](../../test) – new route-level test (express app on a real `Repo`, global `fetch`; no new dependency) covering the three cases.

### Affects
- [acms-ui: save call](https://github.com/artcom/acms-ui) – sends `files` with a branch parent today → must change (acms-ui#35 merged, saves against a hash).
- [acms-api: src/repo.js `replaceDirectory`/`replaceFile`](../../src/repo.js) – called by `putData` → keeps working unchanged.
- Other API clients (scripts, services) that PUT `files` against a branch → break by design; release note says so.

### Load
- One `getReferenceCommit` lookup per `files` PUT – before: 0, after: 1 local ref read, no network – bounded by being a single ref read per request.
