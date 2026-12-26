#!/usr/bin/env node
// The command `canon`: reads what was typed, does it, and ends with 0, 1, 2 or 3.
import { parse, commandRows, Unclear } from './options.js'
import { all } from './commands.js'
import { Project } from './project.js'
import { stay } from './working.js'
import { screen, attended, complain } from './terminal.js'

const LONE = ['version', 'help', 'guide', 'remove']                       // these need no project
for (const stream of [process.stdout, process.stderr]) stream.on('error', error => { if (error.code === 'EPIPE') process.exit(process.exitCode ?? 0); throw error })

const plainError = ({ code, message, next, stack, name, json, command, ...more }) => ({ code: code ?? 'failed', message, next: next ?? 'Try it again.', ...(typeof command === 'string' && code === 'trust' ? { command } : {}), ...more })
function wrong(error) {
  const unclear = error instanceof Unclear
  if (!error.code || !error.next) error = Object.assign(new Error(`Something went wrong in the app: ${error.message}`), { code: 'failed', next: 'Try it again. If it happens again, tell whoever makes the app.', stack: error.stack })
  if (screen.json) process.stdout.write(JSON.stringify({ error: plainError(error) }) + '\n')
  else complain(unclear && `These are the commands:\n\n${commandRows().join('\n')}\n`, error.message, error.text !== undefined && error.text ? `\nThis is how it is now:\n${error.text}` : null, error.next)
  return unclear ? 2 : 1
}

/** `canon relay` belongs to Work: everything after the word is its own, it needs no project, and its code is the exit code. */
async function relay(words) {
  let run
  try { run = (await import('../work/relay.js')).default } catch (error) {
    if (error.code !== 'ERR_MODULE_NOT_FOUND' || !String(error.message).includes('relay.js')) throw error
    throw Object.assign(new Error('The relay isn\'t there: work/relay.js is missing beside this command.'), { code: 'failed', next: 'Install the app again, or have the part work built.' })
  }
  if (typeof run !== 'function') throw Object.assign(new Error('work/relay.js has no relay in it.'), { code: 'failed', next: 'Install the app again, or have the part work built.' })
  const code = await run(words, process.env)
  return Number.isInteger(code) ? code : 1
}

async function main() {
  let typed, project = null
  const words = process.argv.slice(2)
  if (words[0] === 'relay') { try { return await relay(words.slice(1)) } catch (error) { return wrong(error) } }
  try {
    typed = parse(words)
    const { command, args, options } = typed
    screen.json = Boolean(options.json)
    if (!LONE.includes(command)) project = await new Project({ place: options.in, branch: options.branch, reaches: ['stop', 'wait'].includes(command), still: ['review', 'compare'].includes(command) }).open()
    const result = await all[command](project, { args, options, terminal: attended() })
    const { answer, code, stays } = result && Object.hasOwn(result, 'answer') && Object.hasOwn(result, 'code') ? result : { answer: result, code: 0 }
    if (screen.json) process.stdout.write(JSON.stringify(answer ?? null) + '\n')
    if (stays) await stay(project)
    return code
  } catch (error) {
    if (error.json) screen.json = true
    return wrong(error)
  } finally { await project?.end().catch(() => {}) }
}

main().then(code => { process.exitCode = code; process.stdout.write('', () => process.stderr.write('', () => process.exit(code))) })
