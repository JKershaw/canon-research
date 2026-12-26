// A copy to show: the window with its answers, as a folder of plain files.
import { known, cleaner } from './known.js'
import { Refusal, now, hash, readJson, writeWhole, filesIn, fs, path, os, isFolder, existsSync, inside } from './util.js'

const LIST = '.canon-copy.json'

/** A folder where a file has to go, or a file or a link where a folder has to be: its name, or null. */
async function inTheWay(folder, file) {
  const steps = file.split('/')
  for (let n = 1; n <= steps.length; n++) {
    const name = steps.slice(0, n).join('/'), is = await fs.lstat(path.join(folder, name)).catch(() => null)
    if (!is) return null
    if (n < steps.length ? !is.isDirectory() : !is.isFile()) return name
  }
  return null
}

/** The pictures that the answers name, as `seen/FILE` or `light/FILE`. */
function named(value, out = new Set()) {
  if (Array.isArray(value)) for (const one of value) named(one, out)
  else if (value && typeof value === 'object') for (const [key, one] of Object.entries(value)) { if (key === 'picture' && typeof one === 'string') out.add(one.includes('/') ? one : `seen/${one}`); else named(one, out) }
  return out
}

/** Takes away the names of pictures in `seen/` that don't go along. */
function unnamed(value, files) {
  if (Array.isArray(value)) for (const one of value) unnamed(one, files)
  else if (value && typeof value === 'object') for (const [key, one] of Object.entries(value)) { if (key === 'picture' && typeof one === 'string') { const name = one.includes('/') ? one : `seen/${one}`; if (name.startsWith('seen/') && !files.has(name)) value[key] = null } else unnamed(one, files) }
}

/** The snapshot's id as the Keeper makes it: the SHA-256 of the object as JSON, without its own id and the time it was taken. */
function withId(body) {
  const { id, taken, ...rest } = body.snapshot
  return { ...body, snapshot: { ...body.snapshot, id: hash(JSON.stringify({ ...body, snapshot: rest })) } }
}

