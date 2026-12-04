# Update dependencies (minor and patch)

### Intent
- Raise all dependencies and dev dependencies to the newest version within their current major, so the stale-tab work (artcom/acms-compose#1) starts from current packages.
- Stay on Node 18 and `nodegit` 0.27; no behaviour change.

### Done when
- `npm update --save` has run → every range in `package.json` is raised to the newest same-major version that supports Node 18.
- A new minor needs a newer Node than `~18.12` → the last Node 18 compatible version is kept and listed in the PR.
- `npm ci` and `npm test` run on Node 18 → both pass, no test file changed.
- `npm run lint` runs → passes, with no rule disabled and no `eslint-disable` added.
- `npm outdated` runs → shows only major updates and the packages kept back for Node 18.
- `git diff package.json` → no major version changes.
- `package-lock.json` → updated in place by npm, not regenerated.

### Failed when
- A dependency update makes lint or a test fail and it is fixed by silencing a rule, or by editing, skipping or deleting a test.
- `nodegit`, `engines`, the Node version or the Dockerfile changes.
- A package is installed that needs a newer Node than 18.12 without being listed.
- The lock file is deleted and regenerated (large unrelated churn).
- The PR text contains internal details (hostnames, IPs, private repo data).

### Limits
- Minor and patch updates only; major updates belong to #4.
- No change to `src/` or `test/` unless an update forces it (another session works there for acms-api#2).
- The Docker image build cannot be tested here (no Docker installed); the PR says so.
- The repo is public: PR title, description and comments hold no internal details.
- Everything runs on Node 18.20.8.

### Touches
- [acms-api: package.json](../../package.json) – raise dependency ranges
- [acms-api: package-lock.json](../../package-lock.json) – updated in place by npm

### Affects
- [acms-api: Dockerfile](../../Dockerfile) – runs `npm install --omit=dev` on Node 18.12 → keeps working unchanged (untested here, no Docker)
- [acms-api: src/](../../src) – uses express, nodegit, lodash.*, fs-extra, rimraf and others → keeps working unchanged
- [acms-api: test/](../../test) – jest tests → keeps working unchanged

### Load
- none
