const express = require("express")
const fse = require("fs-extra")
const http = require("http")
const nodePath = require("path")
const { execFileSync } = require("child_process")
const Repo = require("../src/repo")
const routes = require("../src/routes")

const { copyAll, createGitFunctions, createTempDir } = require("./helpers")

const EXPECTED_ERROR =
  "Outdated client: whole-tree writes need a commit hash as parent. Reload the ACMS UI."

describe("PUT routes", () => {
  let originRepoDir
  let originRepoDirCopy
  let masterCommitHash
  let repo
  let log
  let server
  let baseUrl

  const originRev = (ref) =>
    execFileSync("git", ["rev-parse", ref], { cwd: originRepoDirCopy }).toString().trim()

  const put = (path, body) =>
    fetch(`${baseUrl}${path}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    })

  const del = (path, body) =>
    fetch(`${baseUrl}${path}`, {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    })

  // sends path as is, unlike fetch, which removes dot segments before sending
  const rawRequest = (method, path, body) =>
    new Promise((resolve, reject) => {
      const data = JSON.stringify(body)
      const request = http.request(
        {
          host: "127.0.0.1",
          port: server.address().port,
          path,
          method,
          // a DELETE body is only sent with an explicit length
          headers: {
            "Content-Type": "application/json",
            "Content-Length": Buffer.byteLength(data),
          },
        },
        (response) => {
          let text = ""
          response.setEncoding("utf-8")
          response.on("data", (chunk) => (text += chunk))
          response.on("end", () =>
            resolve({
              status: response.statusCode,
              headers: { get: (name) => response.headers[name.toLowerCase()] || null },
              json: async () => JSON.parse(text),
            })
          )
        }
      )
      request.on("error", reject)
      request.end(data)
    })
  const rawPut = (path, body) => rawRequest("PUT", path, body)
  const rawDelete = (path, body) => rawRequest("DELETE", path, body)

  beforeAll(() => {
    originRepoDir = createTempDir()
    const helperRepoDir = createTempDir()
    const { git, commit } = createGitFunctions(helperRepoDir)

    git("init", "--bare", originRepoDir)
    git("clone", originRepoDir, helperRepoDir)

    commit("rootFile.json", { foo: "bar" })
    masterCommitHash = commit("dir/nestedFile1.json", { foo: "bar" })
    git("push", "origin", "master")

    git("branch", "branch")
    git("checkout", "branch")
    commit("dir/nestedFile2.json", { foo: "bar" })
    git("push", "origin", "branch")

    git("checkout", "master")
    git("checkout", "-b", "pair")
    commit("both.json", { old: "flat" })
    commit("both/index.json", { old: "index" })
    git("push", "origin", "pair")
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

  describe.each(["master", "branch"])("whole-tree write against branch %s", (branch) => {
    test("is rejected with 409 and creates no commit", async () => {
      const masterBefore = originRev("master")
      const branchBefore = originRev("branch")

      const response = await put(`/${branch}`, { files: { rootFile: { foo: "baz" } } })

      expect(response.status).toBe(409)
      expect(await response.json()).toEqual({ error: EXPECTED_ERROR })
      expect(originRev("master")).toBe(masterBefore)
      expect(originRev("branch")).toBe(branchBefore)
    })
  })

  test("whole-tree write against a branch created on origin after init is rejected with 409", async () => {
    const helperDir = createTempDir()
    const { git, commit } = createGitFunctions(helperDir)
    git("clone", originRepoDirCopy, helperDir)
    git("checkout", "-b", "fresh")
    commit("dir/nestedFile3.json", { foo: "bar" })
    git("push", "origin", "fresh")

    const masterBefore = originRev("master")
    const freshBefore = originRev("fresh")

    const response = await put("/fresh", { files: { rootFile: { foo: "baz" } } })

    expect(response.status).toBe(409)
    expect(await response.json()).toEqual({ error: EXPECTED_ERROR })
    expect(originRev("master")).toBe(masterBefore)
    expect(originRev("fresh")).toBe(freshBefore)

    // the lock was released, so later requests still work
    const next = await put("/master/rootFile", { fileContent: { foo: "baz" } })
    expect(next.status).toBe(200)
  })

  test("whole-tree write against a commit hash succeeds", async () => {
    const files = { rootFile: { foo: "baz" }, "dir/nestedFile1": { foo: "bar" } }

    const response = await put(`/${masterCommitHash}`, { files })

    expect(response.status).toBe(200)
    const newHash = response.headers.get("Git-Commit-Hash")
    expect(newHash).toMatch(/^[0-9a-f]{40}$/)
    const result = await repo.getData(newHash, "", true)
    expect(result.data).toEqual(files)
  })

  test("whole-tree write against a commit hash still updates the branch as before", async () => {
    const response = await put(`/${masterCommitHash}`, {
      files: { rootFile: { foo: "baz" } },
      updateBranch: "master",
    })

    const newHash = response.headers.get("Git-Commit-Hash")
    expect(response.status).toBe(200)
    expect(originRev("master")).toBe(newHash)
  })

  test("fileContent write against a branch succeeds", async () => {
    const response = await put("/master/rootFile", { fileContent: { foo: "baz" } })

    expect(response.status).toBe(200)
    const newHash = response.headers.get("Git-Commit-Hash")
    const result = await repo.getData(newHash, "rootFile", false)
    expect(result.data).toEqual({ foo: "baz" })
  })

  test("delete of a file changed on the branch since the parent commit gives 409", async () => {
    const changed = await put("/master/rootFile", { fileContent: { foo: "baz" } })
    expect(changed.status).toBe(200)
    const masterBefore = originRev("master")

    const response = await fetch(`${baseUrl}/${masterCommitHash}`, {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ file: "rootFile" }),
    })

    expect(response.status).toBe(409)
    const { error } = await response.json()
    expect(error).toMatch(/^Merge conflict\n\nrootFile\.json/)
    expect(originRev("master")).toBe(masterBefore)
  })

  test("missing files and fileContent still gives 500", async () => {
    const response = await put("/master", { author: "test" })

    expect(response.status).toBe(500)
  })

  test("fileContent write to a node stored as both X.json and X/index.json gives 409", async () => {
    const refs = ["master", "branch", "pair"]
    const before = refs.map(originRev)

    const response = await put("/pair/both", { fileContent: { foo: "baz" }, updateBranch: "pair" })

    expect(response.status).toBe(409)
    const { error } = await response.json()
    expect(error).toContain("both.json")
    expect(error).toContain("both/index.json")
    expect(response.headers.get("Git-Commit-Hash")).toBeNull()
    expect(refs.map(originRev)).toEqual(before)
  })

  test("fileContent write to a node in a directory of child files creates X/index.json", async () => {
    const response = await put("/master/dir", { fileContent: { foo: "baz" } })

    expect(response.status).toBe(200)
    const newHash = response.headers.get("Git-Commit-Hash")
    const files = execFileSync("git", ["ls-tree", "-r", "--name-only", newHash], {
      cwd: originRepoDirCopy,
    })
      .toString()
      .split("\n")
    expect(files).toContain("dir/index.json")
    expect(files).not.toContain("dir.json")
  })

  test.each([
    ["/master/..%2F<sibling>%2Fx", (sibling) => `../${sibling}/x`, put],
    ["/master/%2e%2e%2F<sibling>%2Fx", (sibling) => `../${sibling}/x`, put],
    ["/master/a/../../<sibling>/x", (sibling) => `../${sibling}/x`, rawPut],
    ["/master/.git/foo", () => ".git/foo", put],
    ["/master/dir/.hidden", () => "dir/.hidden", put],
  ])("fileContent write to %s gives 400 and creates no commit", async (url, toPath, send) => {
    // a sibling of the working directory, as both are created in the same temp directory
    const siblingDir = createTempDir()
    const sibling = nodePath.basename(siblingDir)
    const refs = ["master", "branch", "pair"]
    const before = refs.map(originRev)

    const response = await send(url.replace("<sibling>", sibling), {
      fileContent: { foo: "baz" },
    })

    expect(response.status).toBe(400)
    expect(await response.json()).toEqual({ error: `Invalid path: '${toPath(sibling)}'` })
    expect(response.headers.get("Git-Commit-Hash")).toBeNull()
    expect(refs.map(originRev)).toEqual(before)
    expect(fse.existsSync(`${siblingDir}/x.json`)).toBe(false)

    // the lock was released, so later requests still work
    const next = await put("/master/rootFile", { fileContent: { foo: "baz" } })
    expect(next.status).toBe(200)
  })

  test.each([
    ["/master/..%2F<sibling>", { file: "x" }, "../<sibling>/x", del],
    ["/master/%2e%2e%2F<sibling>", { file: "x" }, "../<sibling>/x", del],
    ["/master/a/../../<sibling>", { file: "x" }, "../<sibling>/x", rawDelete],
    ["/master/..%2F<sibling>", { directory: "x" }, "../<sibling>/x", del],
    ["/master/dir", { file: ["../../<sibling>/x"] }, "dir/../../<sibling>/x", del],
    ["/master", { directory: ".git" }, ".git", del],
    ["/master", { directory: ".git/refs" }, ".git/refs", del],
    ["/master/.git", { directory: "refs" }, ".git/refs", del],
    ["/master/dir", { file: ".hidden" }, "dir/.hidden", del],
    ["/master/dir", { directory: ".hidden" }, "dir/.hidden", del],
    ["/master", { directory: "." }, ".", del],
    ["/master", { directory: "dir/.." }, "dir/..", del],
  ])("delete %s with %j gives 400 and creates no commit", async (url, body, path, send) => {
    // a sibling of the working directory, as both are created in the same temp directory
    const siblingDir = createTempDir()
    const sibling = nodePath.basename(siblingDir)
    fse.writeFileSync(`${siblingDir}/x.json`, '{ "sibling": true }')
    const refs = ["master", "branch", "pair"]
    const before = refs.map(originRev)
    const refsBefore = fse.readdirSync(`${repo.path}/.git/refs`)
    const withSibling = (value) =>
      Array.isArray(value)
        ? value.map(withSibling)
        : typeof value === "string"
        ? value.replace("<sibling>", sibling)
        : value

    const response = await send(withSibling(url), {
      file: withSibling(body.file),
      directory: withSibling(body.directory),
    })

    expect(response.status).toBe(400)
    expect(await response.json()).toEqual({ error: `Invalid path: '${withSibling(path)}'` })
    expect(response.headers.get("Git-Commit-Hash")).toBeNull()
    expect(refs.map(originRev)).toEqual(before)
    expect(fse.readFileSync(`${siblingDir}/x.json`, "utf-8")).toBe('{ "sibling": true }')
    expect(fse.readdirSync(`${repo.path}/.git/refs`)).toEqual(refsBefore)
    expect(fse.existsSync(`${repo.path}/rootFile.json`)).toBe(true)

    // the lock was released, so later requests still work
    const next = await del("/master", { file: "rootFile" })
    expect(next.status).toBe(200)
    expect(originRev("master")).toBe(next.headers.get("Git-Commit-Hash"))
  })

  test("logs the request with the message first and flat meta", async () => {
    const response = await put("/master/rootFile", { fileContent: { foo: "baz" } })

    expect(response.status).toBe(200)
    expect(log.info).toHaveBeenCalledWith("Put request received", {
      providedAuthor: undefined,
      ip: expect.any(String),
      parentVersion: "master",
      providedPath: "rootFile",
      updateBranch: "master",
    })
  })

  test("logs a failed request with the message first and the error", async () => {
    const response = await put("/master", { files: { rootFile: { foo: "baz" } } })

    expect(response.status).toBe(409)
    expect(log.error).toHaveBeenCalledTimes(1)
    expect(log.error).toHaveBeenCalledWith("Put request failed", {
      error: expect.objectContaining({ message: EXPECTED_ERROR, httpCode: 409 }),
    })
  })
})
