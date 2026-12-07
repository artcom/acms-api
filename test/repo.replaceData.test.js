const fse = require("fs-extra")
const nodePath = require("path")
const Repo = require("../src/repo")

const { copyAll, createGitFunctions, createTempDir } = require("./helpers")

describe("replace Data", () => {
  let repo
  let originRepoDir
  let masterCommitHash
  let branchCommitHash

  beforeAll(async () => {
    originRepoDir = createTempDir() // bare origin repo
    const helperRepoDir = createTempDir() // used to push test data into the bare origin repo

    // create helper functions
    const { git, commit } = createGitFunctions(helperRepoDir)

    git("init", "--bare", originRepoDir)
    git("clone", originRepoDir, helperRepoDir)

    commit("rootFile.json", { foo: "bar" })
    masterCommitHash = commit("dir/nestedFile1.json", { foo: "bar" })
    git("push", "origin", "master")

    git("branch", "branch")
    git("checkout", "branch")
    branchCommitHash = commit("dir/nestedFile2.json", { foo: "bar" })
    git("push", "origin", "branch")
  })

  beforeEach(async () => {
    const originRepoDirCopy = createTempDir()
    await copyAll(originRepoDir, originRepoDirCopy)

    repo = new Repo(originRepoDirCopy, createTempDir())
    await repo.init()
  })

  test("replace root file on master", async () => {
    const files = {
      rootFile: { foo: "baz" },
      "dir/nestedFile1": { foo: "bar" },
    }

    const newCommitHash = await repo.replaceDirectory(masterCommitHash, "master", "", "test", files)
    const commitHashResult = await repo.getData(newCommitHash, "", true)
    const masterResult = await repo.getData("master", "", true)

    expect(commitHashResult.data).toEqual(files)
    expect(commitHashResult.commitHash).toEqual(newCommitHash)
    expect(masterResult.data).toEqual(files)
    expect(masterResult.commitHash).toEqual(newCommitHash)
  })

  test("replace root file content on master", async () => {
    const content = { foo: "baz" }

    const newCommitHash = await repo.replaceFile("master", "master", "rootFile", "test", content)
    const commitHashResult = await repo.getData(newCommitHash, "rootFile", false)
    const masterResult = await repo.getData("master", "rootFile", false)

    expect(commitHashResult.data).toEqual(content)
    expect(commitHashResult.commitHash).toEqual(newCommitHash)
    expect(masterResult.data).toEqual(content)
    expect(masterResult.commitHash).toEqual(newCommitHash)
  })

  test("replace nested file on master", async () => {
    const files = {
      nestedFile1: { foo: "baz" },
    }

    const newCommitHash = await repo.replaceDirectory(
      masterCommitHash,
      "master",
      "dir",
      "test",
      files
    )
    const commitHashResult = await repo.getData(newCommitHash, "dir", true)
    const masterResult = await repo.getData("master", "dir", true)

    expect(commitHashResult.data).toEqual(files)
    expect(commitHashResult.commitHash).toEqual(newCommitHash)
    expect(masterResult.data).toEqual(files)
    expect(masterResult.commitHash).toEqual(newCommitHash)
  })

  test("replace files on branch", async () => {
    const files = {
      nestedFile1: { foo: "bar" },
      nestedFile2: { foo: "baz" },
    }

    const newCommitHash = await repo.replaceDirectory(
      branchCommitHash,
      "branch",
      "dir",
      "test",
      files
    )
    const commitHashResult = await repo.getData(newCommitHash, "dir", true)
    const masterResult = await repo.getData("branch", "dir", true)

    expect(commitHashResult.data).toEqual(files)
    expect(commitHashResult.commitHash).toEqual(newCommitHash)
    expect(masterResult.data).toEqual(files)
    expect(masterResult.commitHash).toEqual(newCommitHash)
  })

  test("merge parallel changes in different files", async () => {
    const files1 = {
      rootFile: { foo: "changed" },
      "dir/nestedFile1": { foo: "bar" },
    }
    await repo.replaceDirectory(masterCommitHash, "master", "", "test", files1)

    const files2 = {
      rootFile: { foo: "bar" },
      "dir/nestedFile1": { foo: "changed" },
    }
    const mergeCommitHash = await repo.replaceDirectory(
      masterCommitHash,
      "master",
      "",
      "test",
      files2
    )

    const { data } = await repo.getData(mergeCommitHash, "", true)
    expect(data).toEqual({
      rootFile: { foo: "changed" },
      "dir/nestedFile1": { foo: "changed" },
    })
  })

  test("return merge conflict error", async () => {
    const files1 = {
      rootFile: { foo: "change1" },
      "dir/nestedFile1": { foo: "bar" },
    }
    await repo.replaceDirectory(masterCommitHash, "master", "", "test", files1)

    const files2 = {
      rootFile: { foo: "change2" },
      "dir/nestedFile1": { foo: "bar" },
    }

    const error = await repo
      .replaceDirectory(masterCommitHash, "master", "", "test", files2)
      .catch((e) => e)
    expect(error.httpCode).toBe(409)
    expect(error.message).toBe(`Merge conflict

rootFile.json

{
<<<<<<< ours
  "foo": "change1"
=======
  "foo": "change2"
>>>>>>> theirs
}`)
  })

  test("reject files on branch parent with 409", async () => {
    const error = await repo
      .replaceDirectory("master", "master", "dir", "test", { nestedFile1: { foo: "baz" } })
      .catch((e) => e)

    expect(error.httpCode).toBe(409)
    expect(error.message).toMatch(/^Outdated client/)
  })

  test("return error for commit hash parent with undefined update branch", async () => {
    const files = {
      rootFile: { foo: "change1" },
      "dir/nestedFile1": { foo: "bar" },
    }

    const error = await repo
      .replaceDirectory(masterCommitHash, undefined, "", "test", files)
      .catch((e) => e)
    expect(error.message).toBe("Invalid or missing update branch")
  })
})

