// The service that the window and the commands talk to. `service` has things done, and `find` reaches
// a service that is running already.
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { closeSync, openSync } from 'node:fs'
import http from 'node:http'
import { Refusal, placeOf, homeOf, idOf, random, readJson, readText, writeWhole, fs, os, path, existsSync, isAddress, isFolder, inWebContainer, sleep, VERSION, NUMBER, CODE, versionOf } from './util.js'
import { project } from './project.js'
import { engine } from './jobs.js'
import { offers } from './offers.js'
import { opened } from './opened.js'
import { ports, isFree } from './ports.js'
import { server } from './server.js'
import { share } from './share.js'
import { guard } from './workers.js'
import { chooser } from './choose.js'
import { message } from './notify.js'
import { alive } from './processes.js'
import * as claude from './kinds/claude.js'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const MINE = new Set(['start', 'stop', 'refuse', 'open', 'close', 'share', 'visit', 'choose'])
const runningFile = (home, place, branch) => path.join(home, 'running', `${idOf(place, branch)}.json`)
/** Which version had the word before, so that a window of an older one is known. */
const versionFile = (home, place, branch) => path.join(home, 'work', `${idOf(place, branch)}.version`)
const wordFile = (home, place, branch) => path.join(home, 'work', `${idOf(place, branch)}.word`)

/** Calls each listener with the names that have changed, at most four times a second. */
function newsroom() {
  const listeners = new Set(), names = new Set()
  let timer = null, last = 0
  const tell = () => {
    timer = null
    last = Date.now()
    const list = [...names]
    names.clear()
    for (const f of listeners) try { f(list) } catch (error) { console.error(error) }
  }
  return {
    changed: (...more) => {
      for (const name of more.flat()) if (typeof name === 'string') names.add(name)
      if (names.size && !timer) timer = setTimeout(tell, Math.max(20, 260 - (Date.now() - last)))
    },
    news: f => { const one = names => f(names); listeners.add(one); return () => { listeners.delete(one) } },
    end: () => { clearTimeout(timer); listeners.clear() },
  }
}

