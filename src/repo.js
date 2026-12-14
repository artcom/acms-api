const fse = require("fs-extra")
const JSON5 = require("json5")
const Git = require("nodegit")
const nodePath = require("path")
const rimraf = require("rimraf")
const { isDeepStrictEqual } = require("util")

const Cache = require("./cache")
const Lock = require("./lock")
const mergeJson = require("./mergeJson")

const NEEDS_FETCH_TIMEOUT = 1000
const QUERY_RETRY_DELAY = 10000
const WHOLE_TREE_BRANCH_ERROR =
  "Outdated client: whole-tree writes need a commit hash as parent. Reload the ACMS UI."
const JSON_CONFLICT_REASON = "conflicting changes to the same keys"
const CONFLICT_REGEXP = /(?:[^\r\n]*\n)?<<<<<<< ours[\s\S]*?>>>>>>> theirs(?:\n[^\r\n]*)?/g

module.exports = class Repo {
  constructor(uri, path) {
    this.uri = uri
    this.path = path
    this.repo = null
    this.lock = new Lock()
    this.cache = new Cache()
    this.needsFetch = true

    const isMacos = process.platform === "darwin"
    const callbacks = isMacos
      ? {
          certificateCheck: () => 0,
        }
      : {}

    if (process.env.REPO_TOKEN) {
      callbacks.credentials = () =>
        Git.Cred.userpassPlaintextNew(process.env.REPO_TOKEN, "x-oauth-basic")
    }
    this.fetchOpts = { callbacks }
  }

  async init(log) {
    // remove directory and clone new to ensure consistency
    fse.removeSync(this.path)

    // eslint-disable-next-line no-constant-condition
    while (true) {
      try {
        this.repo = await Git.Clone.clone(this.uri, this.path, { fetchOpts: this.fetchOpts })
        return this.repo
      } catch (error) {
        log.info(`Query failed. Retrying in ${QUERY_RETRY_DELAY}ms...`, { error: error.message })
        await delay(QUERY_RETRY_DELAY)
      }
    }
  }

  async getData(version, path, listFiles) {
    try {
      await this.lock.lock()

      if (this.needsFetch) {
        await this.repo.fetch("origin", {
          prune: Git.Fetch.PRUNE.GIT_FETCH_PRUNE,
          callbacks: this.fetchOpts.callbacks,
        })

        this.needsFetch = false
        setTimeout(() => {
          this.needsFetch = true
        }, NEEDS_FETCH_TIMEOUT)
      }

      const commit = await getCommitByVersion(this.repo, version)
      await this.cache.update(commit)

      this.lock.unlock()

      return {
        commitHash: this.cache.getCommitHash(),
        data: listFiles ? this.cache.getFiles(path) : this.cache.getObject(path),
      }
    } catch (error) {
      this.lock.unlock()
      throw error
    }
  }

  async replaceDirectory(parentVersion, updateBranch, path, author, files) {
    const changeFunc = () => {
      const targetDir = confineToWorkdir(this.repo.workdir(), path)
      const wanted = new Map()
      const requested = new Map()
      for (const file of Object.keys(files)) {
        const key = nodePath.normalize(`${file}.json`.replace(/^[\\/]+/, ""))
        // reject escaping the target and dot entries, which the sync walk never touches
        if (key.split(nodePath.sep).some((segment) => segment.startsWith("."))) {
          throw new Error(`Invalid file path: '${file}'`)
        }
        // duplicates would silently drop data
        if (wanted.has(key)) {
          throw new Error(`Invalid file path: '${file}'`)
        }
        wanted.set(key, files[file])
        requested.set(key, file)
      }

      // a key must not also be a directory of another key
      for (const key of wanted.keys()) {
        const segments = key.split(nodePath.sep)
        for (let i = 1; i < segments.length; i++) {
          if (wanted.has(segments.slice(0, i).join(nodePath.sep))) {
            throw new Error(`Invalid file path: '${requested.get(key)}'`)
          }
        }
      }

      // only touch files that differ, so unchanged files keep their bytes
      syncDirectory(targetDir, "", wanted)

      for (const [key, content] of wanted) {
        fse.outputJsonSync(nodePath.join(targetDir, key), content, { spaces: 2 })
      }
    }

    return this.change(parentVersion, updateBranch, path, author, changeFunc, {
      rejectBranch: true,
    })
  }

  async replaceFile(parentVersion, updateBranch, path, author, content) {
    return this.change(parentVersion, updateBranch, path, author, () =>
      fse.outputJsonSync(resolveFileTarget(this.repo.workdir(), path), content, { spaces: 2 })
    )
  }

  async deleteFile(parentVersion, updateBranch, path, author, file) {
    return this.change(parentVersion, updateBranch, path, author, () =>
      // glob off: rimraf would expand the confined name past every check
      rimraf.sync(resolveDeleteTarget(this.repo.workdir(), path, file, ".json"), { glob: false })
    )
  }

  async deleteDirectory(parentVersion, updateBranch, path, author, directory) {
    return this.change(parentVersion, updateBranch, path, author, () =>
      rimraf.sync(resolveDeleteTarget(this.repo.workdir(), path, directory, ""), { glob: false })
    )
  }

  async change(parentVersion, updateBranch, path, author, changeFunc, { rejectBranch } = {}) {
    try {
      await this.lock.lock()

      await this.repo.fetch("origin", {
        prune: Git.Fetch.PRUNE.GIT_FETCH_PRUNE,
        callbacks: this.fetchOpts.callbacks,
      })

      const { commit: parentCommit, isBranch } = await resolveVersion(this.repo, parentVersion)
      if (rejectBranch && isBranch) {
        const error = new Error(WHOLE_TREE_BRANCH_ERROR)
        error.httpCode = 409
        throw error
      }
      const branchCommit = await getCommitForUpdateBranch(this.repo, updateBranch || parentVersion)

      await checkoutCommit(this.repo, parentCommit)
      await changeFunc()

      const opts = new Git.DiffOptions()
      opts.flags |= Git.Diff.OPTION.INCLUDE_UNTRACKED
      const diff = await Git.Diff.treeToWorkdir(this.repo, await parentCommit.getTree(), opts)

      let commitHash
      if (diff.numDeltas() > 0) {
        const newTreeOid = await writeIndexTree(this.repo)

        commitHash = await commitAndMerge(
          this.repo,
          parentCommit,
          branchCommit,
          newTreeOid,
          author,
          `Update '${path}'`
        )
      } else {
        commitHash = parentCommit.sha()
      }

      await pushHeadToOrigin(this.repo, updateBranch || parentVersion, this.fetchOpts)

      this.lock.unlock()

      return commitHash
    } catch (error) {
      this.lock.unlock()
      throw error
    }
  }
}