describe("replace Data with differently formatted files", () => {
  let repo
  let originRepoDir
  let rawCommitHash

  beforeAll(async () => {
    originRepoDir = createTempDir() // bare origin repo
    const helperRepoDir = createTempDir() // used to push test data into the bare origin repo

    const { git, commitRaw } = createGitFunctions(helperRepoDir)

    git("init", "--bare", originRepoDir)
    git("clone", originRepoDir, helperRepoDir)

    // 4 spaces indentation, no final newline
    commitRaw("fileA.json", '{\n    "foo": "bar"\n}')
    // JSON5 syntax
    rawCommitHash = commitRaw("fileB.json", "{ foo: 'bar', }\n")
    git("push", "origin", "master")
  })

  beforeEach(async () => {
    const originRepoDirCopy = createTempDir()
    await copyAll(originRepoDir, originRepoDirCopy)

    repo = new Repo(originRepoDirCopy, createTempDir())
    await repo.init()
  })

  test("return parent hash when only formatting differs", async () => {
    const files = {
      fileA: { foo: "bar" },
      fileB: { foo: "bar" },
    }

    const newCommitHash = await repo.replaceDirectory(rawCommitHash, "master", "", "test", files)

    expect(newCommitHash).toBe(rawCommitHash)
  })

  test("treat a leading separator in a key like the key without it", async () => {
    const files = {
      "/fileA": { foo: "bar" },
      "/fileB": { foo: "bar" },
    }

    const newCommitHash = await repo.replaceDirectory(rawCommitHash, "master", "", "test", files)

    expect(newCommitHash).toBe(rawCommitHash)
  })

  test("merge unchanged file of old parent with changes in head", async () => {
    // head changes fileA
    const headHash = await repo.replaceDirectory(rawCommitHash, "master", "", "test", {
      fileA: { foo: "changed" },
      fileB: { foo: "bar" },
    })

    // client on old parent re-sends fileA unchanged and changes fileB
    const mergeCommitHash = await repo.replaceDirectory(rawCommitHash, "master", "", "test", {
      fileA: { foo: "bar" },
      fileB: { foo: "changed" },
    })

    expect(mergeCommitHash).not.toBe(headHash)
    const { data } = await repo.getData(mergeCommitHash, "", true)
    expect(data).toEqual({
      fileA: { foo: "changed" },
      fileB: { foo: "changed" },
    })
  })

  test("return merge conflict error when old parent deletes file changed in head", async () => {
    await repo.replaceDirectory(rawCommitHash, "master", "", "test", {
      fileA: { foo: "changed" },
      fileB: { foo: "bar" },
    })

    const error = await repo
      .replaceDirectory(rawCommitHash, "master", "", "test", { fileB: { foo: "bar" } })
      .catch((e) => e)

    expect(error.httpCode).toBe(409)
    expect(error.message).toMatch(/^Merge conflict/)
  })
})

