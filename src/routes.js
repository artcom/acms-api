const express = require("express")
const Path = require("path")

const { replaceValuesWithVariables } = require("./variables")

const WHOLE_TREE_BRANCH_ERROR =
  "Outdated client: whole-tree writes need a commit hash as parent. Reload the ACMS UI."

module.exports = function routes(repo, log) {
  return new express.Router()
    .get("/.health", getHealth)
    .get("/:version", getData)
    .get("/:version/*", getData)
    .put("/:parentVersion", putData)
    .put("/:parentVersion/*", putData)
    .delete("/:parentVersion", deleteData)
    .delete("/:parentVersion/*", deleteData)

  async function getHealth(request, response) {
    response.sendStatus(200)
  }

  async function getData({ ip, params, query }, response) {
    const listFiles = query.listFiles === "true"
    const path = params[0] || ""
    const version = params.version

    log.info("Get request received", { ip, version, path, listFiles })

    try {
      const { commitHash, data } = await repo.getData(version, path, listFiles)

      response.setHeader("Git-Commit-Hash", commitHash)
      response.json(data)
    } catch (error) {
      log.error({ error })
      response.status(error.httpCode || 500).json({ error: error.message })
    }
  }

  async function putData({ body, ip, params }, response) {
    try {
      const providedPath = params[0] || ""
      const parentVersion = params.parentVersion

      const {
        author: providedAuthor,
        fileContent,
        files,
        updateBranch = "master",
      } = JSON.parse(replaceValuesWithVariables(body))

      log.info(
        { providedAuthor, ip, parentVersion, providedPath, updateBranch },
        "Put request received",
      )

      const { dir, base } = Path.parse(providedPath)
      const path = Path.join(dir, base)
      const author = `${providedAuthor || "Request"} from ${ip}`

      let commitHash
      if (files) {
        if (await isBranch(parentVersion)) {
          log.info({ parentVersion }, "Rejected whole-tree write against a branch")
          response.status(409).json({ error: WHOLE_TREE_BRANCH_ERROR })
          return
        }

        commitHash = await repo.replaceDirectory(parentVersion, updateBranch, path, author, files)
      } else {
        if (fileContent) {
          commitHash = await repo.replaceFile(
            parentVersion,
            updateBranch,
            path,
            author,
            fileContent,
          )
        } else {
          throw new Error("Missing 'files' or 'fileContent'")
        }
      }

      response.setHeader("Git-Commit-Hash", commitHash)
      response.end()
    } catch (error) {
      log.error({ error })
      response.status(500).json({ error: error.message })
    }
  }

  function isBranch(version) {
    return repo.repo.getReferenceCommit(`refs/remotes/origin/${version}`).then(
      () => true,
      () => false,
    )
  }

  async function deleteData({ body, ip, params }, response) {
    try {
      const providedPath = params[0] || ""
      const parentVersion = params.parentVersion

      const { author: providedAuthor, directory, file, updateBranch = "master" } = JSON.parse(body)

      log.info(
        { providedAuthor, ip, parentVersion, providedPath, updateBranch },
        "Delete request received",
      )

      const { dir, base } = Path.parse(providedPath)
      const path = Path.join(dir, base)
      const author = `${providedAuthor || "Request"} from ${ip}`

      let commitHash
      if (file) {
        commitHash = await repo.deleteFile(parentVersion, updateBranch, path, author, file)
      } else {
        if (directory) {
          commitHash = await repo.deleteDirectory(
            parentVersion,
            updateBranch,
            path,
            author,
            directory,
          )
        } else {
          throw new Error("Missing 'file' or 'directory'")
        }
      }

      response.setHeader("Git-Commit-Hash", commitHash)
      response.end()
    } catch (error) {
      log.error({ error })
      response.status(500).json({ error: error.message })
    }
  }
}
