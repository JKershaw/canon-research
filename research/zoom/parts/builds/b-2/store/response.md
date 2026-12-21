```js
// store.mjs: named JSON values on disk, one file per name.
//
// A value is written to a temporary file, flushed, then renamed over the old
// one, so the real file is always either the old value or the new one, complete.
// Nothing is cached, so callers never share objects with the store.

import fs from 'node:fs';
import path from 'node:path';

const NAME = /^[a-z]+$/;

/**
 * Opens the store kept in `dir`, creating the folder if needed.
 *
 * get(name)         the last value set under that name, or null
 * set(name, value)  returns once the value is on disk
 *
 * Both throw if the name is not a lowercase word or the disk fails them.
 */
export function openStore(dir) {
  // Resolved once, so a later process.chdir() cannot move the store.
  const root = path.resolve(dir);
  makeDir(root);

  function fileFor(name) {
    if (typeof name !== 'string' || !NAME.test(name)) {
      const shown = typeof name === 'string' ? JSON.stringify(name) : String(name);
      throw new TypeError(`Store names must be lowercase words, got ${shown}`);
    }
    return path.join(root, `${name}.json`);
  }

  function get(name) {
    const file = fileFor(name);

    let bytes;
    try {
      bytes = fs.readFileSync(file);
    } catch (err) {
      // Only a file that is not there means "never set".
      if (err.code === 'ENOENT') return null;
      throw new Error(`Could not read stored file ${file}: ${err.message}`, { cause: err });
    }

    try {
      // Decode strictly: the default would quietly replace damaged bytes.
      return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
    } catch (err) {
      throw new Error(`Stored file ${file} is damaged, not valid JSON: ${err.message}`, {
        cause: err,
      });
    }
  }

  function set(name, value) {
    const file = fileFor(name);

    // Serialise before touching the disk, so a bad value changes nothing.
    const text = JSON.stringify(value);
    if (text === undefined) {
      throw new TypeError(`Cannot store "${name}": the value is not something JSON can hold`);
    }

    // A fixed name means a leftover from a crash is overwritten by the next set.
    const temp = `${file}.tmp`;
    try {
      writeFlushed(temp, text);
      fs.renameSync(temp, file);
    } catch (err) {
      try {
        fs.rmSync(temp, { force: true });
      } catch {
        // The original error matters more; get never reads the leftover.
      }
      throw new Error(`Could not write stored file ${file}: ${err.message}`, { cause: err });
    }

    // The rename itself is only durable once the folder is flushed.
    syncDir(root);
  }

  return { get, set };
}

function writeFlushed(file, text) {
  const fd = fs.openSync(file, 'w');
  try {
    fs.writeFileSync(fd, text, 'utf8');
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
}

// Creates `dir` and flushes the parent of every folder that was created, so
// the store's own folder survives a power cut too.
function makeDir(dir) {
  const first = fs.mkdirSync(dir, { recursive: true });
  if (first === undefined) return;

  const top = path.dirname(path.resolve(first));
  let current = dir;
  while (current !== top) {
    const parent = path.dirname(current);
    if (parent === current) break;
    syncDir(parent);
    current = parent;
  }
}

function syncDir(dir) {
  // Windows does not allow a folder to be opened and flushed this way.
  if (process.platform === 'win32') return;
  const fd = fs.openSync(dir, 'r');
  try {
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
}
```

I haven't run this. These are the choices I made where the page leaves things open:

- **Names:** only `a` to `z` is accepted. Anything else, including digits, hyphens and underscores, throws a `TypeError`. This also stops a name from pointing outside the folder.
- **Errors:** `get` and `set` throw rather than returning `{ ok: false, reason }`, because the page gives `get` a plain return value and says damage throws.
- **Values JSON can't hold:** `set` throws for a value such as `undefined` or a function, and leaves the old value in place. Unsupported values nested inside an object follow normal `JSON.stringify` behaviour, so `NaN` becomes `null`.
- **Setting over a damaged file:** `set` replaces it. Only `get` is required to leave it alone, and an explicit `set` is a clear request for a new value.
- **Failed flush after the rename:** if the final folder flush fails, `set` throws even though the new value may already be visible. It won't report success it can't vouch for.