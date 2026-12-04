const { execFileSync } = require("child_process")
const fse = require("fs-extra")
const tmp = require("tmp")

module.exports.createTempDir = () => tmp.dirSync().name

module.exports.copyAll = (fromDir, toDir) => fse.copy(fromDir, toDir)

module.exports.createGitFunctions = (workingRepoDir) => {
  function git(...args) {
    return execFileSync("git", args, { cwd: workingRepoDir, stdio: "pipe" }).toString().trim()
  }

  function commit(filePath, content) {
    fse.outputJsonSync(`${workingRepoDir}/${filePath}`, content, { spaces: 2 })
    git("add", filePath)
    git("commit", "--message", `Add ${filePath}`)
    return git("log", "-n 1", "--pretty=format:%H")
  }

  function commitRaw(filePath, rawContent) {
    fse.outputFileSync(`${workingRepoDir}/${filePath}`, rawContent)
    git("add", filePath)
    git("commit", "--message", `Add ${filePath}`)
    return git("log", "-n 1", "--pretty=format:%H")
  }

  return { git, commit, commitRaw }
}
