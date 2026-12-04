# Plan: reject whole-tree writes against a branch name

Source: `reject-branch-whole-tree-writes.spec.md`, artcom/acms-api#3.

## Acceptance criteria
1. `PUT /master/<path>` with `files` returns 409 and `{"error":"Outdated client: whole-tree writes need a commit hash as parent. Reload the ACMS UI."}`.
2. That request creates no commit and moves no ref (origin `master` hash unchanged).
3. Same for any other existing branch as parent.
4. `PUT /<commit-hash>/<path>` with `files` returns 200 with `Git-Commit-Hash`, as today.
5. `PUT /<branch>/<path>` with `fileContent` returns 200, as today.
6. A hash that is not a branch is not treated as a branch.
7. No config flag; `src/repo.js` and `package.json` untouched.
8. Other PUT errors stay 500; GET and DELETE unchanged.
9. README and CHANGELOG document the rule and mark it breaking.

## Implementation steps
1. `src/routes.js`, `putData`: after parsing the body, if `files` is set, run `repo.repo.getReferenceCommit(\`refs/remotes/origin/${parentVersion}\`)`.
   - Resolves means branch: `log.info`, then `response.status(409).json({ error: <spec message> })` and `return`.
   - Rejects means not a branch: continue to `replaceDirectory`.
   - Put the message in a module constant.
   - Same lookup as `getCommitByVersion`; one local ref read, no network.
2. `test/routes.putData.test.js` (new):
   - Setup copies `repo.replaceData.test.js`: bare origin and helper repo via `test/helpers.js`, `master` and `branch` with commits.
   - Per test: `Repo` on a copy of origin, `await repo.init()`.
   - Express app with `express.text({ type: "application/json" })` and `app.use("/", routes(repo, log))`; `log` is a stub with `info` and `error`.
   - `app.listen(0)` in `beforeEach`, `server.close()` in `afterEach`; call with Node 18 global `fetch`.
   - Case A: `files` on `master` and on `branch` give 409 and the exact body; `git rev-parse` on origin is unchanged.
   - Case B: `files` on the master commit hash gives 200 and `Git-Commit-Hash`; `repo.getData(hash, "", true)` shows the new data.
   - Case C: `fileContent` on `master` gives 200.
   - Case D: missing `files` and `fileContent` still gives 500.
3. `README.md`, PUT section (~line 96): state that `files` needs a commit hash as parent, and show the 409 error.
   - Add a "Breaking in v4" note: an acms-ui that saves against commit hashes is required.
   - Change the `PUT <url>/master/directory` example (~line 107) to use a commit hash.
4. `CHANGELOG.md` (new, keep-a-changelog): one `Unreleased (4.0.0)` entry, marked breaking, with the same rule and acms-ui requirement.
5. PR description: repeat the breaking note and the stale-ref limit; no version bump.

## Risks and open questions
- A branch created on origin since the last fetch is not caught (accepted in spec).
- Same-named hash and branch: branch wins, as in the write path.
- The route test depends on Node 18 `fetch`, which `package.json` engines should allow.
- Open: none from the spec.
- Caveat: I had no shell, so I could not run `git show origin/main:<path>`. Line refs come from the worktree files, which may be older than origin/main; re-check `src/routes.js` `putData` before editing.