/** The service for one project. With `window` it also listens on this computer. */
export async function service({ keeper, place: given, home: homeGiven, shelf, window, example, port, branch }) {
  const place = placeOf(given), home = homeOf(homeGiven)
  await fs.mkdir(path.join(home, 'work'), { recursive: true, mode: 0o700 })
  const room = newsroom()
  const { changed } = room
  const p = project({ keeper, place, home })
  let net = null, endShown = null, address, addressSaid = null

  const notify = async text => {
    const settings = await keeper.ask('settings').catch(() => null)
    // An open window says it by itself.
    if (settings?.messages && !net?.inBrowser()) await message(text)
  }
  const work = engine({ p, keeper, changed, notify })
  const offering = offers({ p, keeper, engine: work })
  const opening = opened({ p, keeper, keep: work.keep, ports: ports({ keep: work.keep, place, home, branch }), changed })
  const choosing = chooser()
  const windows = window ?? ['window', 'picture', 'workbench'].map(name => path.join(HERE, '..', name)).filter(existsSync)

  async function ask(name, input = {}) {
    input ??= {}
    if (typeof input !== 'object') throw new Refusal('bad_input', 'The input isn\'t an object.', 'Give the input as one object.')
    if (name === 'offer') return offering.offer(input)
    const answer = await keeper.ask(name, input)
    if (name === 'settings') return { ...answer, found: await claude.found() }
    const yet = job => job && work.settling(job.number) ? { ...job, state: 'running', ended: null } : job
    if (name === 'status' && answer) {
      const working = [...answer.working ?? []]
      for (const job of await keeper.ask('jobs')) if (work.settling(job.number) && !working.some(one => one.number === job.number)) working.push(yet(job))
      return { ...answer, working, stays: !inWebContainer() }
    }
    if (name === 'jobs' && answer) return answer.map(yet)
    if (name === 'decide' && addressSaid && answer) return { ...answer, happened: Array.isArray(answer.happened) ? [addressSaid, ...answer.happened] : [addressSaid, answer.happened].filter(Boolean).join(' ') }
    if (name === 'job' && answer) {
      const job = work.job(Number(input.number))
      if (work.settling(Number(input.number))) return { ...answer, job: yet(answer.job) }
      if (job) return { ...answer, message: answer.message || job.message, files: await work.files(job) }
    }
    return answer
  }

  function fromHere(given) {
    if (!p.here || typeof given !== 'string' || !given || path.isAbsolute(given) || /^~|^git@|:\/\//.test(given)) return given
    const full = path.resolve(place, given)
    return isFolder(full) || !/^[\w-][\w.-]*\/[\w-][\w.-]*$/.test(given) ? full : given
  }

  const mine = {
    start: input => offering.start(input),
    stop: async input => {
      if (input.number == null) result.stoppedAll = Date.now()
      return work.stop(input.number)
    },
    refuse: input => work.refuse(input.number),
    open: input => opening.open(input),
    close: input => opening.close(input),
    share: input => share({ p, picture: keeper.file, service: result, window: windows, input }),
    // A folder of that name here is meant before a repository, and here is where the project is.
    visit: input => visit({ ...input, place: fromHere(input.place), home, shelf }),
    choose: ({ at } = {}) => choosing.choose([at, p.here ? path.dirname(place) : null].find(one => typeof one === 'string' && isFolder(one)) ?? os.homedir()),
  }

  async function act(name, input = {}) {
    input ??= {}
    if (typeof input !== 'object') throw new Refusal('bad_input', 'The input isn\'t an object.', 'Give the input as one object.')
    if (MINE.has(name)) {
      return mine[name](input)
    }
    const answer = await keeper.do(name, input)
    return answer
  }

  const endNews = keeper.news(names => changed(names))
  const result = {
    ask, do: act, news: room.news, stoppedAll: 0,
    /** For the app, which ends by itself when nobody needs it: when it was last needed, or null while it is. */
    needed: () => work.busy() || opening.busy() || net?.watched() ? null : Math.max(work.lastEnd(), opening.lastEnd(), net?.lastSeen() ?? 0),
    end: async () => {
      choosing.end()
      await work.end()
      await opening.end()
      endNews()
      room.end()
      await net?.end()
      await endShown?.()
    },
  }

  if (window) {
    // The word is made once for each project, and stays when the app is started again.
    const file = wordFile(home, place, branch)
    let word = (await readText(file))?.trim()
    const seen = versionFile(home, place, branch), was = await readJson(seen).catch(() => null)
    // A window that was open before an update still has the word, and passes things on in the form of its own time.
    let olderWindows = Boolean(word) && (was?.olderWindows || was?.version !== VERSION)
    if (!/^[\w-]{20,}$/.test(word ?? '')) { word = random(24); olderWindows = false; await writeWhole(file, word + '\n', 0o600) }
    await writeWhole(seen, JSON.stringify({ version: VERSION, olderWindows }), 0o600)
    await fs.chmod(file, 0o600)
    // The files of somebody else's project aren't on this disk, so a picture of it is put into a folder of this app first.
    let shown = null
    const light = async (sub, name) => {
      if (p.here) return fs.realpath(p.at('.canon', sub)).catch(() => p.at('.canon', sub))
      shown ??= await fs.mkdtemp(path.join(os.tmpdir(), 'canon-seen-'))
      const at = path.join(shown, sub), data = /^[^/\\]+$/.test(name) && !existsSync(path.join(at, name)) ? await keeper.file(`${sub}/${name}`) : null
      if (data) await writeWhole(path.join(at, name), data)
      return at
    }
    endShown = () => shown && fs.rm(shown, { recursive: true, force: true })
    net = server({ service: result, word: () => word, olderWindows, window, example, picture: light })
    let wanted = port
    if (wanted == null) wanted = (await ports({ keep: work.keep, place, home, branch }).port(null)).port
    let got
    try { if (wanted && !await isFree(wanted)) throw Object.assign(new Error(), { code: 'EADDRINUSE' }); got = await net.listen(wanted) } catch (error) {
      if (!['EADDRINUSE', 'EACCES'].includes(error.code)) throw error
      got = await net.listen(0)
      addressSaid = `The app has another address than usual, because something else is using port ${wanted}. It has the usual one again when that has ended and the app is started again.`
      result.says = addressSaid
    }
    address = `http://localhost:${got}/#${word}`
    result.address = address
    result.word = word
    result.port = got
  }
  await work.recover()
  return result
}

// ---- The app of a project, running somewhere on this computer

/** The files of the apps that are open, for this place. */
async function filesFor(home, place, branch) {
  const own = await readJson(runningFile(home, place, branch)).catch(() => null)
  if (own || branch) return own ? [own] : []
  const names = await fs.readdir(path.join(home, 'running')).catch(() => [])
  const all = await Promise.all(names.filter(name => name.endsWith('.json')).map(name => readJson(path.join(home, 'running', name)).catch(() => null)))
  return all.filter(one => one?.place === place)
}

/** Where an app is reached, from its file. It only answers whoever names the version that it was when it started. */
const baseOf = one => { const url = new URL(one.address); return { base: `http://127.0.0.1:${url.port}`, word: url.hash.slice(1), version: versionOf(one) } }

function request({ base, word, version }, way, { method = 'GET', body, timeout } = {}) {
  return new Promise((done, fail) => {
    const sent = http.request(base + way, { method, agent: false, headers: { 'X-Canon': word, ...(version ? { 'X-Canon-Version': version } : {}), ...(body == null ? {} : { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) }) } }, done)
    sent.on('error', fail)
    if (timeout) sent.setTimeout(timeout, () => sent.destroy(Object.assign(new Error('It doesn\'t answer.'), { code: 'ETIMEDOUT' })))
    sent.end(body)
  })
}

