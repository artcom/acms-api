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

    const newCommitHash = await repo.replaceDirectory("master", "master", "", "test", files)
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

    const newCommitHash = await repo.replaceDirectory("master", "master", "dir", "test", files)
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

  test("replace files on master parent with undefined update branch", async () => {
    const files = {
      nestedFile1: { foo: "bar" },
      nestedFile2: { foo: "baz" },
    }

    const newCommitHash = await repo.replaceDirectory("master", undefined, "dir", "test", files)
    const commitHashResult = await repo.getData(newCommitHash, "dir", true)

    expect(commitHashResult.data).toEqual(files)
    expect(commitHashResult.commitHash).toEqual(newCommitHash)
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

    expect(error.message).toMatch(/^Merge conflict/)
  })
})
