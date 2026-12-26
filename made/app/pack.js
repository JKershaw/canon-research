#!/usr/bin/env node
// Makes the package that people install: `node pack.js FOLDER` puts it together from the parts that
// lie beside this one. `node pack.js FOLDER EXAMPLE` also puts the copy to show in EXAMPLE into it as `example/`. It lies in the package as it lies here, so nothing has to find its way anew.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const VERSION = '1.4.0-c5.7'
const HERE = path.dirname(fileURLToPath(import.meta.url)), BESIDE = path.dirname(HERE)
/** Each part with a file that it can't be without. */
const PARTS = { keeper: 'keeper.js', work: 'app.js', window: 'index.html', picture: 'picture.js', workbench: 'bench.js' }

const LICENSE = `MIT License

Copyright (c) 2026 The Canon authors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
`

const stop = (message, code = 1) => { console.error(message); process.exit(code) }
const given = process.argv.slice(2)
if (given.length < 1 || given.length > 2 || given.some(one => one.startsWith('-'))) stop('Name the folder for the package, and perhaps a copy to show that goes along: node pack.js FOLDER [EXAMPLE]', 2)
const goal = path.resolve(given[0])
/** A copy to show, as `canon share` writes it. It goes into the package unchanged. */
const example = given[1] === undefined ? null : path.resolve(given[1])
if (example) {
  if (!fs.statSync(example, { throwIfNoEntry: false })?.isDirectory()) stop(`There is no folder ${example} with a copy to show. \`canon share FOLDER\` writes one.`)
  if (!fs.existsSync(path.join(example, 'project.json')) || !fs.existsSync(path.join(example, 'index.html'))) stop(`${example} isn't a copy to show: it has no project.json and index.html. \`canon share FOLDER\` writes one.`)
}

/** Canon's own pages: beside the parts, or in the project that the parts belong to. */
function pages() {
  for (const at of [path.join(BESIDE, 'canon'), path.join(BESIDE, '..', 'canon')]) {
    let inside = ''
    try { inside = JSON.parse(fs.readFileSync(path.join(at, 'canon.json'), 'utf8')).pages ?? '' } catch {}
    for (const one of [path.join(at, inside), at]) if (fs.existsSync(path.join(one, 'canon.md')) && fs.existsSync(path.join(one, 'packs'))) return { canon: one, about: at }
  }
  return null
}

const { canon, about } = pages() ?? {}
const missing = Object.entries(PARTS).filter(([name, file]) => !fs.existsSync(path.join(BESIDE, name, file))).map(([name]) => `${name}/`)
if (!canon) missing.push('canon/ with its packs')
if (missing.length) stop(`The package wasn't made, because this is missing beside ${path.basename(HERE)}/: ${missing.join(', ')}. Have it built first.`)

const inside = (folder, file) => { const way = path.relative(folder, file); return way === '' || !(way.startsWith('..') || path.isAbsolute(way)) }
const from = { ...Object.fromEntries(Object.keys(PARTS).map(name => [name, path.join(BESIDE, name)])), app: HERE, canon }
for (const folder of [...Object.values(from), ...(example ? [example] : [])]) if (inside(folder, goal) || inside(goal, folder)) stop(`The package can't lie in ${goal}, because ${folder} is what it is made from. Name another folder.`)
const old = fs.existsSync(goal) && (!fs.statSync(goal).isDirectory() || fs.readdirSync(goal).length > 0)
if (old) {
  let name = null
  try { name = JSON.parse(fs.readFileSync(path.join(goal, 'package.json'), 'utf8')).name } catch {}
  if (name !== 'canon-app') stop(`There is something else in ${goal}, and it is left alone. Name an empty folder, or one with an earlier package.`)
}

/** What is known about Canon's own pages goes along, as far as a git repository gets it: how true they are, and what was built when.
 *  It lies beside `canon/` in the project, and in `canon/` in a package. What is private stays here. */
