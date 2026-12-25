// The kind `harbour` itself: the manifest's kind, the refusal without a spool, and the checks of what comes back, as before.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import os from 'node:os'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { promises as fs, existsSync, readFileSync, mkdtempSync } from 'node:fs'

process.env.CANON_HARBOUR_POLL_MS = '30'
const harbour = await import('../kinds/harbour.js')
const sha = data => createHash('sha256').update(data).digest('hex')

async function begin(task = 'check') {
  const tmp = mkdtempSync(path.join(process.env.RELAY_TEST_TMP || os.tmpdir(), 'chk-'))
  const folder = path.join(tmp, 'folder'), spool = path.join(tmp, 'spool')
  await fs.mkdir(path.join(folder, 'tries'), { recursive: true })
  await fs.writeFile(path.join(folder, 'lines.json'), JSON.stringify([{ number: 1, page: 'a.md', line: 'One' }]))
  process.env.CANON_HARBOUR_SPOOL = spool
  const going = harbour.start({ folder, message: 'Check it.', dollars: 1, minutes: 5, task })
  const dir = path.join(spool, going.handle.job)
  for (let i = 0; i < 100 && !existsSync(path.join(dir, 'enqueued')); i++) await new Promise(r => setTimeout(r, 10))
  return { tmp, folder, dir, going }
}

async function answer(dir, files, more = {}) {
  const named = []
  for (const [rel, text] of Object.entries(files)) {
    await fs.mkdir(path.dirname(path.join(dir, 'result', rel)), { recursive: true })
    await fs.writeFile(path.join(dir, 'result', rel), text)
    named.push({ path: rel, sha256: sha(text) })
  }
  const manifest_sha256 = sha(readFileSync(path.join(dir, 'manifest.json')))
  await fs.writeFile(path.join(dir, 'result', 'answer.json'), JSON.stringify({ job: path.basename(dir), dispatch_id: 'd-1', manifest_sha256, files: named, result: 'ok', cost: null, is_error: false, ...more }))
}

test('without a spool the kind refuses and says what to do', () => {
  assert.throws(() => harbour.spool({}), error => /takes jobs, not folders/.test(error.message) && /canon relay/.test(error.next))
})

test('the manifest says what the job is', async () => {
  for (const task of ['build', 'explain']) {
    const { tmp, dir, going } = await begin(task)
    assert.equal(JSON.parse(readFileSync(path.join(dir, 'manifest.json'), 'utf8')).kind, task)
    await fs.writeFile(path.join(dir, 'stop.confirmed'), '{}')
    await going.stop(); await going.finished
    await fs.rm(tmp, { recursive: true, force: true })
  }
})

test('an answer that names another dispatch, or a file it does not name, brings nothing back', async () => {
  for (const wrong of ['dispatch', 'unnamed']) {
    const { tmp, folder, dir, going } = await begin()
    await fs.writeFile(path.join(dir, 'dispatch.json'), JSON.stringify({ dispatch_id: 'd-1' }))
    await answer(dir, { 'tries/answers.jsonl': '{"line":1,"answer":true}\n' }, wrong === 'dispatch' ? { dispatch_id: 'd-2' } : {})
    if (wrong === 'unnamed') await fs.writeFile(path.join(dir, 'result', 'tries', 'extra.txt'), 'x')
    const done = await going.finished
    assert.equal(done.refused, true, wrong)
    assert.equal(existsSync(path.join(folder, 'tries', 'answers.jsonl')), false)
    await fs.rm(tmp, { recursive: true, force: true })
  }
})

test('a right answer is brought back once, and a late stop.confirmed is read afterwards', async () => {
  const { tmp, folder, dir, going } = await begin()
  await fs.writeFile(path.join(dir, 'dispatch.json'), JSON.stringify({ dispatch_id: 'd-1' }))
  await answer(dir, { 'tries/answers.jsonl': '{"line":1,"answer":true}\n' })
  const done = await going.finished
  assert.equal(done.failed, false, done.why)
  assert.ok(existsSync(path.join(folder, 'tries', 'answers.jsonl')) && existsSync(path.join(dir, 'brought.json')))
  assert.equal(harbour.confirmed(going.handle), null)
  await fs.writeFile(path.join(dir, 'stop.confirmed'), '{}')
  assert.ok(harbour.confirmed(going.handle))
  await fs.rm(tmp, { recursive: true, force: true })
})
