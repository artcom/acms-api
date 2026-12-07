const { execFileSync } = require("child_process")
const fse = require("fs-extra")
const nodePath = require("path")
const Repo = require("../src/repo")

const { copyAll, createGitFunctions, createTempDir } = require("./helpers")

describe("Delete Data", () => {
  let repo
  let originRepoDir
  let originRepoDirCopy

  const originRev = () =>
    execFileSync("git", ["rev-parse", "master"], { cwd: originRepoDirCopy }).toString().trim()
  const gitLsTree = (hash) =>
    execFileSync("git", ["ls-tree", "-r", "--name-only", hash], { cwd: originRepoDirCopy })
      .toString()
      .trim()
      .split("\n")

  beforeAll(async () => {
    originRepoDir = createTempDir() // bare origin repo
    const helperRepoDir = createTempDir() // used to push test data into the bare origin repo

    // create helper functions
    const { git, commit } = createGitFunctions(helperRepoDir)

    git("init", "--bare", originRepoDir)
    git("clone", originRepoDir, helperRepoDir)

    commit("rootFile.json", { foo: "bar" })
    commit("dir/nestedFile1.json", { foo: "bar" })
    commit("dir/sub/x.json", { foo: "bar" })
    commit("a/b/c.json", { foo: "bar" })
    commit("a/keep.json", { foo: "bar" })
    commit("{a,b}/f.json", { foo: "bar" })
    commit("x[1].json", { foo: "bar" })
    git("push", "origin", "master")
  })

  beforeEach(async () => {
    originRepoDirCopy = createTempDir()
    await copyAll(originRepoDir, originRepoDirCopy)

    repo = new Repo(originRepoDirCopy, createTempDir())
    await repo.init()
  })

  test("delete file", async () => {
    const newCommitHash = await repo.deleteFile("master", "master", "", "test", "rootFile")
    const commitHashResult = await repo.getData(newCommitHash, "", true)
    const masterResult = await repo.getData("master", "", true)

    expect(commitHashResult.data.rootFile).toBeUndefined()
    expect(commitHashResult.commitHash).toEqual(newCommitHash)
    expect(masterResult.data.rootFile).toBeUndefined()
    expect(masterResult.commitHash).toEqual(newCommitHash)
  })

  test("delete directory", async () => {
    const newCommitHash = await repo.deleteDirectory("master", "master", "", "test", "dir")
    const commitHashResult = await repo.getData(newCommitHash, "", true)
    const masterResult = await repo.getData("master", "", true)

    expect(commitHashResult.data.dir).toBeUndefined()
    expect(commitHashResult.commitHash).toEqual(newCommitHash)
    expect(masterResult.data.dir).toBeUndefined()
    expect(masterResult.commitHash).toEqual(newCommitHash)
  })

  test("delete file in a directory", async () => {
    const newCommitHash = await repo.deleteFile("master", "master", "dir", "test", "nestedFile1")

    expect(originRev()).toBe(newCommitHash)
    expect(gitLsTree(newCommitHash)).not.toContain("dir/nestedFile1.json")
    expect(gitLsTree(newCommitHash)).toContain("dir/sub/x.json")
  })

  test("delete file in a subdirectory of the path", async () => {
    const newCommitHash = await repo.deleteFile("master", "master", "dir", "test", "sub/x")

    expect(originRev()).toBe(newCommitHash)
    expect(gitLsTree(newCommitHash)).not.toContain("dir/sub/x.json")
    expect(gitLsTree(newCommitHash)).toContain("dir/nestedFile1.json")
  })

  test("delete nested directory", async () => {
    const newCommitHash = await repo.deleteDirectory("master", "master", "", "test", "a/b")

    expect(originRev()).toBe(newCommitHash)
    expect(gitLsTree(newCommitHash)).not.toContain("a/b/c.json")
    expect(gitLsTree(newCommitHash)).toContain("a/keep.json")
  })

  test.each(["a/", "a//", "a/./"])(
    "delete directory with trailing separator '%s' deletes the real directory",
    async (directory) => {
      const newCommitHash = await repo.deleteDirectory("master", "master", "", "test", directory)

      expect(originRev()).toBe(newCommitHash)
      expect(gitLsTree(newCommitHash)).not.toContain("a/b/c.json")
      expect(gitLsTree(newCommitHash)).not.toContain("a/keep.json")
      expect(gitLsTree(newCommitHash)).toContain("rootFile.json")
    }
  )

  test.each([
    ["file", "", "/rootFile", "rootFile.json"],
    ["file", "/dir", "nestedFile1", "dir/nestedFile1.json"],
    ["file", "", "//dir/sub/x", "dir/sub/x.json"],
    ["directory", "", "/a/b", "a/b/c.json"],
  ])(
    "delete %s with a leading separator deletes inside the tree: path '%s', name '%s'",
    async (method, path, name, removed) => {
      const newCommitHash =
        method === "file"
          ? await repo.deleteFile("master", "master", path, "test", name)
          : await repo.deleteDirectory("master", "master", path, "test", name)

      expect(originRev()).toBe(newCommitHash)
      expect(gitLsTree(newCommitHash)).not.toContain(removed)
      expect(gitLsTree(newCommitHash)).toContain("a/keep.json")
    }
  )

  test("delete directory whose name contains glob characters literally", async () => {
    const newCommitHash = await repo.deleteDirectory("master", "master", "", "test", "{a,b}")

    expect(originRev()).toBe(newCommitHash)
    expect(gitLsTree(newCommitHash)).not.toContain("{a,b}/f.json")
    expect(gitLsTree(newCommitHash)).toContain("a/keep.json")
  })

  test("delete file whose name contains glob characters literally", async () => {
    const newCommitHash = await repo.deleteFile("master", "master", "", "test", "x[1]")

    expect(originRev()).toBe(newCommitHash)
    expect(gitLsTree(newCommitHash)).not.toContain("x[1].json")
    expect(gitLsTree(newCommitHash)).toContain("rootFile.json")
  })

  test("delete file through a dot segment that stays inside the tree", async () => {
    const newCommitHash = await repo.deleteFile("master", "master", "dir", "test", "../rootFile")

    expect(originRev()).toBe(newCommitHash)
    expect(gitLsTree(newCommitHash)).not.toContain("rootFile.json")
  })

  test.each([
    ["file", (r) => r.deleteFile("master", "master", "dir", "test", "missing")],
    ["directory", (r) => r.deleteDirectory("master", "master", "dir", "test", "missing")],
  ])("delete nonexistent %s returns the parent hash and creates no commit", async (_, call) => {
    const masterBefore = originRev()

    expect(await call(repo)).toBe(masterBefore)
    expect(originRev()).toBe(masterBefore)
  })
})

