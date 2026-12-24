// Where the files of a project come from: a folder, a copy of a repository, or GitHub without git.
import fs from 'node:fs'
import path from 'node:path'
import { walk, readText, readJson, writeFile, toJson, refuse, exists } from './store.js'
import * as git from './git.js'
import { sha } from './pages.js'
import { writeAll } from './copy.js'

const REMEMBERED = /^\.canon\/([a-z]+\.json|light\/light\.json|builds\/\d+\/(job\.json|notes\.md|answer\.md))$/
const wanted = p => p.startsWith('canon/') && !/(^|\/)\.git(\/|$)/.test(p) || REMEMBERED.test(p)

export class Folder {
  constructor(place, looking = false) { this.place = place; this.looking = looking; this.kind = 'folder' }
  async index() {
    const out = new Map()
    for (const [p, f] of walk(path.join(this.place, 'canon'), { skip: p => /(^|\/)(\.git|node_modules)$/.test(p) })) if (!f.folder) out.set('canon/' + p, f)
    const own = path.join(this.place, '.canon')
    const look = p => { try { const s = fs.lstatSync(path.join(this.place, p), { bigint: true }); if (s.isFile()) out.set(p, { size: Number(s.size), when: Number(s.mtimeMs), sig: `${s.mtimeNs}.${s.ctimeNs}.${s.size}.${s.ino}` }) } catch {} }
    let names = []
    try { names = fs.readdirSync(own) } catch {}
    for (const n of names) if (/^[a-z]+\.json$/.test(n)) look('.canon/' + n)
    look('.canon/light/light.json')
    try { for (const n of fs.readdirSync(path.join(own, 'builds'))) if (/^\d+$/.test(n)) for (const f of ['job.json', 'notes.md', 'answer.md']) look(`.canon/builds/${n}/${f}`) } catch {}
    return out
  }
  async many(paths) {
    const out = new Map()
    for (const p of paths) try { out.set(p, fs.readFileSync(path.join(this.place, p))) } catch (e) { if (!['ENOENT', 'ENOTDIR', 'EISDIR'].includes(e.code)) throw e }
    return out
  }
  async repo() { return git.repository(this.place) }
  async log(paths, options) {
    const r = await this.repo()
    if (!r?.head) return null
    const list = await git.log(r.top, r.head, paths.map(p => r.inside + p), options)
    return list.map(c => ({ ...c, files: c.files.map(f => ({ ...f, path: f.path.slice(r.inside.length) })) }))
  }
  async blobs(ids) { const r = await this.repo(); return git.blobs(r.top, ids) }
  /** The files as git has them: Map of path to { blob }. */
  async committed() {
    const r = await this.repo()
    if (!r?.head) return null
    const all = await git.files(r.top, r.head)
    return new Map([...all].filter(([p]) => p.startsWith(r.inside)).map(([p, f]) => [p.slice(r.inside.length), f]))
  }
  email() { return git.myEmail(this.place) }
}

export class Repository {
  constructor(home, at, branch) { this.copy = new git.Copy(home, at); this.place = at.address; this.branch = branch; this.looking = true; this.kind = 'git'; this.problem = null }
  async fetch() { try { const n = await this.copy.fetch(); this.problem = null; return n } catch (e) { this.problem = e; throw e } }
  has() { return this.copy.has() }
  /** Whether these files are in it, a list of true and false. */
  async holds(paths) { await this.index(); return paths.map(p => this.all.has(p)) }
  now() { return this.copy.commit(this.branch) }
  get asOf() { return this.copy.state().fetched ?? null }
  async index() {
    const { commit } = this.now()
    if (this.at !== commit) { this.all = await git.files(this.copy.dir, commit); this.at = commit }
    return new Map([...this.all].filter(([p]) => wanted(p)))
  }
  async many(paths) {
    await this.index()
    const names = new Map(paths.filter(p => this.all.has(p)).map(p => [p, this.all.get(p).blob]))
    const got = await git.blobs(this.copy.dir, names.values())
    return new Map([...names].map(([p, b]) => [p, got.get(b)]))
  }
  log(paths, options) { return git.log(this.copy.dir, this.now().commit, paths, options) }
  blobs(ids) { return git.blobs(this.copy.dir, ids) }
  email() { return git.myEmail(this.copy.dir) }
  async copyTo(to) { await this.copy.clone(to, this.now().branch); return { history: true } }
}