async function takeAlong(to) {
  const { known, cleaner } = await import('../work/known.js'), { parse } = await import('../keeper/pages.js')
  const read = at => JSON.parse(fs.readFileSync(at, 'utf8')), config = path.join(about, 'canon.json')
  const place = fs.existsSync(path.join(canon, '.canon')) ? canon : path.dirname(about), root = path.join(place, '.canon')
  const texts = new Set(fs.readdirSync(canon, { recursive: true }).filter(name => name.endsWith('.md')).flatMap(name => parse(fs.readFileSync(path.join(canon, name), 'utf8')).lines.map(line => line.text)))
  const clean = await cleaner({ place, home: process.env.CANON_HOME, keep: texts })
  if (fs.existsSync(config)) {
    // Which parts there are is needed to read the rest. Commands, and folders of this computer, are for this project alone.
    const { pages, workers, tests, start, made, data, packs = {}, ...rest } = read(config)
    const from = Object.fromEntries(Object.entries(packs).filter(([, place]) => /^(https:\/\/|git@)/.test(place)))
    fs.writeFileSync(path.join(to, 'canon.json'), JSON.stringify({ ...rest, ...(Object.keys(from).length ? { packs: from } : {}) }, null, 2) + '\n')
  }
  const names = await known(place), going = new Set(names.filter(name => name.endsWith('/job.json') && ['waiting', 'running'].includes(read(path.join(root, name)).state)).map(name => path.dirname(name)))
  for (const name of names) {
    if (going.has(path.dirname(name))) continue
    const at = path.join(root, name), goal = path.join(to, '.canon', name)
    fs.mkdirSync(path.dirname(goal), { recursive: true })
    if (name.endsWith('.json')) fs.writeFileSync(goal, JSON.stringify(clean(read(at)), null, 2) + '\n')
    else if (/\.(md|svg)$/i.test(name)) fs.writeFileSync(goal, clean(fs.readFileSync(at, 'utf8')))
    else fs.copyFileSync(at, goal)
  }
}

// It is put together beside its place, so that the earlier one stays whole until this one is.
fs.mkdirSync(path.dirname(goal), { recursive: true })
const fresh = fs.mkdtempSync(path.join(path.dirname(goal), '.canon-pack-'))
try {
  fs.chmodSync(fresh, 0o755)
  for (const [name, folder] of Object.entries(from)) fs.cpSync(folder, path.join(fresh, name), { recursive: true, preserveTimestamps: true, filter: at => at !== path.join(canon, '.canon') })
  await takeAlong(path.join(fresh, 'canon'))
  // A dated example that needs no network, exactly as it was written.
  if (example) fs.cpSync(example, path.join(fresh, 'example'), { recursive: true, preserveTimestamps: true, verbatimSymlinks: true })
  fs.writeFileSync(path.join(fresh, 'package.json'), JSON.stringify({
    name: 'canon-app', version: VERSION, description: 'Make software by describing it in plain English and having an AI write the code.',
    homepage: 'https://www.jkershaw.com/canon-research/', repository: { type: 'git', url: 'git+https://github.com/JKershaw/canon-research.git' },
    license: 'MIT', author: 'The Canon authors', type: 'module', bin: { canon: 'app/canon.js' }, engines: { node: '>=22' },
  }, null, 2) + '\n')
  fs.writeFileSync(path.join(fresh, 'LICENSE'), LICENSE)
  // The readme lies beside this file, and belongs at the top of the package.
  if (fs.existsSync(path.join(HERE, 'README.md'))) fs.copyFileSync(path.join(HERE, 'README.md'), path.join(fresh, 'README.md'))
  fs.chmodSync(path.join(fresh, 'app', 'canon.js'), 0o755)
  const aside = `${fresh}-old`
  if (fs.existsSync(goal)) fs.renameSync(goal, aside)
  fs.renameSync(fresh, goal)
  fs.rmSync(aside, { recursive: true, force: true })
} catch (error) { fs.rmSync(fresh, { recursive: true, force: true }); stop(`The package couldn't be made: ${error.message}`) }
console.log(`The package is in ${goal}.${example ? ` The copy to show from ${example} is in it as example/.` : ''} \`npm install -g ${goal}\` installs it, and \`npm pack\` in there makes one file of it.`)