describe("replace Data with existing directory content", () => {
  const { execFileSync } = require("child_process")
  const KEEP_RAW = '{\n    "foo": "bar"\n}'
  let repo
  let originRepoDir
  let parentHash

  const gitShow = (spec) =>
    execFileSync("git", ["show", spec], { cwd: repo.path, stdio: "pipe" }).toString()
  const listTree = (hash) =>
    execFileSync("git", ["ls-tree", "-r", "--name-only", hash], { cwd: repo.path, stdio: "pipe" })
      .toString()
      .split("\n")
      .filter(Boolean)
      .sort()

  beforeAll(async () => {
    originRepoDir = createTempDir()
    const helperRepoDir = createTempDir()
    const { git, commitRaw } = createGitFunctions(helperRepoDir)

    git("init", "--bare", originRepoDir)
    git("clone", originRepoDir, helperRepoDir)

    commitRaw("out.json", '{ "out": 1 }')
    commitRaw("notes.txt", "root notes")
    commitRaw("other/o.json", '{ "o": 1 }')
    commitRaw("dir/keep.json", KEEP_RAW)
    commitRaw("dir/change.json", '{ "foo": "bar" }')
    commitRaw("dir/gone.json", '{ "foo": "bar" }')
    commitRaw("dir/sub/gone.json", '{ "foo": "bar" }')
    commitRaw("dir/sub2/stay.json", '{ "foo": "bar" }')
    commitRaw("dir/bad.json", "{ this is not json")
    commitRaw("dir/readme.txt", "text")
    commitRaw("dir/.hidden", "secret")
    parentHash = commitRaw("dir/.dotdir/y.json", '{ "y": 1 }')
    git("push", "origin", "master")
  })

  beforeEach(async () => {
    const originRepoDirCopy = createTempDir()
    await copyAll(originRepoDir, originRepoDirCopy)

    repo = new Repo(originRepoDirCopy, createTempDir())
    await repo.init()
  })

  const dirFiles = () => ({
    keep: { foo: "bar" },
    change: { foo: "bar" },
    bad: { foo: "fixed" },
    "sub2/stay": { foo: "bar" },
  })

  test("keep exact bytes of unchanged file when another file changes", async () => {
    const hash = await repo.replaceDirectory(parentHash, "master", "dir", "test", {
      ...dirFiles(),
      change: { foo: "changed" },
    })

    expect(hash).not.toBe(parentHash)
    expect(gitShow(`${hash}:dir/keep.json`)).toBe(KEEP_RAW)
    expect(JSON.parse(gitShow(`${hash}:dir/change.json`))).toEqual({ foo: "changed" })
    expect(gitShow(`${hash}:dir/change.json`)).toBe('{\n  "foo": "changed"\n}\n')
  })

  test.each(["../out", "a/../../x", "/../x"])(
    "reject key %s that escapes the target and write nothing",
    async (file) => {
      const error = await repo
        .replaceDirectory(parentHash, "master", "dir", "test", { ...dirFiles(), [file]: { n: 1 } })
        .catch((e) => e)

      expect(error).toBeInstanceOf(Error)
      expect(error.message).toBe(`Invalid file path: '${file}'`)
      expect(error.httpCode).toBeUndefined()
      expect(fse.existsSync(`${repo.path}/x.json`)).toBe(false)
      expect(fse.readFileSync(`${repo.path}/out.json`, "utf-8")).toBe('{ "out": 1 }')
      expect(fse.existsSync(`${repo.path}/dir/gone.json`)).toBe(true)
    }
  )

  test.each([
    ["..", () => ".."],
    ["../<sibling>", (sibling) => `../${sibling}`],
    ["dir/../../<sibling>", (sibling) => `dir/../../${sibling}`],
  ])("reject target %s that escapes the working directory and write nothing", async (_, toPath) => {
    // a sibling of the working directory, as both are created in the same temp directory
    const siblingDir = createTempDir()
    fse.writeFileSync(`${siblingDir}/sentinel.txt`, "outside")
    const path = toPath(nodePath.basename(siblingDir))

    const error = await repo
      .replaceDirectory(parentHash, "master", path, "test", dirFiles())
      .catch((e) => e)

    expect(error).toBeInstanceOf(Error)
    expect(error.message).toBe(`Invalid path: '${path}'`)
    expect(error.httpCode).toBe(400)
    expect(fse.readFileSync(`${siblingDir}/sentinel.txt`, "utf-8")).toBe("outside")
    expect(fse.existsSync(`${siblingDir}/keep.json`)).toBe(false)
    expect(fse.existsSync(`${repo.path}/dir/gone.json`)).toBe(true)
  })

  test.each([".git", ".git/refs", "dir/.dotdir", "dir/.hidden"])(
    "reject target %s that addresses a dot entry and write nothing",
    async (path) => {
      const error = await repo
        .replaceDirectory(parentHash, "master", path, "test", dirFiles())
        .catch((e) => e)

      expect(error).toBeInstanceOf(Error)
      expect(error.message).toBe(`Invalid path: '${path}'`)
      expect(error.httpCode).toBe(400)
      expect(fse.existsSync(`${repo.path}/.git/HEAD`)).toBe(true)
      expect(fse.existsSync(`${repo.path}/.git/refs`)).toBe(true)
      expect(fse.readFileSync(`${repo.path}/dir/.dotdir/y.json`, "utf-8")).toBe('{ "y": 1 }')
      expect(fse.readFileSync(`${repo.path}/dir/.hidden`, "utf-8")).toBe("secret")
      expect(fse.existsSync(`${repo.path}/dir/gone.json`)).toBe(true)
    }
  )

  test.each([".git/x", ".hidden", "", "a/", "sub/.git/x"])(
    "reject key '%s' that addresses a dot entry and write nothing",
    async (file) => {
      const error = await repo
        .replaceDirectory(parentHash, "master", "dir", "test", { ...dirFiles(), [file]: { n: 1 } })
        .catch((e) => e)

      expect(error).toBeInstanceOf(Error)
      expect(error.message).toBe(`Invalid file path: '${file}'`)
      expect(error.httpCode).toBeUndefined()
      expect(fse.existsSync(`${repo.path}/dir/.git`)).toBe(false)
      expect(fse.existsSync(`${repo.path}/dir/.hidden.json`)).toBe(false)
      expect(fse.existsSync(`${repo.path}/dir/.json`)).toBe(false)
      expect(fse.existsSync(`${repo.path}/dir/sub/.git`)).toBe(false)
      expect(fse.existsSync(`${repo.path}/dir/gone.json`)).toBe(true)
    }
  )

  test.each([
    ["a", "a.json/b", "a.json/b"],
    ["a.json/b", "a", "a.json/b"],
    ["a", "a/../a", "a/../a"],
  ])("reject keys %s and %s that conflict and write nothing", async (first, second, offending) => {
    const error = await repo
      .replaceDirectory(parentHash, "master", "dir", "test", {
        ...dirFiles(),
        [first]: { n: 1 },
        [second]: { n: 2 },
      })
      .catch((e) => e)

    expect(error).toBeInstanceOf(Error)
    expect(error.message).toBe(`Invalid file path: '${offending}'`)
    expect(error.httpCode).toBeUndefined()
    expect(fse.existsSync(`${repo.path}/dir/a.json`)).toBe(false)
    expect(fse.existsSync(`${repo.path}/dir/gone.json`)).toBe(true)
  })

  test("delete missing files, also in subdirectory, and prune emptied directories", async () => {
    const hash = await repo.replaceDirectory(parentHash, "master", "dir", "test", dirFiles())

    const tree = listTree(hash)
    expect(tree).not.toContain("dir/gone.json")
    expect(tree).not.toContain("dir/sub/gone.json")
    expect(tree).toContain("dir/sub2/stay.json")
    expect(fse.existsSync(`${repo.path}/dir/sub`)).toBe(false)
    expect(fse.existsSync(`${repo.path}/dir`)).toBe(true)
  })

  test("delete non-json files in target", async () => {
    const hash = await repo.replaceDirectory(parentHash, "master", "dir", "test", dirFiles())

    expect(listTree(hash)).not.toContain("dir/readme.txt")
  })

  test("overwrite existing file with invalid JSON", async () => {
    const hash = await repo.replaceDirectory(parentHash, "master", "dir", "test", dirFiles())

    expect(gitShow(`${hash}:dir/bad.json`)).toBe('{\n  "foo": "fixed"\n}\n')
  })

  test("leave dot entries and files outside target untouched", async () => {
    const hash = await repo.replaceDirectory(parentHash, "master", "dir", "test", dirFiles())

    expect(listTree(hash)).toEqual(
      [
        "dir/.dotdir/y.json",
        "dir/.hidden",
        "dir/bad.json",
        "dir/change.json",
        "dir/keep.json",
        "dir/sub2/stay.json",
        "notes.txt",
        "other/o.json",
        "out.json",
      ].sort()
    )
    expect(gitShow(`${hash}:dir/.hidden`)).toBe("secret")
    expect(gitShow(`${hash}:dir/.dotdir/y.json`)).toBe('{ "y": 1 }')
    expect(gitShow(`${hash}:out.json`)).toBe('{ "out": 1 }')
    expect(gitShow(`${hash}:notes.txt`)).toBe("root notes")
  })

  test("create new file with parent directories", async () => {
    const hash = await repo.replaceDirectory(parentHash, "master", "dir", "test", {
      ...dirFiles(),
      "new/deep/file": { n: 1 },
    })

    expect(JSON.parse(gitShow(`${hash}:dir/new/deep/file.json`))).toEqual({ n: 1 })
  })

  test("target empty string and dir behave the same", async () => {
    const viaDir = await repo.replaceDirectory(parentHash, "master", "dir", "test", dirFiles())

    const rootFiles = {
      out: { out: 1 },
      "other/o": { o: 1 },
      "dir/keep": { foo: "bar" },
      "dir/change": { foo: "bar" },
      "dir/bad": { foo: "fixed" },
      "dir/sub2/stay": { foo: "bar" },
    }
    const viaRoot = await repo.replaceDirectory(parentHash, "master", "", "test", rootFiles)

    // root target also removes the non-json root file, dir target leaves it
    expect(listTree(viaDir)).toContain("notes.txt")
    expect(listTree(viaRoot)).not.toContain("notes.txt")
    expect(listTree(viaRoot).filter((f) => f !== "notes.txt")).toEqual(
      listTree(viaDir).filter((f) => f !== "notes.txt")
    )
    expect(gitShow(`${viaRoot}:dir/keep.json`)).toBe(KEEP_RAW)
    expect(gitShow(`${viaRoot}:dir/bad.json`)).toBe(gitShow(`${viaDir}:dir/bad.json`))
  })
})

