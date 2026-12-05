# Plan: single-file PUT writes the file a read returns (acms-api#14)

## Context and goal
- `replaceFile` (`src/repo.js:129`) always writes `<path>.json`, so a node stored as `X/index.json` gets a shadowing `X.json`.
- Goal: resolve the target file like the read side (`src/cache.js`) and refuse an existing pair.
- No CLAUDE.md and no `.claude/rules/` in this repo; the spec is the only constraint set.

## Acceptance criteria
1. `X/index.json` exists, PUT `X` updates it, `X.json` absent, GET `X` returns new content.
2. Flat `X.json` only: `X.json` updated, no `X/index.json` created.
3. Nothing at `X`: new `X.json`.
4. `X/child.json` only (no index, no `X.json`): `X/index.json` created, `X.json` absent, `X/child.json` bytes unchanged.
5. Nested `a/b/X` follows rules 1 to 4.
6. PUT `X/index` writes `X/index.json` as before.
7. Both `X.json` and `X/index.json` exist: status `409`, message names both files, no commit, no ref moved (route and repo level).
8. After any accepted PUT, `git ls-tree -r` shows at most one of `X.json` and `X/index.json` (both layouts).
9. Whole-tree `files` writes, `Repo.change` branch guard, merge-conflict and unknown-hash errors unchanged; unrelated files keep their bytes.
10. Load: at most 3 `existsSync` checks per write, no tree walk.

## Design
- Add `resolveFileTarget(workdir, path)` in `src/repo.js`, next to `confineToWorkdir`; call it inside the `replaceFile` changeFunc, so it runs after checkout of the parent commit.
- `path` ends in `/index` (`nodePath.basename(path) === "index"`): target `${path}.json`, no pair check.
- Else compute `flat = X.json`, `idx = X/index.json`; `hasFlat`, `hasIdx` via `fse.existsSync`.
- Both exist: throw `Error` with `httpCode = 409`, message like `Cannot write 'X': both 'X.json' and 'X/index.json' exist`.
- Only `hasIdx`: target `idx`.
- Only `hasFlat`: target `flat`.
- Neither: if `X/` is a directory (`existsSync`, 3rd check) target `idx`, else `flat`.
- Throwing inside changeFunc occurs before diff/commit/push, so no commit or ref change; `change` unlocks in its catch.
- Write with `fse.outputJsonSync(target, content, { spaces: 2 })`, same as today.
- Error flows via `routes.js` `error.httpCode || 500`; no change to `src/routes.js` or `src/cache.js`.
- Trade-off: the pair check is skipped for `X/index` paths, because the spec keeps that case as written.

## Path safety
- `replaceFile` today does a plain string concat `${workdir}${path}.json` with no confinement; routes build `path` via `Path.join(dir, base)`.
- Existing behaviour is unchanged by this fix, and the spec Limits scope to target resolution only.
- Keep the same concatenation basis (`nodePath.join(workdir, ...)`) so the resolved path is no more permissive than today; do not add `confineToWorkdir` (it rejects dot segments and symlinks, which would change status codes).
- Existence checks add only read access to paths the write could already reach.
- Flag as a separate ticket: `replaceFile` lacks confinement (see open questions).

## Implementation steps
1. `src/repo.js`: add `resolveFileTarget`, use it in `replaceFile`.
2. `test/repo.replaceData.test.js`: add a new `describe` with its own origin repo (shared fixtures would change `getData("", true)` expectations in existing tests).
3. Fixtures there: `idx/index.json`, `flat.json`, `only/child.json`, `both.json` plus `both/index.json`, `a/b/deep/index.json`, `a/b/flatdeep.json`, sibling file for byte checks.
4. Tests: one per criteria 1 to 6, each asserting via `repo.getData` and `git ls-tree -r --name-only <commit>` on the new commit (no pair, siblings unchanged).
5. Test criterion 7 at repo level: `replaceFile` rejects with `httpCode` 409 and message naming both files; origin `master` rev unchanged.
6. `test/routes.putData.test.js`: add the pair fixture in a separate origin or a new branch; PUT `fileContent` gives `409`, JSON `error` names both files, `originRev` for all refs unchanged.
7. `README.md` near line 108: state where `fileContent` writes (resolution order), `409` for an existing pair, and that whole-tree writes repair pairs.
8. `CHANGELOG.md`: add `## Unreleased` above `4.0.1` with `### Fixed` (writes `X/index.json` instead of creating `X.json`) and `### Changed` (new `409` for an existing pair; clients using `fileContent` must handle it). No version bump.

## Risks and open questions
- Risk: the new `409` is visible to API clients; documented in README and CHANGELOG.
- Risk: dir check treats a file-less empty dir as present; git cannot store empty dirs, so low.
- PR answer to include: existing `replaceFile` tests only use flat fixtures, none uses `<path>/index.json`.
- Open (not in spec): `replaceFile` has no path confinement (`../` via route `dir`); out of scope, propose a separate ticket.
