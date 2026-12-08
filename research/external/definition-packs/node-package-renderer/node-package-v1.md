# Node package metadata v1

This contract refines the `node-app.runtime` and `node-app.check` rules of the [draft Node app pack](../packs/node-app-draft.md) for dependency-free Node applications. It turns a small project input into `package.json` with a deterministic renderer. The project's own definition owns application behaviour and the exact package name, entry point, Node major and `npm start` and `npm test` commands. This contract only fixes how those choices are recorded. It does not change the draft pack.

`node-package.scope` Use this contract only for a private application with no third-party packages. It does not cover `node-app.install`, so it cannot express dependencies, devDependencies, a lockfile, installation, publishing or deployment. A project that needs any of these needs a revised contract.

`node-package.input` The input is one UTF-8 JSON object with exactly these members. Duplicate or other members are refused.

| Member | Value |
| --- | --- |
| `name` | Unscoped npm package name of 1 to 214 characters, matching `^[a-z0-9][a-z0-9._-]*$` |
| `private` | `true`. Publishing is out of scope. |
| `main` | Relative POSIX path to the entry file, matching `^[A-Za-z0-9_][A-Za-z0-9._-]*(/[A-Za-z0-9_][A-Za-z0-9._-]*)*$` and ending in `.cjs`, `.js` or `.mjs` |
| `node` | Integer Node.js major from `22`, `24` or `26` |
| `start` | `npm start` command: 1 to 200 printable ASCII characters with no leading or trailing space |
| `test` | `npm test` command with the same limits as `start` |

`node-package.output` The output is the following JSON object, rendered with two-space indentation, members in this order, `": "` after each member name, LF line endings and one final LF. It contains no other members.

```json
{
  "name": "<name>",
  "private": true,
  "main": "<main>",
  "engines": {
    "node": "<node>.x"
  },
  "scripts": {
    "start": "<start>",
    "test": "<test>"
  }
}
```

`node-package.reject` An input that does not meet `node-package.input` produces no output and a non-zero exit status, with a diagnostic naming the member. The renderer never fills in a missing member, coerces a type or drops an unknown member.

`node-package.determinism` The same input bytes produce the same output bytes. The output depends only on the input value, not on the time, environment, locale or input formatting.