describe("replace Data with directory named like a wanted file", () => {
  const { execFileSync } = require("child_process")
  let repo
  let originRepoDir
  let parentHash

  const gitShow = (spec) =>
    execFileSync("git", ["show", spec], { cwd: repo.path, stdio: "pipe" }).toString()

  beforeAll(async () => {
    originRepoDir = createTempDir()
    const helperRepoDir = createTempDir()
    const { git, commitRaw } = createGitFunctions(helperRepoDir)

    git("init", "--bare", originRepoDir)
    git("clone", originRepoDir, helperRepoDir)

    parentHash = commitRaw("dir/a.json/.keep", "keep")
    git("push", "origin", "master")
  })

  beforeEach(async () => {
    const originRepoDirCopy = createTempDir()
    await copyAll(originRepoDir, originRepoDirCopy)

    repo = new Repo(originRepoDirCopy, createTempDir())
    await repo.init()
  })

  test("replace directory entry named like a wanted file", async () => {
    const hash = await repo.replaceDirectory(parentHash, "master", "dir", "test", {
      a: { n: 1 },
    })

    expect(JSON.parse(gitShow(`${hash}:dir/a.json`))).toEqual({ n: 1 })
  })
})

describe("replace Data with symlinks in target", () => {
  const { execFileSync } = require("child_process")
  let repo
  let originRepoDir
  let outsideDir
  let outsideTargetDir
  let originRepoDirCopy
  let parentHash

  const gitShow = (spec) =>
    execFileSync("git", ["show", spec], { cwd: repo.path, stdio: "pipe" }).toString()
  const localRev = () =>
    execFileSync("git", ["rev-parse", "HEAD"], { cwd: repo.path }).toString().trim()
  const originRev = () =>
    execFileSync("git", ["rev-parse", "master"], { cwd: originRepoDirCopy }).toString().trim()
  const put = (path) => repo.replaceFile("master", "master", path, "test", { n: 1 })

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
    commitRaw("dir/other.json", '{ "o": 1 }')
    fse.symlinkSync(`${outsideDir}/secret.json`, `${helperRepoDir}/dir/linked.json`)
    fse.symlinkSync(`${outsideDir}/missing.json`, `${helperRepoDir}/dir/dangling.json`)
    fse.symlinkSync(outsideTargetDir, `${helperRepoDir}/linkedDir`)
    fse.symlinkSync(".git", `${helperRepoDir}/dotLink`)
    fse.symlinkSync("dir", `${helperRepoDir}/insideLink`)
    fse.mkdirSync(`${helperRepoDir}/dir/linkedIdx`)
    fse.symlinkSync(`${outsideDir}/secret.json`, `${helperRepoDir}/dir/linkedIdx/index.json`)
    git(
      "add",
      "dir/linked.json",
      "dir/dangling.json",
      "dir/linkedIdx/index.json",
      "linkedDir",
      "dotLink",
      "insideLink"
    )
    git("commit", "--message", "Add symlinks")
    parentHash = git("log", "-n", "1", "--pretty=format:%H")
    git("push", "origin", "master")
  })

  beforeEach(async () => {
    originRepoDirCopy = createTempDir()
    await copyAll(originRepoDir, originRepoDirCopy)

    repo = new Repo(originRepoDirCopy, createTempDir())
    await repo.init()
  })

  test("replace symlinks with regular files and leave their targets untouched", async () => {
    const hash = await repo.replaceDirectory(parentHash, "master", "dir", "test", {
      other: { o: 1 },
      linked: { n: 1 },
      dangling: { n: 2 },
    })

    expect(JSON.parse(gitShow(`${hash}:dir/linked.json`))).toEqual({ n: 1 })
    expect(JSON.parse(gitShow(`${hash}:dir/dangling.json`))).toEqual({ n: 2 })
    expect(fse.readFileSync(`${outsideDir}/secret.json`, "utf-8")).toBe('{ "outside": true }')
    expect(fse.existsSync(`${outsideDir}/missing.json`)).toBe(false)
  })

  test.each(["linkedDir", "linkedDir/sub"])(
    "reject target %s through a symlinked directory and leave the outside files untouched",
    async (path) => {
      const error = await repo
        .replaceDirectory(parentHash, "master", path, "test", { a: { n: 1 } })
        .catch((e) => e)

      expect(error).toBeInstanceOf(Error)
      expect(error.message).toBe(`Invalid path: '${path}'`)
      expect(error.httpCode).toBe(400)
      expect(fse.readFileSync(`${outsideTargetDir}/sub/secret.json`, "utf-8")).toBe(
        '{ "outside": true }'
      )
      expect(fse.readFileSync(`${outsideTargetDir}/notes.txt`, "utf-8")).toBe("outside notes")
      expect(fse.existsSync(`${outsideTargetDir}/a.json`)).toBe(false)
      expect(fse.existsSync(`${outsideTargetDir}/sub/a.json`)).toBe(false)
    }
  )

  test("reject target through a symlinked directory resolving into a dot entry", async () => {
    const refsBefore = fse.readdirSync(`${repo.path}/.git/refs`)
    const error = await repo
      .replaceDirectory(parentHash, "master", "dotLink/refs", "test", { a: { n: 1 } })
      .catch((e) => e)

    expect(error).toBeInstanceOf(Error)
    expect(error.message).toBe("Invalid path: 'dotLink/refs'")
    expect(error.httpCode).toBe(400)
    expect(refsBefore.length).toBeGreaterThan(0)
    expect(fse.readdirSync(`${repo.path}/.git/refs`)).toEqual(refsBefore)
  })

  test("accept target through a symlinked directory resolving inside", async () => {
    const hash = await repo.replaceDirectory(parentHash, "master", "insideLink/new", "test", {
      a: { n: 1 },
    })

    expect(JSON.parse(gitShow(`${hash}:dir/new/a.json`))).toEqual({ n: 1 })
  })

  // checks the files before the next write, whose checkout would remove untracked ones
  const expectFileWriteRejected = async (path, expectNothingWritten) => {
    const masterBefore = originRev()
    const localBefore = localRev()

    const error = await put(path).catch((e) => e)

    expect(error).toBeInstanceOf(Error)
    expect(error.httpCode).toBe(400)
    expect(error.message).toBe(`Invalid path: '${path}'`)
    expect(originRev()).toBe(masterBefore)
    expect(localRev()).toBe(localBefore)
    expectNothingWritten()

    // the lock was released, so later writes still work
    expect(await put("dir/other")).not.toBe(masterBefore)
  }

  test.each(["linkedDir/new", "linkedDir"])(
    "reject file write %s through a symlinked directory and leave the outside files untouched",
    async (path) => {
      await expectFileWriteRejected(path, () => {
        expect(fse.readFileSync(`${outsideTargetDir}/sub/secret.json`, "utf-8")).toBe(
          '{ "outside": true }'
        )
        expect(fse.readFileSync(`${outsideTargetDir}/notes.txt`, "utf-8")).toBe("outside notes")
        expect(fse.existsSync(`${outsideTargetDir}/new.json`)).toBe(false)
        expect(fse.existsSync(`${outsideTargetDir}/index.json`)).toBe(false)
      })
    }
  )

  test("reject file write through a symlinked directory resolving into a dot entry", async () => {
    const refsBefore = fse.readdirSync(`${repo.path}/.git/refs`)

    await expectFileWriteRejected("dotLink/refs", () => {
      expect(refsBefore.length).toBeGreaterThan(0)
      expect(fse.readdirSync(`${repo.path}/.git/refs`)).toEqual(refsBefore)
      expect(fse.existsSync(`${repo.path}/.git/refs.json`)).toBe(false)
    })
  })

  test.each(["dir/linked", "dir/linkedIdx"])(
    "reject file write %s to a symlinked file and leave its target untouched",
    async (path) => {
      await expectFileWriteRejected(path, () => {
        expect(fse.readFileSync(`${outsideDir}/secret.json`, "utf-8")).toBe('{ "outside": true }')
      })
    }
  )

  test("reject file write to a path that is itself a symlink resolving inside", async () => {
    await expectFileWriteRejected("insideLink", () => {
      expect(fse.existsSync(`${repo.path}/dir/index.json`)).toBe(false)
      expect(fse.existsSync(`${repo.path}/insideLink.json`)).toBe(false)
    })
  })

  test("reject file write to a dangling symlink and create no file at its target", async () => {
    await expectFileWriteRejected("dir/dangling", () => {
      expect(fse.existsSync(`${outsideDir}/missing.json`)).toBe(false)
    })
  })

  test("accept file write through a symlinked directory resolving inside", async () => {
    const hash = await put("insideLink/new")

    expect(JSON.parse(gitShow(`${hash}:dir/new.json`))).toEqual({ n: 1 })
  })
})

