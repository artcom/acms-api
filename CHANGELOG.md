# Changelog

All notable changes to this project are documented in this file. The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## Unreleased

### Fixed

- `PUT /:parentVersion/path` with `fileContent` now writes the file a read of that path returns. A node stored as `X/index.json` is updated in place instead of getting a shadowing `X.json`.
- `PUT /:parentVersion/path` with `fileContent` no longer special-cases paths ending in `/index` (which wrote `<path>.json`). They resolve like any other path: existing `X/index.json`, else `X.json`, else a new file.

### Changed

- `PUT /:parentVersion/path` with `fileContent` is rejected with status `409` and no commit when both `X.json` and `X/index.json` exist. Clients using `fileContent` must handle this status.
- `PUT /:parentVersion/path` with `fileContent` to the root path (empty, `.` or `./`) is rejected with status `400` and no commit. Previously it wrote the root `index.json`.

## 4.0.1 - 2026-12-05

### Fixed

- The Docker image builds again. The base image moves from `node:18.12-bullseye-slim` (Debian 11, whose package files are no longer on the Debian mirror) to `node:18.20.8-bookworm-slim` (Debian 12). `engines.node` is now `~18.20`.

## 4.0.0 - 2026-12-05

### Changed

- **BREAKING:** `PUT /:parentVersion/path` with `files` (whole-tree write) now requires a commit hash as `:parentVersion`. A branch name is rejected with status `409` and the error `Outdated client: whole-tree writes need a commit hash as parent. Reload the ACMS UI.`; no commit is created and no ref is moved. Writes with `fileContent` are unchanged. An acms-ui that saves against commit hashes is required.