export async function share({ p, picture, service, window, input = {} }) {
  if (typeof input.folder !== 'string' || !input.folder.trim()) throw new Refusal('bad_input', 'It wasn\'t said where the copy goes.', 'Name a folder.')
  const said = input.folder.trim().replace(/^~(?=\/|$)/, os.homedir())
  const folder = path.resolve(p.here ? p.place : process.cwd(), said)
  if (existsSync(folder) && !isFolder(folder)) throw new Refusal('bad_input', `${folder} is a file.`, 'Name a folder.')
  if (p.here) {
    const cfg = await p.config()
    if (inside(folder, p.place) || [p.at('canon'), p.at('.canon'), p.at('.git'), cfg.made, cfg.data].some(one => inside(one, folder))) throw new Refusal('bad_input', 'The copy can\'t lie there, because this folder belongs to the project itself.', 'Name another folder, such as `copy`.')
  }
  const windows = (window ?? []).map(one => path.resolve(one))
  if (!windows.length || !existsSync(path.join(windows[0], 'index.html'))) throw new Refusal('failed', 'The window that belongs into the copy isn\'t there.', 'Install the app again.')

  const get = (name, more) => service.ask(name, more)
  const ask = {}
  const project = await get('project')
  ask.project = { ...project, pages: (project.pages ?? []).map(({ draft, ...page }) => page) }
  delete ask.project.place
  const status = await get('status')
  ask.status = { ...status, working: [], stays: false }
  for (const name of ['decide', 'said', 'rounds', 'explained']) ask[name] = await get(name)
  ask.changes = (await get('changes') ?? []).map(({ id, when, what, made, pages }) => ({ id, when, what: typeof what === 'string' ? what.split('\n')[0] : what, made, pages }))
  ask.packs = (await get('packs') ?? []).map(({ from, ...pack }) => ({ ...pack, from: typeof from === 'string' && !/^https:\/\//.test(from) ? null : from }))
  // A copy shows no work as going on, and names no Harbour job, dispatch or spool. That a job was done by Harbour stays.
  const jobs = await get('jobs') ?? []
  const hide = new Set(jobs.flatMap(job => job?.harbour ? [job.harbour.job, job.harbour.dispatch_id, job.harbour.spool, ...(Array.isArray(job.harbour.refused) ? job.harbour.refused : [])] : []).filter(one => typeof one === 'string' && one.length > 3))
  const over = job => job && !['running', 'waiting'].includes(job.state)
  const unlinked = job => job?.harbour ? { ...job, harbour: { stop: job.harbour.stop ?? null } } : job
  ask.jobs = jobs.filter(over).map(unlinked)
  // How it stood when the copy was made, without the work going on, and so with an id of its own.
  const review = await get('review')
  ask.review = review?.snapshot ? { ...review, working: [] } : review
  // The comparison starts from the side that `share` was given, `agreed` without it, and ends at the project as it is.
  ask.compare = await get('compare', { from: input.compare ?? 'agreed', to: 'proposed' })
  ask.bench = {}
  ask.versions = {}
  for (const page of project.pages ?? []) {
    ask.bench[page.id] = await get('bench', { page: page.id }).catch(() => null)
    ask.versions[page.id] = await get('versions', { page: page.id }).catch(() => [])
  }
  ask.job = {}
  for (const { number } of ask.jobs) {
    const one = await get('job', { number }).catch(() => null)
    if (one) ask.job[number] = { ...one, job: unlinked(one.job), message: '', files: one.files ?? [] }
  }
  // The words of the pages stay as they are. Everything else, also what was seen at a line, loses the paths on this computer.
  const deep = await cleaner({ place: p.here ? p.place : null, home: p.home, keep: new Set((project.pages ?? []).flatMap(page => page.lines.map(line => line.text))), hide: [...hide] })
  const words = { pages: ask.project.pages, versions: ask.versions, changes: ask.changes }
  const whole = { ...deep({ ...ask, project: null, versions: null, changes: null }), project: { ...ask.project, pages: ask.project.pages.map(page => ({ ...deep(page), text: page.text })) }, versions: words.versions, changes: words.changes }

  const files = new Map()
  for (const [at, one] of windows.entries()) for (const file of await filesIn(one, name => /(^|\/)(\.|node_modules)|^NOTES\.md$|^lines\.json$/.test(name))) files.set(at ? `${path.basename(one)}/${file}` : file, await fs.readFile(path.join(one, file)))
  // Of what checkers saw, only what somebody still has to look at: at lines that aren't true or that nobody could tell, and at what is to decide.
  const open = [...(whole.status.parts ?? []).flatMap(part => part.lines).filter(line => !line.accepted && (line.answer === false || line.answer === null)), ...(whole.decide?.list ?? []).filter(one => ['open', 'later'].includes(one.state))]
  const light = p.here ? (await known(p.place)).filter(name => /^light\//.test(name) && name !== 'light/light.json') : [...named(whole)].filter(name => name.startsWith('light/'))
  for (const name of [...light, ...named(open)]) {
    const data = p.here ? await fs.readFile(p.at('.canon', name)).catch(() => null) : await picture(name)
    if (data) files.set(name, /\.svg$/i.test(name) ? deep(data.toString('utf8')) : data)
  }
  // The id is made again from what the copy holds, after the paths and the work going on were taken out.
  if (whole.review?.snapshot) whole.review = withId(whole.review)
  // Nothing names a picture that isn't there.
  unnamed(whole, files)
  files.set('project.json', JSON.stringify({ day: now().slice(0, 10), ask: whole }))

  // Only what was written here by an earlier run, and is still the same, is replaced without asking.
  const mine = (await readJson(path.join(folder, LIST), {})).files ?? {}
  const there = []
  for (const file of files.keys()) {
    const other = await inTheWay(folder, file)
    if (other) { if (!there.includes(other)) there.push(other); continue }
    const was = await fs.readFile(path.join(folder, file)).catch(() => null)
    if (was && hash(was) !== mine[file] && !was.equals(Buffer.from(files.get(file)))) there.push(file)
  }
  if (there.length && !input.agreed?.includes?.('replace')) throw new Refusal('replace', `In ${folder} is something that the app didn't write: ${there.slice(0, 8).join(', ')}${there.length > 8 ? ' and more' : ''}`, 'Name another folder. Or agree that they are replaced, with `--replace`.', { files: there })
  for (const [file, was] of Object.entries(mine)) {
    const at = path.join(folder, file)
    if (!files.has(file) && inside(folder, at) && hash(await fs.readFile(at).catch(() => '')) === was) await fs.rm(at)
  }
  for (const file of there) if (!files.has(file) || isFolder(path.join(folder, file))) await fs.rm(path.join(folder, file), { recursive: true, force: true })
  const written = {}
  for (const [file, data] of files) { await writeWhole(path.join(folder, file), data); written[file] = hash(data) }
  await writeWhole(path.join(folder, LIST), JSON.stringify({ about: 'What Canon wrote here. Only this is replaced when the copy is made again.', files: written }))
  return { folder, files: files.size, says: ['The pages, the notes, the answers and what the checkers saw are in this copy word for word. Read them before you show it to anybody.', 'It has to be served by a web server. Opened as a file it doesn\'t work.'] }
}