describe("replace Data with JSON5 comments in existing file", () => {
  const { execFileSync } = require("child_process")
  const RAW = "{\n  // comment\n  /* block */ foo: 'bar', // trailing\n}\n"
  let repo
  let originRepoDir
  let parentHash

  beforeAll(async () => {
    originRepoDir = createTempDir()
    const helperRepoDir = createTempDir()
    const { git, commitRaw } = createGitFunctions(helperRepoDir)

    git("init", "--bare", originRepoDir)
    git("clone", originRepoDir, helperRepoDir)

    parentHash = commitRaw("commented.json", RAW)
    git("push", "origin", "master")
  })

  beforeEach(async () => {
    const originRepoDirCopy = createTempDir()
    await copyAll(originRepoDir, originRepoDirCopy)

    repo = new Repo(originRepoDirCopy, createTempDir())
    await repo.init()
  })

  test("keep bytes of file with comments when content is equal", async () => {
    const hash = await repo.replaceDirectory(parentHash, "master", "", "test", {
      commented: { foo: "bar" },
    })

    expect(hash).toBe(parentHash)
    const shown = execFileSync("git", ["show", `${hash}:commented.json`], { cwd: repo.path })
    expect(shown.toString()).toBe(RAW)
  })
})

describe("replace file with node layouts", () => {
  const { execFileSync } = require("child_process")
  const SIBLING_RAW = '{\n    "sibling":   true }'
  const CHILD_RAW = '{ "child": 1 }'
  const NEW = { updated: true }
  let repo
  let originRepoDir
  let originRepoDirCopy

  const git = (...args) =>
    execFileSync("git", args, { cwd: repo.path, stdio: "pipe" }).toString().trim()
  const originRev = (ref) =>
    execFileSync("git", ["rev-parse", ref], { cwd: originRepoDirCopy }).toString().trim()
  const listTree = (hash) => git("ls-tree", "-r", "--name-only", hash).split("\n").filter(Boolean)
  const put = (path) => repo.replaceFile("master", "master", path, "test", NEW)

  const expectSiblingsUnchanged = (hash) => {
    expect(git("show", `${hash}:sibling.json`)).toBe(SIBLING_RAW)
    expect(git("show", `${hash}:only/child.json`)).toBe(CHILD_RAW)
  }

  beforeAll(async () => {
    originRepoDir = createTempDir()
    const helperRepoDir = createTempDir()
    const { git: helperGit, commitRaw } = createGitFunctions(helperRepoDir)

    helperGit("init", "--bare", originRepoDir)
    helperGit("clone", originRepoDir, helperRepoDir)

    commitRaw("sibling.json", SIBLING_RAW)
    commitRaw("idx/index.json", '{ "old": 1 }')
    commitRaw("flat.json", '{ "old": 1 }')
    commitRaw("only/child.json", CHILD_RAW)
    commitRaw("flatkids.json", '{ "old": "flat" }')
    commitRaw("flatkids/child.json", CHILD_RAW)
    commitRaw("both.json", '{ "old": "flat" }')
    commitRaw("both/index.json", '{ "old": "index" }')
    commitRaw("a/b/deep/index.json", '{ "old": 1 }')
    commitRaw("a/b/flatdeep.json", '{ "old": 1 }')
    commitRaw("a/b/onlydeep/child.json", CHILD_RAW)
    commitRaw("index/index.json", '{ "old": 1 }')
    commitRaw("a/index/index.json", '{ "old": 1 }')
    commitRaw("c/index.json", '{ "old": "flat" }')
    commitRaw("c/index/index.json", '{ "old": "index" }')
    helperGit("push", "origin", "master")
  })

  beforeEach(async () => {
    originRepoDirCopy = createTempDir()
    await copyAll(originRepoDir, originRepoDirCopy)

    repo = new Repo(originRepoDirCopy, createTempDir())
    await repo.init()
  })

  test("update X/index.json of an existing node and create no X.json", async () => {
    const hash = await put("idx")

    const tree = listTree(hash)
    expect(tree).toContain("idx/index.json")
    expect(tree).not.toContain("idx.json")
    expectSiblingsUnchanged(hash)
    expect(JSON.parse(git("show", `${hash}:idx/index.json`))).toEqual(NEW)
    expect((await repo.getData(hash, "idx", false)).data).toEqual(NEW)
    expect((await repo.getData("master", "idx", false)).data).toEqual(NEW)
  })

  test("update flat X.json and create no X/index.json", async () => {
    const hash = await put("flat")

    const tree = listTree(hash)
    expect(tree).toContain("flat.json")
    expect(tree).not.toContain("flat/index.json")
    expectSiblingsUnchanged(hash)
    expect(JSON.parse(git("show", `${hash}:flat.json`))).toEqual(NEW)
    expect((await repo.getData(hash, "flat", false)).data).toEqual(NEW)
  })

  test("create X.json for a new node", async () => {
    const hash = await put("brandNew")

    const tree = listTree(hash)
    expect(tree).toContain("brandNew.json")
    expect(tree).not.toContain("brandNew/index.json")
    expectSiblingsUnchanged(hash)
    expect((await repo.getData(hash, "brandNew", false)).data).toEqual(NEW)
  })

  test("create X/index.json in a directory with only child files and keep the children", async () => {
    const hash = await put("only")

    const tree = listTree(hash)
    expect(tree).toContain("only/index.json")
    expect(tree).toContain("only/child.json")
    expect(tree).not.toContain("only.json")
    expectSiblingsUnchanged(hash)
    expect(JSON.parse(git("show", `${hash}:only/index.json`))).toEqual(NEW)
    // a read of a node merges its index.json with the child files
    expect((await repo.getData(hash, "only", false)).data).toEqual({ ...NEW, child: { child: 1 } })
  })

  test("update flat X.json next to a directory X without index.json and keep the children", async () => {
    const hash = await put("flatkids")

    const tree = listTree(hash)
    expect(tree).toContain("flatkids.json")
    expect(tree).toContain("flatkids/child.json")
    expect(tree).not.toContain("flatkids/index.json")
    expectSiblingsUnchanged(hash)
    expect(JSON.parse(git("show", `${hash}:flatkids.json`))).toEqual(NEW)
    expect(git("show", `${hash}:flatkids/child.json`)).toBe(CHILD_RAW)
    // a read of a node merges X.json with the child files
    expect((await repo.getData(hash, "flatkids", false)).data).toEqual({
      ...NEW,
      child: { child: 1 },
    })
  })

  // the read merges child files into the node: only onlydeep has a child
  test.each([
    ["a/b/deep", "a/b/deep/index.json", "a/b/deep.json", NEW],
    ["a/b/flatdeep", "a/b/flatdeep.json", "a/b/flatdeep/index.json", NEW],
    [
      "a/b/onlydeep",
      "a/b/onlydeep/index.json",
      "a/b/onlydeep.json",
      { ...NEW, child: { child: 1 } },
    ],
    ["a/b/newdeep", "a/b/newdeep.json", "a/b/newdeep/index.json", NEW],
  ])("resolve nested path %s to %s", async (path, written, absent, expected) => {
    const hash = await put(path)

    const tree = listTree(hash)
    expect(tree).toContain(written)
    expect(tree).not.toContain(absent)
    expectSiblingsUnchanged(hash)
    expect(JSON.parse(git("show", `${hash}:${written}`))).toEqual(NEW)
    expect((await repo.getData(hash, path, false)).data).toEqual(expected)
  })

  test("write X/index.json for a path ending in index", async () => {
    const hash = await put("idx/index")

    const tree = listTree(hash)
    expect(tree).toContain("idx/index.json")
    expect(tree).not.toContain("idx/index/index.json")
    expect(tree).not.toContain("idx.json")
    expect(JSON.parse(git("show", `${hash}:idx/index.json`))).toEqual(NEW)
    expect((await repo.getData(hash, "idx", false)).data).toEqual(NEW)
  })

  test.each([["index"], ["a/index"]])(
    "update %s/index.json of an index-named node and create no shadow file",
    async (path) => {
      const hash = await put(path)

      const tree = listTree(hash)
      expect(tree).toContain(`${path}/index.json`)
      expect(tree).not.toContain(`${path}.json`)
      expectSiblingsUnchanged(hash)
      expect(JSON.parse(git("show", `${hash}:${path}/index.json`))).toEqual(NEW)
    }
  )

  test("reject an index-named X when both X.json and X/index.json exist with 409", async () => {
    const error = await put("c/index").catch((e) => e)

    expect(error).toBeInstanceOf(Error)
    expect(error.httpCode).toBe(409)
  })

  test("reject X when both X.json and X/index.json exist with 409 and create no commit", async () => {
    const masterBefore = originRev("master")
    const localBefore = git("rev-parse", "HEAD")

    const error = await put("both").catch((e) => e)

    expect(error).toBeInstanceOf(Error)
    expect(error.httpCode).toBe(409)
    expect(error.message).toContain("both.json")
    expect(error.message).toContain("both/index.json")
    expect(originRev("master")).toBe(masterBefore)
    expect(git("rev-parse", "HEAD")).toBe(localBefore)
    expect((await repo.getData("master", "both", false)).commitHash).toBe(masterBefore)

    // the lock was released, so later writes still work
    const hash = await put("flat")
    expect(hash).not.toBe(masterBefore)
  })

  test.each([[""], ["."], ["./"]])(
    "reject the root path %p with 400 and create no commit",
    async (path) => {
      const masterBefore = originRev("master")
      const localBefore = git("rev-parse", "HEAD")

      const error = await put(path).catch((e) => e)

      expect(error).toBeInstanceOf(Error)
      expect(error.httpCode).toBe(400)
      expect(error.message).toContain("root path")
      expect(originRev("master")).toBe(masterBefore)
      expect(git("rev-parse", "HEAD")).toBe(localBefore)
      expect(listTree(masterBefore)).not.toContain("index.json")

      // the lock was released, so later writes still work
      const hash = await put("flat")
      expect(hash).not.toBe(masterBefore)
    }
  )

  // checks the files before the next write, whose checkout would remove untracked ones
  const expectRejectedWithoutCommit = async (path, expectNothingWritten) => {
    const masterBefore = originRev("master")
    const localBefore = git("rev-parse", "HEAD")

    const error = await put(path).catch((e) => e)

    expect(error).toBeInstanceOf(Error)
    expect(error.httpCode).toBe(400)
    expect(error.message).toBe(`Invalid path: '${path}'`)
    expect(originRev("master")).toBe(masterBefore)
    expect(git("rev-parse", "HEAD")).toBe(localBefore)
    expectNothingWritten()

    // the lock was released, so later writes still work
    expect(await put("flat")).not.toBe(masterBefore)
  }

  test.each([
    ["../<sibling>/x", (sibling) => `../${sibling}/x`],
    ["a/../../<sibling>/x", (sibling) => `a/../../${sibling}/x`],
    ["..", () => ".."],
  ])(
    "reject path %s that escapes the working directory with 400 and create no commit",
    async (_, toPath) => {
      // a sibling of the working directory, as both are created in the same temp directory
      const siblingDir = createTempDir()
      const path = toPath(nodePath.basename(siblingDir))

      await expectRejectedWithoutCommit(path, () => {
        expect(fse.existsSync(`${siblingDir}/x.json`)).toBe(false)
      })
    }
  )

  test("reject path x/ with a trailing separator with 400 and create no commit", async () => {
    await expectRejectedWithoutCommit("x/", () => {
      expect(fse.existsSync(`${repo.path}/x/.json`)).toBe(false)
    })
  })

  test.each([".git/foo", ".git/refs/heads/evil", ".hidden", "dir/.hidden"])(
    "reject path %s with a dot segment with 400 and create no commit",
    async (path) => {
      await expectRejectedWithoutCommit(path, () => {
        expect(fse.existsSync(`${repo.path}/${path}.json`)).toBe(false)
      })
    }
  )
})

