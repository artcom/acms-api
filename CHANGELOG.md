# Changelog

All notable changes to this project are documented in this file. The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## 4.2.0 - 2026-12-14

### Changed

- `@artcom/logger` updated from 1.6.0 to 2.0.0.

### Fixed

- Log output changes: each line's text is now its `message` field, and error lines show the error as an object with `message`, `stack` and `httpCode` (where set) under `error` instead of `{}`.
- The retry line of the initial clone shows the failure reason as `error`.
- Starting without `REPO_URI` logs a `critical` line and exits with code 1 instead of failing with a `TypeError`. The old `log.fatal` call never existed in `@artcom/logger`; `critical` replaces it.

## 4.1.1 - 2026-12-07

### Fixed

- `PUT /:parentVersion/path` with `fileContent` can no longer write outside the working tree, into a dot entry like `.git`, or through a symlink. A path with `..` (also URL-encoded), a dot segment, a symlinked directory that points outside the tree or into a dot entry, or a symlinked target file is rejected with status `400` and `Invalid path: '<path>'`; no commit is created. A symlinked directory that resolves inside the tree still works.
- `DELETE /:parentVersion/path` with `file` or `directory` can no longer delete outside the working tree, a dot entry like `.git`, or the whole tree. A path, `file` or `directory` with `..` that leaves the tree (also URL-encoded), a segment starting with `.`, a symlinked directory that points outside the tree or into a dot entry, or a `directory` that resolves to the root is rejected with status `400` and `Invalid path: '<path>'`; nothing is deleted and no commit is created. A symlinked directory that resolves inside the tree still works. `file` and `directory` are taken literally: glob characters like `*`, `{a,b}` or `[d]` no longer expand to other entries.

### Changed

- `PUT /:parentVersion/path` with `files` to a rejected target path (`Invalid path: '<path>'`) now answers `400` instead of `500`. Rejected file keys (`Invalid file path`) still answer `500`.
- `PUT /:parentVersion/path` with `fileContent` to a path that is itself a symlink is rejected with status `400` and no commit, even when the symlink points inside the tree. 4.1.0 wrote through it.
- `DELETE /:parentVersion/path` of a `file` or `directory` that is itself a symlink is rejected with status `400` and no commit, even when the symlink points inside the tree. 4.1.0 removed the link.

## 4.1.0 - 2026-12-07

### Fixed

- Edits to different fields of the same JSON file no longer conflict, also on neighbouring lines. They are merged per key.
- `PUT /:parentVersion/path` with `fileContent` now writes the file a read of that path returns. A node stored as `X/index.json` is updated in place instead of getting a shadowing `X.json`.
- `PUT /:parentVersion/path` with `fileContent` no longer special-cases paths ending in `/index` (which wrote `<path>.json`). They resolve like any other path: existing `X/index.json`, else `X.json`, else a new file.

### Changed

- A real merge conflict (same field changed on both sides) now answers `409` instead of `500` for `PUT` and `DELETE`; the message still starts with `Merge conflict`. Clients treating `500` as a conflict must handle `409`. Upgrade acms-ui to 2.23.1 (accepts `409`) first or together with this release; acms-ui 2.23.0 shows a generic error on a real conflict until the tab is reloaded.
- `PUT /:parentVersion/path` with `fileContent` is rejected with status `409` and no commit when both `X.json` and `X/index.json` exist. Clients using `fileContent` must handle this status.
- `PUT /:parentVersion/path` with `fileContent` to the root path (empty, `.` or `./`) is rejected with status `400` and no commit. Previously it wrote the root `index.json`.
- An unknown branch or commit in the URL (`GET`, `PUT`, `DELETE`) now answers `404` instead of `500`; the message is unchanged. An unknown `updateBranch` in a `PUT` or `DELETE` body answers `400` instead of `500`. Clients treating `500` as the signal for an unknown ref must handle `404` and `400`.

## 4.0.1 - 2026-12-05

### Fixed

- The Docker image builds again. The base image moves from `node:18.12-bullseye-slim` (Debian 11, whose package files are no longer on the Debian mirror) to `node:18.20.8-bookworm-slim` (Debian 12). `engines.node` is now `~18.20`.

## 4.0.0 - 2026-12-05

### Changed

- **BREAKING:** `PUT /:parentVersion/path` with `files` (whole-tree write) now requires a commit hash as `:parentVersion`. A branch name is rejected with status `409` and the error `Outdated client: whole-tree writes need a commit hash as parent. Reload the ACMS UI.`; no commit is created and no ref is moved. Writes with `fileContent` are unchanged. An acms-ui that saves against commit hashes is required.
