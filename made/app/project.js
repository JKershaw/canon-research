// Reaches a project: through the app if it is running for it, and otherwise by itself. Only what
// "Asking and doing" offers is used, and what the pages of Keeper and Work say about starting them.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { find, current, service } from '../work/work.js'
export { NUMBER } from '../work/util.js'
import { keeper } from '../keeper/keeper.js'
import { readOnly } from './readonly.js'

/** Whether a program is still running. */
export function isRunning(pid) {
  try { process.kill(pid, 0) } catch (e) { return e.code === 'EPERM' }
  // One that has ended stays on the list until somebody clears it away, and in some containers nobody does.
  try { const stat = fs.readFileSync(`/proc/${pid}/stat`, 'utf8'); return stat[stat.lastIndexOf(')') + 2] !== 'Z' } catch { return true }
}

const BESIDE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
/** Canon's own pages: in the package they lie beside this part, and in Canon's own folder one further up. */
export const shelf = [path.join(BESIDE, 'canon'), path.join(BESIDE, '..', 'canon')].flatMap(at => {
  try { return [path.join(at, JSON.parse(fs.readFileSync(path.join(at, 'canon.json'), 'utf8')).pages ?? ''), at] } catch { return [at] }
}).find(one => fs.existsSync(path.join(one, 'canon.md')))
export const home = path.resolve(process.env.CANON_HOME || path.join(os.homedir(), '.canon-app'))
export const inBrowser = () => Boolean(process.versions.webcontainer)
export const sleep = ms => new Promise(done => setTimeout(done, ms))

export class Refusal extends Error {
  constructor(code, message, next, more = {}) { super(message); Object.assign(this, { code, next }, more) }
}

/** A folder as its full path, and an address as it is. */
export function placeOf(given) {
  const text = given === undefined ? process.cwd() : given === '~' || given.startsWith('~/') ? os.homedir() + given.slice(1) : given
  const full = path.resolve(text)
  const stat = fs.statSync(full, { throwIfNoEntry: false })
  if (stat?.isDirectory()) return fs.realpathSync(full)
  if (stat) throw new Refusal('bad_input', `${text} is a file.`, 'Name the folder that it is in.')
  if (/^https:\/\/|^git@/.test(text) || /^[A-Za-z0-9][\w.-]*\/[A-Za-z0-9_][\w.-]*$/.test(text)) return text
  if (/^\w+:\/\//.test(text)) throw new Refusal('bad_input', 'Only addresses that begin with https:// or git@ are taken.', 'Use such an address, or a folder.')
  throw new Refusal('not_found', `There is no folder ${text}.`, 'Name one that is there, or the address of a repository, such as https://github.com/NAME/PROJECT.')
}

export class Project {
  /** `reaches` is true for what may still be asked of an app from before an update: to wait for its work, and to end it. */
  constructor({ place, branch, reaches, still }) { this.reaches = reaches; this.still = still; this.place = placeOf(place); this.branch = branch; this.local = path.isAbsolute(this.place) }

  async open() {
    let took = false
    // What only looks changes nothing, also the first time a project is opened: no history, no list of projects.
    // Without a home of the app yet, its Keeper has an empty one of its own for as long as this runs.
    if (this.still) {
      if (!fs.existsSync(home)) this.own = fs.mkdtempSync(path.join(os.tmpdir(), 'canon-look-'))
      readOnly(...(this.own ? [this.own] : []))
    }
    const at = { place: this.place, branch: this.branch, home }
    // What only looks, such as `canon review`, uses a running app as it is, and starts and ends none.
    this.app = this.reaches || this.still ? await find(at) : await current({ ...at, ended: () => { took = true } })
    // What is only for looking is fetched each time that it is opened. If that can't be done, the status says so.
    if (this.app && !this.local) await this.app.do('fetch').catch(() => {})
    if (!this.app && this.still) return this.alone()
    if (!this.app) {
      await this.alone()
      // If work is written down as going on and there is no app, that ended in the middle. Its start clears up.
      const { working = [] } = this.local ? await this.ask('status').catch(() => ({})) : {}
      // An app from before an update was ended just now, and this one takes its place, also for a window that is open.
      if (working.length || took) await this.start()
    }
    return this
  }
  /** Whether the app is there, perhaps another one than before. */
  async again() { const app = await find({ place: this.place, branch: this.branch, home }); if (app) this.app = app; return app }
  async alone() {
    this.app = null
    try { this.keeper = await keeper({ place: this.place, branch: this.branch, home: this.own ?? home, shelf }) } catch (e) {
      // The Keeper clears up what was left in the middle before it reads anything, and only looking can't.
      if (e.code === 'EROFS' && this.still) throw new Refusal('failed', 'Something was left here by work that ended in the middle, and only looking doesn\'t clear it up.', `Open the project once, for example with \`canon status --in ${this.place}\`, and then review it again.`)
      throw e
    }
    return this
  }
  ask(name, input = {}) { return (this.app ?? this.keeper).ask(name, input) }
  do(name, input = {}) { return (this.app ?? this.keeper).do(name, input) }

  /** Starts the app if it isn't running. It goes on when this command has ended. */
  async start() {
    if (this.app) return this.app
    await this.keeper?.end()
    this.keeper = null
    fs.mkdirSync(home, { recursive: true, mode: 0o700 })
    const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'canon-app-')), log = path.join(temp, 'log')
    const out = fs.openSync(log, 'w', 0o600)
    const env = { ...process.env, CANON_HOME: home }
    // The port in the environment is meant for the app only where a browser with WebContainers shows it.
    if (!inBrowser()) delete env.PORT
    const child = spawn(process.execPath, [path.join(BESIDE, 'work', 'app.js'), this.place, ...(this.branch ? [this.branch] : [])], { detached: !inBrowser(), stdio: ['ignore', out, out], cwd: home, env })
    fs.closeSync(out)
    let ended = null, second = 0
    this.ended = new Promise(done => { child.on('error', error => { ended = error.message; done() }).on('exit', code => {
      // It ends well at once if somebody else has just started one. That one is there in a moment.
      if (code === 0) second = Date.now(); else ended ??= `It ended with ${code}.`
      done()
    }) })
    if (inBrowser()) { this.child = child; process.on('exit', () => child.kill()) } else child.unref()
    try {
      for (const until = Date.now() + 90000; Date.now() < until; await sleep(100)) {
        const over = ended ?? (second && Date.now() - second > 20000 ? 'It ended by itself.' : null)
        this.app = await find({ place: this.place, branch: this.branch, home })
        const said = fs.readFileSync(log, 'utf8').trim().split('\n').filter(Boolean)
        // Whatever it says besides its address, such as that it had to take another one.
        if (this.app) { this.says = said.filter(row => !row.includes('/#') && !/is running for this project already/.test(row)); return this.app }
        if (over) throw new Refusal('failed', `The app couldn't be started. ${said.at(-1) ?? over}`, 'Look whether this folder can be read and written, and try it again.')
      }
      throw new Refusal('failed', 'The app didn\'t start within a minute and a half.', 'Try it again.')
    } finally { fs.rmSync(temp, { recursive: true, force: true }) }
  }

  /** The whole service for one thing that needs no app, such as a copy to show. */
  async briefly(f) {
    if (this.app) return f(this.app)
    const one = await service({ keeper: this.keeper, place: this.place, branch: this.branch, home, shelf })
    try { return await f(one) } finally { await one.end() }
  }

  /** What doing this would change on the pages, tried on a copy: [{ page, was, is }]. */
  async preview(name, input) {
    const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'canon-try-'))
    let one
    try {
      const place = path.join(temp, 'project', path.basename(this.place)), own = path.join(temp, 'home')
      const skip = path.join(this.place, '.canon')
      for (const folder of ['canon', '.canon']) if (fs.existsSync(path.join(this.place, folder))) fs.cpSync(path.join(this.place, folder), path.join(place, folder), {
        recursive: true, filter: at => !(at.startsWith(skip) && (/^builds\/\d+\/made$|^(lock|tmp|history|seen|light)$/.test(path.relative(skip, at)))) })
      if (fs.existsSync(path.join(home, 'packs'))) fs.cpSync(path.join(home, 'packs'), path.join(own, 'packs'), { recursive: true })
      one = await keeper({ place, home: own, shelf })
      const texts = async () => new Map((await one.ask('project')).pages.map(page => [page.id, page.text]))
      const before = await texts()
      await one.do(name, input)
      const after = await texts()
      return [...new Set([...before.keys(), ...after.keys()])].map(page => ({ page, was: before.get(page) ?? null, is: after.get(page) ?? null })).filter(({ was, is }) => was !== is)
    } finally { await one?.end(); fs.rmSync(temp, { recursive: true, force: true }) }
  }

  async end() { try { await this.keeper?.end() } finally { if (this.own) fs.rmSync(this.own, { recursive: true, force: true }) } }
}