/** A project on GitHub, for where there is no git. As the pack Reading from GitHub says. */
export class GitHub {
  constructor(home, at, branch) {
    this.place = at.address; this.branch = branch; this.looking = true; this.kind = 'github'; this.problem = null
    this.name = at.address.slice('https://github.com/'.length)
    this.dir = path.join(home, 'repositories', git.repositoryName(at.address) + '.github')
  }
  static fits(a) { return /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+$/.test(a) }
  key() { return path.join(this.dir, 'branch-' + sha(this.branch ?? '').slice(0, 12) + '.json') }
  state() { return readJson(this.key(), {}) }
  has() { return !!this.state().commit }
  get asOf() { return this.state().fetched ?? null }
  now() { const s = this.state(); return { branch: s.branch, commit: s.commit, fetched: s.fetched, branches: [s.branch] } }
  store(name, data) { writeFile(path.join(this.dir, name), data, { mode: 0o600 }) }

  async get(url, api) {
    let r
    try { r = await fetch(url, { headers: { 'User-Agent': 'canon-app', ...(api ? { Accept: 'application/vnd.github+json' } : {}) }, signal: AbortSignal.timeout(30000), referrerPolicy: 'no-referrer' }) }
    catch (e) { refuse('failed', `GitHub can't be reached: ${e.cause?.message ?? e.message}`, 'Look whether the internet can be reached, and try again.') }
    if ((r.status === 403 || r.status === 429) && r.headers.get('x-ratelimit-remaining') === '0') {
      const on = new Date(Number(r.headers.get('x-ratelimit-reset')) * 1000)
      refuse('failed', `GitHub has answered as often as it does in an hour. It goes on at ${on.toISOString().slice(11, 16)} UTC.`, 'What was fetched before is shown. Try again after that time.', { until: on.toISOString() })
    }
    if (r.status === 404) refuse('failed', `GitHub doesn't show ${this.name}${this.branch ? ' with the branch ' + this.branch : ''} to somebody who isn't signed in.`, 'Look whether the address is right. For a private project, install git and sign in with it, or open a folder.')
    if (!r.ok) refuse('failed', `GitHub answered with ${r.status}.`, 'Try again in a few minutes.')
    return Buffer.from(await r.arrayBuffer())
  }
  async api(what) { return JSON.parse((await this.get(`https://api.github.com/repos/${this.name}${what}`, true)).toString()) }

