// The owner's relay against a pretend Harbour client: an http server on a unix socket in a short temporary folder
// (or on 127.0.0.1 when no folder is short enough). No network.
import { test, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import { promises as fs, existsSync, readFileSync, mkdtempSync } from 'node:fs'

process.env.CANON_HARBOUR_POLL_MS = '40'
const { default: relay } = await import('../relay.js')
const harbourKind = await import('../kinds/harbour.js')

const sha = data => createHash('sha256').update(data).digest('hex')
const json = file => JSON.parse(readFileSync(file, 'utf8'))

/** A unix socket's path may be at most 103 bytes on a Mac (107 on Linux); a long TMPDIR is over that. */
const SOCKET_MAX = 103
/** A new socket path in the first of these folders that is short enough, or null: then the pretend Harbour listens on 127.0.0.1. */
function socketPath() {
  for (const folder of [process.env.RELAY_TEST_TMP || os.tmpdir(), '/tmp']) {
    const file = path.join(folder, `h${randomUUID().slice(0, 4)}.s`)
    if (Buffer.byteLength(file) <= SOCKET_MAX && existsSync(folder)) return file
  }
  return null
}

let tmp, spool, harbour, env, ws
beforeEach(async () => {
  tmp = mkdtempSync(path.join(process.env.RELAY_TEST_TMP || os.tmpdir(), 'crl-'))
  spool = path.join(tmp, 'spool')
  await fs.mkdir(spool)
  const socket = socketPath()
  harbour = await pretendHarbour(socket, socket ? 'http://harbour-runner.invalid' : null)
  env = { HARBOUR_LOCAL_BASE: harbour.base, HARBOUR_LOCAL_SOCKET: harbour.socket ?? '', CANON_HARBOUR_SPOOL: spool }
  ws = path.join(tmp, 'ws.json')
  await fs.writeFile(ws, JSON.stringify({ name: 'my-cloud', target: 'cloud-1', harness: 'claude', model: 'm1', effort: 'high' }))
})
afterEach(async () => { await harbour.close(); if (harbour.socket) await fs.rm(harbour.socket, { force: true }); await fs.rm(tmp, { recursive: true, force: true }) })

/** Harbour as the owner's client gives it: receipts, dispatch, long-poll and cancel. On a unix socket, or on 127.0.0.1 when socket is null.
 *  Like the real client it answers 403 to a request whose Host isn't the host of its own base (HARBOUR_LOCAL_BASE); on 127.0.0.1 the base is its address. */
function pretendHarbour(socket, base = null) {
  const h = { socket, base, hosts: [], dispatches: new Map(), receipts: new Map(), posts: [], aborts: [], gets: [], grant: true, loseNextReply: false, wrap: false, wrongDispatch: null, wrongReceipt: null }
  h.finish = (id, status = 'done') => { const d = h.dispatches.get(id); d.status = status; d.finishedAt = new Date(Date.now() - 1000).toISOString() }
  const server = http.createServer((req, res) => {
    let body = ''
    req.on('data', chunk => body += chunk)
    req.on('end', () => {
      const send = (status, value) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(value)) }
      h.hosts.push(req.headers.host)
      if (req.headers.host !== new URL(h.base).host) return send(403, { error: 'HOST_MISMATCH' })
      const url = new URL(req.url, 'http://x')
      const [, api, proxy, what, id] = url.pathname.split('/')
      if (api !== 'api' || proxy !== 'proxy') return send(404, { error: 'NOT_FOUND' })
      if (req.method === 'POST' && req.headers['x-harbour-intent'] !== 'write') return send(400, { error: 'INTENT_REQUIRED' })
      if (req.method === 'GET' && what === 'receipts') {
        h.gets.push(`receipts/${id}`)
        const r = h.receipts.get(decodeURIComponent(id))
        if (!r) return send(404, { error: 'NOT_FOUND' })
        return send(200, { ...r, ...(h.wrongReceipt ? { dispatchId: h.wrongReceipt } : {}) })
      }
      if (req.method === 'GET' && what === 'dispatch' && id) {
        h.gets.push(`dispatch/${id}`)
        const d = h.dispatches.get(decodeURIComponent(id))
        if (!d) return send(404, { error: 'NOT_FOUND' })
        return send(200, { ...d, ...(h.wrongDispatch ? { id: h.wrongDispatch } : {}) })
      }
      if (req.method === 'POST' && what === 'dispatch') {
        const job = JSON.parse(body)
        if (job.abort) { h.aborts.push(job); const d = h.dispatches.get(job.abortTo); if (d) d.status = 'aborted'; return send(200, { ok: true }) }
        h.posts.push(job)
        if (!h.grant) return send(403, { error: 'DISPATCH_GRANT_REQUIRED' })
        const d = { id: randomUUID(), status: 'queued', clientId: job.clientId, finishedAt: null, completedAt: null }
        h.dispatches.set(d.id, d)
        h.receipts.set(job.clientId, { dispatchId: d.id, outcome: null, time: new Date().toISOString(), use: { estimateUsd: 0.42, paidBy: 'owner' } })
        if (h.loseNextReply) { h.loseNextReply = false; return req.socket.destroy() }
        return send(201, h.wrap ? { item: d } : d)
      }
      send(404, { error: 'NOT_FOUND' })
    })
  })
  const close = () => new Promise(end => { server.closeAllConnections?.(); server.close(end) })
  return new Promise((done, failed) => server.once('error', failed).listen(...(socket ? [socket] : [0, '127.0.0.1']), () => { const port = socket ? null : server.address().port; done(Object.assign(h, { port, base: h.base ?? `http://127.0.0.1:${port}`, close })) }))
}

