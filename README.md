# ACMS API

A JSON API to serve the contents of JSON files from a Git repo. All files in the repo are expected to be JSON files with a `.json` extension.

## Configuration

### Environment Variables

The service uses the following environment variables:

* `REPO_URI` _(required)_ URI of the Git repository
* `SIGNATURE_MAIL` _(optional)_ E-mail address used for generated commits
* `REPO_TOKEN` _(optional)_ Token for accessing private repo
* `ACMS_API_VAR_*`_(optional)_ A list of variables to be replaced in the content (see "Variable Replacement" for details)

### Variable Replacement

The service replaces variables in files when serving and writing. All variables need to be environment variables prefixed with `ACMS_API_VAR_`. Example:
```
export ACMS_API_VAR_MY_FANCY_VARIABLE="value"
```

If a variable occurs in the content it will be replaced by the given value. When writing to the repo values will also be replaced by their variable name.

**Example**
```
Content:                          "Hello ${properGreeting}."  
ACMS_API_VAR_PROPER_GREETING:     "World"  
Served:                           "Hello World."
````

## API

### `GET /:version`

Returns the contents of the repo at the given version as a single JSON object.

Version can either be a Git commit hash or a reference. The response will contain the Git commit hash in the `Git-Commit-Hash` header. If the version is neither a branch nor a commit, the request is rejected with status `404`.

The returned object contains the contents of every file in the root of the repo in a property named like the file (without extension). For every directory, it contains another object with the same structure.

If a repo contains `file1.json`, `file2.json`, `directory/fileA.json` and `directory/subDirectory/fileB.json`, the response would be structured as follows:

```json5
// GET <url>/master
{
  "directory" : {
    "fileA": {
      "foo": "bar"
    },
    "subDirectory": {
      "fileB": {
        "foo": "bar"
      }
    }
  },
  "file1": {
    "min": 1,
    "max": 10
  },
  "file2": [
    "item1",
    "item2",
    "item3"
  ]
}
```

### `GET /:version/path`

Optionally, the previous route can be called with an additional path into the content to retrieve specific data.

```json5
// GET <url>/master/directory/fileA
{
  "foo": "bar"
}
```

### `GET /:version/path?listFiles=true`

The `listFiles` parameter returns a flat structure with every file in `path` and in subdirectories where the file path is the `key` and the file content the `value`.

```json5
// GET <url>/master/directory?listFiles
{
  "file1": 
   {
      "foo": "bar"
   },
   "file2": [1, 2, 3],
   "subDirectory/file3": "foo"
}
```

### `PUT /:version/path`

The content of a directory or single file can be replaced using a PUT request. The body is expected to contain JSON data for all files and subdirectories or a file. The intended workflow is to query a path using `GET /:version/path`, make the desired changes to the data and send the whole data back via `PUT /:parentVersion/path`.

A new Git commit will be created and merged if necessary. The response will contain the hash of the new (merge) commit in the `Git-Commit-Hash` header. Concurrent edits to the same JSON file are merged per key (nested objects recursively; arrays and scalars as a whole). If both sides changed the same key, or one side changed a key the other deleted, the request is rejected with status `409`; the error starts with `Merge conflict` and lists the conflicting files. Files that are not strict JSON on ours or theirs (comments are allowed in the common base), or that one side added or deleted, are merged line by line, with the same `409` on conflict. If `:parentVersion` is neither a branch nor a commit, the request is rejected with status `404` and creates no commit.

Writing `files` (the whole data of a directory) requires a commit hash as `:parentVersion`. If a branch name is given instead, the request is rejected with status `409` and creates no commit:

```json
{ "error": "Outdated client: whole-tree writes need a commit hash as parent. Reload the ACMS UI." }
```

Writing a single file via `fileContent` still accepts a branch name or a commit hash.

A single file is written to the file a read of that path returns: `<path>/index.json` if it exists, else `<path>.json` if it exists. If neither exists, `<path>/index.json` is created when the directory `<path>/` exists, else `<path>.json`. Paths named `index` are resolved like any other path. A single-file write to the root path (empty, `.` or `./`) is rejected with status `400` and creates no commit. A write (`fileContent` or `files`) to a path that leaves the working tree, contains a dot segment (like `.git`), passes through a symlinked directory pointing outside the tree or into a dot entry, or (for `fileContent`) targets a symlinked file is rejected with status `400` and creates no commit. A target path that is itself a symlink is rejected the same way, even when it points inside the tree; for `fileContent`, 4.1.0 wrote through it. If both `<path>.json` and `<path>/index.json` exist, the request is rejected with status `409` and creates no commit; a whole-tree write (`files`) of the parent directory repairs such a pair.

**Breaking in v4:** whole-tree writes against a branch name are no longer accepted. An acms-ui that saves against commit hashes is required.

#### Examples

The body to replace everything inside directory looks like this:

```json5
// PUT <url>/<commit-hash>/directory
{
  "files": {
    "fileA": {
      "foo": "bar"
    },
    "subDirectory/fileB": {
        "foo": "bar"
      }
    }
  }
}
```

The body to replace a single file only looks like this:
```json5
// PUT <url>/master/file1
{
  "fileContent" : {
    "min": 10,
    "max": 30
  }
}
```

Additional properties are:  
`author`: Will be used as commit author.  
`updateBranch`: The branch which should be updated to the new commit (default: "master"). If it does not exist, the request is rejected with status `400` and creates no commit.

### `DELETE /:version/path`

A directory or a single file can be deleted using a DELETE request. The body is expected to contain JSON data containing a `file` or `directory` property.

A new Git commit will be created and merged if necessary. The response will contain the hash of the new (merge) commit in the `Git-Commit-Hash` header. Concurrent edits to the same JSON file are merged per key (nested objects recursively; arrays and scalars as a whole). If both sides changed the same key, or one side changed a key the other deleted, the request is rejected with status `409`; the error starts with `Merge conflict` and lists the conflicting files. Files that are not strict JSON on ours or theirs (comments are allowed in the common base), or that one side added or deleted, are merged line by line, with the same `409` on conflict. If `:version` is neither a branch nor a commit, the request is rejected with status `404` and creates no commit. A path, `file` or `directory` that leaves the working tree, contains a segment starting with `.` (like `.git`), is itself a symlink or goes through a symlinked directory pointing outside the tree or into a dot entry, or a `directory` that resolves to the root is rejected with status `400` (`Invalid path: '<path>'`); nothing is deleted and no commit is created. `file` and `directory` are taken literally; glob characters like `*` or `{a,b}` do not expand.

#### Examples

Delete single file:
```json5
// DELETE <url>/master/parentDirectory
{
  "file": "fileToDelete"
}
```

Delete a directory:
```json5
// DELETE <url>/master/parentDirectory
{
  "directory": "directoryToDelete"
}
```

Additional properties are:  
`author`: Will be used as commit author.  
`updateBranch`: The branch which should be updated to the new commit (default: "master"). If it does not exist, the request is rejected with status `400` and creates no commit.

## Development Setup

```bash
npm install
REPO_URI=<repo-url> npm run watch
```

## Deployment

### Heroku/Dokku

The service is designed to be deployed using [Dokku](http://dokku.viewdocs.io/dokku/) and will probably also work with [Heroku](https://www.heroku.com/) and other compatible platforms.

### Dockerfile

The service contains a Dockerfile to start it directly with Docker.

## Troubleshooting
On Mac OS if you encounter this error: `error: no template named 'remove_cv_t' in namespace 'std'; did you mean 'remove_cv'?` when running `npm install` with node 16 try: `export CXXFLAGS="--std=c++17" && npm install` (see this node-gyp [issue](https://github.com/nodejs/node-gyp/issues/2387)).
