// The ports of a project: the app has one, and so has each part. They stay the same at every start,
// because a browser keeps what a page has saved under its address.
import { hash, path, readJson, fs } from './util.js'
import net from 'node:net'

export const freePort = () => new Promise((done, fail) => {
  const server = net.createServer().on('error', fail)
  server.listen(0, '127.0.0.1', () => { const { port } = server.address(); server.close(() => done(port)) })
})
export const answersAt = (port, host = '127.0.0.1') => new Promise(done => {
  const socket = net.connect({ port, host })
  const end = value => { socket.destroy(); done(value) }
  socket.on('connect', () => end(true)).on('error', () => end(false)).setTimeout(1000, () => end(false))
})

const FROM = 21000, MANY = 10000

export const isFree = async port => {
  if (await answersAt(port) || await answersAt(port, '::1')) return false
  return new Promise(done => { const server = net.createServer().on('error', () => done(false)); server.listen(port, '127.0.0.1', () => server.close(() => done(true))) })
}

export function ports({ keep, place, home, branch }) {
  let known = null
  const isPort = value => Number.isInteger(value) && value > 0 && value < 65536
  const numbersIn = value => isPort(value) ? [value] : value && typeof value === 'object' ? Object.values(value).flatMap(numbersIn) : []

  async function read() {
    if (known) return known
    let answer = null
    try { answer = await keep('places', {}) } catch {}
    const file = await readJson(path.join(home, 'places.json'), {})
    const entry = [answer, file?.[place], Array.isArray(file) ? file.find(one => one?.place === place) : null].find(one => one && (isPort(one.app) || one.parts)) ?? {}
    const taken = new Set(numbersIn(file))
    // A project that isn't open has no file in running/, so its port is only known from the list.
    known = { app: isPort(entry.app) ? entry.app : null, parts: { ...entry.parts }, taken }
    return known
  }

  /** The port of a part, or of the app with null. `fresh` is true when it has just been chosen. */
  async function port(part) {
    const all = await read()
    const had = part == null ? all.app : all.parts[part]
    if (isPort(had)) return { port: had, fresh: false }
    const start = parseInt(hash(`${place}\n${branch ?? ''}\n${part ?? ''}`).slice(0, 8), 16) % MANY
    for (let step = 0; step < MANY; step++) {
      const one = FROM + (start + step * 7) % MANY
      if (all.taken.has(one) || !await isFree(one)) continue
      all.taken.add(one)
      if (part == null) all.app = one; else all.parts[part] = one
      await keep('places', { app: all.app, parts: { ...all.parts } })
      return { port: one, fresh: true }
    }
    throw new Error('No port is free on this computer.')
  }
  return { port }
}
