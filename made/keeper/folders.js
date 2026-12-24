// Looks around in the folders of this computer: what one of them is, which hold a description, and which pages lie loose.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { parse, target } from './pages.js'
import { exists, readText } from './store.js'

const CODE = /\.(js|mjs|cjs|ts|tsx|jsx|py|rs|go|java|kt|c|cc|cpp|h|cs|rb|php|swift|sh|html?|css|vue|svelte|lua|pl|ex|exs|scala|dart|sql|ipynb)$|^(package\.json|Cargo\.toml|Makefile|Dockerfile|go\.mod|pom\.xml|requirements\.txt|pyproject\.toml|Gemfile|CMakeLists\.txt)$/i
/** Folders in which nobody keeps anything of their own. */
const LITTER = /^(node_modules|\..*)$/
const list = dir => { try { return fs.readdirSync(dir, { withFileTypes: true }).filter(e => !e.name.startsWith('.')) } catch { return [] } }
const real = dir => { try { return fs.realpathSync(dir) } catch { return path.resolve(dir) } }

/** Whether a folder is somebody's home, or above it. Nobody makes software right in there. */
export function isHome(dir) {
  const home = real(os.homedir()), at = real(dir)
  return at === home || at === path.parse(at).root || home.startsWith(at + path.sep)
}
const isFolder = (dir, e) => e.isDirectory() || (e.isSymbolicLink() && (() => { try { return fs.statSync(path.join(dir, e.name)).isDirectory() } catch { return false } })())
/** The folders in a folder. */
export const foldersIn = dir => fs.readdirSync(dir, { withFileTypes: true }).filter(e => !LITTER.test(e.name) && isFolder(dir, e)).map(e => e.name)

/** Whether there is a description in a folder. */
export const holds = dir => exists(path.join(dir, 'canon', 'canon.json')) || list(path.join(dir, 'canon')).some(e => e.name.endsWith('.md'))

/** The folders with a description in a folder and so many levels below it. It stops looking after `most` folders, so that nobody waits. */
export function holding(dir, deep, most = { left: 4000 }) {
  const out = []
  let level = [dir]
  for (let n = 0; n <= deep && level.length; n++) {
    const next = []
    for (const at of level) {
      if (most.left-- <= 0) return out
      if (holds(at)) out.push(at)
      // A link could lead round in a circle, and `canon/` is what was found.
      if (n < deep) for (const e of list(at)) if (e.isDirectory() && !LITTER.test(e.name) && e.name !== 'canon') next.push(path.join(at, e.name))
    }
    level = next
  }
  return out
}

/** Whether there is software in a folder, apart from what the app keeps there. */
export function hasSoftware(dir, except = []) {
  const top = list(dir).filter(e => e.name !== 'canon' && !LITTER.test(e.name) && !except.includes(e.name))
  return top.some(e => (e.isFile() && CODE.test(e.name)) || (e.isDirectory() && !/^tests?$/.test(e.name) && list(path.join(dir, e.name)).some(f => f.isFile() && CODE.test(f.name))))
}

/** What a folder without a description is: empty, software or elsewhere. */
export function sort(dir) {
  if (isHome(dir)) return 'elsewhere'
  if (hasSoftware(dir)) return 'software'
  const top = list(dir)
  // Somebody who has written pages has begun with something, although it isn't a description yet.
  if (!top.length || (top.length === 1 && top[0].name === 'canon') || loosePages(dir).length) return 'empty'
  return 'elsewhere'
}

const NO_PAGE = /^(readme|licen[cs]e)([._-].*)?\.(md|markdown)$/i
/** The pages that lie loose in a folder and not in `canon/`: [{ file, title, text }]. */
export function loosePages(dir, except = []) {
  if (isHome(dir)) return []
  const out = []
  const into = (at, deep) => {
    const here = list(path.join(dir, at)), name = e => (at ? at + '/' : '') + e.name
    for (const e of here) if (e.isFile() && /\.(md|markdown)$/i.test(e.name) && !NO_PAGE.test(e.name) && out.length < 500) { const text = readText(path.join(dir, name(e))) ?? ''; out.push({ file: name(e), title: parse(text).title ?? e.name.replace(/\.(md|markdown)$/i, ''), text }) }
    if (deep < 5) for (const e of here) if (e.isDirectory() && !LITTER.test(e.name) && !(at === '' && ['canon', 'made', 'data', ...except].includes(e.name)) && out.length < 500) into(name(e), deep + 1)
  }
  into('', 0)
  return out
}

/** The pictures that loose pages show, as far as they lie in the same folder. */
export function picturesOf(dir, pages) {
  const out = new Set()
  for (const { file, text } of pages) for (const l of parse(text).links) {
    const to = target(file, l.to)
    if (to && /\.(png|jpe?g|webp|gif|svg)$/i.test(to)) try { if (fs.lstatSync(path.join(dir, to)).isFile()) out.add(to) } catch {}
  }
  return [...out]
}
