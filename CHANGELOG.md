# Changelog

All notable changes to this project are documented in this file. The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## Unreleased (4.0.0)

### Changed

- **BREAKING:** `PUT /:parentVersion/path` with `files` (whole-tree write) now requires a commit hash as `:parentVersion`. A branch name is rejected with status `409` and the error `Outdated client: whole-tree writes need a commit hash as parent. Reload the ACMS UI.`; no commit is created and no ref is moved. Writes with `fileContent` are unchanged. An acms-ui that saves against commit hashes is required.