// Returns the file a single-file write of path goes to, the one a read returns:
// X/index.json, else X.json, else a new file. Applies to every path, also one named index, so a
// node called index is not shadowed by a flat index.json. Throws 400 for the root path and 409 if both exist.
// Throws 400 like confineToWorkdir for a path it rejects and for a symlinked target file.
function resolveFileTarget(workdir, path) {
  if (nodePath.relative(workdir, nodePath.join(workdir, path)) === "") {
    const error = new Error(
      "Cannot write a single file to the root path; use 'files' to replace the whole tree"
    )
    error.httpCode = 400
    throw error
  }

  confineToWorkdir(workdir, path)

  const target = selectFileTarget(workdir, path)
  // a trailing separator would make the target a dot file like x/.json
  if (!isConfinedRelativePath(nodePath.relative(workdir, target))) {
    throw invalidPathError(path)
  }
  // refuse writing through a symlinked file, also a dangling one existsSync does not see
  const targetStat = lstatOrNull(target)
  if (targetStat && targetStat.isSymbolicLink()) {
    throw invalidPathError(path)
  }

  return target
}

// Returns the file or directory a delete of name in path removes, name plus suffix.
// Throws 400 like confineToWorkdir for a target it rejects, for the root and for a symlinked target.
function resolveDeleteTarget(workdir, path, name, suffix) {
  // a template literal keeps coercing a non-string name as before
  const requested = path === "" || path === "." ? `${name}` : `${path}/${name}`
  if (
    requested.includes("\0") ||
    nodePath.relative(workdir, nodePath.join(workdir, requested)) === ""
  ) {
    throw invalidPathError(requested)
  }

  confineToWorkdir(workdir, requested)

  // join keeps an absolute name below workdir like the checks above, resolve alone would make it
  // a new root; resolve then strips trailing separators, which would make lstat and rimraf follow
  // a symlink
  const target = nodePath.resolve(nodePath.join(workdir, `${requested}${suffix}`))
  // a trailing separator would make the target a dot file like x/.json
  if (!isConfinedRelativePath(nodePath.relative(workdir, target))) {
    throw invalidPathError(requested)
  }
  // refuse deleting a symlink, also a dangling one
  const targetStat = lstatOrNull(target)
  if (targetStat && targetStat.isSymbolicLink()) {
    throw invalidPathError(requested)
  }
  // never delete the working tree itself
  if (targetStat && fse.realpathSync(target) === fse.realpathSync(workdir)) {
    throw invalidPathError(requested)
  }

  return target
}