/** A job as the app makes it in the spool (the same form as kinds/harbour.js enqueue). */
async function appJob({ kind = 'build', minutes = 30, createdAgo = 0, files = { 'lines.json': JSON.stringify([{ number: 1, page: 'a.md', line: 'One', seen: '', open: '' }]), 'canon/a.md': '# A\n' } } = {}) {
  const id = randomUUID(), dir = path.join(spool, id)
  await fs.mkdir(path.join(dir, 'input'), { recursive: true })
  const list = []
  for (const [rel, text] of Object.entries(files)) {
    await fs.mkdir(path.dirname(path.join(dir, 'input', rel)), { recursive: true })
    await fs.writeFile(path.join(dir, 'input', rel), text)
    list.push({ path: rel, bytes: Buffer.byteLength(text), sha256: sha(text) })
  }
  const message = `Build the part. (${kind})`
  await fs.writeFile(path.join(dir, 'message.md'), message)
  const manifest = { canon_harbour_relay: 1, job: id, created: new Date(Date.now() - createdAgo).toISOString(), message_sha256: sha(message), kind, limits: { dollars: 2, minutes, model: null, effort: null }, return: { answer: 'result/answer.json', files: ['made/', 'lines.json', 'tries/'], at_most: { files: 5000, bytes: 200e6, answer: 200e3 } }, files: list }
  await fs.writeFile(path.join(dir, 'manifest.json'), JSON.stringify(manifest, null, 1) + '\n')
  await fs.mkdir(path.join(dir, 'result'))
  await fs.writeFile(path.join(dir, 'enqueued'), sha(JSON.stringify(manifest)) + '\n')
  return { id, dir }
}

async function run(args, more = {}) {
  const out = []
  const code = await relay(args, { ...env, ...more }, { out: line => out.push(line) })
  return { code, out: out.join('\n') }
}

async function worker(dir, files, done = { result: 'Made it.', is_error: false }) {
  for (const [rel, data] of Object.entries(files)) {
    await fs.mkdir(path.dirname(path.join(dir, 'work', rel)), { recursive: true })
    await fs.writeFile(path.join(dir, 'work', rel), data)
  }
  if (done) await fs.writeFile(path.join(dir, 'work', 'DONE.json'), JSON.stringify(done))
}