describe("Delete Data with confined paths", () => {
  let repo
  let originRepoDir
  let originRepoDirCopy
  let outsideDir
  let outsideTargetDir
  let siblingDir
  let sibling

  const localRev = () =>
    execFileSync("git", ["rev-parse", "HEAD"], { cwd: repo.path }).toString().trim()
  const originRev = () =>
    execFileSync("git", ["rev-parse", "master"], { cwd: originRepoDirCopy }).toString().trim()
  const gitLsTree = (hash) =>
    execFileSync("git", ["ls-tree", "-r", "--name-only", hash], { cwd: originRepoDirCopy })
      .toString()
      .trim()
      .split("\n")
  const deleteFile = (path, file) => repo.deleteFile("master", "master", path, "test", file)
  const deleteDirectory = (path, directory) =>
    repo.deleteDirectory("master", "master", path, "test", directory)

  beforeAll(async () => {
    originRepoDir = createTempDir()
    outsideDir = createTempDir()
    outsideTargetDir = createTempDir()
    const helperRepoDir = createTempDir()
    const { git, commitRaw } = createGitFunctions(helperRepoDir)

    git("init", "--bare", originRepoDir)
    git("clone", originRepoDir, helperRepoDir)

    fse.writeFileSync(`${outsideDir}/secret.json`, '{ "outside": true }')
    fse.outputFileSync(`${outsideTargetDir}/sub/secret.json`, '{ "outside": true }')
    fse.writeFileSync(`${outsideTargetDir}/notes.txt`, "outside notes")
    commitRaw("rootFile.json", '{ "r": 1 }')
    commitRaw("dir/other.json", '{ "o": 1 }')
    commitRaw("dir/second.json", '{ "s": 1 }')
    commitRaw(".hidden.json", '{ "h": 1 }')
    commitRaw(".hidden/x.json", '{ "h": 1 }')
    commitRaw("dir/.hidden.json", '{ "h": 1 }')
    commitRaw("dir/.hidden/x.json", '{ "h": 1 }')
    fse.symlinkSync(`${outsideDir}/secret.json`, `${helperRepoDir}/dir/linked.json`)
    fse.symlinkSync(`${outsideDir}/missing.json`, `${helperRepoDir}/dir/dangling.json`)
    fse.symlinkSync("other.json", `${helperRepoDir}/dir/insideFileLink.json`)
    fse.symlinkSync(outsideTargetDir, `${helperRepoDir}/linkedDir`)
    fse.symlinkSync(".git", `${helperRepoDir}/dotLink`)
    fse.symlinkSync("dir", `${helperRepoDir}/insideLink`)
    fse.symlinkSync("..", `${helperRepoDir}/dir/up`)
    fse.symlinkSync(`${outsideDir}/missingDir`, `${helperRepoDir}/dangling`)
    git(
      "add",
      "dir/linked.json",
      "dir/dangling.json",
      "dir/insideFileLink.json",
      "dir/up",
      "dangling",
      "linkedDir",
      "dotLink",
      "insideLink"
    )
    git("commit", "--message", "Add symlinks")
    git("push", "origin", "master")
  })

  beforeEach(async () => {
    originRepoDirCopy = createTempDir()
    await copyAll(originRepoDir, originRepoDirCopy)

    repo = new Repo(originRepoDirCopy, createTempDir())
    await repo.init()

    fse.writeFileSync(`${outsideDir}/secret.json`, '{ "outside": true }')
    fse.outputFileSync(`${outsideTargetDir}/sub/secret.json`, '{ "outside": true }')
    fse.writeFileSync(`${outsideTargetDir}/notes.txt`, "outside notes")

    // a sibling of the working directory, as both are created in the same temp directory
    siblingDir = createTempDir()
    sibling = nodePath.basename(siblingDir)
    fse.writeFileSync(`${siblingDir}/x.json`, '{ "sibling": true }')
  })

  const expectOutsideUntouched = () => {
    expect(fse.readFileSync(`${siblingDir}/x.json`, "utf-8")).toBe('{ "sibling": true }')
    expect(fse.readFileSync(`${outsideDir}/secret.json`, "utf-8")).toBe('{ "outside": true }')
    expect(fse.readFileSync(`${outsideTargetDir}/sub/secret.json`, "utf-8")).toBe(
      '{ "outside": true }'
    )
    expect(fse.readFileSync(`${outsideTargetDir}/notes.txt`, "utf-8")).toBe("outside notes")
  }

  // checks the files before the next delete, whose checkout would restore removed ones
  const expectDeleteRejected = async (call, requested, expectUntouched = () => {}) => {
    const masterBefore = originRev()
    const localBefore = localRev()
    const refsBefore = fse.readdirSync(`${repo.path}/.git/refs`)

    const error = await call().catch((e) => e)

    expect(error).toBeInstanceOf(Error)
    expect(error.httpCode).toBe(400)
    expect(error.message).toBe(`Invalid path: '${requested}'`)
    expect(originRev()).toBe(masterBefore)
    expect(localRev()).toBe(localBefore)
    expect(refsBefore.length).toBeGreaterThan(0)
    expect(fse.readdirSync(`${repo.path}/.git/refs`)).toEqual(refsBefore)
    expectOutsideUntouched()
    expectUntouched()

    // the lock was released, so later deletes still work
    const next = await deleteFile("dir", "second")
    expect(next).not.toBe(masterBefore)
    expect(gitLsTree(next)).not.toContain("dir/second.json")
  }

  test("delete file through a symlinked directory resolving inside", async () => {
    const hash = await deleteFile("insideLink", "other")

    expect(originRev()).toBe(hash)
    expect(gitLsTree(hash)).not.toContain("dir/other.json")
    expect(gitLsTree(hash)).toContain("insideLink")
  })

  const del = (method, path, name) =>
    method === "file" ? deleteFile(path, name) : deleteDirectory(path, name)
  const withSibling = (text) => text.replace("<sibling>", sibling)

  test.each([
    ["file", "dir", "../../<sibling>/x", "dir/../../<sibling>/x"],
    ["file", "../<sibling>", "x", "../<sibling>/x"],
    ["directory", "dir", "../../<sibling>", "dir/../../<sibling>"],
    ["directory", "", "../<sibling>", "../<sibling>"],
  ])("reject %s escaping the tree: path '%s', name '%s'", async (method, path, name, requested) => {
    await expectDeleteRejected(
      () => del(method, withSibling(path), withSibling(name)),
      withSibling(requested),
      () => expect(fse.existsSync(`${repo.path}/dir/other.json`)).toBe(true)
    )
  })

  test.each([
    ["directory", "", ".git", ".git"],
    ["directory", "", ".git/refs", ".git/refs"],
    ["directory", ".git", "refs", ".git/refs"],
    ["directory", "", ".hidden", ".hidden"],
    ["directory", "dir", ".hidden", "dir/.hidden"],
    ["file", "", ".hidden", ".hidden"],
    ["file", "dir", ".hidden", "dir/.hidden"],
    ["file", ".hidden", "x", ".hidden/x"],
    ["file", "dir", "x/", "dir/x/"],
  ])("reject %s dot entry: path '%s', name '%s'", async (method, path, name, requested) => {
    await expectDeleteRejected(
      () => del(method, path, name),
      requested,
      () => {
        expect(fse.existsSync(`${repo.path}/.hidden.json`)).toBe(true)
        expect(fse.existsSync(`${repo.path}/.hidden/x.json`)).toBe(true)
        expect(fse.existsSync(`${repo.path}/dir/.hidden.json`)).toBe(true)
        expect(fse.existsSync(`${repo.path}/dir/.hidden/x.json`)).toBe(true)
      }
    )
  })

  test.each([
    ["file", "linkedDir/sub", "secret", "linkedDir/sub/secret"],
    ["file", "linkedDir", "notes", "linkedDir/notes"],
    ["directory", "linkedDir", "sub", "linkedDir/sub"],
    ["directory", "", "dotLink/refs", "dotLink/refs"],
    ["file", "dotLink", "config", "dotLink/config"],
  ])(
    "reject %s through a symlinked directory leaving the tree: path '%s', name '%s'",
    async (method, path, name, requested) => {
      await expectDeleteRejected(
        () => del(method, path, name),
        requested,
        () => expect(fse.existsSync(`${repo.path}/.git/config`)).toBe(true)
      )
    }
  )

  test.each([
    ["file", "", "linkedDir/sub/secret"],
    ["directory", "", "linkedDir/sub"],
    ["directory", "", "dotLink/refs"],
  ])(
    "%s with an absolute name stays below the tree and is a no-op: path '%s', name '<workdir>/%s'",
    async (method, path, name) => {
      const masterBefore = originRev()
      const refsBefore = fse.readdirSync(`${repo.path}/.git/refs`)

      // an absolute name through a symlinked directory that the tree would resolve
      expect(await del(method, path, `${repo.path}/${name}`)).toBe(masterBefore)

      expect(originRev()).toBe(masterBefore)
      expect(localRev()).toBe(masterBefore)
      expect(refsBefore.length).toBeGreaterThan(0)
      expect(fse.readdirSync(`${repo.path}/.git/refs`)).toEqual(refsBefore)
      expect(fse.existsSync(`${repo.path}/.git/config`)).toBe(true)
      expectOutsideUntouched()
      expect(fse.lstatSync(`${repo.path}/linkedDir`).isSymbolicLink()).toBe(true)
      expect(fse.lstatSync(`${repo.path}/dotLink`).isSymbolicLink()).toBe(true)
    }
  )

  test.each([
    ["directory", "", "linkedDir", "linkedDir", "linkedDir"],
    ["directory", "", "insideLink", "insideLink", "insideLink"],
    ["file", "dir", "linked", "dir/linked", "dir/linked.json"],
    ["file", "dir", "dangling", "dir/dangling", "dir/dangling.json"],
    ["file", "dir", "insideFileLink", "dir/insideFileLink", "dir/insideFileLink.json"],
  ])(
    "reject %s that is itself a symlink: path '%s', name '%s'",
    async (method, path, name, requested, link) => {
      await expectDeleteRejected(
        () => del(method, path, name),
        requested,
        () => {
          expect(fse.lstatSync(`${repo.path}/${link}`).isSymbolicLink()).toBe(true)
          expect(fse.existsSync(`${repo.path}/dir/other.json`)).toBe(true)
        }
      )
    }
  )

  test.each([
    ["", ".", "."],
    ["", "dir/..", "dir/.."],
    ["dir", "..", "dir/.."],
    [".", ".", "."],
  ])(
    "reject directory resolving to the root: path '%s', directory '%s'",
    async (path, directory, requested) => {
      await expectDeleteRejected(
        () => deleteDirectory(path, directory),
        requested,
        () => {
          expect(fse.existsSync(`${repo.path}/rootFile.json`)).toBe(true)
          expect(fse.existsSync(`${repo.path}/dir/other.json`)).toBe(true)
        }
      )
    }
  )

  test.each([
    ["", "insideLink/", "insideLink/", "insideLink"],
    ["", "insideLink//", "insideLink//", "insideLink"],
    ["", "dir/up/", "dir/up/", "dir/up"],
    [".", "dir/up/", "dir/up/", "dir/up"],
    ["dir", "up/", "dir/up/", "dir/up"],
    ["", "dangling/", "dangling/", "dangling"],
  ])(
    "reject directory through a symlink with trailing separator: path '%s', directory '%s'",
    async (path, directory, requested, link) => {
      await expectDeleteRejected(
        () => deleteDirectory(path, directory),
        requested,
        () => {
          expect(fse.lstatSync(`${repo.path}/${link}`).isSymbolicLink()).toBe(true)
          expect(fse.existsSync(`${repo.path}/rootFile.json`)).toBe(true)
          expect(fse.existsSync(`${repo.path}/dir/other.json`)).toBe(true)
          expect(fse.existsSync(`${outsideDir}/missingDir`)).toBe(false)
        }
      )
    }
  )

  test.each([
    ["file", "dir", "a\0b", "dir/a\0b"],
    ["directory", "", "a\0b", "a\0b"],
    ["directory", "dir", "\0", "dir/\0"],
  ])("reject %s with a NUL byte: path '%s'", async (method, path, name, requested) => {
    await expectDeleteRejected(
      () => del(method, path, name),
      requested,
      () => expect(fse.existsSync(`${repo.path}/dir/other.json`)).toBe(true)
    )
  })

  test.each([
    ["directory", "", "{.git,zz}"],
    ["directory", "", "{..,zz}/<sibling>/x.json"],
    ["file", "", "{..,zz}/<sibling>/x"],
    ["directory", "", "linked{Dir,zz}/sub/secret.json"],
    ["directory", "", "*"],
    ["file", "dir", "*"],
    ["directory", "", "linkedDir*/"],
    ["directory", "", "[d]ir"],
  ])(
    "%s with glob characters is literal and a no-op: path '%s', name '%s'",
    async (method, path, name) => {
      const masterBefore = originRev()
      const refsBefore = fse.readdirSync(`${repo.path}/.git/refs`)

      expect(await del(method, path, withSibling(name))).toBe(masterBefore)

      expect(originRev()).toBe(masterBefore)
      expect(localRev()).toBe(masterBefore)
      expect(fse.readdirSync(`${repo.path}/.git/refs`)).toEqual(refsBefore)
      expect(fse.existsSync(`${repo.path}/.git/config`)).toBe(true)
      expectOutsideUntouched()
      expect(fse.existsSync(`${repo.path}/rootFile.json`)).toBe(true)
      expect(fse.existsSync(`${repo.path}/dir/other.json`)).toBe(true)
      expect(fse.existsSync(`${repo.path}/dir/second.json`)).toBe(true)
      expect(fse.lstatSync(`${repo.path}/linkedDir`).isSymbolicLink()).toBe(true)
      expect(fse.lstatSync(`${repo.path}/insideLink`).isSymbolicLink()).toBe(true)
    }
  )
})