function selectFileTarget(workdir, path) {
  const flat = nodePath.join(workdir, `${path}.json`)
  const index = nodePath.join(workdir, path, "index.json")
  const hasFlat = fse.existsSync(flat)
  const hasIndex = fse.existsSync(index)

  if (hasFlat && hasIndex) {
    const error = new Error(
      `Cannot write '${path}': both '${path}.json' and '${path}/index.json' exist`
    )
    error.httpCode = 409
    throw error
  }
  if (hasIndex) {
    return index
  }
  if (hasFlat) {
    return flat
  }
  return fse.existsSync(nodePath.join(workdir, path)) ? index : flat
}

// Returns the target directory of path in workdir or throws if it may resolve outside of workdir
// or into a dot entry.
function confineToWorkdir(workdir, path) {
  const targetDir = nodePath.join(workdir, path)
  const relative = nodePath.relative(workdir, targetDir)
  if (!isConfinedRelativePath(relative)) {
    throw invalidPathError(path)
  }

  // refuse a symlinked target outright, even one pointing inside, as the walk would follow it
  const targetStat = relative !== "" && lstatOrNull(targetDir)
  if (targetStat && targetStat.isSymbolicLink()) {
    throw invalidPathError(path)
  }

  // symlinked ancestors must resolve inside workdir and not into a dot entry,
  // a missing target is created by the writes
  let existing = targetDir
  while (!lstatOrNull(existing)) {
    existing = nodePath.dirname(existing)
  }

  const realWorkdir = fse.realpathSync(workdir)
  let realExisting
  try {
    realExisting = fse.realpathSync(existing)
  } catch (error) {
    throw invalidPathError(path)
  }
  if (!isConfinedRelativePath(nodePath.relative(realWorkdir, realExisting))) {
    throw invalidPathError(path)
  }

  return targetDir
}

function invalidPathError(path) {
  const error = new Error(`Invalid path: '${path}'`)
  error.httpCode = 400
  return error
}

// rejects escaping the workdir and dot entries like .git, which the sync walk must never empty
function isConfinedRelativePath(relative) {
  return (
    !nodePath.isAbsolute(relative) &&
    !relative.split(nodePath.sep).some((segment) => segment.startsWith("."))
  )
}

function lstatOrNull(path) {
  try {
    return fse.lstatSync(path)
  } catch (error) {
    return null
  }
}

// Walks dir (relative to targetDir), deletes files that are not wanted and rewrites changed ones.
// Only regular files are kept; symlinks and directories named like a wanted key are removed
// so the key is written as a new regular file.
// Handled keys are removed from wanted, the remaining ones are new files.
function syncDirectory(targetDir, dir, wanted) {
  const absDir = nodePath.join(targetDir, dir)
  if (!fse.existsSync(absDir)) {
    return
  }

  for (const entry of fse.readdirSync(absDir, { withFileTypes: true })) {
    if (entry.name.startsWith(".")) {
      continue
    }

    const key = nodePath.join(dir, entry.name)
    const absPath = nodePath.join(targetDir, key)

    if (entry.isDirectory() && !wanted.has(key)) {
      syncDirectory(targetDir, key, wanted)
      // prune emptied subdirectories, but never the target itself
      if (fse.readdirSync(absPath).length === 0) {
        fse.removeSync(absPath)
      }
    } else if (entry.isFile() && entry.name.endsWith(".json") && wanted.has(key)) {
      if (!hasSameContent(absPath, wanted.get(key))) {
        fse.outputJsonSync(absPath, wanted.get(key), { spaces: 2 })
      }
      wanted.delete(key)
    } else {
      fse.removeSync(absPath)
    }
  }
}

function hasSameContent(filePath, content) {
  try {
    return isDeepStrictEqual(JSON5.parse(fse.readFileSync(filePath, "utf-8")), content)
  } catch (error) {
    return false
  }
}

function delay(time) {
  return new Promise((resolve) => setTimeout(resolve, time))
}