test('one send, and the app takes what comes back', async () => {
  const going = harbourKind.start({ folder: await mkFolder(), message: 'Build the part X.', dollars: 2, minutes: 30, task: 'build', linked: () => {} })
  const { handle } = going
  assert.equal(handle.spool, spool)
  const dir = path.join(handle.spool, handle.job)
  for (let i = 0; i < 100 && !existsSync(path.join(dir, 'enqueued')); i++) await new Promise(r => setTimeout(r, 20))
  assert.equal(json(path.join(dir, 'manifest.json')).kind, 'build')
  const extra = path.join(tmp, 'extra.md'); await fs.writeFile(extra, 'Aim to finish in 20 minutes.')
  const first = await run(['--workspace', ws, '--reports-to', 'boss-1', '--extra', extra], { CANON_HARBOUR_SPOOL: handle.spool })
  assert.equal(first.code, 0, first.out)
  assert.equal(harbour.posts.length, 1)
  const sent = harbour.posts[0]
  assert.equal(sent.clientId, `canon-builder-${handle.job}`)
  assert.equal(sent.jobName, `Canon builder ${handle.job.slice(0, 8)}`); assert.equal('name' in sent, false)
  assert.equal(sent.subscription, 'terminal-only'); assert.equal(sent.appendProxyContext, false); assert.equal(sent.reportsTo, 'boss-1')
  assert.equal(sent.target, 'cloud-1'); assert.equal(sent.harness, 'claude'); assert.equal(sent.model, 'm1'); assert.equal(sent.effort, 'high')
  for (const key of ['permissions', 'inputFolder', 'credential', 'token']) assert.equal(key in sent, false)
  assert.ok(sent.prompt.includes(path.join(dir, 'work')) && sent.prompt.includes('DONE.json') && sent.prompt.includes('STOP') && /exact process ID/.test(sent.prompt))
  assert.ok(sent.prompt.indexOf('Aim to finish') < sent.prompt.indexOf('Build the part X.') && sent.prompt.endsWith('Build the part X.'))
  assert.ok((!harbour.socket || !sent.prompt.includes(harbour.socket)) && !sent.prompt.includes('localhost') && !sent.prompt.includes('127.0.0.1'))
  assert.deepEqual(json(path.join(dir, 'request.json')), sent)
  assert.equal(json(path.join(dir, 'clientid.json')).clientId, sent.clientId)
  const link = json(path.join(dir, 'dispatch.json'))
  assert.equal(link.workspace, 'my-cloud')
  assert.ok(existsSync(path.join(dir, 'work', 'lines.json')))
  // The worker makes its part, and Harbour says it is done.
  await worker(dir, { 'made/x.js': 'export const x = 1\n', 'made/NOTES.md': 'Start: node x.js\nPacks: node\n' })
  harbour.finish(link.dispatch_id)
  const second = await run([], { CANON_HARBOUR_SPOOL: handle.spool })
  assert.equal(second.code, 0, second.out)
  const answer = json(path.join(dir, 'result', 'answer.json'))
  assert.equal(answer.dispatch_id, link.dispatch_id); assert.equal(answer.cost, 0.42); assert.equal(answer.harbour.clientId, sent.clientId); assert.equal(answer.harbour.state, 'done')
  const done = await going.finished
  assert.equal(done.failed, false, done.why); assert.equal(done.answer, 'Made it.'); assert.equal(done.cost, 0.42)
  assert.equal(readFileSync(path.join(handle.folder, 'made', 'x.js'), 'utf8'), 'export const x = 1\n')
})

async function mkFolder() {
  const folder = path.join(tmp, 'job-folder-' + randomUUID().slice(0, 6))
  await fs.mkdir(path.join(folder, 'canon'), { recursive: true })
  await fs.writeFile(path.join(folder, 'lines.json'), JSON.stringify([{ number: 1, page: 'a.md', line: 'One', seen: '', open: '' }]))
  await fs.writeFile(path.join(folder, 'canon', 'a.md'), '# A\n')
  process.env.CANON_HARBOUR_SPOOL = spool
  return folder
}

test('a lost reply, then a second run reconciles by receipt and sends nothing twice', async () => {
  const { dir, id } = await appJob()
  harbour.loseNextReply = true
  const first = await run(['--workspace', ws])
  assert.equal(first.code, 1)
  assert.equal(existsSync(path.join(dir, 'dispatch.json')), false)
  const second = await run(['--workspace', ws])
  assert.equal(second.code, 0, second.out)
  assert.equal(harbour.posts.length, 1)
  assert.match(second.out, /sent it already/)
  assert.equal(json(path.join(dir, 'dispatch.json')).dispatch_id, harbour.receipts.get(`canon-builder-${id}`).dispatchId)
  // Twice at once, still nothing sent again.
  await Promise.all([run(['--workspace', ws]), run(['--workspace', ws])])
  assert.equal(harbour.posts.length, 1)
})