describe("replace Data with JSON-level merge", () => {
  const BASE = { fieldA: "a", fieldB: "b", fieldC: "c", fieldD: "d", fieldE: "e" }
  let repo
  let originRepoDir
  let baseHash

  beforeAll(async () => {
    originRepoDir = createTempDir()
    const helperRepoDir = createTempDir()
    const { git, commit } = createGitFunctions(helperRepoDir)

    git("init", "--bare", originRepoDir)
    git("clone", originRepoDir, helperRepoDir)

    commit("other.json", { foo: "bar" })
    baseHash = commit("file.json", BASE)
    git("push", "origin", "master")
  })

  beforeEach(async () => {
    const originRepoDirCopy = createTempDir()
    await copyAll(originRepoDir, originRepoDirCopy)

    repo = new Repo(originRepoDirCopy, createTempDir())
    await repo.init()
  })

  test("merge single-file write and stale whole-tree write on neighbouring lines", async () => {
    await repo.replaceFile("master", "master", "file", "test", { ...BASE, fieldC: "changed" })

    const mergeCommitHash = await repo.replaceDirectory(baseHash, "master", "", "test", {
      file: { ...BASE, fieldD: "changed" },
      other: { foo: "bar" },
    })

    const { data } = await repo.getData(mergeCommitHash, "file", false)
    expect(data).toEqual({ ...BASE, fieldC: "changed", fieldD: "changed" })
  })

  test("report only the files the JSON merge could not resolve", async () => {
    await repo.replaceDirectory(baseHash, "master", "", "test", {
      file: { ...BASE, fieldC: "changed" },
      other: { foo: "change1" },
    })

    const error = await repo
      .replaceDirectory(baseHash, "master", "", "test", {
        file: { ...BASE, fieldD: "changed" },
        other: { foo: "change2" },
      })
      .catch((e) => e)

    expect(error.httpCode).toBe(409)
    expect(error.message).toBe(`Merge conflict

other.json

{
<<<<<<< ours
  "foo": "change1"
=======
  "foo": "change2"
>>>>>>> theirs
}`)
    // the resolved file was not checked out with the conflicts
    expect(JSON.parse(fse.readFileSync(nodePath.join(repo.path, "file.json"), "utf-8"))).toEqual({
      ...BASE,
      fieldD: "changed",
    })
  })
})
