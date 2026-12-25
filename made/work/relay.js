#!/usr/bin/env node
// `canon relay`: the owner's driver for the kind `harbour`. One pass over the spool, then it ends.
// It reaches Harbour only through the owner's own, signed-in Harbour client (HARBOUR_LOCAL_BASE, HARBOUR_LOCAL_SOCKET),
// which adds the credential itself. It never reads, writes, prints or passes on a credential.
import http from 'node:http'
import https from 'node:https'
import { createHash } from 'node:crypto'
import { promises as fs, existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const sha = data => createHash('sha256').update(data).digest('hex')
const readJson = file => { try { return JSON.parse(readFileSync(file, 'utf8')) } catch { return null } }
const sleep = ms => new Promise(done => setTimeout(done, ms))
const ENDED = ['done', 'failed', 'aborted', 'cancelled']
const KINDS = ['build', 'check', 'sort', 'read', 'light', 'say', 'explain']
const PLACES = ['made/', 'lines.json', 'tries/']
/** Folders that aren't evidence: packages, temporary things, caches and a browser's profile. */
const NOT_EVIDENCE = name => /^(node_modules|tmp|temp|\.tmp|cache|caches|\.cache|__pycache__|\.npm|\.yarn|\.pnpm-store|\.git|\.venv|venv)$/i.test(name) || /(^|[-_.])(profile|user-data(-dir)?)([-_.]|$)/i.test(name)
const STALE_LOCK = 10 * 60000

export class Unclear extends Error {}

const USAGE = `canon relay [--spool FOLDER] [--only JOB] [--workspace FILE] [--prefix NAME] [--role NAME] [--reports-to ID]
            [--extra FILE] [--return LIST] [--file-mb N] [--no-send] [--wait MINUTES] [--pending | --report]
  One pass over the jobs that the app has made in the spool (CANON_HARBOUR_SPOOL): brings back what has finished,
  passes on Stop, then sends what waits, through your own Harbour client (HARBOUR_LOCAL_BASE, HARBOUR_LOCAL_SOCKET).
  It ends with 0 when nothing went wrong, 1 when Harbour refused something or something couldn't be brought back,
  and 2 when it wasn't understood.`

const FLAGS = { spool: 1, only: 1, workspace: 1, prefix: 1, role: 1, 'reports-to': 1, extra: 1, return: 1, 'file-mb': 1, wait: 1, 'no-send': 0, pending: 0, report: 0, help: 0, json: 0 }

export function parse(argv) {
  const o = {}
  for (let i = 0; i < argv.length; i++) {
    const [flag, inline] = argv[i].startsWith('--') ? argv[i].slice(2).split(/=(.*)/s) : [null]
    if (!flag || !(flag in FLAGS)) throw new Unclear(`canon relay doesn't know "${argv[i]}".`)
    if (FLAGS[flag]) {
      const value = inline ?? argv[++i]
      if (value === undefined || value === '') throw new Unclear(`--${flag} needs a value.`)
      o[flag] = value
    } else { if (inline !== undefined) throw new Unclear(`--${flag} takes no value.`); o[flag] = true }
  }
  if (o.pending && o.report) throw new Unclear('Choose --pending or --report, not both.')
  for (const flag of ['file-mb', 'wait']) if (o[flag] !== undefined && !(Number(o[flag]) > 0)) throw new Unclear(`--${flag} needs a number above 0.`)
  for (const flag of ['prefix', 'role']) if (o[flag] !== undefined && !/^[a-z0-9][a-z0-9-]{0,30}$/i.test(o[flag])) throw new Unclear(`--${flag} takes letters, digits and -.`)
  if (o.return !== undefined) {
    o.return = o.return.split(',').map(one => one.trim()).filter(Boolean).map(one => one === 'made' || one === 'tries' ? one + '/' : one)
    const wrong = o.return.filter(one => !PLACES.includes(one))
    if (!o.return.length || wrong.length) throw new Unclear(`--return takes made/, lines.json and tries/, as a list with commas${wrong.length ? `, not ${wrong.join(', ')}` : ''}.`)
  }
  return o
}

/** The owner's Harbour client on this computer. It adds the credential; the relay never sees one. */
export function client(env) {
  const base = env.HARBOUR_LOCAL_BASE, socket = env.HARBOUR_LOCAL_SOCKET
  if (!base) return null
  let url
  try { url = new URL(base) } catch { return null }
  const prefix = url.pathname.replace(/\/$/, '') + '/api/proxy/'
  return function call(method, rel, body, { timeout = 70000 } = {}) {
    return new Promise(resolve => {
      const data = body === undefined ? null : Buffer.from(JSON.stringify(body))
      const headers = { host: url.host, accept: 'application/json', ...(data ? { 'content-type': 'application/json', 'content-length': data.length } : {}), ...(method === 'POST' ? { 'X-Harbour-Intent': 'write' } : {}) }
      const options = { method, path: prefix + rel, headers, timeout, ...(socket ? { socketPath: socket } : { hostname: url.hostname, port: url.port || undefined }) }
      const req = (url.protocol === 'https:' && !socket ? https : http).request(options, res => {
        const chunks = []
        res.on('data', chunk => chunks.push(chunk))
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8')
          let json = null
          try { json = text ? JSON.parse(text) : null } catch {}
          resolve({ status: res.statusCode, json })
        })
      })
      req.on('timeout', () => req.destroy(new Error('Harbour\'s client took too long to answer.')))
      req.on('error', error => resolve({ status: 0, json: null, error: error.message }))
      if (data) req.write(data)
      req.end()
    })
  }
}