/** Whether an app answers there and knows the word: true, false, or null if it only takes long. */
async function answers(one) {
  try {
    const response = await request(baseOf(one), '/news', { timeout: 5000 })
    response.destroy()
    return response.statusCode === 200
  } catch (error) { return error.code === 'ETIMEDOUT' && await alive(one.pid) ? null : false }
}

const gone = () => new Refusal('failed', 'The app has ended.', 'Start it again with `canon`.')

/** The same three functions for a service that is running already, or null if there is none. */
export async function find({ place: given, home: homeGiven, branch }) {
  const place = placeOf(given), home = homeOf(homeGiven)
  let there = null
  for (const one of await filesFor(home, place, branch)) if (one.address && await answers(one)) { there = one; break }
  if (!there) return null
  const at = baseOf(there)

  async function call(way, options) {
    let response
    try { response = await request(at, way, options) } catch { throw gone() }
    const parts = []
    try { for await (const part of response) parts.push(part) } catch { throw gone() }
    let value
    try { value = JSON.parse(Buffer.concat(parts).toString('utf8')) } catch { throw new Refusal('failed', 'The app gave no answer that can be read.', 'Try it again.') }
    if (value?.error) { const { code, message, next, ...more } = value.error; throw new Refusal(code, message, next, more) }
    return value
  }

  // The app may have been started somewhere else. That it is a worker who asks can only be seen here.
  const mayStart = new Set()
  return {
    address: there.address, place: there.place, pid: there.pid, older: versionOf(there) !== VERSION,
    ask: async (name, input = {}) => {
      if (name !== 'offer') return call(`/ask/${encodeURIComponent(name)}?input=${encodeURIComponent(JSON.stringify(input ?? {}))}`)
      const command = typeof input?.worker === 'object' ? input.worker?.command : input?.worker
      await guard(isFolder(place) ? place : null, command)
      const offer = await call(`/ask/offer?input=${encodeURIComponent(JSON.stringify(input ?? {}))}`)
      mayStart.add(offer.offer)
      return offer
    },
    do: async (name, input = {}) => {
      if (name === 'start' && !mayStart.has(input?.offer)) await guard(isFolder(place) ? place : null)
      return call(`/do/${encodeURIComponent(name)}`, { method: 'POST', body: JSON.stringify(input ?? {}) })
    },
    news: f => {
      let over = false, response = null
      const listen = async () => {
        while (!over) {
          try {
            response = await request(at, '/news')
            if (response.statusCode !== 200) { response.destroy(); return }
            let text = ''
            response.setEncoding('utf8')
            for await (const more of response) {
              text += more
              for (let end; (end = text.indexOf('\n\n')) >= 0; text = text.slice(end + 2)) {
                const line = text.slice(0, end)
                if (line.startsWith('data: ') && !over) f(JSON.parse(line.slice(6)))
              }
            }
          } catch {}
          if (!over) await sleep(1000)
        }
      }
      listen()
      return () => { over = true; response?.destroy() }
    },
  }
}

/**
 * The app that is running, as `find` gives it, if it is this version. Another one is ended, and `ended` is called, so that
 * this one can take its place. While it has work going on it stays, and nothing is asked of it.
 */
export async function current({ place, home, branch, ended }) {
  const there = await find({ place, home, branch })
  if (!there?.older) return there
  const name = path.basename(placeOf(place)), stop = 'end that work and its app with `canon stop --all`'
  let going
  try {
    const jobs = (await there.ask('status')).working ?? [], rounds = (await there.ask('rounds') ?? []).filter(one => ['running', 'waiting'].includes(one.state))
    going = jobs.length > 0 || rounds.length > 0
  } catch (error) { throw new Refusal('busy', `The app that is running for ${name} is from before the update, and doesn't say whether it has work going on: ${error.message}`, `Try it again in a minute, or ${stop}.`) }
  if (going) throw new Refusal('busy', `The app was updated, and the one from before still has work going on for ${name}. So nothing was done.`, `Wait until that is finished, with \`canon wait\`, and try it again. Or ${stop}.`)
  try { process.kill(there.pid, 'SIGTERM') } catch {}
  const file = runningFile(homeOf(home), placeOf(place), branch)
  for (const until = Date.now() + 30000; await alive(there.pid) && (await readJson(file).catch(() => null))?.pid === there.pid; await sleep(50)) if (Date.now() > until) throw new Refusal('busy', `The app from before the update is still ending something (process ${there.pid}).`, 'Try it again in a minute.')
  await ended?.()
  return null
}