async function getCommitForUpdateBranch(repo, reference) {
  return repo.getReferenceCommit(`refs/remotes/origin/${reference}`).catch((cause) => {
    const error = new Error("Invalid or missing update branch")
    if (cause.errno === Git.Error.CODE.ENOTFOUND || cause.errno === Git.Error.CODE.EINVALIDSPEC) {
      error.httpCode = 400
    }
    throw error
  })
}

const FULL_HASH = /^[0-9a-f]{40}$/i

// Resolves version to a commit, a branch name wins over a commit hash.
// nodegit's getCommit only accepts full hashes, so any other version is not found.
async function resolveVersion(repo, version) {
  try {
    const commit = await repo.getReferenceCommit(`refs/remotes/origin/${version}`)
    return { commit, isBranch: true }
  } catch (error) {
    const notFound = new Error(`Branch or commit not found: '${version}'`)
    if (!FULL_HASH.test(version)) {
      notFound.httpCode = 404
      throw notFound
    }
    try {
      return { commit: await repo.getCommit(version), isBranch: false }
    } catch (commitError) {
      if (commitError.errno === Git.Error.CODE.ENOTFOUND) {
        notFound.httpCode = 404
      }
      throw notFound
    }
  }
}

async function getCommitByVersion(repo, version) {
  return (await resolveVersion(repo, version)).commit
}

async function checkoutCommit(repo, commit) {
  repo.setHeadDetached(commit)
  await Git.Checkout.tree(repo, commit, {
    checkoutStrategy:
      Git.Checkout.STRATEGY.FORCE |
      Git.Checkout.STRATEGY.REMOVE_UNTRACKED |
      Git.Checkout.STRATEGY.REMOVE_IGNORED,
  })
}

async function writeIndexTree(repo) {
  const index = await repo.refreshIndex()
  await index.addAll()
  await index.write()
  return index.writeTree()
}

async function commitAndMerge(repo, parentCommit, branchCommit, treeOid, author, message) {
  const commitSignature = createSignature(author)
  const commitOid = await repo.createCommit(
    "HEAD",
    commitSignature,
    commitSignature,
    message,
    treeOid,
    [parentCommit]
  )

  const commit = await repo.getCommit(commitOid)

  if (await isAncestor(repo, branchCommit, commit)) {
    return commit.sha()
  } else {
    const index = await Git.Merge.commits(repo, branchCommit, commit)
    const { unresolvedPaths, gitConflictPaths } = await mergeJsonFiles(
      repo,
      branchCommit,
      commit,
      index
    )
    if (unresolvedPaths.length > 0) {
      const conflictReport = await createConflictReport(
        repo,
        index,
        unresolvedPaths,
        gitConflictPaths
      )
      const error = new Error(`Merge conflict\n\n${conflictReport}`)
      error.httpCode = 409
      throw error
    } else {
      const mergeSignature = createSignature(author)
      const mergeTreeOid = await index.writeTreeTo(repo)
      const mergeCommitOid = await repo.createCommit(
        "HEAD",
        mergeSignature,
        mergeSignature,
        "Merge",
        mergeTreeOid,
        [commit, branchCommit]
      )

      const mergeCommit = await repo.getCommit(mergeCommitOid)
      return mergeCommit.sha()
    }
  }
}

function createSignature(author) {
  return Git.Signature.now(author, process.env.SIGNATURE_MAIL || "mail@example.com")
}

async function pushHeadToOrigin(repo, branch, fetchOpts) {
  const remote = await repo.getRemote("origin")
  await remote.push(`HEAD:refs/heads/${branch}`, fetchOpts)

  // remote.push() does not reject nor return an error code which is a bug
  // therefore we check the new commits manually
  const headCommit = await repo.getReferenceCommit("HEAD")
  const remoteCommit = await repo.getReferenceCommit(`refs/remotes/origin/${branch}`)

  if (headCommit.sha() !== remoteCommit.sha()) {
    throw new Error("Push to remote failed")
  }
}

async function isAncestor(repo, ancestorCommit, commit) {
  const baseCommitOid = await Git.Merge.base(repo, commit.id(), ancestorCommit.id())
  return ancestorCommit.id().equal(baseCommitOid)
}

