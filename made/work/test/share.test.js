// A copy to show: `review` and `compare` in project.json, no work going on, no Harbour job, dispatch or spool; and `example/` at /example/ without the word.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import os from 'node:os'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { promises as fs, mkdtempSync, readFileSync } from 'node:fs'
import { share } from '../share.js'
import { server } from '../server.js'

const tmp = () => mkdtempSync(path.join(process.env.RELAY_TEST_TMP || os.tmpdir(), 'share-'))
const sha = data => createHash('sha256').update(data).digest('hex')

async function window(at) {
  await fs.mkdir(at, { recursive: true })
  await fs.writeFile(path.join(at, 'index.html'), '<!doctype html><title>Canon</title>')
  return at
}

test('a copy holds review and compare, shows no work going on and names no Harbour job, dispatch or spool', async () => {
  const dir = tmp(), DISP = 'disp-7f3a9c11', JOB = 'canon-check-abc12345', SPOOL = path.join(dir, 'spool', JOB)
  const jobs = [
    { number: 1, kind: 'check', state: 'done', worker: 'harbour', why: `Linked to dispatch ${DISP}.`, harbour: { job: JOB, dispatch_id: DISP, spool: SPOOL, refused: ['disp-wrong-001'], stop: null } },
    { number: 2, kind: 'build', state: 'running', worker: 'a command of your own', part: 'x' },
  ]
  const answers = {
    project: { name: 'P', first: 'canon.md', pages: [{ id: 'canon.md', text: '# P', lines: [{ text: 'One line' }] }] },
    status: { parts: [], working: [jobs[1]] }, decide: { list: [], happened: `Job 1 was linked to ${DISP}.` }, said: [], rounds: [], explained: null, changes: [], packs: [], jobs,
    review: { snapshot: { id: 'old', taken: 't', revision: null, dirty: null, app: '1' }, project: { name: 'P', first: 'canon.md' }, works: [], working: [{ number: 2, kind: 'build', part: 'x', started: null, dispatch: null }, { number: 1, dispatch: DISP }] },
  }
  const asked = []
  const service = { ask: async (name, input) => { asked.push([name, input]); return name === 'job' ? { job: jobs.find(j => j.number === input.number), message: 'm', answer: `from ${DISP}`, notes: '', files: [] } : name === 'compare' ? { from: { kind: input.from }, to: { kind: input.to } } : name === 'versions' ? [] : answers[name] ?? null } }
  const p = { here: false, home: path.join(dir, 'home') }
  const go = async (folder, more = {}) => {
    await share({ p, picture: async () => null, service, window: [await window(path.join(dir, 'window'))], input: { folder: path.join(dir, folder), ...more } })
    return readFileSync(path.join(dir, folder, 'project.json'), 'utf8')
  }
  const text = await go('copy', { compare: 'v1' })
  const { ask } = JSON.parse(text)
  for (const secret of [DISP, JOB, SPOOL, 'disp-wrong-001']) assert.ok(!text.includes(secret), secret)
  assert.deepEqual(ask.jobs.map(j => [j.number, j.worker, j.harbour]), [[1, 'harbour', { stop: null }]])
  assert.deepEqual(Object.keys(ask.job), ['1'])
  assert.deepEqual(ask.review.working, [])
  assert.deepEqual(ask.status.working, [])
  const { id, taken, ...rest } = ask.review.snapshot
  assert.equal(id, sha(JSON.stringify({ ...ask.review, snapshot: rest })))
  assert.deepEqual(ask.compare, { from: { kind: 'v1' }, to: { kind: 'proposed' } })
  assert.deepEqual(JSON.parse(await go('copy2')).ask.compare.from, { kind: 'agreed' })
})

test('example/ is served at /example/ without the word, can reach only itself, and the app still needs the word', async () => {
  const dir = tmp(), example = path.join(dir, 'example')
  await window(example)
  await fs.writeFile(path.join(example, 'project.json'), '{"day":"2026-12-25","ask":{}}')
  const net = server({ service: { ask: async () => ({}), do: async () => ({}), news: () => () => {} }, word: () => 'w'.repeat(48), window: [await window(path.join(dir, 'window'))], example, picture: async () => dir })
  const port = await net.listen(0)
  try {
    const at = way => fetch(`http://127.0.0.1:${port}${way}`, { redirect: 'manual' })
    assert.equal((await at('/example')).headers.get('location'), '/example/')
    const page = await at('/example/')
    assert.equal(page.status, 200)
    assert.match(page.headers.get('content-security-policy'), new RegExp(`connect-src http://127\\.0\\.0\\.1:${port}/example/;`))
    assert.equal(await (await at('/example/project.json')).text(), '{"day":"2026-12-25","ask":{}}')
    assert.equal((await at('/example/%2e%2e/window/index.html')).status, 404)
    assert.equal((await at('/ask/project')).status, 403)
    assert.equal((await at('/')).headers.get('content-security-policy'), null)
  } finally { await net.end() }
})
