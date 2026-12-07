const Repo = require("../src/repo")

const { copyAll, createGitFunctions, createTempDir } = require("./helpers")

const UNKNOWN_HASH = "0".repeat(40)
const ABBREVIATED_HASH = "abcdef0"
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

  describe.each([UNKNOWN_HASH, ABBREVIATED_HASH, "doesnotexist"])("unknown version %s", (version) => {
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

  describe("lookup errors that do not mean not found", () => {
    const lookupError = () => Object.assign(new Error("lookup failed"), { errno: -1 })

    afterEach(() => {
      jest.restoreAllMocks()
    })

    test.each(["getData", ...Object.keys(operations)])(
      "%s with an unknown version keeps the message but has no httpCode",
      async (name) => {
        jest.spyOn(repo.repo, "getCommit").mockRejectedValue(lookupError())
        const version = UNKNOWN_HASH

        const error = await (name === "getData"
          ? repo.getData(version, "", false)
          : operations[name](version, "master")
        ).catch((e) => e)

        expect(error.message).toBe(NOT_FOUND(version))
        expect(error.httpCode).toBeUndefined()
      }
    )

    test.each(Object.keys(operations))(
      "%s with an update branch lookup failure keeps the message but has no httpCode",
      async (name) => {
        const original = repo.repo.getReferenceCommit.bind(repo.repo)
        jest
          .spyOn(repo.repo, "getReferenceCommit")
          .mockImplementation((ref) =>
            ref === "refs/remotes/origin/otherbranch"
              ? Promise.reject(lookupError())
              : original(ref)
          )

        const error = await operations[name](masterCommitHash, "otherbranch").catch((e) => e)

        expect(error.message).toBe(BAD_UPDATE_BRANCH)
        expect(error.httpCode).toBeUndefined()
      }
    )
  })

  test.each(Object.keys(operations))(
    "%s with an invalid ref name as update branch fails with 400",
    async (name) => {
      const error = await operations[name](masterCommitHash, "a..b").catch((e) => e)

      expect(error.httpCode).toBe(400)
      expect(error.message).toBe(BAD_UPDATE_BRANCH)
    }
  )
})