const unwrap = json => (json && typeof json === 'object' && json.item && typeof json.item === 'object' ? json.item : json) ?? {}
const iso = value => { const t = Date.parse(value); return Number.isFinite(t) ? new Date(t).toISOString() : null }
const writeOnce = (file, value) => fs.writeFile(file, JSON.stringify(value, null, 1) + '\n', { flag: 'wx', mode: 0o600 }).then(() => true, () => false)
async function writeLast(file, value) {
  const part = file + '.part'
  await fs.writeFile(part, JSON.stringify(value, null, 1) + '\n', { mode: 0o600 })
  await fs.rename(part, file)
}

/** Why a run refused to bring back, send or cancel, kept in the job's folder for --report, and what needs the owner.
 *  `step` is 'bring back', 'send' or 'stop'; it is cleared when that step later succeeds. */
const keepTrouble = (s, step, why, missing, cause = null) => writeLast(path.join(s.dir, 'relay.trouble.json'), { at: new Date().toISOString(), step, cause, clientId: s.clientId, dispatch_id: s.linked ?? null, why, missing })
async function clearTrouble(s, step, causes = null) {
  const t = readJson(path.join(s.dir, 'relay.trouble.json'))
  if (!t || (t.step ?? 'send') !== step || (causes && !causes.includes(t.cause))) return
  await fs.rm(path.join(s.dir, 'relay.trouble.json'), { force: true })
}
const WRONG_LINK = 'look at the dispatch and refuse the link (link.refused), or stop the job'

/** A job folder that the app has made: its manifest is unchanged since the app wrote `enqueued`. Anything else is left alone. */
function appJob(root, name) {
  const dir = path.join(root, name)
  let raw
  try { if (!statSync(dir).isDirectory()) return null; raw = readFileSync(path.join(dir, 'manifest.json')) } catch { return null }
  let manifest
  try { manifest = JSON.parse(raw) } catch { return null }
  const enqueued = (() => { try { return readFileSync(path.join(dir, 'enqueued'), 'utf8').trim() } catch { return '' } })()
  if (manifest?.canon_harbour_relay !== 1 || manifest.job !== name || !enqueued || sha(JSON.stringify(manifest)) !== enqueued || !existsSync(path.join(dir, 'message.md'))) return null
  return { name, dir, manifest, manifestSha: sha(raw) }
}

/** Everything about a job that lies in the spool now. */
function stateOf(job, o) {
  const { dir, manifest, name } = job
  const at = file => path.join(dir, file)
  const refused = (readJson(at('link.refused'))?.refused ?? []).filter(one => typeof one === 'string')
  const n = refused.length
  const suffix = n ? `-r${n}` : ''
  const kind = KINDS.includes(manifest.kind) ? manifest.kind : null
  const role = o.role ?? (kind === 'build' ? 'builder' : kind === 'check' ? 'checker' : 'reviewer')
  const ownId = readJson(at(`clientid${suffix}.json`))?.clientId
  const clientId = typeof ownId === 'string' ? ownId : `${o.prefix ?? 'canon'}-${role}-${name}${suffix}`
  const dispatch = readJson(at('dispatch.json'))
  const linked = typeof dispatch?.dispatch_id === 'string' && !refused.includes(dispatch.dispatch_id) && (dispatch.clientId ?? clientId) === clientId ? dispatch.dispatch_id : null
  const workDir = at(n ? `work${suffix}` : 'work')
  const answer = readJson(at('result/answer.json'))
  const created = Date.parse(manifest.created)
  const minutes = Number(manifest.limits?.minutes)
  return {
    ...job, refused, attempt: n, suffix, kind, role: readJson(at(`clientid${suffix}.json`))?.role ?? role, clientId, dispatch, linked, workDir,
    deadline: Number.isFinite(created) && Number.isFinite(minutes) ? created + minutes * 60000 : null,
    answer: answer && answer.job === name ? answer : null,
    late: readJson(at('late.json')),
    outcome: readJson(at('outcome.json')),
    stopAsked: readJson(at('stop.requested')) ?? (existsSync(at('stop.requested')) ? {} : null),
    stopDone: readJson(at('stop.confirmed')) ?? (existsSync(at('stop.confirmed')) ? {} : null),
    done: readJson(path.join(workDir, 'DONE.json')),
    doneAt: (() => { try { return statSync(path.join(workDir, 'DONE.json')).mtime.toISOString() } catch { return null } })(),
    leftOut: readJson(at('left-out.json')),
    receipt: readJson(at(`receipt${suffix}.json`)),
    trouble: readJson(at('relay.trouble.json')),
  }
}

