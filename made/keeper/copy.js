// A copy of one's own of a project that is only for looking: a new folder in the home folder, with everything as it is now.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { load } from './model.js'
import { refuse, exists, toJson, writeFile } from './store.js'
import { Folder } from './sources.js'

/** A name for a folder, or a refusal. */
export function folderName(text) {
  const one = String(text).trim()
  if (!one || one.length > 200 || /[/\\\x00-\x1f]/.test(one) || one.startsWith('.')) refuse('bad_input', `"${text}" can't be the name of a folder.`, 'Give one name, without / and without a dot at the beginning.')
  return one
}

/** The new folder: with the name that somebody has given, or one like the project's that is still free. */
function newPlace(k, name) {
  const home = os.homedir()
  if (name != null) {
    const at = path.join(home, folderName(name))
    if (exists(at)) refuse('bad_input', `There is a ${path.basename(at)} in ${home} already.`, 'Give another name, or open that one.')
    return at
  }
  const base = k.place.split(/[/:]/).pop().replace(/^\.+/, '') || 'project'
  for (let n = 1; ; n++) { const at = path.join(home, n === 1 ? base : `${base}-${n}`); if (!exists(at)) return at }
}

export async function ownCopy(k, { name } = {}) {
  const { first } = await k.model(), place = newPlace(k, name)
  // It is put together beside its place, so that it is there complete or not at all.
  const stage = fs.mkdtempSync(path.join(path.dirname(place), '.canon-copy-'))
  try {
    const at = path.join(stage, 'copy'), { history } = await k.source.copyTo(at)
    // Which page is the first was known here in another way than from the files.
    const now = await load(new Folder(at))
    if (now.kind === 'unclear' && first) writeFile(path.join(at, 'canon', 'canon.json'), toJson({ ...now.config, first: now.base === 'canon' || now.pages.has(first) ? first : now.config.first }))
    if (exists(place)) refuse('bad_input', `There is a ${path.basename(place)} in ${path.dirname(place)} already.`, 'Try it again.')
    fs.renameSync(at, place)
    return { place: fs.realpathSync(place), says: history ? `Your own copy is in ${place}, with its history.` : `Your own copy is in ${place}, as it is now and without its history.` }
  } finally { fs.rmSync(stage, { recursive: true, force: true }) }
}

/** Writes files of somebody else's into a new folder, and none beside it or where git keeps its own things. */
export async function writeAll(to, files) {
  fs.mkdirSync(to, { recursive: true })
  for (const [rel, { data, runs }] of files) {
    if (!rel || path.posix.isAbsolute(rel) || /[\\\x00]/.test(rel) || rel.split('/').some(s => !s || s === '.' || s === '..' || /^\.git$/i.test(s))) continue
    const at = path.join(to, rel)
    fs.mkdirSync(path.dirname(at), { recursive: true })
    fs.writeFileSync(at, data, { mode: runs ? 0o777 : 0o666 })
  }
}
