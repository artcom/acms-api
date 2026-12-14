# Plan: update @artcom/logger to 2.0.0

## Context and goal
- Spec: `docs/plans/update-artcom-logger-2.spec.md` (source of truth).
- Bump `@artcom/logger` `^1.6.0` to exact `2.0.0`; no code change.
- Only `src/index.js` calls `createLogger`; calls are `log.info`/`log.error` only.
- 2.0.0 prints both call styles like 1.6.0 (checked).
- Argument-order problems in log calls are out of scope (artcom/acms-api#25).
- No repo CLAUDE.md and no `.claude/rules/` in this worktree.

## Acceptance criteria
- 1. `npm ls @artcom/logger` shows `2.0.0`.
- 2. `package.json` has `"@artcom/logger": "2.0.0"` (no caret); lockfile resolves 2.0.0, winston within `^3.8.2`.
- 3. `package-lock.json` keeps `lockfileVersion` 2; diff touches only logger entries.
- 4. `createLogger()` under Node 18.20.8 prints `info` and `error` as one JSON line each with `timestamp`, `level`, `message`, same as 1.6.0.
- 5. `npm start` shows "Try to clone repository..." and "Up and running" readably.
- 6. Full jest passes under Node 18 with `GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=init.defaultBranch GIT_CONFIG_VALUE_0=master`.
- 7. `CHANGELOG.md` has `## Unreleased` above 4.1.1 with a `### Changed` logger entry.
- 8. No other file changes; `src`, `test`, Dockerfile untouched; no old-level calls in `src`/`test` (grep for `warn|http|verbose|silly`).

## Design
- Dependency bump only; Node stays `~18.20`, Dockerfile unchanged.
- Use `~/.n/n/versions/node/18.20.8/bin/node` and its npm so the lockfile format stays v2.
- Install: `npm install --save-exact @artcom/logger@2.0.0`, then review `git diff package-lock.json`.
- Unit test for logger setup: not worthwhile. `createLogger` is one call in `src/index.js`, testing it would mostly test the library. Skip, per spec ("only if little code").

## Implementation steps
- 1. Check `lockfileVersion` (2 now); run the install above under Node 18.20.8 with `--ignore-scripts` to avoid a nodegit rebuild.
- 2. Review lock diff; revert any non-logger hunk (hoisting, `lockfileVersion`, other packages).
- 3. Add `## Unreleased` / `### Changed` entry to `CHANGELOG.md` above `## 4.1.1`: logger updated to 2.0.0, log output unchanged.
- 4. Verify: write a scratch script in the scratchpad that runs `createLogger` and logs info/error; run it with 1.6.0 and 2.0.0 and compare fields.
- 5. Verify: `npm start` (or the `createLogger` check if clone needs network); full jest with the git config env vars under Node 18.
- 6. Commit as one increment, by repo rules; no version bump, tag, push or PR.

## Risks and open questions
- `node_modules` does not exist in this worktree; nodegit may not build on this macOS SDK.
- Earlier workaround if needed: patch `zutil.h` fdopen define, `CXXFLAGS="-std=c++17" npm rebuild nodegit`, or `npm ci --omit=dev --ignore-scripts`. Check the state first; patch only inside `node_modules`.
- Without a working nodegit, jest and `npm start` cannot run; report that instead of claiming a pass.
- npm may rewrite unrelated lock entries; step 2 guards this.
- Open questions: none.
