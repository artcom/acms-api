const express = require("express")
const { execFileSync } = require("child_process")
const Repo = require("../src/repo")
const routes = require("../src/routes")

const { copyAll, createGitFunctions, createTempDir } = require("./helpers")

const UNKNOWN_HASH = "0".repeat(40)
const ABBREVIATED_HASH = "abcdef0"
const NOT_FOUND = (version) => `Branch or commit not found: '${version}'`
const BAD_UPDATE_BRANCH = "Invalid or missing update branch"

describe("routes with unknown refs", () => {
  let originRepoDir
  let originRepoDirCopy
  let masterCommitHash
  let repo
  let log
  let server
  let baseUrl

  const git = (...args) => execFileSync("git", args, { cwd: originRepoDirCopy }).toString().trim()
  const originState = () => ({
    master: git("rev-parse", "master"),
    commits: git("rev-list", "--all", "--count"),
  })

  const send = (method, path, body) =>
    fetch(`${baseUrl}${path}`, {
      method,
      headers: { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    })

  const writes = {
    "PUT files": (version, extra) =>
      send("PUT", `/${version}`, { files: { rootFile: { foo: "x" } }, ...extra }),
    "PUT fileContent": (version, extra) =>
      send("PUT", `/${version}/rootFile`, { fileContent: { foo: "x" }, ...extra }),
    "DELETE file": (version, extra) =>
      send("DELETE", `/${version}`, { file: "rootFile", ...extra }),
    "DELETE directory": (version, extra) =>
      send("DELETE", `/${version}`, { directory: "dir", ...extra }),
  }

  beforeAll(() => {
    originRepoDir = createTempDir()
    const helperRepoDir = createTempDir()
    const { git: helperGit, commit } = createGitFunctions(helperRepoDir)

    helperGit("init", "--bare", originRepoDir)
    helperGit("clone", originRepoDir, helperRepoDir)

    commit("rootFile.json", { foo: "bar" })
    masterCommitHash = commit("dir/nestedFile1.json", { foo: "bar" })
    helperGit("push", "origin", "master")
  })

  beforeEach(async () => {
    originRepoDirCopy = createTempDir()
    await copyAll(originRepoDir, originRepoDirCopy)

    repo = new Repo(originRepoDirCopy, createTempDir())
    await repo.init()

    log = { info: jest.fn(), error: jest.fn() }
    const app = express()
    app.use(express.text({ type: "application/json" }))
    app.use("/", routes(repo, log))
    await new Promise((resolve) => {
      server = app.listen(0, "127.0.0.1", resolve)
    })
    baseUrl = `http://127.0.0.1:${server.address().port}`
  })

  afterEach(async () => {
    const closed = new Promise((resolve) => server.close(resolve))
    server.closeAllConnections()
    await closed
  })

  describe.each([UNKNOWN_HASH, ABBREVIATED_HASH, "doesnotexist"])("unknown version %s", (version) => {
    test("GET answers 404 with the not found message", async () => {
      const response = await send("GET", `/${version}`)

      expect(response.status).toBe(404)
      expect(await response.json()).toEqual({ error: NOT_FOUND(version) })
    })

    test.each(Object.keys(writes))(
      "%s answers 404, creates no commit and a valid write follows",
      async (name) => {
        const before = originState()

        const response = await writes[name](version)

        expect(response.status).toBe(404)
        expect(response.headers.get("Git-Commit-Hash")).toBeNull()
        expect(await response.json()).toEqual({ error: NOT_FOUND(version) })
        expect(originState()).toEqual(before)

        const next = await writes[name](masterCommitHash)
        expect(next.status).toBe(200)
        expect(originState().master).toBe(next.headers.get("Git-Commit-Hash"))
      }
    )
  })

  describe("known hash with unknown updateBranch", () => {
    test.each(Object.keys(writes))(
      "%s answers 400, creates no commit and a valid write follows",
      async (name) => {
        const before = originState()

        const response = await writes[name](masterCommitHash, { updateBranch: "doesnotexist" })

        expect(response.status).toBe(400)
        expect(response.headers.get("Git-Commit-Hash")).toBeNull()
        expect(await response.json()).toEqual({ error: BAD_UPDATE_BRANCH })
        expect(originState()).toEqual(before)

        const next = await writes[name](masterCommitHash)
        expect(next.status).toBe(200)
        expect(originState().master).toBe(next.headers.get("Git-Commit-Hash"))
      }
    )
  })

  describe("valid refs still answer 200", () => {
    test.each(["branch name", "commit hash"])("GET by %s", async (kind) => {
      const version = kind === "branch name" ? "master" : masterCommitHash
      const response = await send("GET", `/${version}`)

      expect(response.status).toBe(200)
      expect(response.headers.get("Git-Commit-Hash")).toBe(masterCommitHash)
    })

    test.each(Object.keys(writes))("%s with a hash and existing updateBranch", async (name) => {
      const response = await writes[name](masterCommitHash, { updateBranch: "master" })

      expect(response.status).toBe(200)
      expect(originState().master).toBe(response.headers.get("Git-Commit-Hash"))
    })
  })

  describe("lookup errors that do not mean not found", () => {
    const lookupError = () => Object.assign(new Error("lookup failed"), { errno: -1 })

    afterEach(() => {
      jest.restoreAllMocks()
    })

    test.each(["GET", ...Object.keys(writes)])(
      "%s with an unknown version answers 500 with the unchanged message",
      async (name) => {
        jest.spyOn(repo.repo, "getCommit").mockRejectedValue(lookupError())
        const version = UNKNOWN_HASH

        const response =
          name === "GET" ? await send("GET", `/${version}`) : await writes[name](version)

        expect(response.status).toBe(500)
        expect(await response.json()).toEqual({ error: NOT_FOUND(version) })
      }
    )

    test.each(Object.keys(writes))(
      "%s with an update branch lookup failure answers 500 with the unchanged message",
      async (name) => {
        const original = repo.repo.getReferenceCommit.bind(repo.repo)
        jest
          .spyOn(repo.repo, "getReferenceCommit")
          .mockImplementation((ref) =>
            ref === "refs/remotes/origin/otherbranch"
              ? Promise.reject(lookupError())
              : original(ref)
          )
        const before = originState()

        const response = await writes[name](masterCommitHash, { updateBranch: "otherbranch" })

        expect(response.status).toBe(500)
        expect(await response.json()).toEqual({ error: BAD_UPDATE_BRANCH })
        expect(originState()).toEqual(before)
      }
    )
  })

  describe("DELETE with a path", () => {
    const deleteInDir = (version) => send("DELETE", `/${version}/dir`, { file: "nestedFile1" })

    test.each([UNKNOWN_HASH, ABBREVIATED_HASH, "doesnotexist"])("unknown version %s answers 404", async (version) => {
      const before = originState()

      const response = await deleteInDir(version)

      expect(response.status).toBe(404)
      expect(await response.json()).toEqual({ error: NOT_FOUND(version) })
      expect(originState()).toEqual(before)
    })

    test("a valid hash answers 200 and commits", async () => {
      const response = await deleteInDir(masterCommitHash)

      expect(response.status).toBe(200)
      expect(originState().master).toBe(response.headers.get("Git-Commit-Hash"))
      expect(originState().master).not.toBe(masterCommitHash)
    })
  })

  test("an invalid ref name as updateBranch answers 400", async () => {
    const response = await writes["DELETE file"](masterCommitHash, { updateBranch: "a..b" })

    expect(response.status).toBe(400)
    expect(await response.json()).toEqual({ error: BAD_UPDATE_BRANCH })
  })

  test("GET logs the request and, for an unknown version, the failure with the error", async () => {
    const response = await send("GET", "/doesnotexist")

    expect(response.status).toBe(404)
    expect(log.info).toHaveBeenCalledTimes(1)
    expect(log.info).toHaveBeenCalledWith("Get request received", {
      ip: expect.any(String),
      version: "doesnotexist",
      path: "",
      listFiles: false,
    })
    expect(log.error).toHaveBeenCalledTimes(1)
    expect(log.error).toHaveBeenCalledWith("Get request failed", {
      error: expect.objectContaining({ message: NOT_FOUND("doesnotexist"), httpCode: 404 }),
    })
  })
})