/** The rows of a page that are different, so that somebody sees the old words beside the new ones. */
export function rows(was, is) {
  const a = was?.replace(/\n$/, '').split('\n') ?? [], b = is?.replace(/\n$/, '').split('\n') ?? []
  let from = 0, end = 0
  while (from < a.length && from < b.length && a[from] === b[from]) from++
  while (end < a.length - from && end < b.length - from && a.at(-1 - end) === b.at(-1 - end)) end++
  const x = a.slice(from, a.length - end), y = b.slice(from, b.length - end)
  if (x.length * y.length > 4e6) return [...x.map(row => `- ${row}`), ...y.map(row => `+ ${row}`)]
  const best = Array.from({ length: x.length + 1 }, () => new Uint32Array(y.length + 1))
  for (let i = x.length - 1; i >= 0; i--) for (let j = y.length - 1; j >= 0; j--) best[i][j] = x[i] === y[j] ? best[i + 1][j + 1] + 1 : Math.max(best[i + 1][j], best[i][j + 1])
  const out = []
  for (let i = 0, j = 0; i < x.length || j < y.length;) {
    if (i < x.length && j < y.length && x[i] === y[j]) { i++; j++ }
    else if (i < x.length && (j === y.length || best[i + 1][j] >= best[i][j + 1])) out.push(`- ${x[i++]}`)
    else out.push(`+ ${y[j++]}`)
  }
  return out.filter(row => row.length > 2)
}

/** Ends the app of this project, and waits until it has. What it is stands in its file in running/. */
export async function endApp(app) {
  const folder = path.join(home, 'running')
  const mine = () => { for (const name of fs.existsSync(folder) ? fs.readdirSync(folder) : []) if (name.endsWith('.json')) try { const one = JSON.parse(fs.readFileSync(path.join(folder, name), 'utf8')); if (one.address === app.address) return one } catch {} return null }
  const one = mine()
  if (!one?.pid) return
  try { process.kill(one.pid, 'SIGTERM') } catch {}
  const lives = () => isRunning(one.pid)
  // It takes its file away last. If it ended without that, there is only the process to look at.
  for (const until = Date.now() + 30000; Date.now() < until; await sleep(50)) if (!mine() || !lives()) return
  throw new Refusal('failed', `The app is still ending something (process ${one.pid}).`, 'Wait a moment, and look again with `canon stop --all`.')
}
