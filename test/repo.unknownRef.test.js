const Repo = require("../src/repo")

const { copyAll, createGitFunctions, createTempDir } = require("./helpers")

const UNKNOWN_HASH = "0".repeat(40)
const NOT_FOUND = (version) => `Branch or commit not found: '${version}'`
const BAD_UPDATE_BRANCH = "Invalid or missing update branch"

describe("unknown refs", () => {
  let repo
  let originRepoDir
  let masterCommitHash

  beforeAll(() => {
    originRepoDir = createTempDir()
    const helperRepoDir = createTempDir()
    const { git, commit } = createGitFunctions(helperRepoDir)

    git("init", "--bare", originRepoDir)
    git("clone", originRepoDir, helperRepoDir)

    commit("rootFile.json", { foo: "bar" })
    masterCommitHash = commit("dir/nestedFile1.json", { foo: "bar" })
    git("push", "origin", "master")
  })

  beforeEach(async () => {
    const copy = createTempDir()
    await copyAll(originRepoDir, copy)
    repo = new Repo(copy, createTempDir())
    await repo.init()
  })

  const operations = {
    replaceDirectory: (version, branch) =>
      repo.replaceDirectory(version, branch, "", "test", { rootFile: { foo: "x" } }),
    replaceFile: (version, branch) =>
      repo.replaceFile(version, branch, "rootFile", "test", { foo: "x" }),
    deleteFile: (version, branch) => repo.deleteFile(version, branch, "", "test", "rootFile"),
    deleteDirectory: (version, branch) => repo.deleteDirectory(version, branch, "", "test", "dir"),
  }

  describe.each([UNKNOWN_HASH, "doesnotexist"])("unknown version %s", (version) => {
    test("getData fails with 404 and the not found message", async () => {
      const error = await repo.getData(version, "", false).catch((e) => e)
      expect(error.httpCode).toBe(404)
      expect(error.message).toBe(NOT_FOUND(version))
    })

    test.each(Object.keys(operations))(
      "%s fails with 404 and the not found message",
      async (name) => {
        const error = await operations[name](version, "master").catch((e) => e)
        expect(error.httpCode).toBe(404)
        expect(error.message).toBe(NOT_FOUND(version))
      }
    )
  })

  describe.each([
    ["unknown", "doesnotexist"],
    ["undefined", undefined],
    ["empty", ""],
    ["null", null],
  ])("%s update branch", (_label, branch) => {
    test.each(Object.keys(operations))("%s fails with 400 and no commit", async (name) => {
      const error = await operations[name](masterCommitHash, branch).catch((e) => e)
      expect(error.httpCode).toBe(400)
      expect(error.message).toBe(BAD_UPDATE_BRANCH)
      expect((await repo.getData("master", "", false)).commitHash).toBe(masterCommitHash)
    })
  })

  test("a valid write still succeeds after both errors", async () => {
    await operations.deleteFile(UNKNOWN_HASH, "master").catch(() => {})
    await operations.deleteFile(masterCommitHash, "doesnotexist").catch(() => {})

    const hash = await operations.deleteFile(masterCommitHash, "master")
    expect((await repo.getData("master", "", false)).commitHash).toBe(hash)
  })
})
