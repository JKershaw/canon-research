import path from 'node:path'; import { pathToFileURL } from 'node:url';
export async function open(dir) { return { args: { parse: (await import(pathToFileURL(path.join(dir, 'parse.mjs')))).default } }; }
