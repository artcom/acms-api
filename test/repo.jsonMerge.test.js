const { execFileSync } = require("child_process")
const Repo = require("../src/repo")

const { createGitFunctions, createTempDir } = require("./helpers")

const BASE = { fieldA: "a", fieldB: "b", fieldC: "c", fieldD: "d", fieldE: "e" }
const WITHOUT_B = Object.fromEntries(Object.entries(BASE).filter(([key]) => key !== "fieldB"))

describe("JSON-level merge of concurrent writes", () => {
  let originRepoDir
  let repo
  let baseHash

  const originRev = () =>
    execFileSync("git", ["rev-parse", "master"], { cwd: originRepoDir }).toString().trim()

  const show = (hash, path) =>
    execFileSync("git", ["show", `${hash}:${path}`], { cwd: repo.path }).toString()

  // starts a fresh origin holding only x.json with the given base content
  const setup = async (base) => {
    originRepoDir = createTempDir()
    const helperRepoDir = createTempDir()
    const { git, commit } = createGitFunctions(helperRepoDir)
    git("init", "--bare", originRepoDir)
    git("clone", originRepoDir, helperRepoDir)
    baseHash = commit("x.json", base)
    git("push", "origin", "master")

    repo = new Repo(originRepoDir, createTempDir())
    await repo.init()
  }

  // ours is a single-file write on the branch head, theirs a stale whole-tree write
  const mergeStale = async (ours, theirs) => {
    await repo.replaceFile("master", "master", "x", "test", ours)
    return repo.replaceDirectory(baseHash, "master", "", "test", { x: theirs })
  }

  const mergedData = async (hash) => (await repo.getData(hash, "x", false)).data

  describe("with consecutive fields", () => {
    beforeEach(() => setup(BASE))

    test("keeps both changes: single-file write first, stale whole-tree write second", async () => {
      const hash = await mergeStale({ ...BASE, fieldC: "changed" }, { ...BASE, fieldD: "changed" })

      expect(await mergedData(hash)).toEqual({ ...BASE, fieldC: "changed", fieldD: "changed" })
      expect(originRev()).toBe(hash)
    })

    test("keeps both changes: whole-tree write first, stale single-file write second", async () => {
      await repo.replaceDirectory(baseHash, "master", "", "test", {
        x: { ...BASE, fieldD: "changed" },
      })
      const hash = await repo.replaceFile(baseHash, "master", "x", "test", {
        ...BASE,
        fieldC: "changed",
      })

      expect(await mergedData(hash)).toEqual({ ...BASE, fieldC: "changed", fieldD: "changed" })
    })

    test("keeps both changes of two single-file writes", async () => {
      await repo.replaceFile("master", "master", "x", "test", { ...BASE, fieldC: "changed" })
      const hash = await repo.replaceFile(baseHash, "master", "x", "test", {
        ...BASE,
        fieldD: "changed",
      })

      expect(await mergedData(hash)).toEqual({ ...BASE, fieldC: "changed", fieldD: "changed" })
    })

    test("writes valid 2-space JSON without conflict markers", async () => {
      const hash = await mergeStale({ ...BASE, fieldC: "changed" }, { ...BASE, fieldD: "changed" })

      const raw = show(hash, "x.json")
      expect(raw).not.toMatch(/^(<<<<<<<|=======|>>>>>>>)/m)
      expect(raw).toBe(
        `${JSON.stringify({ ...BASE, fieldC: "changed", fieldD: "changed" }, null, 2)}\n`
      )
    })

    test("creates a merge commit with the branch head and the parent as parents", async () => {
      const headHash = await repo.replaceFile("master", "master", "x", "test", {
        ...BASE,
        fieldC: "changed",
      })
      const hash = await repo.replaceDirectory(baseHash, "master", "", "test", {
        x: { ...BASE, fieldD: "changed" },
      })

      const parents = execFileSync("git", ["rev-list", "--parents", "-n", "1", hash], {
        cwd: repo.path,
      })
        .toString()
        .trim()
        .split(" ")
      expect(parents).toHaveLength(3)
      expect(parents).toContain(headHash)
    })

    test("rejects the same field changed to different values with 409 and moves no ref", async () => {
      await repo.replaceFile("master", "master", "x", "test", { ...BASE, fieldC: "one" })
      const before = originRev()

      const error = await repo
        .replaceDirectory(baseHash, "master", "", "test", { x: { ...BASE, fieldC: "two" } })
        .catch((e) => e)

      expect(error.httpCode).toBe(409)
      expect(error.message).toMatch(/^Merge conflict\n\nx\.json/)
      expect(originRev()).toBe(before)
    })

    test("accepts the same field changed to the same value", async () => {
      const hash = await mergeStale({ ...BASE, fieldC: "same" }, { ...BASE, fieldC: "same" })

      expect(await mergedData(hash)).toEqual({ ...BASE, fieldC: "same" })
    })

    test("rejects a key edited on one side and deleted on the other with 409", async () => {
      const edited = { ...BASE, fieldB: "edited" }

      const error = await mergeStale(WITHOUT_B, edited).catch((e) => e)
      expect(error.httpCode).toBe(409)
      expect(error.message).toMatch(/^Merge conflict\n\nx\.json/)
    })

    test("rejects a key deleted on one side and edited on the other with 409", async () => {
      const error = await mergeStale({ ...BASE, fieldB: "edited" }, WITHOUT_B).catch((e) => e)

      expect(error.httpCode).toBe(409)
    })

    test("applies a deletion on one side when the other side left the key untouched", async () => {
      const hash = await mergeStale(WITHOUT_B, { ...BASE, fieldD: "changed" })

      expect(await mergedData(hash)).toEqual({ ...WITHOUT_B, fieldD: "changed" })
    })

    test("applies a deletion of the stale side when the head left the key untouched", async () => {
      const hash = await mergeStale({ ...BASE, fieldD: "changed" }, WITHOUT_B)

      expect(await mergedData(hash)).toEqual({ ...WITHOUT_B, fieldD: "changed" })
    })
  })

  describe("with edits git merges cleanly line by line", () => {
    beforeEach(() => setup(BASE))

    test("rejects a key added with different values at distant lines with 409", async () => {
      await repo.replaceFile("master", "master", "x", "test", { x: 1, ...BASE })
      const before = originRev()

      const error = await repo
        .replaceDirectory(baseHash, "master", "", "test", { x: { ...BASE, x: 2 } })
        .catch((e) => e)

      expect(error.httpCode).toBe(409)
      expect(error.message).toBe("Merge conflict\n\nx.json\n\nconflicting changes to the same keys")
      expect(originRev()).toBe(before)
    })

    test("merges distant edits per key into 2-space JSON", async () => {
      const hash = await mergeStale({ ...BASE, fieldA: "changed" }, { ...BASE, fieldE: "changed" })

      expect(show(hash, "x.json")).toBe(
        `${JSON.stringify({ ...BASE, fieldA: "changed", fieldE: "changed" }, null, 2)}\n`
      )
    })
  })

  describe("with a long array", () => {
    beforeEach(() => setup({ l: [1, 2, 3, 4, 5, 6] }))

    test("rejects distant elements changed on both sides with 409", async () => {
      const error = await mergeStale({ l: [9, 2, 3, 4, 5, 6] }, { l: [1, 2, 3, 4, 5, 8] }).catch(
        (e) => e
      )

      expect(error.httpCode).toBe(409)
      expect(error.message).toMatch(/^Merge conflict\n\nx\.json\n\n/)
    })
  })

  describe("with two files", () => {
    beforeEach(async () => {
      originRepoDir = createTempDir()
      const helperRepoDir = createTempDir()
      const { git, commit } = createGitFunctions(helperRepoDir)
      git("init", "--bare", originRepoDir)
      git("clone", originRepoDir, helperRepoDir)
      commit("x.json", BASE)
      baseHash = commit("other.json", { foo: "bar" })
      git("push", "origin", "master")

      repo = new Repo(originRepoDir, createTempDir())
      await repo.init()
    })

    test("merges one file per key and keeps a clean change to the other file", async () => {
      await repo.replaceDirectory(baseHash, "master", "", "test", {
        x: { ...BASE, fieldC: "changed" },
        other: { foo: "changed" },
      })
      const hash = await repo.replaceDirectory(baseHash, "master", "", "test", {
        x: { ...BASE, fieldD: "changed" },
        other: { foo: "bar" },
      })

      expect(await mergedData(hash)).toEqual({ ...BASE, fieldC: "changed", fieldD: "changed" })
      expect(JSON.parse(show(hash, "other.json"))).toEqual({ foo: "changed" })
    })
  })

  describe("with arrays and nested objects", () => {
    const NESTED = { a: { b: 1, c: 2 }, list: [1, 2], other: 1 }
    beforeEach(() => setup(NESTED))

    test("rejects an array changed differently on both sides with 409", async () => {
      const error = await mergeStale(
        { ...NESTED, list: [1, 3] },
        { ...NESTED, list: [1, 4] }
      ).catch((e) => e)

      expect(error.httpCode).toBe(409)
    })

    test("takes an array changed on the head side only", async () => {
      const hash = await mergeStale({ ...NESTED, list: [9] }, { ...NESTED, other: 2 })

      expect(await mergedData(hash)).toEqual({ ...NESTED, list: [9], other: 2 })
    })

    test("takes an array changed on the stale side only", async () => {
      const hash = await mergeStale({ ...NESTED, other: 2 }, { ...NESTED, list: [9] })

      expect(await mergedData(hash)).toEqual({ ...NESTED, list: [9], other: 2 })
    })

    test("merges nested objects per key", async () => {
      const hash = await mergeStale(
        { ...NESTED, a: { b: 10, c: 2 } },
        { ...NESTED, a: { b: 1, c: 20 } }
      )

      expect(await mergedData(hash)).toEqual({ ...NESTED, a: { b: 10, c: 20 } })
    })

    test("rejects a nested key changed to different values with 409", async () => {
      const error = await mergeStale(
        { ...NESTED, a: { b: 10, c: 2 } },
        { ...NESTED, a: { b: 11, c: 2 } }
      ).catch((e) => e)

      expect(error.httpCode).toBe(409)
    })

    test("rejects an object changed to a scalar on one side and edited on the other with 409", async () => {
      const error = await mergeStale({ ...NESTED, a: { b: 10, c: 2 } }, { ...NESTED, a: 5 }).catch(
        (e) => e
      )

      expect(error.httpCode).toBe(409)
    })

    test("keeps different keys added on both sides", async () => {
      const hash = await mergeStale({ ...NESTED, newOne: 1 }, { ...NESTED, newTwo: 2 })

      expect(await mergedData(hash)).toEqual({ ...NESTED, newOne: 1, newTwo: 2 })
    })

    test("keeps a key added with the same value on both sides once", async () => {
      const hash = await mergeStale({ ...NESTED, added: 1 }, { ...NESTED, added: 1 })

      const raw = show(hash, "x.json")
      expect(JSON.parse(raw)).toEqual({ ...NESTED, added: 1 })
      expect(raw.match(/"added"/g)).toHaveLength(1)
    })

    test("rejects a key added with different values on both sides with 409", async () => {
      const error = await mergeStale({ ...NESTED, added: 1 }, { ...NESTED, added: 2 }).catch(
        (e) => e
      )

      expect(error.httpCode).toBe(409)
    })
  })

  describe("with a base file holding a comment", () => {
    const RAW = `{
  "fieldA": "a",
  "fieldB": "b",
  "fieldC": "c",
  // a comment
  "fieldD": "d",
  "fieldE": "e"
}
`
    const FIELDS = BASE
    let helper

    beforeEach(async () => {
      originRepoDir = createTempDir()
      const helperRepoDir = createTempDir()
      helper = createGitFunctions(helperRepoDir)
      helper.git("init", "--bare", originRepoDir)
      helper.git("clone", originRepoDir, helperRepoDir)
      baseHash = helper.commitRaw("x.json", RAW)
      helper.git("push", "origin", "master")

      repo = new Repo(originRepoDir, createTempDir())
      await repo.init()
    })

    test("merges per key, since the base is only read", async () => {
      await repo.replaceFile("master", "master", "x", "test", { k1: 1, ...FIELDS })

      const hash = await repo.replaceDirectory(baseHash, "master", "", "test", {
        x: { ...FIELDS, k2: 2 },
      })

      expect(await mergedData(hash)).toEqual({ k1: 1, ...FIELDS, k2: 2 })
    })

    test("rejects a key added with different values at distant lines with 409", async () => {
      await repo.replaceFile("master", "master", "x", "test", { k: 1, ...FIELDS })
      const before = originRev()

      const error = await repo
        .replaceDirectory(baseHash, "master", "", "test", { x: { ...FIELDS, k: 2 } })
        .catch((e) => e)

      expect(error.httpCode).toBe(409)
      expect(error.message).toBe("Merge conflict\n\nx.json\n\nconflicting changes to the same keys")
      expect(originRev()).toBe(before)
    })

    test("keeps the git conflict report with 409 when a side still has a comment", async () => {
      helper.commitRaw("x.json", RAW.replace('"b"', '"one"'))
      helper.git("push", "origin", "master")
      const before = originRev()

      const error = await repo
        .replaceDirectory(baseHash, "master", "", "test", {
          x: { ...BASE, fieldC: "two" },
        })
        .catch((e) => e)

      expect(error.httpCode).toBe(409)
      expect(error.message).toMatch(/^Merge conflict\n\nx\.json/)
      expect(error.message).toContain("<<<<<<< ours")
      expect(originRev()).toBe(before)
    })
  })

  describe("with a file in a subdirectory", () => {
    beforeEach(async () => {
      originRepoDir = createTempDir()
      const helperRepoDir = createTempDir()
      const { git, commit } = createGitFunctions(helperRepoDir)
      git("init", "--bare", originRepoDir)
      git("clone", originRepoDir, helperRepoDir)
      baseHash = commit("dir/sub/x.json", BASE)
      git("push", "origin", "master")

      repo = new Repo(originRepoDir, createTempDir())
      await repo.init()
    })

    test("merges neighbouring-line edits per key", async () => {
      await repo.replaceFile("master", "master", "dir/sub/x", "test", {
        ...BASE,
        fieldC: "changed",
      })

      const hash = await repo.replaceDirectory(baseHash, "master", "dir", "test", {
        "sub/x": { ...BASE, fieldD: "changed" },
      })

      expect((await repo.getData(hash, "dir/sub/x", false)).data).toEqual({
        ...BASE,
        fieldC: "changed",
        fieldD: "changed",
      })
    })

    test("rejects a git-clean key collision with 409 naming the file", async () => {
      await repo.replaceFile("master", "master", "dir/sub/x", "test", { x: 1, ...BASE })
      const before = originRev()

      const error = await repo
        .replaceDirectory(baseHash, "master", "dir", "test", {
          "sub/x": { ...BASE, x: 2 },
        })
        .catch((e) => e)

      expect(error.httpCode).toBe(409)
      expect(error.message).toBe(
        "Merge conflict\n\ndir/sub/x.json\n\nconflicting changes to the same keys"
      )
      expect(originRev()).toBe(before)
    })
  })
})
