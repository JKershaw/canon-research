```js
// store.mjs
//
// Keeps named values on disk, one JSON file per name: <dir>/<name>.json
//
// A value is written to a temporary file, flushed, then renamed over the old
// one. The rename is atomic, so a crash leaves either the old value or the new
// one. Nothing is cached: every get parses the file afresh, so callers never
// share objects with the store.

import {
  closeSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';

const NAME = /^[a-z]+$/;

export function openStore(dir) {
  if (typeof dir !== 'string' || dir === '') {
    throw new TypeError('openStore needs the path of a folder');
  }

  // Resolved once, so a later process.chdir() cannot move the store.
  const root = resolve(dir);
  createDir(root);

  function get(name) {
    checkName(name);
    const file = join(root, `${name}.json`);

    let bytes;
    try {
      bytes = readFileSync(file);
    } catch (cause) {
      if (cause.code === 'ENOENT') return null;
      throw new Error(`Cannot read stored file ${file}: ${cause.message}`, { cause });
    }

    try {
      // Strict decoding: by default, invalid bytes inside a string would be
      // quietly replaced and the damage would go unnoticed.
      const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
      return JSON.parse(text);
    } catch (cause) {
      throw new Error(`Stored file ${file} is damaged: ${cause.message}`, { cause });
    }
  }

  function set(name, value) {
    checkName(name);

    // Serialise before touching the disk, so a bad value changes nothing.
    const text = JSON.stringify(value);
    if (text === undefined) {
      throw new TypeError(`Cannot store "${name}": the value is not something JSON can hold`);
    }

    const file = join(root, `${name}.json`);
    // One process and synchronous writes mean a fixed name is safe, and a
    // leftover from a crash is overwritten by the next set.
    const temp = join(root, `.${name}.json.tmp`);

    try {
      writeFlushed(temp, text);
      renameSync(temp, file);
    } catch (cause) {
      try {
        rmSync(temp, { force: true });
      } catch {
        // The original failure is the one worth reporting.
      }
      throw new Error(`Cannot write stored file ${file}: ${cause.message}`, { cause });
    }

    // The rename itself is only durable once the folder is flushed.
    syncDir(root);
  }

  return { get, set };
}

function checkName(name) {
  if (typeof name !== 'string' || !NAME.test(name)) {
    throw new TypeError(`Store names must be a lowercase word (a-z), got ${String(name)}`);
  }
}

function writeFlushed(path, text) {
  const fd = openSync(path, 'w');
  try {
    writeFileSync(fd, text, 'utf8');
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}

// Creates the folder and any missing parents, and flushes each folder that
// gained an entry, so a new store survives a power cut too.
function createDir(root) {
  const firstCreated = mkdirSync(root, { recursive: true });
  if (firstCreated !== undefined) {
    const top = dirname(resolve(firstCreated));
    let current = root;
    while (current !== top && current !== dirname(current)) {
      current = dirname(current);
      syncDir(current);
    }
  }
  // Settles any rename an earlier process made but did not live to flush.
  syncDir(root);
}

function syncDir(path) {
  // Windows does not allow a folder to be opened and flushed this way.
  if (process.platform === 'win32') return;
  const fd = openSync(path, 'r');
  try {
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}
```

I haven't run this. These are the choices I made where the page was open:

- **Names:** only `a-z` is accepted, so `task-1` or `Tasks` throws a `TypeError`. This also keeps names from escaping the folder.
- **Failures throw:** `get` and `set` throw rather than return `{ ok: false, reason }`, because the page has `get` return the bare value and throw on damage.
- **Values JSON can't hold:** a top-level `undefined` or function throws, and the old value stays. Nested ones follow normal `JSON.stringify` rules, so `undefined` properties are dropped and `NaN` becomes `null`.
- **Setting over a damaged file:** `set` replaces it. Only `get` is required to leave it alone, so a caller that wants to keep the damaged file should not call `set` after `get` throws.
- **Stored `null`:** this looks the same as a name that was never set, as the page's interface implies.
- **Windows:** the folder flush is skipped there, so a rename may not survive a power cut, though the file contents are still flushed.