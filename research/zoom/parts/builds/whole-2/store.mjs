// store.mjs
import {
  closeSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';

// Makes a folder's own entries durable. Windows cannot sync a folder.
function syncFolder(path) {
  if (process.platform === 'win32') return;
  const fd = openSync(path, 'r');
  try {
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}

export function openStore(dir) {
  const folder = resolve(dir);
  const firstMade = mkdirSync(folder, { recursive: true });
  if (firstMade) {
    // Every folder just created must itself survive a power cut.
    const top = dirname(resolve(firstMade));
    let path = folder;
    while (path !== top && path !== dirname(path)) {
      path = dirname(path);
      syncFolder(path);
    }
  }

  function fileFor(name) {
    if (typeof name !== 'string' || !/^[a-z]+$/.test(name)) {
      throw new TypeError(`A store name must be a lowercase word, not ${JSON.stringify(name)}.`);
    }
    return join(folder, `${name}.json`);
  }

  function get(name) {
    const file = fileFor(name);
    let text;
    try {
      text = readFileSync(file, 'utf8');
    } catch (error) {
      if (error.code === 'ENOENT') return null;
      throw error;
    }
    try {
      return JSON.parse(text);
    } catch (error) {
      throw new Error(`The stored file ${file} is damaged: it is not valid JSON.`, { cause: error });
    }
  }

  function set(name, value) {
    const file = fileFor(name);
    const text = JSON.stringify(value);
    if (text === undefined) throw new TypeError(`The value for "${name}" cannot be held as JSON.`);

    // Write beside the old file, then swap: a reader sees all of one or all of the other.
    const draft = `${file}.tmp`;
    const fd = openSync(draft, 'w', 0o600);
    try {
      writeFileSync(fd, text);
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    renameSync(draft, file);
    syncFolder(folder);
  }

  return { get, set };
}
