// The answers to a thing that the owner has to decide. Each has the words of its own that it writes onto the pages, or none.

/** An answer with its words, if it has any. */
export const withWords = ({ changes: _, ...answer }, changes) => {
  const own = (changes ?? []).map(c => ({ page: c.page, old: c.old ?? null, new: c.new }))
  return own.length ? { ...answer, changes: own } : answer
}

/** In a file from an earlier version of the app the words stand beside the answers. They belong to the one that changes the
 *  page, and to `keep` only if there is none. If several say that they change it, nobody knows whose they are, and the first has them. */
export function ownWords({ changes, ...item }) {
  const answers = item.answers ?? []
  if (!changes?.length) return { ...item, answers }
  const whose = answers.findIndex(a => a.does === 'change' && !a.changes?.length), at = whose >= 0 || answers.some(a => a.does === 'change') ? whose : answers.findIndex(a => a.does === 'keep' && !a.changes?.length)
  return { ...item, answers: answers.map((a, i) => (i === at ? withWords(a, changes) : a)) }
}
/** All the words that any of the answers would write. */
export const allWords = item => (item.answers ?? []).flatMap(a => a.changes ?? [])
