const mergeJson = require("../src/mergeJson")

describe("mergeJson", () => {
  test("take both changes to different keys", () => {
    const base = { a: 1, b: 2, c: 3 }

    expect(mergeJson(base, { a: 1, b: 20, c: 3 }, { a: 1, b: 2, c: 30 })).toEqual({
      ok: true,
      value: { a: 1, b: 20, c: 30 },
    })
  })

  test("take the same change on both sides once", () => {
    expect(mergeJson({ a: 1 }, { a: 2 }, { a: 2 })).toEqual({ ok: true, value: { a: 2 } })
  })

  test("conflict on the same key changed to different values", () => {
    expect(mergeJson({ a: 1 }, { a: 2 }, { a: 3 })).toEqual({ ok: false })
  })

  test("keep different keys added on both sides", () => {
    const result = mergeJson({ a: 1 }, { a: 1, b: 2 }, { a: 1, c: 3 })

    expect(result).toEqual({ ok: true, value: { a: 1, b: 2, c: 3 } })
    expect(Object.keys(result.value)).toEqual(["a", "b", "c"])
  })

  test("keep the same key added with an equal value once", () => {
    expect(mergeJson({}, { b: { x: 1 } }, { b: { x: 1 } })).toEqual({
      ok: true,
      value: { b: { x: 1 } },
    })
  })

  test("conflict on the same key added with different objects", () => {
    expect(mergeJson({}, { b: { x: 1 } }, { b: { y: 2 } })).toEqual({ ok: false })
  })

  test("merge nested objects per key", () => {
    const base = { a: { b: 1, c: 1 }, d: 1 }

    expect(mergeJson(base, { a: { b: 2, c: 1 }, d: 1 }, { a: { b: 1, c: 2 }, d: 1 })).toEqual({
      ok: true,
      value: { a: { b: 2, c: 2 }, d: 1 },
    })
  })

  test("conflict on a nested key changed to different values", () => {
    const base = { a: { b: 1 } }

    expect(mergeJson(base, { a: { b: 2 } }, { a: { b: 3 } })).toEqual({ ok: false })
  })

  test.each([
    ["ours", { b: 2 }, { a: 2, b: 1 }],
    ["theirs", { a: 2, b: 1 }, { b: 2 }],
  ])("conflict on edit vs delete of a key, deleted in %s", (_, ours, theirs) => {
    expect(mergeJson({ a: 1, b: 1 }, ours, theirs)).toEqual({ ok: false })
  })

  test.each([
    ["ours", { b: 2 }, { a: 1, b: 1 }, { b: 2 }],
    ["theirs", { a: 1, b: 1 }, { b: 2 }, { b: 2 }],
  ])("apply a deletion in %s against an untouched key", (_, ours, theirs, expected) => {
    expect(mergeJson({ a: 1, b: 1 }, ours, theirs)).toEqual({ ok: true, value: expected })
  })

  test("conflict on arrays changed differently on both sides", () => {
    expect(mergeJson({ a: [1, 2] }, { a: [1, 2, 3] }, { a: [0, 1, 2] })).toEqual({ ok: false })
  })

  test("take an array changed on one side only", () => {
    expect(mergeJson({ a: [1, 2], b: 1 }, { a: [1, 2], b: 2 }, { a: [2], b: 1 })).toEqual({
      ok: true,
      value: { a: [2], b: 2 },
    })
  })

  test("conflict on an object vs scalar type change", () => {
    expect(mergeJson({ a: { b: 1 } }, { a: { b: 2 } }, { a: "scalar" })).toEqual({ ok: false })
  })

  test("conflict on top-level scalars changed differently", () => {
    expect(mergeJson(1, 2, 3)).toEqual({ ok: false })
  })

  test("keep null values distinct from missing keys", () => {
    expect(mergeJson({ a: 1 }, { a: null }, { a: 1, b: null })).toEqual({
      ok: true,
      value: { a: null, b: null },
    })
  })

  test("keep a __proto__ key as an own property", () => {
    const base = JSON.parse('{ "a": 1 }')
    const ours = JSON.parse('{ "a": 2 }')
    const theirs = JSON.parse('{ "a": 1, "__proto__": { "polluted": true } }')

    const result = mergeJson(base, ours, theirs)

    expect(result.ok).toBe(true)
    expect(Object.prototype.hasOwnProperty.call(result.value, "__proto__")).toBe(true)
    expect(result.value.polluted).toBeUndefined()
    expect(JSON.stringify(result.value)).toBe('{"a":2,"__proto__":{"polluted":true}}')
  })
})