test('a restart brings back once', async () => {
  const { dir } = await appJob({ kind: 'check' })
  await run(['--workspace', ws])
  assert.match(harbour.posts[0].clientId, /^canon-checker-/)
  await worker(dir, { 'tries/answers.jsonl': '{"line":1,"answer":true}\n', 'made/should-not.js': 'x' })
  harbour.finish(json(path.join(dir, 'dispatch.json')).dispatch_id)
  assert.equal((await run([])).code, 0)
  const answer = readFileSync(path.join(dir, 'result', 'answer.json'), 'utf8')
  assert.deepEqual(json(path.join(dir, 'result', 'answer.json')).files.map(one => one.path), ['lines.json', 'tries/answers.jsonl'])
  await worker(dir, { 'tries/later.txt': 'late' })
  const again = await run([])
  assert.equal(again.code, 0)
  assert.doesNotMatch(again.out, /brought back/)
  assert.equal(readFileSync(path.join(dir, 'result', 'answer.json'), 'utf8'), answer)
  assert.equal(existsSync(path.join(dir, 'result', 'tries', 'later.txt')), false)
  assert.equal(harbour.posts.length, 1)
})

test('stop on a running dispatch cancels it; on one that has ended it cancels nothing', async () => {
  const running = await appJob(), ended = await appJob()
  await run(['--workspace', ws])
  const endedId = json(path.join(ended.dir, 'dispatch.json')).dispatch_id
  harbour.finish(endedId, 'done')
  await fs.writeFile(path.join(running.dir, 'stop.requested'), JSON.stringify({ at: new Date().toISOString() }))
  await fs.writeFile(path.join(ended.dir, 'stop.requested'), JSON.stringify({ at: new Date().toISOString() }))
  const out = await run([])
  assert.equal(out.code, 0, out.out)
  assert.ok(existsSync(path.join(running.dir, 'work', 'STOP')))
  assert.equal(harbour.aborts.length, 1)
  assert.equal(harbour.aborts[0].abortTo, json(path.join(running.dir, 'dispatch.json')).dispatch_id)
  assert.equal(harbour.aborts[0].target, 'cloud-1')
  assert.equal(json(path.join(running.dir, 'stop.confirmed')).cancelled, true)
  const confirmed = json(path.join(ended.dir, 'stop.confirmed'))
  assert.equal(confirmed.ended, true); assert.ok(confirmed.finished)
  // Neither is brought back afterwards: the app had decided.
  await run([])
  assert.deepEqual(await fs.readdir(path.join(running.dir, 'result')), [])
  assert.deepEqual(await fs.readdir(path.join(ended.dir, 'result')), [])
  assert.ok(existsSync(path.join(ended.dir, 'late.json')))
})

test('a refused grant (403) links nothing, keeps the request and ends with 1', async () => {
  const { dir } = await appJob()
  harbour.grant = false
  const out = await run(['--workspace', ws])
  assert.equal(out.code, 1)
  assert.match(out.out, /grant to send work/)
  assert.equal(existsSync(path.join(dir, 'dispatch.json')), false)
  assert.deepEqual(json(path.join(dir, 'request.json')), harbour.posts[0])
  assert.equal(json(path.join(dir, 'receipt.json')).status, 403)
  const report = await run(['--report'])
  assert.match(report.out, /needs you: This Harbour client has no grant/)
})

test('a receipt or a dispatch that names another dispatch brings nothing back', async () => {
  const a = await appJob(), b = await appJob()
  harbour.wrap = true
  await run(['--workspace', ws])
  for (const one of [a, b]) { await worker(one.dir, { 'made/x.js': '1' }); harbour.finish(json(path.join(one.dir, 'dispatch.json')).dispatch_id) }
  harbour.wrongReceipt = 'someone-else'
  const r1 = await run(['--only', a.id])
  assert.equal(r1.code, 1); assert.match(r1.out, /receipt .* names the dispatch someone-else/)
  harbour.wrongReceipt = null; harbour.wrongDispatch = 'other-dispatch'
  const r2 = await run(['--only', b.id])
  assert.equal(r2.code, 1); assert.match(r2.out, /answered for the dispatch other-dispatch/)
  for (const one of [a, b]) assert.deepEqual(await fs.readdir(path.join(one.dir, 'result')), [])
})

