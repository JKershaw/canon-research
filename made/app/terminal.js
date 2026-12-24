// What is printed and what is asked. With --json nothing is printed but the one object at the end.
import readline from 'node:readline'
import { clean } from './show.js'

export const screen = { json: false, live: '' }
/** Somebody is there to answer. */
export const attended = () => !screen.json && Boolean(process.stdin.isTTY && process.stdout.isTTY)

const wipe = () => { if (screen.live) { process.stdout.write('\r\x1b[K'); screen.live = '' } }
export function print(...rows) {
  if (screen.json) return
  wipe()
  for (const row of rows.flat()) if (row !== null && row !== undefined && row !== false) process.stdout.write(clean(row) + '\n')
}
export function complain(...rows) { if (screen.json) return; wipe(); for (const row of rows.flat()) if (row) process.stderr.write(clean(row) + '\n') }
/** One row that is written anew all the time, if somebody is looking. */
export function live(text) {
  if (!attended() || screen.asking) return
  const row = clean(text).replaceAll('\n', ' ').slice(0, Math.max(20, (process.stdout.columns || 80) - 1))
  if (row === screen.live) return
  process.stdout.write('\r\x1b[K' + row)
  screen.live = row
}

/** Takes away what was typed before a question stood there: nobody can have meant it as an answer. False if it was Ctrl+C. */
async function drain() {
  const { stdin } = process
  if (!stdin.isTTY) return true
  let stopped = false, last = Date.now()
  const drop = data => { last = Date.now(); if (data.includes(3)) stopped = true }
  // Rows that aren't finished are only given out this way.
  stdin.setRawMode(true); stdin.on('data', drop); stdin.resume()
  for (const from = Date.now(); Date.now() - last < 60 && Date.now() - from < 1000;) await new Promise(done => setTimeout(done, 15))
  stdin.off('data', drop); stdin.pause(); stdin.setRawMode(false)
  return !stopped
}

/** Asks somebody. Ctrl+C or the end of the input is the same as no answer: null. */
export async function question(text) {
  wipe()
  screen.asking = true
  if (!await drain()) { process.stdout.write('\n'); screen.asking = false; return null }
  return new Promise(done => {
    const reader = readline.createInterface({ input: process.stdin, output: process.stdout })
    let answer = null
    reader.on('SIGINT', () => { process.stdout.write('\n'); reader.close() }).on('close', () => { screen.asking = false; process.stdin.pause(); done(answer) })
    reader.question(clean(text), said => { answer = said.trim(); reader.close() })
  })
}
export const yes = async text => /^(y|yes)$/i.test(await question(`${text} [y/N] `) ?? '')
