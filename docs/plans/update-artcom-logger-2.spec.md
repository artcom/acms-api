# Update @artcom/logger to 2.0.0

### Intent
- acms-api runs on `@artcom/logger` 2.0.0 instead of `^1.6.0`, pinned exactly in `package.json` and `package-lock.json`.
- Logging keeps working on Node 18.20 and in the Docker image; no log call changes unless 2.0.0 breaks it.

### Done when
- `npm ls @artcom/logger` → `2.0.0`; `package.json` has `"@artcom/logger": "2.0.0"`; the lockfile resolves 2.0.0 and winston stays within `^3.8.2`.
- `createLogger()` under Node 18.20.8 → logs `info` and `error` lines as one JSON line each with `timestamp`, `level`, `message`, same fields as 1.6.0 (checked by a script run against both versions).
- The server starts (`npm start`) → "Try to clone repository..." and "Up and running" lines appear in readable form.
- `GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=init.defaultBranch GIT_CONFIG_VALUE_0=master npx jest` under Node 18 → all tests pass.
- `CHANGELOG.md` → new `## Unreleased` heading above 4.1.1 with a `### Changed` entry for the logger update.

### Failed when
- Any `log.warn`, `log.http`, `log.verbose`, `log.silly` or a transport `level` option with an old name remains in `src` or `test` → logs would break or vanish.
- A `log.info` or `log.error` call (message first or meta first) logs nothing or throws under 2.0.0.
- The Docker image or `npm start` fails because of the new logger.
- Log call style is rewritten although 2.0.0 prints it as 1.6.0 did.

### Limits
- Only the dependency bump, the CHANGELOG and, if 2.0.0 breaks a call, that call change. No other dependency updates (Node LTS, nodegit stay in artcom/acms-api#4).
- No version bump, tag or release. No push and no PR until the user says so.
- Node stays `~18.20`; the Dockerfile stays unchanged.
- Added test only if the logger setup is testable with little code.

### Touches
- [acms-api: package.json](../../package.json) – `@artcom/logger` `^1.6.0` → `2.0.0`
- [acms-api: package-lock.json](../../package-lock.json) – resolved 2.0.0 entries
- [acms-api: CHANGELOG.md](../../CHANGELOG.md) – `## Unreleased` entry

### Affects
- [acms-api: src/index.js](../../src/index.js) – `createLogger()`, `log.info`, `log.error` → keeps working unchanged
- [acms-api: src/routes.js](../../src/routes.js) – `log.info`, `log.error({ error })` → keeps working unchanged
- [acms-api: src/repo.js](../../src/repo.js) – `log.info(message, error.message)` → keeps working unchanged
- [acms-api: Dockerfile](../../Dockerfile) – `npm install --omit=dev` pulls 2.0.0 → keeps working unchanged
- Log consumers (acms-compose, log collection) – 2.0.0 adds `loggedAt` only when a caller passes its own `timestamp`, which acms-api never does → output format unchanged

### Load
- Log output – one JSON line per call, same size before and after – no new log calls, no new fields.
