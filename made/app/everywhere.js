// What is about every project on this computer and not about one: ending all of their apps, and taking Canon away.
import fs from 'node:fs'
import path from 'node:path'
import { find } from '../work/work.js'
import { Refusal, endApp, home, sleep, isRunning } from './project.js'
import { print, attended, yes } from './terminal.js'
import { list, quote, many } from './show.js'

/** What the app keeps for a person, as the page about what it knows lists it, and what Work and the Keeper need beside that. */
const KEPT = ['projects.json', 'settings.json', 'agreed.json', 'places.json', 'running', 'repositories', 'packs', 'work', 'lock']
const read = file => { try { return JSON.parse(fs.readFileSync(file, 'utf8')) } catch { return null } }
const namesOf = () => new Map((read(path.join(home, 'projects.json')) ?? []).map(one => [one.place + '#' + (one.branch ?? ''), one.name]))

/** The projects whose app is running: [{ name, place, branch, pid }]. */
export function open() {
  const folder = path.join(home, 'running'), names = namesOf()
  let files = []
  try { files = fs.readdirSync(folder).filter(name => name.endsWith('.json')) } catch {}
  return files.map(name => read(path.join(folder, name))).filter(one => one?.address && isRunning(one.pid))
    .map(({ place, branch, pid }) => ({ name: names.get(place + '#' + (branch ?? '')) ?? path.basename(place), place, ...(branch ? { branch } : {}), pid }))
}

/** Stops the work of every project and ends its app. Gives those that have ended. */
export async function endAll() {
  const ended = []
  for (const one of open()) {
    const app = await find({ place: one.place, branch: one.branch, home })
    if (app) { await app.do('stop').catch(() => {}); await endApp(app) } else {
      // It is there and gives no answer, so it is asked to end in the way that any program is.
      try { process.kill(one.pid, 'SIGTERM') } catch {}
      for (const until = Date.now() + 10000; Date.now() < until && open().some(other => other.pid === one.pid);) await sleep(100)
      if (open().some(other => other.pid === one.pid)) throw new Refusal('failed', `The app for ${one.name} doesn't end (process ${one.pid}).`, `End it yourself with \`kill -9 ${one.pid}\`, and type the same again.`)
    }
    ended.push(one)
  }
  return ended
}

function sizeOf(at) {
  const is = fs.lstatSync(at, { throwIfNoEntry: false })
  if (!is) return 0
  return is.isDirectory() ? fs.readdirSync(at).reduce((sum, name) => sum + sizeOf(path.join(at, name)), 0) : is.size
}
const size = bytes => bytes < 1e6 ? `${Math.max(1, Math.round(bytes / 1000))} kB` : bytes < 1e9 ? `${(bytes / 1e6).toFixed(1)} MB` : `${(bytes / 1e9).toFixed(1)} GB`
const PROGRAM = 'npm uninstall -g canon-app'

/** Takes away what the app keeps. A person's descriptions, and what was built, stay. */
export async function remove({ yes: agreed }) {
  const ended = await endAll()
  print(ended.length ? `Ended: ${list(ended.map(one => one.name))}.` : 'No app was running.')
  const mine = KEPT.map(name => path.join(home, name)).filter(at => fs.existsSync(at)), bytes = mine.reduce((sum, at) => sum + sizeOf(at), 0)
  // Read before it goes, because the list of projects goes with it.
  const projects = (read(path.join(home, 'projects.json')) ?? []).filter(one => path.isAbsolute(one.place) && fs.existsSync(path.join(one.place, '.canon'))).map(one => ({ name: one.name, folder: path.join(one.place, '.canon'), bytes: sizeOf(path.join(one.place, '.canon')), deleted: false }))
  let deleted = false
  print('', mine.length ? `For itself, the app has kept ${size(bytes)} in ${home}: the list of projects, your settings, what you have agreed to, copies of repositories, and packs from elsewhere.` : `The app has kept nothing for itself in ${home}.`)
  if (projects.length) print('', `${many(projects.length, 'project')} ${projects.length === 1 ? 'has' : 'have'} a .canon/ in ${projects.length === 1 ? 'its' : 'their'} folder. It holds the history, the answers and the earlier builds:`, projects.map(one => `  ${one.name}: ${one.folder}, ${size(one.bytes)}`))
  if (mine.length) {
    if (!agreed && !attended()) throw new Refusal('replace', `Nobody has agreed to deleting what the app has kept in ${home}, so nothing was deleted. Missing: --yes.`, 'Type `canon remove --yes` to delete it. That never deletes a `.canon/` in the folder of a project.', { files: mine })
    print('')
    if (agreed || await yes('Delete what the app has kept for itself?')) { for (const at of mine) fs.rmSync(at, { recursive: true, force: true }); deleted = true; try { fs.rmdirSync(home) } catch {} }
    print(deleted ? 'It is deleted.' : 'It stays.')
    if (deleted && fs.existsSync(home)) print(`Something that isn't from the app is still in ${home}, and stays.`)
  }
  if (projects.length) {
    if (attended()) for (const one of projects) if (await yes(`Delete the .canon/ of ${one.name}, in ${path.dirname(one.folder)}?`)) { fs.rmSync(one.folder, { recursive: true, force: true }); one.deleted = true }
    const left = projects.filter(one => !one.deleted)
    if (left.length) print('', attended() ? `${left.length === 1 ? 'This .canon/ stays' : 'These .canon/ stay'}: ${list(left.map(one => `${one.name} (${path.dirname(one.folder)})`))}.` : 'Each .canon/ stays. `--yes` is never about them: delete one yourself, or type `canon remove` in a terminal, where you are asked about each.')
  }
  print('', 'Your descriptions and what was built are still where they were.', 'This takes away the program itself:', `  ${PROGRAM}`)
  return { ended: ended.map(({ name, place }) => ({ name, place })), kept: { folder: home, bytes, deleted }, projects, next: PROGRAM }
}