const broughtBack = s => Boolean(s.answer && s.linked && s.answer.dispatch_id === s.linked)
const over = s => broughtBack(s) || Boolean(s.late) || Boolean(s.outcome) || Boolean(s.stopDone)
/** Whether the owner stopped the job, by what the app wrote: outcome.json's state once it is there, before that stop.requested,
 *  which the app also writes when its own limit is up, but then only after that limit. Returns when it was stopped, or null. */
const stoppedByOwner = s => {
  if (s.outcome) return s.outcome.state === 'stopped' ? s.stopAsked?.at ?? s.outcome.at ?? 'a time not known' : null
  if (!s.stopAsked) return null
  const at = Date.parse(s.stopAsked.at)
  return Number.isFinite(at) && s.deadline != null && at >= s.deadline ? null : s.stopAsked.at ?? 'a time not known'
}
const STOPPED = at => `The owner stopped this job at ${at}, before its result was brought back, so nothing of it was used. Nothing has to be asked for again.`

/** Walks what the worker made, by the places that come back, leaving out what isn't evidence. */
async function gather(workDir, places, maxBytes, atMost) {
  const files = [], left = []
  async function walk(rel) {
    let entries
    try { entries = await fs.readdir(path.join(workDir, rel), { withFileTypes: true }) } catch { return }
    for (const e of entries.sort((a, b) => a.name < b.name ? -1 : 1)) {
      const at = `${rel}/${e.name}`
      if (e.isSymbolicLink()) { left.push({ path: at, why: 'a link, not a file' }); continue }
      if (e.isDirectory()) { if (NOT_EVIDENCE(e.name)) left.push({ path: at + '/', why: 'not evidence (packages, temporary files, a cache or a browser\'s profile)' }); else await walk(at); continue }
      if (e.isFile()) files.push(at)
    }
  }
  for (const place of places) {
    if (place.endsWith('/')) await walk(place.slice(0, -1))
    else { try { const st = await fs.lstat(path.join(workDir, place)); if (st.isFile()) files.push(place); else if (st.isSymbolicLink()) left.push({ path: place, why: 'a link, not a file' }) } catch {} }
  }
  const out = []
  let bytes = 0
  for (const rel of files) {
    const size = (await fs.stat(path.join(workDir, rel))).size
    if (size > maxBytes) { left.push({ path: rel, bytes: size, why: `larger than ${maxBytes / 1048576} MB` }); continue }
    if (out.length + 1 > (atMost?.files ?? Infinity) || bytes + size > (atMost?.bytes ?? Infinity)) { left.push({ path: rel, bytes: size, why: 'more than the manifest allows' }); continue }
    bytes += size
    out.push(rel)
  }
  return { files: out, left }
}

