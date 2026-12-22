// How the engine runs a queue: a new one, with a clock the probe can move.
import path from 'node:path'; import { pathToFileURL } from 'node:url';
export async function open(dir) { const { createQueue } = await import(pathToFileURL(path.join(dir, 'queue.mjs'))); let t = 1_700_000_000_000; return { args: { q: createQueue({ now: () => t }), tick: (ms) => { t += ms; } } }; }
