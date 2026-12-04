# Plan: Update dependencies (minor and patch)

Spec: [update-dependencies.spec.md](update-dependencies.spec.md). Issue: artcom/acms-api#5.

## Context and goal
- Raise all dependencies to the newest same-major version that runs on Node ~18.12.
- Stay on Node 18 and `nodegit` 0.27; no behaviour change.
- Work in worktree `acms-api-worktrees/update-dependencies`.
- No repo `CLAUDE.md` or `.claude/rules/` exist; spec constraints apply.

## Acceptance criteria
1. Every range in `package.json` is at the newest same-major version supporting Node ~18.12.
2. `prettier` stays at `2.7.1`, the newest 2.7.x.
3. Each version kept back for `engines` is listed in the PR with its reason.
4. `git diff main -- package.json` shows no major bump.
5. `npm ci` and `npm test` pass on Node 18.20.8; no test file changed.
6. `npx eslint src test` passes; no rule disabled, no `eslint-disable` added.
7. `npm outdated` shows only major updates, the kept-back packages and prettier 2.8+.
8. `package-lock.json` is updated in place, never deleted or regenerated.
9. `git diff main --stat` shows no change to `src/`, `test/`, `nodegit`, `engines`, `Dockerfile`.
10. PR text has no internal details and says the Docker build was not tested.

## Design
- Only `package.json` and `package-lock.json` change.
- One `npm update <pkg> --save` per package; the lock file updates in place.
- Engines check per new version: `npm view <pkg>@<ver> engines.node`.
- Node-incompatible version: install the newest compatible one (`npm install <pkg>@<ver> --save`), record it.
- Lint check is `npx eslint src test` without `--fix`, so `src/` and `test/` are never rewritten.
- Lint errors from an update: fix the code by hand, only if forced; never silence a rule.
- Intermediate installs use `npm ci --ignore-scripts`; the nodegit native build is left alone.
- Final `npm ci` check is run by the coordinator, not in this plan.
- Skip `nodegit`; check `git diff` after each step that its entry is untouched.

## Implementation steps
1. Record baseline: `npm outdated`, `npm test`, `npx eslint src test` on the clean worktree.
2. Update runtime packages one per commit, for example "Update express to 4.x": `@artcom/logger`, `compression`, `cors`, `express`, `fs-extra`, `json5`, `rimraf`.
3. Update the `lodash.*` packages (`camelcase`, `get`, `isplainobject`, `isundefined`, `mapkeys`, `pickby`, `set`) in one commit, "Update lodash packages".
4. Update the eslint group (`eslint`, `eslint-config-prettier`, `eslint-plugin-import`, `eslint-plugin-jest`) one per commit.
5. Update `jest`, `nodemon`, `tmp` one per commit; leave `prettier` unchanged.
6. Before each commit: check engines, run `npm test` and `npx eslint src test`, and confirm `git status` shows only the two files.
7. Final: `npm test`, `npx eslint src test`, `npm outdated`; draft the PR text with the kept-back list. The coordinator runs the final `npm ci`.

## Risks
- A new lint rule from a minor update fails; fix by hand only if forced.
- `npm update` may touch the `nodegit` subtree in the lock file; the diff must show none.
- The Docker build cannot be tested here; the PR says so.
