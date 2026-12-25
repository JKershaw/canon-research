// Harbour, through a spool folder that the owner has named. Canon never calls Harbour itself: Harbour's API takes jobs, not folders.
// The owner's relay (`canon relay`, relay.js) or the owner by hand reads each new job folder, dispatches it with Harbour, writes the dispatch's ID back, and returns what came of it.
import { randomUUID, createHash } from 'node:crypto'
import { promises as fs, existsSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'

export const name = 'Harbour (through the owner\'s relay)'
/** It is told what it may cost. Whether it keeps to that is up to Harbour and the driver. */
export const keepsToMoney = false

const LIMITS = { files: 5000, bytes: 200e6, answer: 200e3 }
const POLL = Number(process.env.CANON_HARBOUR_POLL_MS) || 2000
const sleep = ms => new Promise(done => setTimeout(done, ms))
const sha = data => createHash('sha256').update(data).digest('hex')

/** The spool the owner has named, outside any project and any worker's folder. */
export function spool(env = process.env) {
  const at = env.CANON_HARBOUR_SPOOL
  if (!at || !path.isAbsolute(at)) throw Object.assign(new Error('Harbour\'s API takes jobs, not folders, so the app doesn\'t talk to Harbour itself, and the owner hasn\'t named a spool for it.'), { next: 'Set CANON_HARBOUR_SPOOL to an absolute folder outside the project, that only you can read, and run `canon relay` on it (or relay it by hand). Or choose a worker on this computer.' })
  return path.resolve(at)
}

async function list(root, rel = '') {
  const out = []
  for (const e of await fs.readdir(path.join(root, rel), { withFileTypes: true })) {
    const at = rel ? `${rel}/${e.name}` : e.name
    if (e.isSymbolicLink()) continue
    if (e.isDirectory()) out.push(...await list(root, at))
    else if (e.isFile()) out.push(at)
  }
  return out
}

/** Copies a job's folder into the spool, and writes a manifest that doesn't change afterwards. Nothing from the environment goes along. */
/** What a job is, for the manifest. */
export const KINDS = ['build', 'check', 'sort', 'read', 'light', 'say', 'explain']

async function enqueue({ folder, message, dollars, minutes, model, effort, task }, { spool: root, job: id }) {
  if (folder && (root === folder || root.startsWith(folder + path.sep) || folder.startsWith(root + path.sep))) throw new Error('The Harbour spool may not lie in the folder of the work, or around it.')
  await fs.mkdir(root, { recursive: true, mode: 0o700 })
  const dir = path.join(root, id)
  await fs.mkdir(dir, { mode: 0o700 })
  await fs.cp(folder, path.join(dir, 'input'), { recursive: true, verbatimSymlinks: true })
  const files = []
  for (const rel of (await list(path.join(dir, 'input'))).sort()) {
    const data = await fs.readFile(path.join(dir, 'input', rel))
    files.push({ path: rel, bytes: data.length, sha256: sha(data) })
  }
  await fs.writeFile(path.join(dir, 'message.md'), message, { mode: 0o400 })
  const manifest = { canon_harbour_relay: 1, job: id, created: new Date().toISOString(), message_sha256: sha(message), kind: KINDS.includes(task) ? task : null, limits: { dollars, minutes, model: model ?? null, effort: effort ?? null }, return: { answer: 'result/answer.json', files: ['made/', 'lines.json', 'tries/'], at_most: LIMITS }, files }
  await fs.writeFile(path.join(dir, 'manifest.json'), JSON.stringify(manifest, null, 1) + '\n', { mode: 0o400 })
  await fs.mkdir(path.join(dir, 'result'), { mode: 0o700 })
  await fs.writeFile(path.join(dir, 'README.txt'), `A job of the Canon app, for Harbour. \`canon relay\` does all of this, or the owner by hand.\n1. Dispatch input/ with message.md and the limits in manifest.json.\n2. Write dispatch.json: { "dispatch_id": "…" }. The app links this job to that ID, once.\n3. When it is finished, put what it made into result/ (made/, lines.json, tries/), then result/answer.json last: { "job": "${id}", "dispatch_id": "…", "manifest_sha256": "<sha256 of manifest.json as it lies>", "files": [{ "path": "made/…", "sha256": "…" }, …every file in result/ but answer.json], "result": "…", "cost": null, "is_error": false }.\n   Nothing is used if a file isn't named, a hash differs, the manifest or the dispatch is another, or a line of lines.json differs from input/lines.json.\n4. Read outcome.json when it appears: what came of it, whether it was put in use, and why not. brought.json only says that files were brought back.\nIf stop.requested appears, stop the dispatch and write stop.confirmed: { "dispatch_id": "…" }. A stop.confirmed that comes later counts all the same.\nIf link.refused appears, the owner has refused the dispatch IDs in it for this job: write dispatch.json anew with the right one. A refused ID is never used.\nNo credential belongs in this folder.\n`, { mode: 0o400 })
  await fs.writeFile(path.join(dir, 'enqueued'), sha(JSON.stringify(manifest)) + '\n', { mode: 0o400 })
}

const readJson = file => { try { return JSON.parse(readFileSync(file, 'utf8')) } catch { return null } }

/** The dispatch IDs that the owner has refused for this job, from the handle and from link.refused in the spool. */
function refusedOf(handle, dir) {
  const there = readJson(path.join(dir, 'link.refused'))?.refused
  const all = [...new Set([...(handle.refused ?? []), ...(Array.isArray(there) ? there.filter(one => typeof one === 'string') : [])])]
  handle.refused = all
  return all
}

/** The dispatch that this job is linked to. It is read from dispatch.json once, and doesn't change afterwards, unless the owner refuses it before anything was taken in. A refused ID is never linked again. */
function link(handle, dir, linked) {
  const said = readJson(path.join(dir, 'dispatch.json'))?.dispatch_id
  if (typeof said !== 'string' || !said) return null
  if (!handle.dispatch_id) { if (refusedOf(handle, dir).includes(said)) return null; handle.dispatch_id = said; linked?.(handle) }
  return said === handle.dispatch_id ? null : `dispatch.json names the dispatch ${said} now, and this job is linked to ${handle.dispatch_id}.`
}

const PLACE = rel => (rel === 'lines.json' || rel.startsWith('made/') || rel.startsWith('tries/')) && !rel.split('/').includes('..')

/** Whether what came back belongs to the job, the dispatch and the revision that were agreed to. Gives the reason if not. */
async function verify(handle, dir, answer) {
  const linkWrong = link(handle, dir, null)
  if (linkWrong) return linkWrong
  if (!handle.dispatch_id) return 'There is no dispatch.json, so it isn\'t known which dispatch this came from.'
  if (answer.dispatch_id !== handle.dispatch_id) return `The answer names the dispatch ${answer.dispatch_id ?? 'none'}, and this job is linked to ${handle.dispatch_id}.`
  let manifestFile
  try { manifestFile = await fs.readFile(path.join(dir, 'manifest.json')) } catch { return 'The manifest of this job is missing from the spool.' }
  const manifest = readJson(path.join(dir, 'manifest.json'))
  const enqueued = (await fs.readFile(path.join(dir, 'enqueued'), 'utf8').catch(() => '')).trim()
  if (!manifest || manifest.job !== handle.job || sha(JSON.stringify(manifest)) !== enqueued) return 'The manifest in the spool isn\'t the one that was sent.'
  if (answer.manifest_sha256 !== sha(manifestFile)) return `The answer ${answer.manifest_sha256 ? 'names another manifest' : 'names no manifest'}, so it may belong to another revision.`
  if (!Array.isArray(answer.files)) return 'The answer doesn\'t name the files that it returns, so they can\'t be told from others.'
  const named = new Map()
  for (const one of answer.files) {
    if (typeof one?.path !== 'string' || typeof one?.sha256 !== 'string' || named.has(one.path)) return 'The answer names a file twice, or without its hash.'
    if (!PLACE(one.path)) return `The answer names ${one.path}, which doesn't belong in what comes back.`
    named.set(one.path, one.sha256)
  }
  const there = (await list(path.join(dir, 'result'))).filter(rel => rel !== 'answer.json')
  const extra = there.filter(rel => !named.has(rel)), missing = [...named.keys()].filter(rel => !there.includes(rel))
  if (extra.length) return `In result/ lies what the answer doesn't name: ${extra.slice(0, 5).join(', ')}${extra.length > 5 ? ' and more' : ''}.`
  if (missing.length) return `The answer names what isn't in result/: ${missing.slice(0, 5).join(', ')}${missing.length > 5 ? ' and more' : ''}.`
  if (there.length > LIMITS.files) return 'What came back from Harbour is larger than the limits in the manifest.'
  let bytes = 0
  for (const rel of there) {
    const data = await fs.readFile(path.join(dir, 'result', rel))
    if ((bytes += data.length) > LIMITS.bytes) return 'What came back from Harbour is larger than the limits in the manifest.'
    if (sha(data) !== named.get(rel)) return `${rel} isn't the file that the answer names: its hash differs.`
  }
  if (there.includes('lines.json')) {
    const sent = manifest.files?.find(one => one.path === 'lines.json')
    const input = await fs.readFile(path.join(dir, 'input', 'lines.json')).catch(() => null)
    if (!sent || !input || sha(input) !== sent.sha256) return 'The lines that went out aren\'t in the spool as they were sent.'
    const before = JSON.parse(input), now = readJson(path.join(dir, 'result', 'lines.json'))
    if (!Array.isArray(now) || now.length !== before.length) return 'lines.json came back with other lines than went out.'
    const other = before.find((line, i) => now[i]?.number !== line.number || now[i]?.page !== line.page || now[i]?.line !== line.line)
    if (other) return `Line ${other.number}, on ${other.page}, came back with other words or in another place than it went out.`
  }
  return null
}

/** Brings back what the driver returned, only into the work's own folder, only these places, and within limits. */
async function bring(handle) {
  const from = path.join(handle.spool, handle.job, 'result')
  let count = 0, bytes = 0
  for (const rel of await list(from)) {
    if (rel === 'answer.json') continue
    if (!PLACE(rel)) continue
    const data = await fs.readFile(path.join(from, rel))
    if (++count > LIMITS.files || (bytes += data.length) > LIMITS.bytes) throw new Error('What came back from Harbour is larger than the limits in the manifest, and was not brought back.')
    const to = path.join(handle.folder, rel)
    await fs.mkdir(path.dirname(to), { recursive: true })
    await fs.writeFile(to, data)
  }
  return count
}

/** Waits for the job that a handle names. It never sends anything again. */
function watch(handle, { linked } = {}) {
  let stopping = null, finishedAlready = false
  const dir = path.join(handle.spool, handle.job)
  const finished = (async () => {
    if (!existsSync(path.join(dir, 'enqueued'))) return { how: 'ended', answer: '', cost: null, failed: true, why: `The Harbour job ${handle.job} isn't in the spool any more. It was not sent again.` }
    for (;;) {
      if (stopping) return stopping
      link(handle, dir, linked)
      const answer = readJson(path.join(dir, 'result', 'answer.json'))
      // An answer that names a refused dispatch, or that comes while the job waits for a new link after a refusal, is not used. The job waits on.
      const waitsForLink = !handle.dispatch_id && refusedOf(handle, dir).length > 0
      if (answer && answer.job === handle.job && (waitsForLink || refusedOf(handle, dir).includes(answer.dispatch_id)) && !existsSync(path.join(dir, 'stop.requested'))) { await sleep(POLL); continue }
      if (answer && answer.job === handle.job) {
        if (existsSync(path.join(dir, 'stop.requested'))) return { how: 'stopped', answer: '', cost: null, failed: false, why: 'It was stopped before its answer came, and what came back is not used.' }
        finishedAlready = true
        // Nothing is brought back that can't be shown to belong to this job, its dispatch and the agreed revision.
        const wrong = await verify(handle, dir, answer)
        if (wrong) return { how: 'ended', answer: '', cost: null, failed: true, refused: true, dispatch: handle.dispatch_id ?? null, why: `What came back from Harbour was not used: ${wrong} Nothing of it was brought back, and what was in use stays.` }
        const brought = path.join(dir, 'brought.json')
        if (!existsSync(brought)) {
          let count
          try { count = await bring(handle) } catch (error) { return { how: 'ended', answer: '', cost: null, failed: true, refused: true, why: error.message } }
          await fs.writeFile(brought, JSON.stringify({ at: new Date().toISOString(), job: handle.job, dispatch_id: handle.dispatch_id, files: count, decided: false }) + '\n', { flag: 'wx' }).catch(() => {})
        }
        const words = typeof answer.result === 'string' ? answer.result : answer.text ?? ''
        const cost = typeof answer.cost === 'number' && answer.cost >= 0 ? answer.cost : null
        return { how: 'ended', answer: String(words).slice(0, LIMITS.answer), cost, failed: Boolean(answer.is_error), why: answer.is_error ? String(words || 'Harbour said that it failed.').slice(-600) : null, dispatch: handle.dispatch_id }
      }
      if (Date.now() > handle.deadline) { await ask(dir); return { how: 'time', answer: '', cost: null, failed: false, why: 'The time was up. Stop was asked for the Harbour job.' } }
      await sleep(POLL)
    }
  })()
  async function stop() {
    // The driver hears of it also when the answer has come already.
    await ask(dir)
    if (finishedAlready) return
    // Stop counts as confirmed only when the driver says so. Until then the app says that it was asked for.
    for (let waited = 0; waited < 10000 && !existsSync(path.join(dir, 'stop.confirmed')); waited += 250) await sleep(250)
    const confirmed = existsSync(path.join(dir, 'stop.confirmed'))
    stopping = { how: 'stopped', answer: '', cost: null, failed: false, asked: !confirmed, why: confirmed ? 'Harbour has confirmed that it stopped.' : 'Stop was asked for. Harbour hasn\'t confirmed it yet, and whatever comes back from this job is not used.' }
  }
  return { finished, stop }
}

/** Stop for a job whose answer has come already, while the app still starts or tries what came back: the driver hears of it, and whether it has confirmed. */
export async function request(handle) {
  if (!handle?.job || !handle?.spool) return { asked: false }
  const dir = path.join(handle.spool, handle.job)
  if (!existsSync(path.join(dir, 'enqueued'))) return { asked: false }
  await ask(dir)
  return { asked: !existsSync(path.join(dir, 'stop.confirmed')) }
}

/** The owner refuses the link of a job, before anything that came back was taken in. The job isn't linked any more, and waits for another dispatch. */
export async function refuse(handle) {
  if (!handle?.job || !handle?.spool) return { refused: null, why: 'This isn\'t a Harbour job.' }
  const dir = path.join(handle.spool, handle.job)
  if (!handle.dispatch_id) return { refused: null, why: 'This job isn\'t linked to a dispatch yet, so there is nothing to refuse.' }
  if (existsSync(path.join(dir, 'brought.json'))) return { refused: null, late: true, why: `What came back from the dispatch ${handle.dispatch_id} has been taken in already, so its link can't be refused any more. Only Stop ends the job.` }
  const id = handle.dispatch_id
  const refused = [...new Set([...refusedOf(handle, dir), id])]
  const file = path.join(dir, 'link.refused'), part = file + '.part'
  await fs.writeFile(part, JSON.stringify({ refused, at: new Date().toISOString() }) + '\n', { mode: 0o600 })
  await fs.rename(part, file)
  handle.refused = refused
  handle.dispatch_id = null
  return { refused: id }
}

/** When the driver confirmed Stop, as an ISO time, or null. Read at any time, also long after the job has ended. */
export function confirmed(handle, root) {
  const at = handle?.spool ?? root
  if (!handle?.job || !at) return null
  try { return statSync(path.join(at, handle.job, 'stop.confirmed')).mtime.toISOString() } catch { return null }
}

/** outcome.json once more, with what is known now about the stop. */
export async function retell(handle, root, more) {
  const at = handle?.spool ?? root
  if (!handle?.job || !at) return
  const was = readJson(path.join(at, handle.job, 'outcome.json'))
  if (!was) return
  await tell({ ...handle, spool: at, dispatch_id: was.dispatch_id ?? handle.dispatch_id }, { ...Object.fromEntries(Object.entries(was).filter(([key]) => !['job', 'dispatch_id', 'at'].includes(key))), ...more })
}

async function ask(dir) {
  await fs.writeFile(path.join(dir, 'stop.requested'), JSON.stringify({ at: new Date().toISOString() }) + '\n', { flag: 'wx' }).catch(() => {})
}

/** Tells the driver what came of the job, once the app has decided: whether it is in use, and why not. */
export async function tell(handle, outcome) {
  if (!handle?.job || !handle?.spool) return
  const dir = path.join(handle.spool, handle.job)
  if (!existsSync(path.join(dir, 'enqueued'))) return
  const file = path.join(dir, 'outcome.json'), part = file + '.part'
  await fs.writeFile(part, JSON.stringify({ job: handle.job, dispatch_id: handle.dispatch_id ?? null, at: new Date().toISOString(), ...outcome }, null, 1) + '\n', { mode: 0o600 })
  await fs.rename(part, file)
}

export function start(input) {
  let root
  try { root = spool() } catch (error) { return { handle: null, finished: Promise.resolve({ how: 'ended', answer: '', cost: null, failed: true, why: `${error.message} ${error.next}` }), stop: async () => {} } }
  // The handle is whole at once, so that it is written down before anything is sent, and a restart finds this job and no other.
  const handle = { kind: 'harbour', spool: root, job: randomUUID(), folder: input.folder, deadline: Date.now() + input.minutes * 60000, refused: [] }
  let watching = null, early = false
  const finished = enqueue(input, handle).then(() => { watching = watch(handle, { linked: input.linked }); if (early) watching.stop(); return watching.finished },
    error => ({ how: 'ended', answer: '', cost: null, failed: true, why: error.message }))
  return { handle, finished, stop: async () => { if (watching) return watching.stop(); early = true } }
}

/** Goes on with a job that was given to Harbour before the app was ended. */
export function rejoin(handle, { linked } = {}) {
  if (!handle?.job || !handle?.spool) return { finished: Promise.resolve({ how: 'ended', answer: '', cost: null, failed: true, why: 'Which Harbour job this was isn\'t known. It was not sent again.' }), stop: async () => {} }
  return watch(handle, { linked })
}

/** The app ended. The job goes on at Harbour and is fetched at the next start. */
export const end = async () => {}
