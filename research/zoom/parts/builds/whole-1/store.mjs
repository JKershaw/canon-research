// store.mjs
import {
  closeSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';

const NAME = /^[a-z][a-z0-9]*([_-][a-z0-9]+)*$/;

// A rename or a new folder is only safe from a power cut once the folder
// holding it has been synced. Windows cannot open folders, so skip it there.
function syncFolder(path) {
  if (process.platform === 'win32') return;
  const fd = openSync(path, 'r');
  try {
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}

function makeFolder(path) {
  const made = mkdirSync(path, { recursive: true });
  if (!made) return;
  const first = resolve(made);
  for (let at = path; at !== dirname(at); at = dirname(at)) {
    syncFolder(dirname(at));
    if (at === first) break;
  }
}

export function openStore(dir) {
  const folder = resolve(dir);
  makeFolder(folder);

  function fileFor(name) {
    if (typeof name !== 'string' || !NAME.test(name)) {
      throw new TypeError(`A stored name must be lowercase words, not ${JSON.stringify(name)}.`);
    }
    return join(folder, `${name}.json`);
  }

  function get(name) {
    const file = fileFor(name);
    let bytes;
    try {
      bytes = readFileSync(file);
    } catch (error) {
      if (error.code === 'ENOENT') return null;
      throw error;
    }
    try {
      return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
    } catch (cause) {
      throw new Error(`The stored file ${file} is damaged: it cannot be read as JSON.`, { cause });
    }
  }

  function set(name, value) {
    const file = fileFor(name);
    const json = JSON.stringify(value);
    if (json === undefined) throw new TypeError(`The value for "${name}" cannot be stored as JSON.`);

    // Write beside the real file, then swap it in with one atomic rename.
    const draft = `${file}.tmp`;
    try {
      const fd = openSync(draft, 'w', 0o600);
      try {
        writeFileSync(fd, json);
        fsyncSync(fd);
      } finally {
        closeSync(fd);
      }
      renameSync(draft, file);
    } catch (error) {
      rmSync(draft, { force: true });
      throw error;
    }
    syncFolder(folder);
  }

  return { get, set };
}