test('--report shows a refused bring-back as the failure, kept by the run that found it, with what needs the owner; it clears when it comes back', async () => {
  const a = await appJob(), b = await appJob()
  await run(['--workspace', ws])
  for (const one of [a, b]) { await worker(one.dir, { 'made/x.js': '1' }); harbour.finish(json(path.join(one.dir, 'dispatch.json')).dispatch_id) }
  const block = (out, id) => out.split(/\n(?=Job )/).find(one => one.startsWith(`Job ${id}`))
  // The receipt names another dispatch.
  harbour.wrongReceipt = 'someone-else'
  const r1 = await run(['--only', a.id])
  assert.equal(r1.code, 1); assert.match(r1.out, /Nothing was brought back/)
  const kept = json(path.join(a.dir, 'relay.trouble.json'))
  assert.equal(kept.step, 'bring back'); assert.match(kept.why, /names the dispatch someone-else/)
  harbour.wrongReceipt = null
  // A later --report, with Harbour answering normally now, still shows what that run found.
  let report = block((await run(['--report'])).out, a.id)
  assert.match(report, /failure: Harbour's receipt for \S+ names the dispatch someone-else/)
  assert.match(report, /needs you: look at the dispatch and refuse the link .*or stop the job/)
  assert.doesNotMatch(report, /failure: none|needs you: nothing|to bring it back/)
  // The dispatch names another one.
  harbour.wrongDispatch = 'other-dispatch'
  assert.equal((await run(['--only', b.id])).code, 1)
  harbour.wrongDispatch = null
  report = block((await run(['--report'])).out, b.id)
  assert.match(report, /failure: Harbour answered for the dispatch other-dispatch/)
  assert.match(report, /needs you: look at the dispatch and refuse the link .*or stop the job/)
  assert.doesNotMatch(report, /failure: none|needs you: nothing|to bring it back/)
  // When it is brought back later, the trouble is gone.
  assert.equal((await run([])).code, 0)
  for (const one of [a, b]) assert.equal(existsSync(path.join(one.dir, 'relay.trouble.json')), false)
  report = (await run(['--report'])).out
  assert.match(block(report, a.id), /failure: none/); assert.match(block(report, a.id), /needs you: nothing/)
})

test('a refused cancel and a client that can\'t say are kept for --report, and cleared when the step succeeds', async () => {
  const { dir } = await appJob()
  await run(['--workspace', ws])
  await fs.writeFile(path.join(dir, 'stop.requested'), JSON.stringify({ at: new Date().toISOString() }))
  harbour.wrongDispatch = 'other-dispatch'
  const r = await run([])
  assert.equal(r.code, 1)
  assert.match(r.out, /Nothing was cancelled/); assert.match(json(path.join(dir, 'relay.trouble.json')).why, /other-dispatch/)
  harbour.wrongDispatch = null
  assert.match((await run(['--report'])).out, /failure: Harbour answered for the dispatch other-dispatch.*\n(.*\n)*  needs you: look at the dispatch and refuse the link/)
  assert.equal((await run([])).code, 0)
  assert.ok(existsSync(path.join(dir, 'stop.confirmed'))); assert.equal(existsSync(path.join(dir, 'relay.trouble.json')), false)
  // A client that can't say whether it was sent already.
  const other = await appJob()
  const down = { HARBOUR_LOCAL_BASE: 'http://127.0.0.1:9', HARBOUR_LOCAL_SOCKET: '' }
  assert.equal((await run(['--workspace', ws, '--only', other.id], down)).code, 1)
  assert.match(json(path.join(other.dir, 'relay.trouble.json')).why, /couldn't say whether/)
  assert.match((await run(['--report', '--only', other.id])).out, /needs you: run the relay again once your Harbour client answers/)
  assert.equal((await run(['--workspace', ws, '--only', other.id])).code, 0)
  assert.equal(existsSync(path.join(other.dir, 'relay.trouble.json')), false)
})

test('what is not evidence, and files that are too large, are left out and listed', async () => {
  const { dir } = await appJob()
  await run(['--workspace', ws])
  await worker(dir, { 'made/app.js': 'ok', 'made/node_modules/pkg/index.js': 'x', 'made/tmp/scratch.txt': 'x', 'made/chrome-profile/Cookies': 'x', 'tries/big.bin': Buffer.alloc(6 * 1048576), 'tries/small.txt': 'fine' })
  harbour.finish(json(path.join(dir, 'dispatch.json')).dispatch_id)
  assert.equal((await run([])).code, 0)
  const answer = json(path.join(dir, 'result', 'answer.json'))
  assert.deepEqual(answer.files.map(one => one.path).sort(), ['lines.json', 'made/app.js', 'tries/small.txt'])
  for (const one of answer.files) assert.equal(sha(readFileSync(path.join(dir, 'result', one.path))), one.sha256)
  const left = json(path.join(dir, 'left-out.json')).left.map(one => one.path).sort()
  assert.deepEqual(left, ['made/chrome-profile/', 'made/node_modules/', 'made/tmp/', 'tries/big.bin'])
  assert.ok(existsSync(path.join(dir, 'work', 'tries', 'big.bin')))
  // --file-mb lets a larger file come.
  const other = await appJob()
  await run(['--workspace', ws, '--only', other.id])
  await worker(other.dir, { 'tries/big.bin': Buffer.alloc(6 * 1048576) })
  harbour.finish(json(path.join(other.dir, 'dispatch.json')).dispatch_id)
  await run(['--file-mb', '7', '--only', other.id])
  assert.ok(existsSync(path.join(other.dir, 'result', 'tries', 'big.bin')))
})

test('a job the app decided about before collection gets late.json and nothing in result/', async () => {
  const { dir } = await appJob({ minutes: 60 })
  await run(['--workspace', ws])
  await worker(dir, { 'made/x.js': '1' })
  harbour.finish(json(path.join(dir, 'dispatch.json')).dispatch_id)
  await fs.writeFile(path.join(dir, 'outcome.json'), JSON.stringify({ job: path.basename(dir), at: new Date().toISOString(), state: 'cut_off' }))
  const out = await run([])
  assert.equal(out.code, 0)
  assert.deepEqual(await fs.readdir(path.join(dir, 'result')), [])
  const late = json(path.join(dir, 'late.json'))
  assert.equal(late.used, false); assert.equal(late.again, true); assert.match(late.why, /collected too late/); assert.ok(late.worker_finished && late.app_decided)
  assert.match((await run(['--report'])).out, /ask for the work again/)
})

test('a job the owner stopped is never called lost or collected too late, whatever Harbour\'s finish time is', async () => {
  // One with outcome.json (state stopped) and one where only stop.requested is there yet; both finished well before the limit.
  const told = await appJob({ minutes: 60 }), asked = await appJob({ minutes: 60 })
  await run(['--workspace', ws])
  const stoppedAt = new Date().toISOString()
  for (const { dir } of [told, asked]) {
    await worker(dir, { 'made/x.js': '1' })
    harbour.finish(json(path.join(dir, 'dispatch.json')).dispatch_id)
    await fs.writeFile(path.join(dir, 'stop.requested'), JSON.stringify({ at: stoppedAt }) + '\n')
  }
  await fs.writeFile(path.join(told.dir, 'outcome.json'), JSON.stringify({ job: told.id, at: new Date().toISOString(), state: 'stopped', stop: 'asked' }))
  const out = await run([])
  assert.equal(out.code, 0)
  assert.doesNotMatch(out.out, /too late|lost|work has to be asked for again/)
  for (const { dir } of [told, asked]) {
    assert.deepEqual(await fs.readdir(path.join(dir, 'result')), [])
    const late = json(path.join(dir, 'late.json'))
    assert.equal(late.used, false); assert.equal(late.again, false); assert.equal(late.stopped, true); assert.equal(late.stopped_at, stoppedAt)
    assert.ok(late.worker_finished && Date.parse(late.worker_finished) < Date.parse(late.limit))
    assert.match(late.why, /stopped/); assert.match(late.why, new RegExp(stoppedAt.replace(/[.]/g, '\\.'))); assert.match(late.why, /Nothing has to be asked for again/)
    assert.doesNotMatch(late.why, /too late|lost/)
  }
  assert.match(out.out, /stopped\. The owner stopped this job/)
  const report = (await run(['--report'])).out
  assert.doesNotMatch(report, /too late|lost|ask for the work again/)
  assert.match(report, /needs you: nothing, it was stopped/)
  assert.match(report, /late: no, it was stopped: The owner stopped this job at/)
})

test('a job whose time was up keeps "collected too late" when the worker had finished before the limit', async () => {
  // The app's own Stop at its limit writes stop.requested too, but only after the limit; outcome.json then says cut_off.
  const told = await appJob({ minutes: 30, createdAgo: 30 * 60000 - 1500 }), asked = await appJob({ minutes: 30, createdAgo: 30 * 60000 - 1500 })
  await run(['--workspace', ws])
  for (const { dir } of [told, asked]) {
    await worker(dir, { 'made/x.js': '1' })
    harbour.finish(json(path.join(dir, 'dispatch.json')).dispatch_id)
  }
  await new Promise(resolve => setTimeout(resolve, 1600))
  for (const { dir } of [told, asked]) await fs.writeFile(path.join(dir, 'stop.requested'), JSON.stringify({ at: new Date().toISOString() }) + '\n')
  await fs.writeFile(path.join(told.dir, 'outcome.json'), JSON.stringify({ job: told.id, at: new Date().toISOString(), state: 'cut_off' }))
  const out = await run([])
  assert.equal(out.code, 0)
  for (const { dir } of [told, asked]) {
    const late = json(path.join(dir, 'late.json'))
    assert.equal(late.used, false); assert.equal(late.again, true); assert.equal(late.stopped, undefined)
    assert.match(late.why, /collected too late/); assert.match(late.why, /asked for again/)
  }
  assert.match(out.out, /late\. The worker finished before the app's limit/)
  assert.match((await run(['--report'])).out, /ask for the work again: it was collected too late/)
})

test('--pending: what has finished first, then the nearest limit', async () => {
  const far = await appJob({ minutes: 120 }), near = await appJob({ minutes: 10 }), fin = await appJob({ minutes: 500 }), gone = await appJob()
  await run(['--workspace', ws])
  harbour.finish(json(path.join(fin.dir, 'dispatch.json')).dispatch_id)
  await fs.writeFile(path.join(gone.dir, 'late.json'), '{}')
  const out = await run(['--pending', '--json'])
  assert.equal(out.code, 0)
  const rows = JSON.parse(out.out.split('\n').pop())
  assert.deepEqual(rows.map(row => row.job), [fin.id, near.id, far.id])
  assert.equal(rows[0].finished, true); assert.equal(rows[0].harbour, 'done')
})

test('--no-send only writes request.json', async () => {
  const { dir } = await appJob({ kind: 'sort' })
  const out = await run(['--workspace', ws, '--no-send', '--prefix', 'me'])
  assert.equal(out.code, 0)
  assert.equal(harbour.posts.length, 0); assert.equal(harbour.gets.length, 0)
  const request = json(path.join(dir, 'request.json'))
  assert.match(request.clientId, /^me-reviewer-/)
  assert.equal(existsSync(path.join(dir, 'dispatch.json')), false)
})

test('jobs not made by the app are left alone', async () => {
  const stranger = path.join(spool, 'not-canon'); await fs.mkdir(stranger); await fs.writeFile(path.join(stranger, 'manifest.json'), '{"job":"not-canon"}')
  const tampered = await appJob()
  const m = json(path.join(tampered.dir, 'manifest.json')); m.limits.minutes = 999
  await fs.chmod(path.join(tampered.dir, 'manifest.json'), 0o600); await fs.writeFile(path.join(tampered.dir, 'manifest.json'), JSON.stringify(m))
  await fs.writeFile(path.join(spool, 'loose.txt'), 'x')
  const out = await run(['--workspace', ws])
  assert.equal(out.code, 0)
  assert.equal(harbour.posts.length, 0)
  assert.deepEqual((await fs.readdir(stranger)).sort(), ['manifest.json'])
  assert.equal(existsSync(path.join(tampered.dir, 'clientid.json')), false)
  assert.equal((await run(['--only', 'not-canon'])).code, 2)
})

test('after a refused link the next attempt is -r1, and the refused dispatch is not used', async () => {
  const { dir, id } = await appJob()
  await run(['--workspace', ws])
  const first = json(path.join(dir, 'dispatch.json')).dispatch_id
  await fs.writeFile(path.join(dir, 'link.refused'), JSON.stringify({ refused: [first], at: new Date().toISOString() }))
  const out = await run(['--workspace', ws])
  assert.equal(out.code, 0, out.out)
  assert.equal(harbour.posts.length, 2); assert.equal(harbour.posts[1].clientId, `canon-builder-${id}-r1`)
  assert.equal(json(path.join(dir, 'clientid.json')).clientId, `canon-builder-${id}`)
  assert.notEqual(json(path.join(dir, 'dispatch.json')).dispatch_id, first)
  assert.ok(harbour.posts[1].prompt.includes(path.join(dir, 'work-r1')))
})

test('without a Harbour client nothing is sent and that is said; nonsense ends with 2', async () => {
  const { dir } = await appJob()
  const out = await run(['--workspace', ws], { HARBOUR_LOCAL_BASE: '', HARBOUR_LOCAL_SOCKET: '' })
  assert.equal(out.code, 1); assert.match(out.out, /no Harbour client/)
  assert.equal(existsSync(path.join(dir, 'dispatch.json')), false)
  assert.equal((await run(['--frob'])).code, 2)
  assert.equal((await run(['--pending', '--report'])).code, 2)
  assert.equal((await run(['--spool', 'relative/place'])).code, 2)
})

test('the body sent with POST dispatch, and kept in request.json, names the job as jobName and has no name', async () => {
  const { dir, id } = await appJob({ kind: 'check' })
  const out = await run(['--workspace', ws])
  assert.equal(out.code, 0, out.out)
  assert.equal(harbour.posts.length, 1)
  const sent = harbour.posts[0]
  assert.equal(sent.jobName, `Canon checker ${id.slice(0, 8)}`)
  assert.equal('name' in sent, false)
  assert.deepEqual(json(path.join(dir, 'request.json')), sent)
  const frozen = await appJob({ kind: 'build' })
  assert.equal((await run(['--workspace', ws, '--no-send', '--only', frozen.id])).code, 0)
  const request = json(path.join(frozen.dir, 'request.json'))
  assert.equal(request.jobName, `Canon builder ${frozen.id.slice(0, 8)}`); assert.equal('name' in request, false)
})

test('the Harbour client is reached over a unix socket in a short folder', async () => {
  const socket = socketPath()
  assert.ok(socket, 'no folder is short enough for a unix socket')
  const other = await pretendHarbour(socket, 'http://localhost')
  try {
    const { dir } = await appJob()
    const out = await run(['--workspace', ws], { HARBOUR_LOCAL_BASE: 'http://localhost', HARBOUR_LOCAL_SOCKET: socket })
    assert.equal(out.code, 0, out.out)
    assert.equal(other.posts.length, 1); assert.equal(harbour.posts.length, 0)
    assert.equal(json(path.join(dir, 'dispatch.json')).dispatch_id, [...other.dispatches.keys()][0])
  } finally { await other.close(); await fs.rm(socket, { force: true }) }
})

test('every call sends the host of HARBOUR_LOCAL_BASE as Host, also over a unix socket, and a wrong Host gets 403', async () => {
  const socket = socketPath()
  assert.ok(socket, 'no folder is short enough for a unix socket')
  const other = await pretendHarbour(socket, 'http://harbour-runner.invalid:8443')
  try {
    const { dir } = await appJob()
    const more = { HARBOUR_LOCAL_BASE: 'http://harbour-runner.invalid:8443', HARBOUR_LOCAL_SOCKET: socket }
    const out = await run(['--workspace', ws], more)
    assert.equal(out.code, 0, out.out)
    const id = json(path.join(dir, 'dispatch.json')).dispatch_id
    other.finish(id)
    await worker(dir, { 'made/x.js': '1' })
    assert.equal((await run(['--workspace', ws], more)).code, 0)
    assert.ok(other.gets.some(g => g.startsWith('receipts/')) && other.gets.includes(`dispatch/${id}`) && other.posts.length === 1)
    assert.ok(other.hosts.length >= 3); assert.deepEqual([...new Set(other.hosts)], ['harbour-runner.invalid:8443'])
    // The pretend client turns away another Host, as the real one does.
    const wrong = await new Promise(done => http.request({ socketPath: socket, path: '/api/proxy/receipts/x', headers: { host: 'localhost' } }, res => { res.resume(); done(res.statusCode) }).end())
    assert.equal(wrong, 403)
  } finally { await other.close(); await fs.rm(socket, { force: true }) }
})
