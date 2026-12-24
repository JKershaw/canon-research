// Starts what was built, each part on a port of its own, and never on the app's.
import http from 'node:http'
import { tmpdir } from 'node:os'
import { Refusal, now, sleep, fs, path, existsSync } from './util.js'
import { run } from './processes.js'
import { isFree, answersAt, freePort } from './ports.js'
import { serveFile, allowedHost } from './server.js'
import { name } from './offers.js'

export function opened({ p, keeper, keep, ports, changed }) {
  const all = new Map()
  let lastEnd = Date.now(), chain = Promise.resolve()

  const printed = one => (one.out ?? '').slice(-20000)
  const answer = one => ({ port: one.port, address: one.address, printed: one.going ? one.printed() : '' })

  async function open(input = {}) {
    if (!p.here) throw new Refusal('looking', 'This project is only for looking. Nothing of its own is started.', `To try it, make a copy of your own: with "Make my own copy" in the window, or with \`canon copy --in ${p.place}\`.`)
    const cfg = await p.config()
    const parts = await p.parts()
    let { part, number } = input
    if (part == null) part = cfg.parts ? '*' : parts[0]?.name
    if (part != null && cfg.parts && !cfg.parts.some(one => one.name === part) && part !== '*') part = cfg.parts.find(one => one.page === part)?.name ?? (part === (await keeper.ask('project')).name ? '*' : part)
    if (!cfg.parts && part === '*') part = parts[0]?.name
    if (part === '*' && !cfg.start) throw new Refusal('bad_input', 'Nobody has said how the whole is started.', `Open one of its parts: ${cfg.parts.map(one => one.name).join(', ')}. Or write the command as \`start\` into canon/canon.json.`)
    if (part !== '*' && !parts.some(one => one.name === part)) throw new Refusal('not_found', `There is no part called "${part}".`, `These are the parts: ${parts.map(one => one.name).join(', ')}.`)
    if (part === '*' && number != null) throw new Refusal('bad_input', 'The whole has no build of its own.', 'Name a part together with the number.')

    const jobs = await p.jobs()
    const current = await p.inUse(part)
    const earlier = number != null && Number(number) !== current?.number ? Number(number) : null
    const key = `${part} ${earlier ?? ''}`
    const running = all.get(key)
    if (running && !running.over) {
      if (earlier || running.number === current?.number) { await address(running); return answer(running) }
      await end(running)
    }

    let from, start, data
    if (earlier) {
      const job = jobs.find(one => one.number === earlier && one.part === part && one.kind === 'build')
      if (!job) throw new Refusal('not_found', `${part} has no build ${earlier}.`, 'Look at the numbers with `canon status`.')
      from = path.join(p.buildFolder(earlier), 'made')
      if (!existsSync(from)) throw new Refusal('not_found', `What build ${earlier} had made is no longer kept.`, 'The pages of that day can still be put back.')
      start = await p.startOf(from, path.join(p.buildFolder(earlier), 'notes.md'))
    } else if (part === '*') {
      from = cfg.made
      start = { command: cfg.start }
    } else {
      from = p.folderOf(cfg, part)
      if (!existsSync(from) || !(await fs.readdir(from)).length) throw new Refusal('not_found', `There is no build of ${part} yet that could be opened.`, `Have it built first: \`canon build ${part}\`.`)
      start = await p.startOf(from, current && path.join(p.buildFolder(current.number), 'notes.md'))
    }
    if (!start) throw new Refusal('failed', `Its builder hasn't said how ${name(part)} is started.`, `Look into \`${path.relative(p.place, from)}\`, or have it built again.`)
    if (start.command && !await keeper.agreed(start.command)) {
      if (!input.agreed?.includes?.('trust')) throw new Refusal('trust', `This runs a command on this computer that ${part === '*' ? 'comes from canon.json' : 'an AI wrote'}: ${start.command}`, 'If you agree, open it again and say so: `--trust`.', { command: start.command })
      await keeper.agree(start.command)
    }

    let port
    if (earlier) port = await freePort()
    else {
      port = (await ports.port(part)).port
      if (!await isFree(port)) throw new Refusal('failed', `Port ${port}, which belongs to ${name(part)}, is being used by something else. ${part === '*' ? 'It' : 'The part'} gets no other one, because a browser keeps what a page has saved under its address.`, `End the program that uses it, and open it again. \`lsof -i :${port}\` shows which one it is.`)
    }
    const one = { key, part, port, number: earlier ?? current?.number ?? null, address: null, over: false }
    if (earlier) {
      // An earlier build gets a copy of itself and of the data, so that it changes neither.
      one.temp = await fs.mkdtemp(path.join(tmpdir(), 'canon-open-'))
      await fs.cp(from, path.join(one.temp, 'made'), { recursive: true, verbatimSymlinks: true })
      from = path.join(one.temp, 'made')
      data = path.join(one.temp, 'data')
      await fs.mkdir(data)
      const its = p.dataOf(cfg, part)
      if (existsSync(its)) await fs.cp(its, data, { recursive: true, verbatimSymlinks: true })
    }
    try {
      if (start.page) await serve(one, from, start.page)
      else await launch(one, from, start.command, data ?? await keep('data', part))
    } catch (error) { await end(one); throw error }
    if (!one.over) all.set(key, one)
    const seen = part === '*' ? jobs.filter(job => job.kind === 'build' && job.in_use) : jobs.filter(job => job.number === one.number)
    for (const job of seen) if (!job.opened) await keep('job', job.number, { opened: now() })
    changed('status', 'jobs')
    return answer(one)
  }

  async function serve(one, folder, page) {
    const root = await fs.realpath(folder)
    one.server = http.createServer((request, response) => {
      if (!allowedHost(request.headers.host)) { response.writeHead(403).end(); return }
      serveFile(request, response, root, decodeURI(new URL(request.url, 'http://localhost').pathname)).catch(() => response.writeHead(400).end())
    })
    await new Promise((done, fail) => one.server.on('error', fail).listen(one.port, '127.0.0.1', done))
    one.address = `http://localhost:${one.port}/${page === 'index.html' ? '' : page}`
  }

  async function launch(one, folder, command, data) {
    let out = ''
    one.printed = () => out
    one.going = run({ command, cwd: folder, env: { PORT: String(one.port), DATA_DIR: data }, enough: text => { out = text.slice(-20000); return false } })
    one.going.finished.then(result => {
      out = [result.out.trimEnd(), result.err.trimEnd()].filter(Boolean).join('\n').slice(-20000)
      one.over = true
      one.address = null
      lastEnd = Date.now()
      if (all.get(one.key) === one) all.delete(one.key)
      if (one.temp) fs.rm(one.temp, { recursive: true, force: true }).catch(() => {})
      changed('status')
    })
    // Something that takes long to start is given ten seconds. Asking again later finds its address.
    for (let waited = 0; waited < 10000 && !one.over && !await address(one); waited += 200) await sleep(200)
  }

  async function address(one) {
    if (!one.address && !one.over && (await answersAt(one.port) || await answersAt(one.port, '::1'))) one.address = `http://localhost:${one.port}/`
    return one.address
  }

  async function end(one) {
    if (one.server) { one.server.closeAllConnections(); await new Promise(done => one.server.close(done)) }
    if (one.going) await one.going.stop()
    one.over = true
    if (all.get(one.key) === one) all.delete(one.key)
    if (one.temp) await fs.rm(one.temp, { recursive: true, force: true }).catch(() => {})
    lastEnd = Date.now()
    changed('status')
  }

  async function close(input = {}) {
    const cfg = await p.config()
    let { part, number } = input
    if (part == null) part = cfg.parts ? '*' : (await p.parts())[0]?.name
    const its = [...all.values()].filter(one => !one.over && one.part === part && (number == null || one.number === Number(number)))
    if (!its.length) throw new Refusal('not_found', `${name(part)} isn't open.`, 'Open it first, or look which one is.')
    await Promise.all(its.map(end))
    return { closed: its.map(one => one.part) }
  }

  // Two who open the same thing at once get the same one.
  const inTurn = f => input => { const done = chain.then(() => f(input)); chain = done.catch(() => {}); return done }
  return { open: inTurn(open), close: inTurn(close), end: () => Promise.all([...all.values()].map(end)), busy: () => all.size > 0, lastEnd: () => lastEnd }
}
