const { isDeepStrictEqual } = require("util")

// marks a key absent on one side, so a deletion can be told apart from a null value
const MISSING = Symbol("missing")

// Three-way merges parsed JSON values per key. Nested objects are merged recursively, arrays and
// scalars as a whole. Returns { ok: true, value } or { ok: false } if both sides changed the same
// value differently, including edit vs delete and differing adds of the same key.
// Merged keys keep the order of ours, followed by the keys only theirs added.
module.exports = function mergeJson(base, ours, theirs) {
  if (isDeepStrictEqual(ours, theirs)) {
    return { ok: true, value: ours }
  }
  if (isDeepStrictEqual(ours, base)) {
    return { ok: true, value: theirs }
  }
  if (isDeepStrictEqual(theirs, base)) {
    return { ok: true, value: ours }
  }
  if (!isPlainObject(base) || !isPlainObject(ours) || !isPlainObject(theirs)) {
    return { ok: false }
  }

  const keys = [...Object.keys(ours), ...Object.keys(theirs).filter((key) => !hasOwn(ours, key))]
  const entries = []
  for (const key of keys) {
    const result = mergeJson(getOwn(base, key), getOwn(ours, key), getOwn(theirs, key))
    if (!result.ok) {
      return { ok: false }
    }
    if (result.value !== MISSING) {
      entries.push([key, result.value])
    }
  }

  // fromEntries keeps a "__proto__" key as an own property
  return { ok: true, value: Object.fromEntries(entries) }
}

function isPlainObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function hasOwn(object, key) {
  return Object.prototype.hasOwnProperty.call(object, key)
}

function getOwn(object, key) {
  return hasOwn(object, key) ? object[key] : MISSING
}
