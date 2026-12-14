# Fix log call argument order and error logging

### Intent
- Every log line of acms-api shows its message text, and every error line shows the error message and stack, so failures can be diagnosed from the logs.
- Source: [artcom/acms-api#25](https://github.com/artcom/acms-api/issues/25).

### Done when
- `PUT` and `DELETE` requests → `info` lines like `{"level":"info","message":"Put request received","providedAuthor":…,"ip":…,"parentVersion":…,"providedPath":…,"updateBranch":…}` (message text is the `message`, meta fields are flat).
- A request that fails in `getData`, `putData` or `deleteData` → one `error` line with a message ("Get request failed", "Put request failed", "Delete request failed") and `error` holding `message`, `stack` and `httpCode` (where set).
- Startup failure in `main()` → `error` line with message "Failed to start server" and the `error` object with `message` and `stack`.
- `REPO_URI` unset → a `critical` line "REPO_URI environment variable must be set" and exit code 1, instead of a `TypeError`.
- Clone retry in `Repo.init` → `info` line "Query failed. Retrying in <n>ms..." with `error` set to the error message.
- Route tests with a `jest.fn()` logger assert these calls (message first, meta second) and fail on the old argument order.
- CHANGELOG has an entry under `## Unreleased`.

### Failed when
- A log call still has an object as its first argument, or a `fatal`, `warn`, `http`, `verbose` or `silly` call exists in `src`.
- A log line shows `"error":{}` or `"message":{…}`.
- Response status, response body or the commit/merge behaviour of any route changes.
- The `info` lines for a request lose a field they have today (`ip`, `version`, `path`, `listFiles`, `providedAuthor`, `parentVersion`, `providedPath`, `updateBranch`).
- Jest tests fail; or the three logging mocks (`{ info, error }`) in existing tests stop working (a new logger method is called in a path they exercise).

### Limits
- Only log calls change; no logging of request bodies, tokens or file content, no new log calls, no log level or format change.
- `log.fatal` → `log.critical`, which exists since `@artcom/logger` 2.0.0 (on `main` since 4.1.1+).
- No change to `package.json`, Dockerfile, `npm run watch` or the version. No release.
- Existing tests are not weakened; new assertions go into the existing route tests, and one new test for `repo.init` retry logging only if it needs little code.

### Touches
- [acms-api: src/routes.js](../../src/routes.js) – the `log.info`/`log.error` calls in `getData`, `putData`, `deleteData`
- [acms-api: src/index.js](../../src/index.js) – `log.fatal` → `log.critical`; `log.error` in `main().catch`
- [acms-api: src/repo.js](../../src/repo.js) – the retry `log.info` in `init`
- [acms-api: test/routes.putData.test.js](../../test/routes.putData.test.js), [test/routes.deleteData.test.js](../../test/routes.deleteData.test.js), [test/routes.unknownRef.test.js](../../test/routes.unknownRef.test.js) – assert logger calls
- [acms-api: CHANGELOG.md](../../CHANGELOG.md) – `## Unreleased` entry

### Affects
- Log consumers (log collection, anyone grepping logs for `message`) – `message` becomes the text instead of an object, and `error` becomes an object with `message`, `stack`, `httpCode` → output changes on purpose; mention in CHANGELOG.
- [acms-api: test/routes.jsonMerge.test.js](../../test/routes.jsonMerge.test.js) and the route tests' `{ info, error }` mocks → keep working unchanged.

### Load
- Log output – `error` lines gain a `stack` array (about 10 lines) per failed request – one line per failed request, as today – no new log calls; stack depth is Node's default.
