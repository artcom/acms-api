const express = require("express")
const { execFileSync } = require("child_process")
const Repo = require("../src/repo")
const routes = require("../src/routes")

const { createGitFunctions, createTempDir } = require("./helpers")

const BASE = { fieldA: "a", fieldB: "b", fieldC: "c", fieldD: "d", fieldE: "e" }

describe("PUT routes with concurrent edits of one JSON file", () => {
  let originRepoDir
  let baseHash
  let repo
  let server
  let baseUrl

  const originRev = (ref) =>
    execFileSync("git", ["rev-parse", ref], { cwd: originRepoDir }).toString().trim()

  const put = (path, body) =>
    fetch(`${baseUrl}${path}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    })

  beforeEach(async () => {
    originRepoDir = createTempDir()
    const helperRepoDir = createTempDir()
    const { git, commit } = createGitFunctions(helperRepoDir)
    git("init", "--bare", originRepoDir)
    git("clone", originRepoDir, helperRepoDir)
    baseHash = commit("file.json", BASE)
    git("push", "origin", "master")

    repo = new Repo(originRepoDir, createTempDir())
    await repo.init()

    const log = { info: jest.fn(), error: jest.fn() }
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

  test("adjacent edits answer 200 with the merge commit hash and keep both changes", async () => {
    const first = await put("/master/file", { fileContent: { ...BASE, fieldC: "changed" } })
    expect(first.status).toBe(200)

    const response = await put(`/${baseHash}`, {
      files: { file: { ...BASE, fieldD: "changed" } },
    })

    expect(response.status).toBe(200)
    const hash = response.headers.get("Git-Commit-Hash")
    expect(hash).toMatch(/^[0-9a-f]{40}$/)
    expect(originRev("master")).toBe(hash)
    const { data } = await repo.getData(hash, "file", false)
    expect(data).toEqual({ ...BASE, fieldC: "changed", fieldD: "changed" })
  })

  test("a real conflict answers 409 with a Merge conflict body and moves no ref", async () => {
    const first = await put("/master/file", { fileContent: { ...BASE, fieldC: "one" } })
    expect(first.status).toBe(200)
    const before = originRev("master")

    const response = await put(`/${baseHash}`, {
      files: { file: { ...BASE, fieldC: "two" } },
    })

    expect(response.status).toBe(409)
    expect(response.headers.get("Git-Commit-Hash")).toBeNull()
    const { error } = await response.json()
    expect(error).toMatch(/^Merge conflict\n\nfile\.json/)
    expect(originRev("master")).toBe(before)
  })

  test("a stale single-file write with a real conflict answers 409", async () => {
    await put("/master/file", { fileContent: { ...BASE, fieldC: "one" } })

    const response = await put(`/${baseHash}/file`, { fileContent: { ...BASE, fieldC: "two" } })

    expect(response.status).toBe(409)
    expect((await response.json()).error).toMatch(/^Merge conflict/)
  })

  test("an unknown commit hash answers 404", async () => {
    const before = originRev("master")

    const response = await put(`/${"0".repeat(40)}`, { files: { file: BASE } })

    expect(response.status).toBe(404)
    expect((await response.json()).error).toMatch(/^Branch or commit not found/)
    expect(originRev("master")).toBe(before)
  })
})
