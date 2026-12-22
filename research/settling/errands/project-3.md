# Errand board

A small server that hands work to AI agents and remembers what they said.

- The work is a list in a JSON file that people edit by hand: `[{ id, title, prompt, priority, after }]`. The server never writes to it. A bigger `priority` is more important.
- The environment gives it `PORT`, `TOKEN`, `TASKS` (the path of that file) and `DATA` (a folder for anything it keeps). It listens on 127.0.0.1.

Made with [Dispatch API](packs/dispatch-api.md), [Storage](packs/storage.md) and FLAVOUR.