export default async function relay(argv = [], env = process.env, io = {}) {
  const lines = []
  const say = io.out ?? (text => console.log(text))
  const tell = text => { lines.push(text); say(text) }
  let o
  try { o = parse(argv) } catch (error) {
    if (!(error instanceof Unclear)) throw error
    tell(error.message); tell(USAGE); return 2
  }
  if (o.help) { tell(USAGE); return 0 }
  const root = o.spool ?? env.CANON_HARBOUR_SPOOL
  if (!root || !path.isAbsolute(root)) { tell('Which spool? Name it as an absolute folder with --spool FOLDER, or set CANON_HARBOUR_SPOOL as for the app.'); return 2 }
  if (!existsSync(root)) { tell(`The spool ${root} isn't there. The app makes it when it sends the first Harbour job.`); return 2 }
  let workspace = null
  if (o.workspace) {
    workspace = readJson(path.resolve(o.workspace))
    if (!workspace || typeof workspace !== 'object' || typeof workspace.name !== 'string' || !workspace.name.trim()) { tell(`The workspace ${o.workspace} isn't a JSON file with a name: { "name": "…", "target", "harness", "room", "model", "effort" }.`); return 2 }
    for (const key of ['target', 'harness', 'room', 'model', 'effort']) if (workspace[key] != null && typeof workspace[key] !== 'string') { tell(`In the workspace, ${key} has to be words.`); return 2 }
  }
  let extra = ''
  if (o.extra) { try { extra = (await fs.readFile(path.resolve(o.extra), 'utf8')).trim() } catch { tell(`--extra ${o.extra} can't be read.`); return 2 } }
  const call = client(env)
  const maxBytes = Number(o['file-mb'] ?? 5) * 1048576

  const jobsNow = () => {
    let names
    try { names = readdirSorted(root) } catch { names = [] }
    const all = names.map(name => appJob(root, name)).filter(Boolean)
    if (o.only && !all.some(job => job.name === o.only)) return null
    return all.filter(job => !o.only || job.name === o.only).map(job => stateOf(job, o))
  }
  let jobs = jobsNow()
  if (!jobs) { tell(`The spool has no job ${o.only} that the app has made.`); return 2 }

  /** How a dispatch stands at Harbour, checked to be the one asked for. */
  async function standing(s) {
    if (!call || !s.linked) return null
    const res = await call('GET', `dispatch/${encodeURIComponent(s.linked)}`)
    if (res.status !== 200) return { unknown: true, why: res.status === 404 ? `Harbour doesn't know the dispatch ${s.linked}.` : `Harbour's client couldn't say how the dispatch ${s.linked} stands${res.error ? ` (${res.error})` : ` (${res.status})`}.` }
    const d = unwrap(res.json)
    if (d.id !== s.linked) return { wrong: `Harbour answered for the dispatch ${d.id ?? 'with no ID'}, and this job is linked to ${s.linked}.` }
    if (d.clientId && d.clientId !== s.clientId) return { wrong: `The dispatch ${s.linked} belongs to ${d.clientId}, not to this job (${s.clientId}).` }
    return { status: d.status, ended: ENDED.includes(d.status), finished: iso(d.finishedAt ?? d.completedAt) }
  }

  if (o.pending || o.report) {
    const rows = []
    for (const s of jobs) {
      if (o.pending && over(s)) continue
      const st = await standing(s)
      const left = s.deadline == null ? null : s.deadline - Date.now()
      rows.push({ s, st, left, finished: Boolean(s.done) || Boolean(st?.ended) })
    }
    if (o.pending) {
      rows.sort((a, b) => (b.finished - a.finished) || ((a.left ?? Infinity) - (b.left ?? Infinity)))
      if (!rows.length) tell('Nothing in the spool waits.')
      for (const { s, st, left, finished } of rows) tell(`${s.name}  ${s.kind ?? '?'}  ${s.linked ? `dispatch ${s.linked}` : 'not sent yet'}  ${st?.status ?? (call ? st?.why ?? 'at Harbour: not known' : 'at Harbour: not known, there is no Harbour client')}${finished ? ', finished, waits to be brought back' : ''}  ${left == null ? 'limit not known' : left > 0 ? `${Math.ceil(left / 60000)} min left before the app's limit` : 'the app\'s limit is past'}`)
      if (o.json) say(JSON.stringify(rows.map(({ s, st, left, finished }) => ({ job: s.name, kind: s.kind, dispatch_id: s.linked, harbour: st?.status ?? null, finished, ms_left: left }))))
      return 0
    }
    for (const { s, st } of rows) {
      const needs = []
      // Trouble kept by an earlier run counts while it is about this link (or about sending, when nothing is linked).
      const trouble = s.trouble && (s.trouble.dispatch_id ?? null) === (s.linked ?? null) ? s.trouble : null
      if (trouble?.missing) needs.push(trouble.missing)
      const stoppedAt = s.late ? stoppedByOwner(s) : null
      if (s.late) needs.push(stoppedAt ? 'nothing, it was stopped' : s.late.again ? 'ask for the work again: it was collected too late' : 'nothing, it was decided before it came back')
      if (s.outcome && s.outcome.in_use === false && s.kind === 'build') needs.push(`look at why it isn't in use: ${s.outcome.why ?? 'not said'}`)
      if (s.stopAsked && !s.stopDone) needs.push('Stop was asked for and Harbour hasn\'t taken it yet: run the relay again')
      if (!s.linked && !over(s)) needs.push(s.refused.length ? 'run the relay, to send the next attempt' : 'run the relay, to send it')
      if (s.linked && !over(s) && (s.done || st?.ended) && trouble?.step !== 'bring back') needs.push('run the relay, to bring it back')
      tell([
        `Job ${s.name} (${s.kind ?? 'kind not known'}, ${s.role})`,
        `  workspace: ${s.dispatch?.workspace ?? 'none yet'}; dispatch: ${s.linked ?? 'not linked'}${s.refused.length ? ` (refused: ${s.refused.join(', ')})` : ''}; at Harbour: ${st?.status ?? st?.wrong ?? st?.why ?? 'not known'}`,
        `  clientId: ${s.clientId}; manifest sha256: ${s.manifestSha}`,
        `  came back: ${s.answer ? `${s.answer.files?.length ?? 0} files` : 'nothing yet'}; left out: ${s.leftOut?.left?.length ?? 0}`,
        `  the app made of it: ${s.outcome ? `${s.outcome.state ?? '?'}${s.outcome.in_use != null ? `, ${s.outcome.in_use ? 'in use' : 'not in use'}` : ''}${s.outcome.why ? ` (${s.outcome.why})` : ''}${s.outcome.tests != null ? `, tests ${JSON.stringify(s.outcome.tests)}` : ''}` : 'not decided yet'}`,
        `  stop: ${s.stopDone ? `confirmed${s.stopDone.ended ? `, it had ended at ${s.stopDone.finished ?? 'a time not known'}` : ''}` : s.stopAsked ? 'asked for' : 'none'}; failure: ${s.answer?.is_error ? String(s.answer.result ?? 'yes').slice(0, 200) : trouble ? `${trouble.why}${trouble.at ? ` (${trouble.step ?? 'send'}, ${trouble.at})` : ''}` : st?.wrong ?? 'none'}; late: ${s.late ? stoppedAt ? `no, it was stopped: ${STOPPED(stoppedAt)}` : s.late.why : 'no'}`,
        `  estimated cost: ${s.answer?.cost != null ? `$${s.answer.cost}` : s.receipt?.use?.estimateUsd != null ? `$${s.receipt.use.estimateUsd}` : 'not known'}`,
        `  needs you: ${needs.length ? [...new Set(needs)].join('; ') : 'nothing'}`,
      ].join('\n'))
    }
    if (!rows.length) tell('The spool has no job that the app has made.')
    return 0
  }

  let code = 0
  const fail = text => { tell(text); code = Math.max(code, 1) }
  if (!call && jobs.some(s => !over(s))) fail('There is no Harbour client on this computer for the relay to go through: HARBOUR_LOCAL_BASE isn\'t set. Start your own Harbour client and sign in there, then run the relay again. Nothing was sent.')
  const deadline = o.wait ? Date.now() + Number(o.wait) * 60000 : 0
  const passMs = Number(env.CANON_RELAY_PASS_MS) || 20000

  for (;;) {
    let waiting = 0
    // What has finished is brought back first, and stops are passed on, before anything new is sent.
    const byNeed = [...jobs].sort((a, b) => (Boolean(b.done) - Boolean(a.done)) || ((a.deadline ?? Infinity) - (b.deadline ?? Infinity)))
    for (const s of byNeed) {
      const lock = await take(s.dir)
      if (!lock) { tell(`${s.name}: another relay is at this job just now; it is left to that one.`); waiting++; continue }
      try { if (await tend(s)) waiting++ } finally { await lock() }
    }
    for (const s of byNeed) {
      const now = stateOf(s, o)
      if (over(now) || now.linked || now.stopAsked) continue
      const lock = await take(now.dir)
      if (!lock) { waiting++; continue }
      try { if (await send(stateOf(s, o))) waiting++ } finally { await lock() }
    }
    if (!deadline || !waiting || Date.now() + passMs > deadline) break
    await sleep(passMs)
    jobs = jobsNow() ?? []
  }
  return code

  /** Stop, and bringing back. Says whether the job still waits for something. */
  async function tend(s) {
    if (s.stopAsked && !s.stopDone) await stop(s)
    s = stateOf(s, o)
    if (broughtBack(s) || s.late || !s.linked) return !over(s) && !s.linked && !s.stopAsked
    const st = await standing(s)
    if (st?.wrong) { await keepTrouble(s, 'bring back', `${st.wrong} Nothing was brought back.`, WRONG_LINK, 'dispatch'); fail(`${s.name}: ${st.wrong} Nothing was brought back.`); return false }
    if (st?.unknown) await keepTrouble(s, 'bring back', st.why, st.why.startsWith('Harbour doesn\'t know') ? WRONG_LINK : 'run the relay again once your Harbour client can say how the dispatch stands', 'unknown')
    else if (st) await clearTrouble(s, 'bring back', ['dispatch', 'unknown'])
    if (!(st?.ended || s.done)) { if (st?.unknown) fail(`${s.name}: ${st.why}`); return true }
    // The receipt has to name the same dispatch, or nothing is used.
    let receipt = null
    if (call) {
      const res = await call('GET', `receipts/${encodeURIComponent(s.clientId)}`)
      if (res.status === 200) {
        receipt = unwrap(res.json)
        if (receipt.dispatchId !== s.linked) {
          const why = `Harbour's receipt for ${s.clientId} names the dispatch ${receipt.dispatchId ?? 'none'}, and this job is linked to ${s.linked}. Nothing was brought back.`
          await keepTrouble(s, 'bring back', why, WRONG_LINK, 'receipt'); fail(`${s.name}: ${why}`); return false
        }
      }
    }
    const finished = st?.finished ?? s.doneAt
    const decided = s.outcome?.at ?? s.stopAsked?.at ?? (s.outcome || s.stopAsked ? new Date().toISOString() : null)
    if (s.outcome || s.stopAsked) {
      const stoppedAt = stoppedByOwner(s)
      const again = !stoppedAt && Boolean(finished && s.deadline && Date.parse(finished) < s.deadline)
      const why = stoppedAt ? STOPPED(stoppedAt) : again ? 'The worker finished before the app\'s limit, and this was lost because it was collected too late. The work has to be asked for again.' : 'The app had decided about this job before its result was brought back, so nothing of it was used.'
      await clearTrouble(s, 'bring back')
      if (await writeOnce(path.join(s.dir, 'late.json'), { job: s.name, dispatch_id: s.linked, clientId: s.clientId, worker_finished: finished ?? null, app_decided: decided, limit: s.deadline ? new Date(s.deadline).toISOString() : null, used: false, again, ...(stoppedAt ? { stopped: true, stopped_at: stoppedAt } : {}), why })) tell(`${s.name}: ${stoppedAt ? 'stopped' : 'late'}. ${why}`)
      return false
    }
    const places = (o.return ?? (s.kind === 'build' ? PLACES : ['lines.json', 'tries/'])).filter(place => (s.manifest.return?.files ?? PLACES).includes(place))
    const { files, left } = await gather(s.workDir, places, maxBytes, s.manifest.return?.at_most)
    const result = path.join(s.dir, 'result')
    if ((await fs.readdir(result).catch(() => [])).length) { await keepTrouble(s, 'bring back', 'result/ isn\'t empty and has no answer for this dispatch, so nothing more is put into it.', 'look at result/ by hand', 'result'); fail(`${s.name}: result/ isn't empty and has no answer for this dispatch, so nothing more is put into it. Look at it by hand.`); return false }
    await fs.mkdir(result, { recursive: true })
    const named = []
    for (const rel of files) {
      const data = await fs.readFile(path.join(s.workDir, rel))
      await fs.mkdir(path.dirname(path.join(result, rel)), { recursive: true })
      await fs.writeFile(path.join(result, rel), data)
      named.push({ path: rel, sha256: sha(data) })
    }
    await writeLast(path.join(s.dir, 'left-out.json'), { job: s.name, dispatch_id: s.linked, at: new Date().toISOString(), stays_in: path.basename(s.workDir) + '/', left })
    const failedThere = st?.ended && st.status !== 'done'
    const words = typeof s.done?.result === 'string' ? s.done.result : failedThere ? `Harbour says that the dispatch ended as ${st.status}.` : s.done ? '' : 'The worker wrote no DONE.json.'
    const cost = typeof receipt?.use?.estimateUsd === 'number' ? receipt.use.estimateUsd : null
    await writeLast(path.join(result, 'answer.json'), {
      job: s.name, dispatch_id: s.linked, manifest_sha256: s.manifestSha, files: named, result: words, cost,
      is_error: Boolean(s.done?.is_error) || Boolean(failedThere) || !s.done,
      harbour: { state: st?.status ?? null, finished: finished ?? null, clientId: s.clientId, outcome: receipt?.outcome ?? null, use: receipt?.use ?? null, estimate_usd: cost },
    })
    await clearTrouble(s, 'bring back')
    tell(`${s.name}: brought back ${named.length} file${named.length === 1 ? '' : 's'} from the dispatch ${s.linked}${left.length ? `, and left out ${left.length} (left-out.json)` : ''}.`)
    return false
  }

  /** Stop reaches the worker: work/STOP, then a cancel at Harbour. stop.confirmed only when Harbour has taken it, or the dispatch had ended. */
  async function stop(s) {
    if (existsSync(s.workDir)) await fs.writeFile(path.join(s.workDir, 'STOP'), JSON.stringify({ at: new Date().toISOString() }) + '\n', { flag: 'wx' }).catch(() => {})
    if (!s.linked) {
      if (!s.dispatch?.dispatch_id || s.refused.includes(s.dispatch.dispatch_id)) { await writeOnce(path.join(s.dir, 'stop.confirmed'), { dispatch_id: null, sent: false, at: new Date().toISOString(), why: 'It was never sent, and it won\'t be.' }); tell(`${s.name}: stopped before anything was sent.`) }
      return
    }
    if (!call) { await keepTrouble(s, 'stop', 'Stop was asked for, and the dispatch can\'t be cancelled without a Harbour client. STOP is in the worker\'s folder.', 'start your own Harbour client and sign in there, then run the relay again', 'client'); fail(`${s.name}: Stop was asked for. STOP is in the worker's folder, and the dispatch can't be cancelled without a Harbour client.`); return }
    const st = await standing(s)
    if (st?.wrong) { await keepTrouble(s, 'stop', `${st.wrong} Nothing was cancelled.`, 'look at the dispatch and refuse the link (link.refused), or cancel it in Harbour yourself', 'dispatch'); fail(`${s.name}: ${st.wrong} Nothing was cancelled.`); return }
    if (st?.ended) {
      await clearTrouble(s, 'stop')
      await writeOnce(path.join(s.dir, 'stop.confirmed'), { dispatch_id: s.linked, ended: true, status: st.status, finished: st.finished, at: new Date().toISOString(), why: `The dispatch had ended already${st.finished ? ` at ${st.finished}` : ''}; nothing was cancelled.` })
      tell(`${s.name}: Stop: the dispatch ${s.linked} had ended already${st.finished ? ` at ${st.finished}` : ''}, and nothing was cancelled.`)
      return
    }
    const res = await call('POST', 'dispatch', { abort: true, abortTo: s.linked, ...(s.dispatch?.target ? { target: s.dispatch.target } : {}) })
    if (res.status >= 200 && res.status < 300) {
      await writeOnce(path.join(s.dir, 'stop.confirmed'), { dispatch_id: s.linked, cancelled: true, at: new Date().toISOString() })
      await clearTrouble(s, 'stop')
      tell(`${s.name}: Stop: Harbour has taken the cancel of ${s.linked}.`)
    } else {
      await keepTrouble(s, 'stop', `Harbour didn't take the cancel of ${s.linked} (${res.status || res.error}). STOP is in the worker's folder.`, 'Stop was asked for and Harbour hasn\'t taken it yet: run the relay again', 'cancel')
      fail(`${s.name}: Stop was asked for, and Harbour didn't take the cancel of ${s.linked} (${res.status || res.error}). STOP is in the worker's folder. Run the relay again.`)
    }
  }

  /** Looks for the receipt first, and sends only when Harbour says that there is none. Says whether the job still waits. */
  async function send(s) {
    const file = name => path.join(s.dir, `${name}${s.suffix}.json`)
    await writeOnce(file('clientid'), { clientId: s.clientId, role: s.role, attempt: s.attempt, at: new Date().toISOString() })
    s = stateOf(s, o)
    // A refused attempt's result is put aside, so that the app finds only what the new one returns.
    if (s.attempt && (await fs.readdir(path.join(s.dir, 'result')).catch(() => [])).length && !existsSync(path.join(s.dir, `result.before${s.suffix}`))) {
      await fs.rename(path.join(s.dir, 'result'), path.join(s.dir, `result.before${s.suffix}`))
      await fs.mkdir(path.join(s.dir, 'result'), { mode: 0o700 })
    }
    if (!existsSync(s.workDir)) await fs.cp(path.join(s.dir, 'input'), s.workDir, { recursive: true, verbatimSymlinks: true })
    const message = (await fs.readFile(path.join(s.dir, 'message.md'), 'utf8'))
    const request = {
      clientId: s.clientId, jobName: `Canon ${s.role} ${s.name.slice(0, 8)}`, prompt: words(s, message, extra),
      ...(o['reports-to'] ? { reportsTo: o['reports-to'] } : {}), subscription: 'terminal-only', appendProxyContext: false,
      ...Object.fromEntries(['target', 'harness', 'room', 'model', 'effort'].filter(key => workspace?.[key]).map(key => [key, workspace[key]])),
    }
    await writeLast(file('request'), request)
    if (o['no-send']) { tell(`${s.name}: the request is in ${path.basename(file('request'))}, and nothing was sent (--no-send).`); return false }
    if (!call) return true
    if (!workspace) { fail(`${s.name}: waits to be sent, and no workspace was chosen. Name one with --workspace FILE. Nothing was sent.`); return true }
    const looked = await call('GET', `receipts/${encodeURIComponent(s.clientId)}`)
    let id
    if (looked.status === 200) {
      const receipt = unwrap(looked.json)
      if (typeof receipt.dispatchId !== 'string' || !receipt.dispatchId) { await keepTrouble(s, 'send', `Harbour has a receipt for ${s.clientId} that names no dispatch. Nothing was sent.`, `look at Harbour's receipt for ${s.clientId}, or stop the job`, 'receipt'); fail(`${s.name}: Harbour has a receipt for ${s.clientId} that names no dispatch. Nothing was sent.`); return true }
      if (s.refused.includes(receipt.dispatchId)) { await keepTrouble(s, 'send', `Harbour's receipt for ${s.clientId} names ${receipt.dispatchId}, which the owner refused. Nothing was linked or sent.`, `look at Harbour's receipt for ${s.clientId}, or stop the job`, 'receipt'); fail(`${s.name}: Harbour's receipt for ${s.clientId} names ${receipt.dispatchId}, which the owner refused. Nothing was linked or sent.`); return false }
      await writeLast(file('receipt'), { looked_up: true, at: new Date().toISOString(), ...receipt })
      id = receipt.dispatchId
      tell(`${s.name}: Harbour had sent it already as ${id}; linked, and nothing was sent again.`)
    } else if (looked.status === 404) {
      const res = await call('POST', 'dispatch', request)
      const body = unwrap(res.json)
      await writeLast(file('receipt'), { status: res.status, at: new Date().toISOString(), answer: res.json ?? null })
      if (res.status === 403 || res.status === 401 || !(res.status >= 200 && res.status < 300) || typeof body.id !== 'string') {
        const missing = res.json?.error === 'DISPATCH_GRANT_REQUIRED' ? 'This Harbour client has no grant to send work. Give it that grant in Harbour, then run the relay again.' : res.status === 401 ? 'Your Harbour client isn\'t signed in. Sign in there, then run the relay again.' : `Harbour didn't take the job (${res.status || res.error}${res.json?.error ? `, ${res.json.error}` : ''}).`
        await writeLast(path.join(s.dir, 'relay.trouble.json'), { at: new Date().toISOString(), step: 'send', cause: 'refused', clientId: s.clientId, dispatch_id: null, status: res.status, missing, why: missing })
        fail(`${s.name}: Harbour refused the job, and nothing was linked. ${missing} The exact request is in ${path.basename(file('request'))}.`)
        return false
      }
      id = body.id
      tell(`${s.name}: sent to Harbour as ${id} (${s.clientId}).`)
    } else { await keepTrouble(s, 'send', `Harbour's client couldn't say whether ${s.clientId} was sent already (${looked.status || looked.error}), so nothing was sent.`, 'run the relay again once your Harbour client answers', 'unknown'); fail(`${s.name}: Harbour's client couldn't say whether ${s.clientId} was sent already (${looked.status || looked.error}), so nothing was sent.`); return true }
    await fs.rm(path.join(s.dir, 'relay.trouble.json'), { force: true })
    await writeLast(path.join(s.dir, 'dispatch.json'), { dispatch_id: id, clientId: s.clientId, workspace: workspace?.name ?? null, target: workspace?.target ?? null, at: new Date().toISOString() })
    return true
  }
}