  async fetch() {
    try {
      const old = this.state()
      const branch = this.branch ?? old.branch ?? (await this.api('')).default_branch
      const [newest] = await this.api(`/commits?sha=${encodeURIComponent(branch)}&per_page=1`)
      const same = newest.sha === old.commit
      let tree = old.tree
      if (!same) {
        const t = await this.api(`/git/trees/${newest.sha}?recursive=1`)
        tree = t.tree.filter(f => f.type === 'blob' && f.mode !== '120000' && wanted(f.path)).map(f => [f.path, f.sha, f.size])
        if (t.truncated) this.cut = true
        await this.texts(newest.sha, tree)
      }
      this.store(path.basename(this.key()), toJson({ branch, commit: newest.sha, fetched: new Date().toISOString(), tree }))
      this.problem = null
      return !same
    } catch (e) { this.problem = e; throw e }
  }
  /** Fetches the texts at once, because the project has to be there without the internet afterwards. */
  async texts(commit, tree) {
    const missing = tree.filter(([p, id]) => /\.(md|json|jsonl)$/.test(p) && !exists(path.join(this.dir, id)))
    let at = 0
    await Promise.all(Array.from({ length: 8 }, async () => { while (at < missing.length) { const f = missing[at++]; this.store(f[1], await this.raw(commit, f[0])) } }))
  }
  raw(commit, p) { return this.get(`https://raw.githubusercontent.com/${this.name}/${commit}/${p.split('/').map(encodeURIComponent).join('/')}`) }
  async index() { return new Map((this.state().tree ?? []).map(([p, id, size]) => [p, { sig: id, blob: id, size }])) }
  async holds(paths) { const own = new Set((this.state().tree ?? []).map(([p]) => p)); return paths.map(p => own.has(p)) }
  async many(paths) {
    const s = this.state(), ids = new Map((s.tree ?? []).map(([p, id]) => [p, id])), out = new Map()
    for (const p of paths) {
      const id = ids.get(p)
      if (!id) continue
      const file = path.join(this.dir, id)
      if (!exists(file)) try { this.store(id, await this.raw(s.commit, p)) } catch { continue }
      out.set(p, fs.readFileSync(file))
    }
    return out
  }
  /** The last ten changes, or with `since` all of them from then on, as far as GitHub answers. */
  async log(paths, { since } = {}) {
    const { commit } = this.state(), name = 'log-' + sha(JSON.stringify([commit, paths, since ?? null])).slice(0, 20) + '.json', most = since ? 100 : 10
    let list = readJson(path.join(this.dir, name), null)
    if (!list) {
      const all = new Map()
      for (const p of paths) for (let page = 1, got; page <= 5 && (page === 1 || (since && got.length === most)); page++) {
        got = await this.api(`/commits?sha=${commit}&path=${encodeURIComponent(p)}&per_page=${most}&page=${page}${since ? '&since=' + encodeURIComponent(since) : ''}`)
        for (const c of got) all.set(c.sha, c)
      }
      list = [...all.values()].map(c => ({ id: c.sha, when: new Date(c.commit.committer.date).toISOString(), email: c.commit.author.email, what: c.commit.message.trim() })).sort((a, b) => (a.when < b.when ? 1 : -1)).slice(0, since ? undefined : most)
      this.store(name, toJson(list))
    }
    const out = []
    let at = 0, stopped = null
    // The newest first, a few at once. When GitHub has had enough, the others are named without what changed in them.
    await Promise.all(Array.from({ length: 6 }, async () => {
      while (at < list.length) {
        const i = at++, c = list[i], file = 'commit-' + c.id + '.json'
        let text = readText(path.join(this.dir, file))
        if (!text && !stopped) try {
          const full = await this.api('/commits/' + c.id)
          text = toJson((full.files ?? []).map(f => ({ path: f.filename, status: f.status, patch: f.patch ?? '' })).filter(f => wanted(f.path) || paths.some(p => f.path.startsWith(p))))
          this.store(file, text)
        } catch (e) { stopped ??= e }
        out[i] = { ...c, files: text ? JSON.parse(text).filter(f => paths.some(p => f.path.startsWith(p))) : [], ...(text ? {} : { later: `What changed in it isn't here yet. ${stopped.message}` }) }
      }
    }))
    return out
  }
  async email() { return '' }
  /** Everything in the repository, also what the app itself never looks at and so hasn't fetched. */
  async copyTo(to) {
    const { commit } = this.state(), all = (await this.api(`/git/trees/${commit}?recursive=1`))
    if (all.truncated) refuse('failed', `${this.name} has too many files to be copied without git.`, 'Install git, and make the copy then.')
    const list = all.tree.filter(f => f.type === 'blob' && f.mode !== '120000'), files = new Map()
    let at = 0
    await Promise.all(Array.from({ length: 8 }, async () => { while (at < list.length) { const f = list[at++], kept = path.join(this.dir, f.sha); files.set(f.path, { data: exists(kept) ? fs.readFileSync(kept) : await this.raw(commit, f.path), runs: f.mode === '100755' }) } }))
    await writeAll(to, files)
    return { history: false }
  }
}

/** Pages that lie in a folder by themselves, such as those that come with the app or those of an earlier day. */
export class Mapped {
  constructor(dir) { this.dir = dir; this.place = dir; this.looking = true; this.kind = 'pages'; this.asOf = null; this.problem = null }
  async holds(paths) { return paths.map(p => exists(path.join(this.dir, p))) }
  /** What is known about them can lie beside them, in `.canon/`. */
  async index() { return new Map([...walk(this.dir)].filter(([, f]) => !f.folder).map(([p, f]) => [p.startsWith('.canon/') ? p : 'canon/' + p, f])) }
  async many(paths) {
    const out = new Map()
    for (const p of paths) try { out.set(p, fs.readFileSync(path.join(this.dir, p.replace(/^canon\//, '')))) } catch (e) { if (e.code !== 'ENOENT') throw e }
    return out
  }
  async email() { return '' }
  /** What was built doesn't come with the app. So nothing is in use in the copy, and what is known about it is about then. */
  async copyTo(to) {
    const then = (p, data) => { if (!/^\.canon\/builds\/\d+\/job\.json$/.test(p)) return data; const j = JSON.parse(data); return j.in_use ? toJson({ ...j, in_use: false, was_in_use: j.ended ?? j.started }) : data }
    await writeAll(to, new Map([...await this.many([...(await this.index()).keys()])].map(([p, data]) => [p, { data: then(p, data) }])))
    return { history: false }
  }
}
