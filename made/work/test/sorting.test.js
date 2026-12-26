// The sorter is asked which answer it recommends, why, and what can go on without one, and that goes to the Keeper beside the thing (decide.md, "Who makes it").
import { test } from 'node:test'
import assert from 'node:assert/strict'
import os from 'node:os'
import path from 'node:path'
import { promises as fs, mkdtempSync } from 'node:fs'
import { sorting } from '../sorting.js'

const tmp = () => mkdtempSync(path.join(process.env.RELAY_TEST_TMP || os.tmpdir(), 'sorting-'))
const LINE = 'The list shows ten things at most.'

async function sortWith(things) {
  const dir = tmp(), job = { number: 7, folder: path.join(dir, 'job') }
  await fs.mkdir(path.join(job.folder, 'canon'), { recursive: true })
  await fs.writeFile(path.join(job.folder, 'canon', 'decide.md'), `# Decide\n\n- ${LINE}\n`)
  await fs.mkdir(path.join(job.folder, 'tries'))
  await fs.writeFile(path.join(job.folder, 'tries', 'result.json'), JSON.stringify({ things }))
  const kept = [], messages = []
  const t = {
    p: { at: (...names) => path.join(dir, ...names), inUse: async () => null, buildFolder: () => dir, jobs: async () => [] },
    keeper: { ask: async () => null },
    keep: async (name, value) => { kept.push([name, value]); return { numbers: [] } },
    changed: () => {}, begin: async (work, piece, message) => { messages.push(message); return { ...job, message } },
    slot: async () => () => {}, guarded: async (j, go) => go(), folder: async () => {}, send: async () => ({ how: 'done', answer: 'Sorted.' }),
    finish: async () => {}, stateOf: () => ['done', null],
  }
  const answers = [{ part: 'work', page: 'decide.md', text: LINE, number: 3, answer: false, saw: 'Twelve were shown.' }]
  const before = [{ name: 'work', lines: [{ page: 'decide.md', text: LINE, number: 3 }] }]
  const list = await sorting(t).sorting({ plan: { cfg: { parts: [{ name: 'work' }] }, project: { name: 'Canon' } } }, { dollars: 1, minutes: 5 }, answers, { before })
  return { list, kept, message: messages[0] }
}

test('the sorter is asked for a recommendation, and recommended, reason and continues go to the Keeper as it gave them', async () => {
  const { kept, message } = await sortWith([
    { kind: 'not_true', about: [{ page: 'decide.md', line: LINE }], text: 'Twelve things were shown.', recommended: 'b', reason: 'The page is clear.', continues: 'Everything else can be built.',
      answers: [{ text: 'It is right as it is.', does: 'right' }, { text: 'The software is wrong.', does: 'build' }] },
    { kind: 'not_true', about: [{ page: 'decide.md', line: LINE }], text: 'Nobody recommends.', recommended: null, reason: null, continues: null,
      answers: [{ text: 'Yes.', does: 'right' }, { text: 'No.', does: 'build' }] },
    { kind: 'not_true', about: [], text: 'It recommends an answer that was left out.', recommended: 'a', reason: 'Because.',
      answers: [{ text: 'Unknown.', does: 'nonsense' }, { text: 'Build it.', does: 'build' }, { text: 'Leave it.', does: 'accept' }] },
    { kind: 'not_true', about: [], text: 'Says nothing about it.', answers: [{ text: 'Build it.', does: 'build' }, { text: 'Leave it.', does: 'accept' }] },
  ])
  assert.match(message, /say which answer you recommend and why, in a sentence, and what can go on without an answer; if you can't recommend one, say that/, 'the message asks for a recommendation')
  assert.match(message, /"recommended": "a", "reason": "…", "continues": "…"/, 'the form has a place for each')
  const [name, value] = kept[0]
  assert.equal(name, 'sorted')
  const [one, none, dropped, silent] = value.decide
  assert.deepEqual([one.recommended, one.reason, one.continues], ['b', 'The page is clear.', 'Everything else can be built.'], 'kept as the sorter gave them')
  assert.equal(one.answers.find(a => a.letter === one.recommended).text, 'The software is wrong.', 'the letter is that of the answer the sorter meant')
  assert.deepEqual([none.recommended, none.reason, none.continues], [null, null, null], 'none recommended stays none')
  assert.equal(dropped.recommended, null, 'a recommended answer that was left out is not replaced by another')
  assert.equal(dropped.reason, 'Because.')
  assert.deepEqual([silent.recommended, silent.reason, silent.continues], [null, null, null], 'nothing is made up')
  for (const item of value.decide) for (const a of item.answers) assert.deepEqual(Object.getOwnPropertySymbols(a), [], 'no inner marks are left on the answers')
})
