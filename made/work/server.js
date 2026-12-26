// The service over the network, for this computer only.
import http from 'node:http'
import { createReadStream, existsSync, statSync } from 'node:fs'
import { timingSafeEqual } from 'node:crypto'
import { Refusal, refusal, fs, path, inside, inWebContainer, VERSION, isReplaced } from './util.js'

const TYPES = { html: 'text/html; charset=utf-8', htm: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', mjs: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8', json: 'application/json; charset=utf-8', txt: 'text/plain; charset=utf-8', md: 'text/plain; charset=utf-8', svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', ico: 'image/x-icon', woff2: 'font/woff2', woff: 'font/woff', wasm: 'application/wasm', mp3: 'audio/mpeg', mp4: 'video/mp4', pdf: 'application/pdf', webmanifest: 'application/manifest+json', xml: 'application/xml' }
// A question stands in the address, and one with a picture in it is a long one.
const MOST = 64 * 1024 * 1024

/** Whether a request was meant for this computer, and not sent here by a name that somebody else chose. */
export function allowedHost(host) {
  const plain = String(host ?? '').toLowerCase().replace(/:\d+$/, '')
  if (plain === 'localhost' || plain === '127.0.0.1') return true
  return inWebContainer() && /(^|\.)(webcontainer\.io|webcontainer-api\.io|stackblitz\.io)$/.test(plain)
}

/** Sends one file of a folder, and nothing that a link leads to outside of it. */
export async function serveFile(request, response, root, way, headers = {}) {
  if (!['GET', 'HEAD'].includes(request.method)) return void response.writeHead(405).end()
  let file = path.join(root, way)
  if (way.includes('\0') || !inside(root, file)) return void response.writeHead(404).end()
  if (existsSync(file) && statSync(file).isDirectory()) {
    if (!way.endsWith('/')) return void response.writeHead(302, { Location: `${encodeURI(way).replace(/^\/+/, '/')}/` }).end()
    file = path.join(file, 'index.html')
  }
  const real = await fs.realpath(file).catch(() => null)
  if (!real || !inside(root, real) || !statSync(real).isFile()) return void response.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('There is nothing here.')
  const { size } = statSync(real)
  const range = /^bytes=(\d+)-(\d*)$/.exec(request.headers.range ?? '')
  const from = range ? +range[1] : 0, to = range && range[2] ? Math.min(+range[2], size - 1) : size - 1
  if (range && (from > to || from >= size)) return void response.writeHead(416, { 'Content-Range': `bytes */${size}` }).end()
  response.writeHead(range ? 206 : 200, { 'Content-Type': TYPES[path.extname(real).slice(1).toLowerCase()] ?? 'application/octet-stream', 'Content-Length': size ? to - from + 1 : 0, 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff', ...(range ? { 'Content-Range': `bytes ${from}-${to}/${size}` } : {}), ...headers })
  if (request.method === 'HEAD' || !size) return void response.end()
  createReadStream(real, { start: from, end: to }).on('error', () => response.destroy()).pipe(response)
}

const body = request => new Promise((done, fail) => {
  const parts = []
  let size = 0
  request.on('data', part => {
    size += part.length
    if (size > MOST) { fail(new Refusal('bad_input', 'That is too much at once.', 'Send less, or a smaller picture.')); request.pause() } else parts.push(part)
  }).on('end', () => done(Buffer.concat(parts).toString('utf8'))).on('error', fail)
})

function inputOf(text) {
  if (!text?.trim()) return {}
  let value
  try { value = JSON.parse(text) } catch { throw new Refusal('bad_input', 'What was sent isn\'t JSON.', 'Send the input as one JSON object.') }
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Refusal('bad_input', 'What was sent isn\'t an object.', 'Send the input as one JSON object.')
  return value
}

/** What a copy to show at /example/ may reach: only its own files, so that it can neither ask nor do anything, also with a word that lies in the same browser. */
const exampleGuards = host => { const at = `${inWebContainer() ? 'https' : 'http'}://${host}/example/`; return { 'Content-Security-Policy': `default-src 'none'; script-src ${at} 'unsafe-inline'; style-src ${at} 'unsafe-inline'; img-src ${at} data: blob:; font-src ${at}; connect-src ${at}; manifest-src ${at}; base-uri 'none'; form-action 'none'` } }

export function server({ service, word, window, picture, olderWindows, example }) {
  const listeners = new Set()
  let lastSeen = Date.now()
  const right = given => { const [is, was] = [Buffer.from(String(given ?? '')), Buffer.from(word())]; return is.length === was.length && timingSafeEqual(is, was) }
  // In a browser with WebContainers the window is part of another page, and would stay blank with these.
  const guards = inWebContainer() ? { 'Cross-Origin-Resource-Policy': 'cross-origin' } : { 'X-Frame-Options': 'SAMEORIGIN', 'Cross-Origin-Resource-Policy': 'same-origin' }
  const roots = (window ?? []).map((folder, at) => ({ name: at ? path.basename(path.resolve(folder)) : null, folder: path.resolve(folder) }))
  const json = (response, status, value) => response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'X-Canon-Version': VERSION, ...(isReplaced() ? { 'X-Canon-Replaced': '1' } : {}), ...guards }).end(JSON.stringify(value ?? null))
  const denied = (response, message, next) => json(response, 403, { error: { code: 'failed', message, next } })

  async function answer(request, response) {
    if (!allowedHost(request.headers.host)) return denied(response, 'Only this computer can use this address.', 'Open the address that `canon` prints.')
    const url = new URL(request.url, 'http://localhost')
    const way = decodeURIComponent(url.pathname)
    const [, kind, name] = /^\/(ask|do|news|light|seen)(?:\/(.*))?$/.exec(way) ?? []
    // The copy to show that came with the package needs no word: it holds only what is public.
    if (example && (way === '/example' || way.startsWith('/example/'))) {
      if (way === '/example') return void response.writeHead(302, { Location: '/example/' }).end()
      return serveFile(request, response, await fs.realpath(example), way.slice('/example'.length), { ...guards, ...exampleGuards(String(request.headers.host).toLowerCase()) })
    }
    if (!kind) {
      const root = roots.find(one => one.name && (way === `/${one.name}` || way.startsWith(`/${one.name}/`)))
      if (root && way === `/${root.name}`) return void response.writeHead(302, { Location: `/${root.name}/` }).end()
      // A window that is loaded now comes from the files as they are now, and is told at once if this app is from before them.
      if (!root && /^\/(index\.html)?$/.test(way)) isReplaced(true)
      const folder = root ?? roots[0]
      if (!folder) return void response.writeHead(404).end()
      return serveFile(request, response, await fs.realpath(folder.folder), root ? way.slice(root.name.length + 1) : way, guards)
    }
    const isPicture = kind === 'light' || kind === 'seen'
    if (!right(request.headers['x-canon'] ?? (isPicture ? url.searchParams.get('word') : null))) return denied(response, 'The secret word is missing, or it is an old one.', 'Open the window again with `canon`.')
    // Whoever is from another version than this app passes things on in another form, so nothing is done for them. Any other program may leave the version out.
    const theirs = request.headers['x-canon-version'], browser = /^Mozilla\//.test(request.headers['user-agent'] ?? '')
    if (!isPicture && (theirs ? theirs !== 'new' && theirs !== VERSION : olderWindows && browser)) {
      const told = { code: 'failed', message: 'The app was updated in the meantime, so nothing was done.', next: browser ? 'Load this page again.' : 'Type the same again.' }
      return json(response, theirs ? 400 : 403, { error: told })
    }
    lastSeen = Date.now()
    if (isPicture) return serveFile(request, response, await picture(kind, name), `/${name}`, { ...guards, 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox" })
    if (kind === 'news') {
      if (request.method !== 'GET') return void response.writeHead(405).end()
      response.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no', 'X-Canon-Version': VERSION, ...guards })
      response.write(':\n\n')
      const one = { browser }
      listeners.add(one)
      const end = service.news(names => response.write(`data: ${JSON.stringify(names)}\n\n`))
      const beat = setInterval(() => response.write(':\n\n'), 20000)
      request.on('close', () => { end(); clearInterval(beat); listeners.delete(one); lastSeen = Date.now() })
      return
    }
    if (kind === 'ask' && !['GET', 'POST'].includes(request.method)) return void response.writeHead(405, { Allow: 'GET, POST' }).end()
    if (kind === 'do' && request.method !== 'POST') return void response.writeHead(405, { Allow: 'POST' }).end()
    try {
      const input = inputOf(kind === 'ask' && request.method === 'GET' ? url.searchParams.get('input') : await body(request))
      json(response, 200, await service[kind](name, input))
    } catch (error) {
      if (!error.code) console.error(error)
      json(response, 400, { error: refusal(error) })
    } finally { lastSeen = Date.now() }
  }

  const listening = http.createServer({ maxHeaderSize: MOST }, (request, response) => answer(request, response).catch(error => {
    if (!(error instanceof URIError)) console.error(error)
    if (!response.headersSent) response.writeHead(400)
    response.end()
  }))
  listening.requestTimeout = 0
  return {
    listen: port => new Promise((done, fail) => {
      listening.once('error', fail)
      listening.listen(port, '127.0.0.1', () => { listening.off('error', fail); done(listening.address().port) })
    }),
    end: () => new Promise(done => { listening.close(done); listening.closeAllConnections() }),
    watched: () => listeners.size > 0,
    inBrowser: () => [...listeners].some(one => one.browser),
    lastSeen: () => lastSeen,
  }
}
