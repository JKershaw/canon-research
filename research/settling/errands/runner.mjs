// How canon/compare.mjs runs an errand board.
import { make, board } from './serve.mjs';
const made = new Map();
export async function open(dir) { if (!made.has(dir)) made.set(dir, make(dir)); const m = made.get(dir); if (m.error) throw Error(m.error); const b = await board(m.cmd); return { args: { call: b.call, restart: b.restart, tasks: b.tasks }, close: b.end }; }
