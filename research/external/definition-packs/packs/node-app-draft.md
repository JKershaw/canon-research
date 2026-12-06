# Node app draft

`node-app.runtime` The project's definition pins a supported Node.js major version and declares whether it exposes a web service, a command or a library. Record the matching scripts and entry points in `package.json`.

`node-app.install` If the project needs third-party packages, commit a lockfile and install with `npm ci`. Put the runtime dependencies of the application in `dependencies` and check-only dependencies in `devDependencies`.

`node-app.check` `npm test` runs the local automated checks and returns a failing exit status when a check fails. A service project supplies `npm start`, documents the port and any required settings, and runs without using test fixtures as production inputs. The project's own definition specifies its routes, inputs, state and effects.

Trial this draft when a real service or command needs it. The interface type and application behaviour belong to the consuming project. The draft has no implementation or compatibility evidence yet.
