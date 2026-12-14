const Git = require("nodegit")
const Repo = require("../src/repo")
const { createTempDir } = require("./helpers")

describe("Repo.init", () => {
  afterEach(() => {
    jest.useRealTimers()
    jest.restoreAllMocks()
  })

  test("logs a failed clone with the message first and the reason, then retries", async () => {
    jest.useFakeTimers()
    const cloned = {}
    jest
      .spyOn(Git.Clone, "clone")
      .mockRejectedValueOnce(new Error("boom"))
      .mockResolvedValueOnce(cloned)
    const log = { info: jest.fn() }

    const init = new Repo("unused", createTempDir()).init(log)
    await jest.advanceTimersByTimeAsync(10000)

    expect(await init).toBe(cloned)
    expect(log.info).toHaveBeenCalledTimes(1)
    expect(log.info).toHaveBeenCalledWith("Query failed. Retrying in 10000ms...", { error: "boom" })
  })
})
