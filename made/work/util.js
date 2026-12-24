// Small things that everything else uses.
import { createHash, randomBytes } from 'node:crypto'
import { promises as fs, existsSync, readFileSync, readdirSync, realpathSync, statSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import os from 'node:os'

const CODES = new Set(['cost', 'trust', 'replace', 'changed', 'budget', 'looking', 'worker', 'not_found', 'bad_input', 'busy', 'failed'])

/** A refusal, as "Asking and doing" says: { code, message, next } and what belongs to the code. */
export class Refusal extends Error {
  constructor(code, message, next, more = {}) {
    super(message)
    this.code = code
    this.next = next
    Object.assign(this, more)
  }
}

/** The plain object of any error, for the network. */
export function refusal(error) {
  const known = CODES.has(error?.code)
  const plain = {}
  for (const key of Object.keys(error ?? {})) if (key !== 'stack') plain[key] = error[key]
  return {
    ...(known ? plain : {}),
    code: known ? error.code : 'failed',
    message: String(error?.message ?? error),
    next: (known && error.next) || 'Try it again. If it happens again, look at the work with `canon status`.',
  }
}

export const hash = data => createHash('sha256').update(data).digest('hex')
export const random = (bytes = 16) => randomBytes(bytes).toString('hex')
/** The files of the app itself, with when they were changed, so that one can tell whether they are still the same. */
const PARTS = ['app', 'keeper', 'work', 'window', 'picture', 'workbench'], APP = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
function ownFiles() {
  const out = [], into = (folder, name) => { let list = []; try { list = readdirSync(path.join(folder, name), { withFileTypes: true }) } catch {} for (const one of list) { const at = `${name}/${one.name}`; if (one.isDirectory()) { if (one.name !== 'node_modules' && !one.name.startsWith('.')) into(folder, at) } else if (/\.(js|html|css)$/.test(one.name)) out.push(at) } }
  for (const part of PARTS) into(APP, part)
  return out.sort()
}
const versionNow = () => hash(ownFiles().map(name => { try { return `${name} ${hash(readFileSync(path.join(APP, name)))}` } catch { return name } }).join('\n')).slice(0, 16)
/** The number of this version: as the package says it, or, where there is none, as it will be given to one. */
function numberOf() {
  try { const own = JSON.parse(readFileSync(path.join(APP, 'package.json'), 'utf8')); if (own.name === 'canon-app' && own.version) return own.version } catch {}
  try { return /^const VERSION = '([^']+)'/m.exec(readFileSync(path.join(APP, 'app', 'pack.js'), 'utf8'))?.[1] ?? null } catch { return null }
}
/** What this program was when it started. The number is for people. Two with the same number can still have other files. */
export const NUMBER = numberOf(), CODE = versionNow()
/** Both together, as the app, its windows and the commands tell them each other. */
export const versionOf = ({ version, code }) => code ? `${version ?? ''}+${code}` : version ?? null
export const VERSION = versionOf({ version: NUMBER, code: CODE })
let looked = { when: Date.now(), same: true }
/** Whether another version has been put in the place of this one while it runs. */
export function isReplaced(now) {
  if (now || Date.now() - looked.when > 5000) looked = { when: Date.now(), same: versionNow() === CODE && numberOf() === NUMBER }
  return !looked.same
}

export const now = () => new Date().toISOString()
export const sleep = ms => new Promise(done => setTimeout(done, ms))
export const inWebContainer = () => Boolean(process.versions.webcontainer)
export const cents = dollars => Math.round(dollars * 100) / 100
export const money = dollars => dollars == null ? 'not known' : `$${cents(dollars).toFixed(2)}`
export const span = minutes => minutes >= 120 ? `${Math.round(minutes / 6) / 10} hours` : `${Math.max(1, Math.round(minutes))} minute${Math.round(minutes) > 1 ? 's' : ''}`
/** A text that isn't longer than this. */
export const short = (text, most) => text.length > most ? text.slice(0, most) + '\n(cut here)' : text
export const many = (n, one, more = one + 's') => `${n} ${n === 1 ? one : more}`

export async function readJson(file, otherwise = null) {
  try { return JSON.parse(await fs.readFile(file, 'utf8')) } catch (error) {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return otherwise
    if (error instanceof SyntaxError) throw new Refusal('failed', `${file} is damaged, and was left alone: ${error.message}`, 'Look at that file, or put back an earlier version of it.')
    throw error
  }
}

export const readText = (file, otherwise = null) => fs.readFile(file, 'utf8').catch(() => otherwise)

/** Writes a file so that it appears complete or not at all. */
export async function writeWhole(file, data, mode) {
  await fs.mkdir(path.dirname(file), { recursive: true })
  const part = `${file}.${process.pid}-${random(4)}.part`
  const handle = await fs.open(part, 'w', mode ?? 0o666)
  try { await handle.writeFile(data); await handle.sync() } finally { await handle.close() }
  await fs.rename(part, file)
}

/** All files below a folder, as names with /, without following links out of it. */
export async function filesIn(folder, skip = () => false) {
  const found = []
  const walk = async (at, name) => {
    let list
    try { list = await fs.readdir(at, { withFileTypes: true }) } catch { return }
    for (const entry of list) {
      const inside = name ? `${name}/${entry.name}` : entry.name
      if (skip(inside)) continue
      if (entry.isDirectory()) await walk(path.join(at, entry.name), inside)
      else found.push(inside)
    }
  }
  await walk(folder, '')
  return found.sort()
}

export const inside = (folder, file) => {
  const way = path.relative(folder, file)
  return way === '' || (!way.startsWith('..' + path.sep) && way !== '..' && !path.isAbsolute(way))
}

export const isFolder = place => { try { return statSync(place).isDirectory() } catch { return false } }
export const isAddress = place => /^(https:\/\/|git@)/.test(place)

/** One name for one place, so that everybody finds the same app for it. */
export function placeOf(place) {
  if (typeof place !== 'string' || !place) throw new Refusal('bad_input', 'It was not said which folder.', 'Name a folder or the address of a repository.')
  if (place === '~' || place.startsWith('~/')) place = os.homedir() + place.slice(1)
  if (isFolder(place)) return realpathSync(place)
  if (/^[\w-][\w.-]*\/[\w-][\w.-]*$/.test(place)) place = `https://github.com/${place}`
  if (isAddress(place)) return place.replace(/^(https:\/\/)[^/@]*@/, '$1').replace(/\/+$/, '').replace(/\.git$/, '')
  return path.resolve(place)
}

export const homeOf = home => path.resolve(home || process.env.CANON_HOME || path.join(os.homedir(), '.canon-app'))
export const idOf = (place, branch) => hash(branch ? `${place}#${branch}` : place).slice(0, 24)

/** The first JSON value in a text that is meant to be an answer in JSON. */
export function jsonIn(text) {
  if (typeof text !== 'string') return null
  const tries = [text, ...[...text.matchAll(/```(?:json)?\s*\n([\s\S]*?)```/g)].map(m => m[1])]
  const from = text.search(/[[{]/)
  const to = Math.max(text.lastIndexOf('}'), text.lastIndexOf(']'))
  if (from >= 0 && to > from) tries.push(text.slice(from, to + 1))
  for (const one of tries) try { const value = JSON.parse(one); if (value && typeof value === 'object') return value } catch {}
  return null
}

export { existsSync, readFileSync, fs, path, os }
