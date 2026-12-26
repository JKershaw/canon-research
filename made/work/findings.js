// What workers write down, read with care: whatever doesn't fit is left out and never guessed.
import { readText, jsonIn, fs, path, existsSync, inside } from './util.js'

const flat = text => String(text).replace(/\s+/g, ' ').trim()

/** The object that a worker left in tries/result.json, the one route that comes back from every kind, or else in result.json, or else in its answer, fenced or not. */
export const result = async (folder, answer) => jsonIn(await readText(path.join(folder, 'tries', 'result.json'))) ?? jsonIn(await readText(path.join(folder, 'result.json'))) ?? jsonIn(answer)

/** The full path of a picture that a worker made, if there is one inside its folder. */
export async function pictureIn(folder, name) {
  if (typeof name !== 'string' || !/\.(png|jpe?g|webp|gif)$/i.test(name)) return null
  const root = await fs.realpath(folder)
  for (const way of [name, path.join('tries', name)]) {
    const file = await fs.realpath(path.resolve(root, way)).catch(() => null)
    if (file && inside(root, file) && (await fs.stat(file)).isFile()) return file
  }
  return null
}

/** The answers of a checker, the last one for each line, as far as they are about its lines. */
export async function answers(folder, lines) {
  const known = new Map(lines.map(line => [line.number, line]))
  const found = new Map()
  for (const row of (await readText(path.join(folder, 'tries', 'answers.jsonl'), '')).split('\n')) {
    let one
    try { one = JSON.parse(row) } catch { continue }
    const line = known.get(Number(one?.line))
    if (!line || !('answer' in one)) continue
    const answer = one.answer === true || one.answer === 'true' ? true : one.answer === false || one.answer === 'false' ? false : one.answer === null || one.answer === 'null' ? null : undefined
    if (answer === undefined) continue
    found.set(line.number, { line: line.number, number: line.number, page: line.page, text: line.text, answer, saw: typeof one.saw === 'string' ? one.saw : '', picture: await pictureIn(folder, one.picture) })
  }
  return [...found.values()].sort((a, b) => a.number - b.number)
}