/** Opens another project in an app of its own, and gives its address, with `open: true` if it was open already. */
export async function visit({ place: given, branch, home: homeGiven, shelf }) {
  if (/^http:/.test(given)) throw new Refusal('bad_input', 'Only addresses that begin with https:// or git@ are taken.', 'Use such an address, or a folder.')
  const place = placeOf(given), home = homeOf(homeGiven)
  if (!isAddress(place) && !isFolder(place)) throw new Refusal('not_found', `There is no folder ${place}.`, 'Name another folder, or the address of a repository such as https://github.com/NAME/PROJECT.')
  const there = await current({ place, home, branch })
  if (there) return { address: there.address, open: true }
  await fs.mkdir(path.join(home, 'work'), { recursive: true, mode: 0o700 })
  const log = path.join(home, 'work', `${idOf(place, branch)}.log`)
  const out = openSync(log, 'w', 0o600)
  const env = { ...process.env, CANON_HOME: home }
  delete env.PORT
  // In a browser with WebContainers nobody would find it again, so it ends with whoever started it.
  const stays = !inWebContainer()
  const child = spawn(process.execPath, [path.join(HERE, 'app.js'), place, ...(branch ? [branch] : [])], { detached: stays, stdio: ['ignore', out, out], cwd: home, env })
  closeSync(out)
  let ended = null
  child.on('error', error => { ended = error.message }).on('exit', code => { ended ??= `It ended with ${code}.` })
  if (stays) child.unref(); else process.on('exit', () => child.kill())
  for (const until = Date.now() + 90000; Date.now() < until; await sleep(150)) {
    const over = ended
    const found = await find({ place, home, branch })
    if (found) return { address: found.address }
    if (over) {
      const said = ((await readText(log, '')) ?? '').trim().split('\n').filter(Boolean)
      throw new Refusal('failed', `The project could not be opened. ${said.at(-1) ?? over}`, 'Look whether the folder or the address is right, and try it again.')
    }
  }
  throw new Refusal('failed', 'The project could not be opened within a minute and a half.', 'Try it again. If it comes from far away, it may only take longer.')
}

// ---- Being the one app for a project. Only app.js uses these.

/** Claims the place for this process. False if another app has it already. */
export async function claim({ place, home, branch }) {
  const file = runningFile(home, place, branch)
  await fs.mkdir(path.dirname(file), { recursive: true, mode: 0o700 })
  const mine = { place, ...(branch ? { branch } : {}), pid: process.pid, version: NUMBER, code: CODE, address: null, word: null }
  for (let again = 0; again < 200; again++) {
    const part = `${file}.${process.pid}.part`
    await fs.writeFile(part, JSON.stringify(mine), { mode: 0o600 })
    try { await fs.link(part, file); return { file, mine } } catch (error) { if (error.code !== 'EEXIST') { if (!existsSync(file)) { await fs.rename(part, file); return { file, mine } } } } finally { await fs.rm(part, { force: true }) }
    const text = await readText(file)
    if (text == null) continue
    let other = null
    try { other = JSON.parse(text) } catch {}
    if (other?.address ? await answers(other) !== false : other && await alive(other.pid) && Date.now() - (await fs.stat(file).catch(() => ({ mtimeMs: 0 }))).mtimeMs < 90000) return null
    // It was left behind. Two who see that at the same time must not both take it away.
    const aside = `${file}.${process.pid}.old`
    try { await fs.rename(file, aside) } catch { continue }
    if (await readText(aside) !== text) await fs.link(aside, file).catch(() => {})
    await fs.rm(aside, { force: true })
    await sleep(20)
  }
  return null
}

export const announce = (claimed, { address, word }) => writeWhole(claimed.file, JSON.stringify({ ...claimed.mine, address, word }), 0o600)
export async function release(claimed) {
  const one = await readJson(claimed.file).catch(() => null)
  if (one?.pid === process.pid) await fs.rm(claimed.file, { force: true })
}
export const newWord = ({ place, home, branch }) => Promise.all([wordFile, versionFile].map(file => fs.rm(file(home, place, branch), { force: true })))
