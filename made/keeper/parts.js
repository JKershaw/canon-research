// Finished parts, and whether one that another part uses is still the one that it was made or tried with.
import fs from 'node:fs'
import path from 'node:path'
import { sha, target } from './pages.js'
import { walk } from './store.js'

const hashes = new Map()
/** The hash of a file, read again only when it has changed. `sig` is what `walk` says about it. */
export function hashAt(file, sig) {
  const key = file + sig
  if (!hashes.has(key)) { let hash = null; try { hash = sha(fs.readFileSync(file)) } catch {} hashes.set(key, hash) }
  return hashes.get(key)
}
/** What programs put into any folder by themselves. */
export const isLitter = p => /(^|\/)(\.DS_Store|Thumbs\.db)$/.test(p)

/** One hash over the names and the bytes of all files in a folder, or null if there are none. */
export function hashOf(dir) {
  return hashRows([...walk(dir)].filter(([p, f]) => !f.folder && !isLitter(p)).map(([p, f]) => [p, hashAt(path.join(dir, p), f.sig)]))
}
/** The hash of `hashOf` from [path in the folder, hash of its bytes], so that a folder in a commit hashes as it would on disk. */
export function hashRows(files) {
  const rows = files.map(([p, hash]) => `${p}\0${hash}\n`)
  return rows.length ? sha(rows.sort().join('')) : null
}

/** The other parts that a part's pages lead to, or that it says it needs. */
export function neighbours(m, part) {
  const out = new Set((part.needs ?? []).filter(n => m.parts.some(p => p.name === n)))
  for (const id of part.pages) for (const l of m.pages.get(id).links) { const p = m.partOf.get(target(id, l.to)); if (p && p !== part) out.add(p.name) }
  out.delete(part.name)
  return [...out]
}

export const KEY = 'parts/'
/** For `made_from`: the parts with the folders that they come from, a Map of name to folder. */
export const madeWith = folders => Object.fromEntries([...folders].map(([name, dir]) => [KEY + name, hashOf(dir)]).filter(([, hash]) => hash))

/** The names of the parts that this one uses and that are others now than when it was built or last checked. Marks the lines that were tried with the ones before as `stale`. */
export function replaced(m, part, use, lines) {
  // A model that is only for looking has no folder on disk to hash, unless it brings the hashes of its parts (a commit, from review.js).
  if (part.whole || !use || (m.looking && !m.partHashes)) return []
  const around = neighbours(m, part)
  if (!around.length) return []
  // A line was tried with something. One that no worker has tried counts from the last check of this build, or from the build.
  const checks = (m.answers[part.name] ?? []).filter(a => a.build === use.number && a.check != null).map(a => a.check)
  const last = (checks.length && m.job(Math.max(...checks))) || use
  m.hashes ??= new Map()
  const now = name => { if (!m.hashes.has(name)) m.hashes.set(name, m.partHashes ? m.partHashes.get(name) ?? null : hashOf(path.join(m.place, m.parts.find(p => p.name === name).at))); return m.hashes.get(name) }
  // Work from an earlier version of the app doesn't say it, and then nobody claims that something was replaced.
  const others = job => around.filter(name => { const was = job.made_from?.[KEY + name]; return was && now(name) && was !== now(name) })
  const known = new Map(), out = new Set()
  for (const line of lines) {
    const job = (line.check != null && m.job(line.check)) || last
    if (!known.has(job)) known.set(job, others(job))
    if (known.get(job).length) line.stale = true
    for (const name of known.get(job)) out.add(name)
  }
  if (!lines.length) for (const name of others(last)) out.add(name)
  return around.filter(name => out.has(name))
}