/** The pages in a folder, with what was asked about them. */
export function pagesIn(folder) {
  const texts = new Map()
  const text = async page => {
    if (typeof page !== 'string') return null
    page = page.replace(/^canon\//, '')
    const file = path.resolve(folder, page)
    if (!inside(folder, file) || !page.endsWith('.md')) return null
    if (!texts.has(page)) texts.set(page, await readText(file))
    return texts.get(page)
  }
  const tidy = page => String(page).replace(/^canon\//, '')
  /** A line of a page in the form in which it is kept, or null if it isn't there. */
  const line = async (page, words, lines = []) => {
    if (typeof words !== 'string' || !words.trim()) return null
    const wanted = flat(words.replace(/^\s*([-*+]|\d+\.)\s+/, ''))
    const same = lines.find(one => one.page === tidy(page) && flat(one.text) === wanted)
    if (same) return same.text
    // Somebody may name a line without the quote or the code that belongs to it.
    const begins = lines.find(one => one.page === tidy(page) && flat(one.text).startsWith(wanted + ' ') && /^(>|```|~~~)/.test(flat(one.text).slice(wanted.length + 1)))
    if (begins) return begins.text
    const all = await text(page)
    // A row of a table is kept with ": " between its cells.
    const rows = flat((all ?? '').replace(/^\s*\|(.*)\|\s*$/gm, (row, cells) => cells.split(/(?<!\\)\|/).map(cell => cell.trim()).join(': ')))
    return all != null && (flat(all).includes(wanted) || rows.includes(wanted)) ? wanted : null
  }
  return { text, line, tidy }
}

const DOES = ['right', 'change', 'build', 'accept', 'keep', 'nothing']
const USUAL = {
  not_true: [['The software is wrong. Build it again.', 'build'], ['It is right as it is.', 'right'], ['Leave it as it is, although it isn\'t true.', 'accept']],
  cannot_tell: [['Yes, it is so.', 'right'], ['No, the software is wrong.', 'build'], ['Leave it as it is.', 'accept']],
  decided: [['Yes, keep that.', 'keep'], ['It doesn\'t matter.', 'nothing']],
}
const words = text => typeof text === 'string' && text.trim() ? text.trim() : null

/** The changes that a worker has written down, as far as they can be made: { changes, lost }, where `lost` says that some can't. */
async function wordsOf(given, pages) {
  const changes = []
  let lost = false
  for (const change of Array.isArray(given) ? given : []) {
    const text = await pages.text(change?.page)
    if (typeof change?.new !== 'string') { lost = true; continue }
    const old = typeof change.old === 'string' ? change.old : ''
    // A new page has no old words. Old words that aren't there can't be replaced.
    if (text == null ? old !== '' || !/^[\w][\w/-]*\.md$/.test(pages.tidy(change.page ?? '')) : !text.includes(old)) { lost = true; continue }
    if (old !== change.new) changes.push({ page: pages.tidy(change.page), old, new: change.new })
  }
  return { changes, lost }
}

/** One thing to decide in the form of decide.json, without a number, or null if it says nothing. */
export async function thing(one, { pages, lines, kind, job, extra = {} }) {
  if (!one || typeof one !== 'object' || !words(one.text)) return null
  const about = []
  for (const place of Array.isArray(one.about) ? one.about : []) {
    if (await pages.text(place?.page) == null) continue
    const line = await pages.line(place.page, place.line, lines)
    about.push({ page: pages.tidy(place.page), line })
  }
  let lost = false
  let list = []
  const given = Array.isArray(one.answers) ? one.answers : []
  for (const [at, answer] of given.entries()) {
    if (!words(answer?.text) || !DOES.includes(answer.does)) continue
    const own = await wordsOf(answer.changes, pages)
    lost ||= own.lost
    // An answer whose words can't be put on the page would do something else than it says.
    if (own.lost && !own.changes.length) continue
    // Whatever it was called, one that has words writes them: as what is so already, or as something new.
    const does = !own.changes.length ? answer.does : ['keep', 'right'].includes(answer.does) ? 'keep' : 'change'
    list.push({ text: answer.text.trim(), does, ...(own.changes.length ? { changes: own.changes } : {}), [GIVEN]: at })
  }
  // Words that stand beside the answers belong to the one that says that it changes the page.
  const beside = await wordsOf(one.changes, pages)
  lost ||= beside.lost
  if (beside.changes.length) {
    const its = list.find(answer => answer.does === 'change' && !answer.changes)
    if (its) its.changes = beside.changes
    else if (!list.some(answer => answer.changes)) list.unshift({ text: 'Yes, change the page like that.', does: 'change', changes: beside.changes })
  } else if (beside.lost) list = list.filter(answer => answer.does !== 'change' || answer.changes)
  list = list.map(answer => answer.does === 'change' && !answer.changes ? { ...answer, does: 'nothing' } : answer)
  if (!list.length) list = (USUAL[kind] ?? [['It is settled.', 'nothing']]).map(([text, does]) => ({ text, does }))
  if (list.length === 1 && list[0].does !== 'nothing') list.push({ text: 'Leave it as it is.', does: 'nothing' })
  const answers = list.slice(0, 4).map((answer, at) => ({ letter: 'abcd'[at], ...answer }))
  return {
    kind, about, text: one.text.trim() + (lost ? ' (A change was suggested whose old words aren\'t on the page. It was left out.)' : ''), seen: words(one.seen) ?? words(one.saw), picture: null,
    ...recommends(one, given, answers),
    answers: answers.map(({ [GIVEN]: _, ...answer }) => answer), state: 'open', answer: null, job, ...extra,
  }
}

const GIVEN = Symbol('given')
/**
 * What the sorter recommends, why, and what can go on without an answer (decide.md, "Who makes it").
 * `recommended` names one of the sorter's own answers by its letter, `a` for the first. It is the letter
 * of that answer as it is kept, or null if the sorter named none, or one that was left out. Nothing is made up.
 */
function recommends(one, given, answers) {
  const named = typeof one.recommended === 'string' ? one.recommended.trim().toLowerCase() : null
  const at = named && /^[a-z]$/.test(named) ? named.charCodeAt(0) - 97 : -1
  const kept = at >= 0 && at < given.length ? answers.find(answer => answer[GIVEN] === at) : null
  return { recommended: kept?.letter ?? null, reason: words(one.reason) ?? null, continues: words(one.continues) ?? null }
}
export { flat, words, existsSync }