const readdirSorted = root => readdirSync(root).sort()

/** The worker's message: its folder and nothing outside it, the rules, the owner's words, then the app's message unchanged. */
export function words(s, message, extra) {
  const dir = s.workDir
  const minutes = s.manifest.limits?.minutes, dollars = s.manifest.limits?.dollars
  return [
    `You are a worker for the Canon app, sent by its owner through Harbour. This is Canon job ${s.name}.`,
    '',
    `Your folder is: ${dir}`,
    `It holds a copy of the work. Work only inside that folder. Do not read or change anything outside it, do not start other AI agents or subagents, and do not publish, push or call any service. You have no credentials and need none.`,
    `If you start a program, note its process ID when you start it, and stop it only by that exact process ID: never by a name, a pattern, a port, or by looking through what is running. If you aren't sure that something is yours, leave it alone and say so.`,
    `Limits: about ${minutes ?? '?'} minutes, ${dollars ?? '?'} dollars.`,
    '',
    `When you have finished, write ${path.join(dir, 'DONE.json')} as the very last step: { "result": "<your answer in a few sentences>", "is_error": false } (is_error true if you could not do the work).`,
    `If the file ${path.join(dir, 'STOP')} appears, stop at once and write DONE.json with is_error true.`,
    ...(extra ? ['', 'From the owner:', extra] : []),
    '',
    'The message from Canon follows, unchanged.',
    '',
    '-----',
    message,
  ].join('\n')
}

/** Only one relay works on a job at a time; a lock older than ten minutes is left from one that ended. */
async function take(dir) {
  const file = path.join(dir, 'relay.lock')
  for (let tries = 0; tries < 2; tries++) {
    try {
      await fs.writeFile(file, JSON.stringify({ pid: process.pid, at: new Date().toISOString() }) + '\n', { flag: 'wx', mode: 0o600 })
      return () => fs.rm(file, { force: true })
    } catch {
      try { if (Date.now() - statSync(file).mtimeMs > STALE_LOCK) { await fs.rm(file, { force: true }); continue } } catch { continue }
      return null
    }
  }
  return null
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  relay(process.argv.slice(2), process.env).then(code => { process.exitCode = code }, error => { console.error(`The relay went wrong: ${error.message}`); process.exitCode = 1 })
}