// Merges every JSON file both sides changed per key in the in-memory merge index and stages the
// results, replacing git's line merge even where it was clean, since that can duplicate keys or
// mix array elements. Returns the paths that stay conflicted (unresolvedPaths) and the ones still conflicted in git (gitConflictPaths): git conflicts that are not JSON, miss
// a side or are not strict JSON on every side, and JSON files with conflicting keys.
async function mergeJsonFiles(repo, oursCommit, theirsCommit, index) {
  const baseCommit = await repo.getCommit(
    await Git.Merge.base(repo, oursCommit.id(), theirsCommit.id())
  )
  const [baseTree, oursTree, theirsTree] = await Promise.all(
    [baseCommit, oursCommit, theirsCommit].map((commit) => commit.getTree())
  )
  const oursPaths = await getChangedPaths(repo, baseTree, oursTree)
  const theirsPaths = await getChangedPaths(repo, baseTree, theirsTree)
  const jsonPaths = [...oursPaths].filter((path) => path.endsWith(".json") && theirsPaths.has(path))

  // conflicted paths stay in the index; collected once instead of scanning the index per file
  const gitConflictPaths = getConflictPaths(index)
  const unresolvedPaths = []
  for (const path of jsonPaths) {
    const [base, ours, theirs] = await Promise.all(
      [baseTree, oursTree, theirsTree].map((tree) => getBlobEntry(tree, path))
    )
    if (!base || !ours || !theirs) {
      continue
    }

    let result
    try {
      const [baseJson, oursJson, theirsJson] = await Promise.all(
        [base, ours, theirs].map((entry, i) => readJsonBlob(repo, entry, i === 0))
      )
      result = mergeJson(baseJson, oursJson, theirsJson)
    } catch (error) {
      if (error instanceof SyntaxError) {
        continue
      }
      throw error
    }
    if (!result.ok) {
      unresolvedPaths.push(path)
      continue
    }

    // same output as fse.outputJson with 2 spaces
    const content = Buffer.from(`${JSON.stringify(result.value, null, 2)}\n`)
    const blobOid = await Git.Blob.createFromBuffer(repo, content, content.length)

    if (gitConflictPaths.has(path)) {
      index.conflictRemove(path)
      gitConflictPaths.delete(path)
    }
    const entry = new Git.IndexEntry()
    entry.path = path
    entry.mode = ours.filemode()
    entry.id = blobOid
    entry.flags = 0
    entry.flagsExtended = 0
    await index.add(entry)
  }

  return {
    unresolvedPaths: [
      ...gitConflictPaths,
      ...unresolvedPaths.filter((path) => !gitConflictPaths.has(path)),
    ],
    gitConflictPaths,
  }
}

async function getChangedPaths(repo, oldTree, newTree) {
  const diff = await Git.Diff.treeToTree(repo, oldTree, newTree)
  const paths = new Set()
  for (let i = 0; i < diff.numDeltas(); i++) {
    const delta = diff.getDelta(i)
    paths.add(delta.oldFile().path())
    paths.add(delta.newFile().path())
  }
  return paths
}

// Returns the blob entry at path in tree, or null if there is none.
async function getBlobEntry(tree, path) {
  const entry = await tree.getEntry(path).catch(() => null)
  return entry && entry.isBlob() ? entry : null
}

// The base is only read, never written back, so it may be JSON5; ours and theirs must be strict
// JSON so that no comments are lost by rewriting the merged file.
async function readJsonBlob(repo, entry, lenient) {
  const blob = await Git.Blob.lookup(repo, entry.id())
  const content = blob.content().toString("utf-8")
  return lenient ? JSON5.parse(content) : JSON.parse(content)
}

function getConflictPaths(index) {
  return new Set(
    index
      .entries()
      .filter((entry) => Git.Index.entryIsConflict(entry))
      .map((entry) => entry.path)
  )
}

// Lists the conflicts of paths, checking out only the git-conflicted ones so resolved files are not
// rewritten. Paths that git merged cleanly but the JSON merge rejected have no markers to list.
async function createConflictReport(repo, index, paths, gitConflictPaths) {
  const conflictPaths = paths.filter((path) => gitConflictPaths.has(path))
  if (conflictPaths.length > 0) {
    await Git.Checkout.index(repo, index, {
      paths: conflictPaths,
      checkoutStrategy: Git.Checkout.STRATEGY.SAFE | Git.Checkout.STRATEGY.DISABLE_PATHSPEC_MATCH,
    })
  }

  return paths
    .map((path) => {
      if (!conflictPaths.includes(path)) {
        return `${path}\n\n${JSON_CONFLICT_REASON}`
      }
      const content = fse.readFileSync(`${repo.workdir()}${path}`, "utf-8")
      const conflicts = [...content.matchAll(CONFLICT_REGEXP)].map(([conflict]) => conflict)
      return `${path}\n\n${conflicts.join("\n\n")}`
    })
    .join("\n\n")
}
