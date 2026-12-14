const express = require("express")
const fse = require("fs-extra")
const nodePath = require("path")
const { execFileSync } = require("child_process")
const Repo = require("../src/repo")
const routes = require("../src/routes")

const { copyAll, createGitFunctions, createTempDir } = require("./helpers")

describe("DELETE routes", () => {
  let originRepoDir
  let originRepoDirCopy
  let outsideDir
  let repo
  let log
  let server
  let baseUrl

  const originRev = () =>
    execFileSync("git", ["rev-parse", "master"], { cwd: originRepoDirCopy }).toString().trim()
  const lsTree = (hash) =>
    execFileSync("git", ["ls-tree", "-r", "--name-only", hash], { cwd: originRepoDirCopy })
      .toString()
      .trim()
      .split("\n")

  const del = (path, body) =>
    fetch(`${baseUrl}${path}`, {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    })

  beforeAll(() => {
    originRepoDir = createTempDir()
    outsideDir = createTempDir()
    const helperRepoDir = createTempDir()
    const { git, commit } = createGitFunctions(helperRepoDir)

    git("init", "--bare", originRepoDir)
    git("clone", originRepoDir, helperRepoDir)

    fse.outputFileSync(`${outsideDir}/sub/secret.json`, '{ "outside": true }')
    commit("rootFile.json", { foo: "bar" })
    commit("dir/nestedFile1.json", { foo: "bar" })
    commit("dir/other.json", { foo: "bar" })
    commit("dir/sub/x.json", { foo: "bar" })
    commit("a/b/c.json", { foo: "bar" })
    commit("{a,b}/f.json", { foo: "bar" })
    commit("x[1].json", { foo: "bar" })
    fse.symlinkSync(outsideDir, `${helperRepoDir}/linkedDir`)
    fse.symlinkSync(".git", `${helperRepoDir}/dotLink`)
    fse.symlinkSync("dir", `${helperRepoDir}/insideLink`)
    fse.symlinkSync("other.json", `${helperRepoDir}/dir/insideFileLink.json`)
    fse.symlinkSync(`${outsideDir}/missing.json`, `${helperRepoDir}/dir/dangling.json`)
    fse.symlinkSync("..", `${helperRepoDir}/dir/up`)
    fse.symlinkSync(`${outsideDir}/missingDir`, `${helperRepoDir}/dangling`)
    git(
      "add",
      "linkedDir",
      "dotLink",
      "insideLink",
      "dir/insideFileLink.json",
      "dir/dangling.json",
      "dir/up",
      "dangling"
    )
    git("commit", "--message", "Add symlinks")
    git("push", "origin", "master")
  })

  beforeEach(async () => {
    fse.outputFileSync(`${outsideDir}/sub/secret.json`, '{ "outside": true }')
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

  test.each([
    ["/master/dir", { file: "nestedFile1" }, "dir/nestedFile1.json"],
    ["/master/dir", { file: "sub/x" }, "dir/sub/x.json"],
    ["/master", { directory: "a/b" }, "a/b/c.json"],
    ["/master/insideLink", { file: "other" }, "dir/other.json"],
    ["/master", { directory: "a/" }, "a/b/c.json"],
    ["/master", { directory: "dir/./" }, "dir/other.json"],
    ["/master", { directory: "{a,b}" }, "{a,b}/f.json"],
    ["/master", { file: "x[1]" }, "x[1].json"],
    ["/master", { file: "/dir/other" }, "dir/other.json"],
    ["/master", { directory: "/a/b" }, "a/b/c.json"],
    ["/master//dir", { file: "nestedFile1" }, "dir/nestedFile1.json"],
    ["/master//dir", { directory: "sub" }, "dir/sub/x.json"],
  ])("delete %s with %j deletes and commits", async (url, body, removed) => {
    const response = await del(url, body)

    expect(response.status).toBe(200)
    const hash = response.headers.get("Git-Commit-Hash")
    expect(hash).toBe(originRev())
    expect(lsTree(hash)).not.toContain(removed)
    expect(lsTree(hash)).toContain("rootFile.json")
  })

  test.each([
    ["file", { file: "missing" }],
    ["directory", { directory: "missing" }],
  ])("delete of a nonexistent %s answers with the parent hash and no commit", async (_, body) => {
    const before = originRev()

    const response = await del("/master/dir", body)

    expect(response.status).toBe(200)
    expect(response.headers.get("Git-Commit-Hash")).toBe(before)
    expect(originRev()).toBe(before)
  })

  test.each([
    ["/master", { directory: "linkedDir" }, "linkedDir"],
    ["/master", { directory: "insideLink" }, "insideLink"],
    ["/master/dir", { file: "insideFileLink" }, "dir/insideFileLink"],
    ["/master/dir", { file: "dangling" }, "dir/dangling"],
    ["/master/linkedDir/sub", { file: "secret" }, "linkedDir/sub/secret"],
    ["/master", { directory: "linkedDir/sub" }, "linkedDir/sub"],
    ["/master", { directory: "dotLink/refs" }, "dotLink/refs"],
    ["/master/dotLink", { file: "config" }, "dotLink/config"],
    ["/master/dir", { file: "x/" }, "dir/x/"],
    ["/master/dir", { file: ".hidden" }, "dir/.hidden"],
  ])("delete %s with %j gives 400 and touches nothing", async (url, body, path) => {
    const before = originRev()
    const refsBefore = fse.readdirSync(`${repo.path}/.git/refs`)

    const response = await del(url, body)

    expect(response.status).toBe(400)
    expect(await response.json()).toEqual({ error: `Invalid path: '${path}'` })
    expect(response.headers.get("Git-Commit-Hash")).toBeNull()
    expect(originRev()).toBe(before)
    expect(fse.readdirSync(`${repo.path}/.git/refs`)).toEqual(refsBefore)
    expect(fse.readFileSync(`${outsideDir}/sub/secret.json`, "utf-8")).toBe('{ "outside": true }')
    expect(fse.existsSync(`${repo.path}/.git/config`)).toBe(true)

    const next = await del("/master", { file: "rootFile" })
    expect(next.status).toBe(200)
    expect(lsTree(next.headers.get("Git-Commit-Hash"))).not.toContain("rootFile.json")
  })

  test.each([
    ["/master", { file: "<workdir>/linkedDir/sub/secret" }],
    ["/master", { directory: "<workdir>/linkedDir/sub" }],
    ["/master", { directory: "<workdir>/dotLink/refs" }],
    ["/master/<workdir>/linkedDir/sub", { file: "secret" }],
    ["/master/<workdir>/dotLink", { directory: "refs" }],
  ])("delete %s with %j stays below the tree and is a no-op", async (url, body) => {
    // repo.path is absolute, so <workdir> in the URL gives a leading '//' in the path
    const withWorkdir = (value) => value && value.replace("<workdir>", repo.path)
    const before = originRev()
    const refsBefore = fse.readdirSync(`${repo.path}/.git/refs`)

    const response = await del(withWorkdir(url), {
      file: withWorkdir(body.file),
      directory: withWorkdir(body.directory),
    })

    expect(response.status).toBe(200)
    expect(response.headers.get("Git-Commit-Hash")).toBe(before)
    expect(originRev()).toBe(before)
    expect(refsBefore.length).toBeGreaterThan(0)
    expect(fse.readdirSync(`${repo.path}/.git/refs`)).toEqual(refsBefore)
    expect(fse.existsSync(`${repo.path}/.git/config`)).toBe(true)
    expect(fse.readFileSync(`${outsideDir}/sub/secret.json`, "utf-8")).toBe('{ "outside": true }')
    expect(fse.lstatSync(`${repo.path}/linkedDir`).isSymbolicLink()).toBe(true)
    expect(fse.lstatSync(`${repo.path}/dotLink`).isSymbolicLink()).toBe(true)
  })

  test.each([
    ["/master", { directory: "insideLink/" }, "insideLink/", "insideLink"],
    ["/master", { directory: "insideLink//" }, "insideLink//", "insideLink"],
    ["/master", { directory: "dir/up/" }, "dir/up/", "dir/up"],
    ["/master/dir", { directory: "up/" }, "dir/up/", "dir/up"],
    ["/master", { directory: "dangling/" }, "dangling/", "dangling"],
    ["/master/dir", { file: "a\0b" }, "dir/a\0b", "insideLink"],
    ["/master", { directory: "a\0b" }, "a\0b", "insideLink"],
  ])("delete %s with %j gives 400 and keeps the link", async (url, body, path, link) => {
    const before = originRev()
    const refsBefore = fse.readdirSync(`${repo.path}/.git/refs`)

    const response = await del(url, body)

    expect(response.status).toBe(400)
    expect(await response.json()).toEqual({ error: `Invalid path: '${path}'` })
    expect(response.headers.get("Git-Commit-Hash")).toBeNull()
    expect(originRev()).toBe(before)
    expect(fse.readdirSync(`${repo.path}/.git/refs`)).toEqual(refsBefore)
    expect(fse.existsSync(`${repo.path}/.git/config`)).toBe(true)
    expect(fse.existsSync(`${repo.path}/rootFile.json`)).toBe(true)
    expect(fse.existsSync(`${repo.path}/dir/other.json`)).toBe(true)
    expect(fse.lstatSync(`${repo.path}/${link}`).isSymbolicLink()).toBe(true)

    const next = await del("/master", { file: "rootFile" })
    expect(next.status).toBe(200)
    expect(lsTree(next.headers.get("Git-Commit-Hash"))).not.toContain("rootFile.json")
  })

  test.each([
    ["/master", { directory: "{.git,zz}" }],
    ["/master", { directory: "{..,zz}/<sibling>/x.json" }],
    ["/master", { file: "{..,zz}/<sibling>/x" }],
    ["/master", { directory: "linked{Dir,zz}/sub/secret.json" }],
    ["/master", { directory: "*" }],
    ["/master/dir", { file: "*" }],
    ["/master", { directory: "linkedDir*/" }],
    ["/master", { directory: "[d]ir" }],
  ])("delete %s with %j takes the name literally and is a no-op", async (url, body) => {
    // a sibling of the working directory, as both are created in the same temp directory
    const siblingDir = createTempDir()
    const sibling = nodePath.basename(siblingDir)
    fse.writeFileSync(`${siblingDir}/x.json`, '{ "sibling": true }')
    const withSibling = (value) => value && value.replace("<sibling>", sibling)
    const before = originRev()
    const refsBefore = fse.readdirSync(`${repo.path}/.git/refs`)

    const response = await del(url, {
      file: withSibling(body.file),
      directory: withSibling(body.directory),
    })

    expect(response.status).toBe(200)
    expect(response.headers.get("Git-Commit-Hash")).toBe(before)
    expect(originRev()).toBe(before)
    expect(fse.readdirSync(`${repo.path}/.git/refs`)).toEqual(refsBefore)
    expect(fse.existsSync(`${repo.path}/.git/config`)).toBe(true)
    expect(fse.readFileSync(`${siblingDir}/x.json`, "utf-8")).toBe('{ "sibling": true }')
    expect(fse.readFileSync(`${outsideDir}/sub/secret.json`, "utf-8")).toBe('{ "outside": true }')
    expect(fse.existsSync(`${repo.path}/rootFile.json`)).toBe(true)
    expect(fse.existsSync(`${repo.path}/dir/other.json`)).toBe(true)
    expect(fse.lstatSync(`${repo.path}/linkedDir`).isSymbolicLink()).toBe(true)
    expect(fse.lstatSync(`${repo.path}/insideLink`).isSymbolicLink()).toBe(true)
  })

  test("logs the request with the message first and flat meta", async () => {
    const response = await del("/master/dir", { file: "nestedFile1" })

    expect(response.status).toBe(200)
    expect(log.info).toHaveBeenCalledWith("Delete request received", {
      providedAuthor: undefined,
      ip: expect.any(String),
      parentVersion: "master",
      providedPath: "dir",
      updateBranch: "master",
    })
  })

  test("logs a failed request with the message first and the error", async () => {
    const response = await del("/master", { directory: "linkedDir" })

    expect(response.status).toBe(400)
    expect(log.error).toHaveBeenCalledTimes(1)
    expect(log.error).toHaveBeenCalledWith("Delete request failed", {
      error: expect.objectContaining({ message: "Invalid path: 'linkedDir'", httpCode: 400 }),
    })
  })
})
