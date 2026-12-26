// Every command with what it takes, in one table. The help, the guide and the reading of what was
// typed all come from here, so they can't say different things.

const YES = { yes: 'agrees to the cost beforehand' }
const TRUST = { trust: 'agrees to run a command from this folder' }
const REPLACE = { replace: 'agrees to replacing files that the app didn\'t put there' }
const WORK = {
  max: ['DOLLARS', 'the most that all of it may cost'], minutes: ['NUMBER', 'the longest for each part'],
  model: ['NAME', 'which model'], worker: ['COMMAND', 'another worker, or `claude`'],
  'no-wait': 'starts it, prints its number and ends', ...YES, ...TRUST, ...REPLACE,
}

const WAY = { new: 'makes these parts from nothing, where only a few lines have changed', change: 'has what is there changed, where it would be made from nothing' }

/** `args` is the least and the most that may stand after the name. `rest` joins what is more into the last one. */
export const COMMANDS = {
  canon: { usage: 'canon', about: 'Opens the window for this folder in the browser', args: [0, 0] },
  version: { usage: 'canon --version', about: 'The number of this version', args: [0, 0] },
  help: { usage: 'canon help', about: 'These commands', args: [0, 1] },
  new: { usage: 'canon new "SENTENCE"', about: 'Makes a description out of one sentence', args: [0, 1], rest: true, options: { pages: 'takes the pages that lie loose in this folder instead, and copies them into canon/' } },
  round: { usage: 'canon round [PART...]', about: 'Has it read, built, tried and built again until it is right or the money is used', args: [0, Infinity], options: { ...WORK, everything: 'builds what needs no building as well', builders: ['NUMBER', 'has each part made by so many, and takes the best'], ...WAY }, works: true },
  read: { usage: 'canon read', about: 'Has an AI only read the pages, and list what contradicts itself, has to be guessed or can\'t work', args: [0, 0], options: WORK, works: true },
  decide: { usage: 'canon decide [NUMBER ANSWER]', about: 'What is yours to decide, or your answer: a letter, later, drop, or words of your own', args: [0, 2], rest: true, options: { old: 'also those that are settled', all: 'also what else was decided for you', ...WORK, again: 'has the list made once more from what the last check found' } },
  say: { usage: 'canon say "TEXT"', about: 'Takes what you have noticed, in your own words', args: [1, 1], rest: true, options: { ...WORK, picture: ['FILE', 'adds a picture'] }, works: true },
  status: { usage: 'canon status', about: 'The next step, the parts, what isn\'t true, what is being done now, and the cost', args: [0, 0] },
  review: { usage: 'canon review', about: 'What works, what fails, what nobody tried and what waits, from one snapshot', args: [0, 0], options: { page: ['FILE', 'writes the snapshot as one page to look at'] }, more: 'With --json it prints the snapshot, for an AI. It changes nothing and starts nothing.' },
  compare: { usage: 'canon compare [FROM] [TO]', about: 'Two versions side by side: agreed, proposed, a revision or a saved snapshot, without replacing either', args: [0, 2], options: { page: ['FILE', 'writes the comparison as one page to look at'] }, more: 'FROM and TO are agreed, proposed, a git revision, or a FILE that `canon review --json` wrote. Without them it compares agreed with proposed. With --json it prints the comparison, for an AI. It changes nothing and starts nothing.' },
  build: { usage: 'canon build [PART...]', about: 'Builds these parts, or those that need it. One of which only a few lines have changed is changed', args: [0, Infinity], options: { ...WORK, ...WAY, inputs: 'prints what goes out to each builder, file by file, and starts nothing' }, works: true },
  check: { usage: 'canon check [PART...]', about: 'Has the lines tried that have no answer yet', args: [0, Infinity], options: { ...WORK, again: 'all lines, by somebody new', missed: 'has somebody look for what the last one missed', lines: ['12,15', 'only these, by somebody new'], inputs: 'prints what goes out to each checker, file by file, and starts nothing' }, works: true },
  light: { usage: 'canon light [PAGE...]', about: 'Asks others what they would make of these pages, and shows what is loose and what doesn\'t match', args: [0, Infinity], options: { ...WORK, show: 'only prints what is known' }, works: true },
  notes: { usage: 'canon notes [PART]', about: 'What the builder wrote down', args: [0, 1] },
  open: { usage: 'canon open [PART]', about: 'Starts what was made, and prints its address if it has one', args: [0, 2], options: TRUST, more: 'With the NUMBER of an earlier build after the part, that one is started beside it.' },
  close: { usage: 'canon close [PART]', about: 'Ends it again', args: [0, 2] },
  use: { usage: 'canon use PART [NUMBER]', about: 'Puts an earlier build in its place: the one before, or the one with this number', args: [0, 2], options: { pages: 'puts back the pages that it was made from as well', round: ['NUMBER', 'all builds of that round together, without a PART'], before: 'with --round, what was in use before it', day: ['DAY', 'what was in use at the end of that day, without a PART'], ...REPLACE } },
  back: { usage: 'canon back PAGE [WHEN]', about: 'The versions of a page that were saved, or puts back the one of a day, or of a day and time', args: [1, 2], rest: true },
  find: { usage: 'canon find WORDS', about: 'The lines that have these words', args: [1, 1], rest: true },
  pages: { usage: 'canon pages', about: 'The tree of all pages, each with how it stands', args: [0, 0] },
  accept: { usage: 'canon accept PART LINE "WHY"', about: 'Accepts a line as it is, although it isn\'t true', args: [3, 3], rest: true },
  answer: { usage: 'canon answer PART LINE yes|no|mend ["WHAT WAS SEEN"]', about: 'Your own answer to a line: it is so, it isn\'t, or it isn\'t and the software is wrong', args: [3, 4], rest: true },
  pack: { usage: 'canon pack [NAME]', about: 'Shows a pack, or lists all of them', args: [0, 1], options: { keep: ['PART', 'puts it on that part\'s page, and a copy into canon/packs/'], without: ['PART', 'says on that page that it isn\'t wanted'], from: ['ADDRESS', 'gets it from another project'], update: 'takes over what has changed where it came from' } },
  wait: { usage: 'canon wait [NUMBER]', about: 'Waits for the work that is going on, or for that job, and says how it ended', args: [0, 1], options: { minutes: ['NUMBER', 'no longer than that, and then ends with 3'] } },
  stop: { usage: 'canon stop [NUMBER]', about: 'Stops the work that is going on, or only that job', args: [0, 1], options: { all: 'ends the app for this project as well', everywhere: 'ends it for every project' } },
  link: { usage: 'canon link [NUMBER]', about: 'Which Harbour dispatch each job is linked to, or that job', args: [0, 1], options: { refuse: 'refuses that job\'s link, while nothing that came back has been taken in' } },
  relay: { usage: 'canon relay', about: 'Your relay to Harbour: one pass over the spool, then it ends. It needs no project', args: [0, Infinity], options: { pending: 'lists what is waiting', report: 'how each job went' }, own: true, more: 'Everything after `relay` is its own, and `canon relay --help` shows all of it. It is the same in every folder.' },
  copy: { usage: 'canon copy [NAME]', about: 'Makes a copy of your own of a project that is only for looking, in a new folder in your home folder', args: [0, 1] },
  remove: { usage: 'canon remove', about: 'Takes the app off this computer. Descriptions and what was built stay', args: [0, 0], options: { yes: 'agrees to deleting what the app has kept for itself, and never to a .canon/' } },
  budget: { usage: 'canon budget [DOLLARS]', about: 'What may still be spent here. What doesn\'t fit any more is refused. `none` ends it', args: [0, 1], options: YES },
  adopt: { usage: 'canon adopt [PART...]', about: 'Says that what is there already was built from the pages as they are now', args: [0, Infinity] },
  projects: { usage: 'canon projects', about: 'The list of projects, and how each stands', args: [0, 0], options: { forget: ['NAME', 'takes one off the list, and deletes nothing'] } },
  changes: { usage: 'canon changes [PART]', about: 'What has changed in the description, the newest first', args: [0, 1], options: { since: ['DAY', 'back to this day, such as 2026-12-24'], seen: 'takes the marks of what is new away' } },
  explain: { usage: 'canon explain', about: 'Has an AI explain what this is and what has been going on', args: [0, 0], options: WORK, works: true },
  share: { usage: 'canon share FOLDER', about: 'Writes a copy to show, as plain files for a web server', args: [1, 1], options: { ...REPLACE, compare: ['FROM', 'what its comparison starts from: agreed, proposed, a revision or a saved snapshot'] } },
  settings: { usage: 'canon settings [NAME VALUE]', about: 'What you have chosen: who builds and checks, and messages from the computer', args: [0, 2], rest: true },
  guide: { usage: 'canon guide [PAGE]', about: 'How to work with Canon, for an AI that has never heard of it, or one page of Canon', args: [0, 1] },
}

export const EVERYWHERE = {
  in: ['FOLDER', 'another folder than this one, or the address of a repository to look at'], branch: ['NAME', 'another branch of that repository'],
  first: ['PAGE', 'says which page is about the whole, and writes it down'], json: 'prints one JSON object and nothing else', help: 'these commands',
}
/** An agreement that isn't needed does no harm, so it may stand anywhere. */
const AGREE = { ...YES, ...TRUST, ...REPLACE }

/** What was typed couldn't be understood. The exit code is 2. */
export class Unclear extends Error {
  constructor(message, command) { super(message); this.command = command; this.code = 'bad_input'; this.next = command && command !== 'canon' ? `It is typed like this: ${COMMANDS[command].usage}` : 'Choose one of the commands. `canon help` shows what goes with them.' }
}

const near = (word, all) => {
  const far = (a, b) => { let row = [...Array(b.length + 1).keys()]; for (let i = 1; i <= a.length; i++) { const next = [i]; for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); row = next } return row[b.length] }
  const best = all.map(one => [far(word, one), one]).sort((a, b) => a[0] - b[0])[0]
  return best && best[0] <= Math.max(1, Math.floor(word.length / 3)) ? best[1] : null
}

const NUMBERS = { max: true, minutes: true, builders: 'whole', round: 'whole' }
export function number(text, what, command, { whole, zero } = {}) {
  const value = /^\$?\d+(\.\d+)?$|^\$?\.\d+$/.test(text) ? Number(text.replace('$', '')) : NaN
  if (Number.isNaN(value) || (whole && !Number.isInteger(value)) || (!zero && value <= 0)) throw new Unclear(`${what} has to be a ${whole ? 'whole ' : ''}number${zero ? '' : ' above 0'}, and "${text}" isn't one.`, command)
  return value
}
export function day(text, command) {
  const [, y, m, d] = /^(\d{4})-(\d\d)-(\d\d)$/.exec(text) ?? []
  const date = new Date(+y, m - 1, +d)
  if (!y || date.getMonth() !== m - 1 || date.getDate() !== +d) throw new Unclear(`"${text}" isn't a day. Write it like 2026-12-24.`, command)
  return text
}

/** Reads what was typed: { command, args, options }. */
export function parse(words) {
  const args = [], given = []
  let only = false
  const takes = name => { for (const table of [EVERYWHERE, AGREE, ...Object.values(COMMANDS).map(one => one.options ?? {})]) if (Object.hasOwn(table, name)) return Array.isArray(table[name]); return null }
  for (let at = 0; at < words.length; at++) {
    const word = words[at]
    if (only || !(/^--?[a-z][\w-]*(=|$)/i.test(word) || word === '--')) { args.push(word); continue }
    if (word === '--') { only = true; continue }
    let [, name, value] = /^--?([\w-]+)(?:=([\s\S]*))?$/.exec(word)
    if (word === '-h') name = 'help'
    const wants = takes(name)
    if (wants === true && value === undefined) {
      value = words[++at]
      if (value === undefined || /^--[a-z]/.test(value)) { given.push([name, undefined]); at--; continue }
    }
    given.push([name, value])
  }
  const options = Object.create(null)
  // Even a mistake is answered in JSON, if that was asked for.
  if (given.some(([name]) => name === 'json')) options.json = true
  const fail = error => { error.json = options.json; throw error }
  try {
    const command = args.length ? args.shift() : 'canon'
    if (given.some(([name]) => name === 'help')) return { command: 'help', args: [], options }
    if (given.some(([name]) => name === 'version') || words[0] === '-v') return { command: 'version', args: [], options }
    if (!Object.hasOwn(COMMANDS, command) || (command === 'canon' && words.includes('canon'))) {
      const meant = near(command, Object.keys(COMMANDS).slice(1))
      throw new Unclear(`There is no command "${command}".${meant ? ` Did you mean \`canon ${meant}\`?` : ''}`)
    }
    const spec = COMMANDS[command]
    for (const [name, value] of given) {
      const known = Object.hasOwn(EVERYWHERE, name) ? EVERYWHERE[name] : Object.hasOwn(spec.options ?? {}, name) ? spec.options[name] : Object.hasOwn(AGREE, name) ? AGREE[name] : null
      if (!known) {
        const meant = near(name, [...Object.keys(spec.options ?? {}), ...Object.keys(EVERYWHERE)])
        throw new Unclear(`\`${spec.usage.split(' ').slice(0, 2).join(' ')}\` knows no --${name}.${meant ? ` Did you mean --${meant}?` : ''}`, command)
      }
      if (Array.isArray(known) && !value) throw new Unclear(`--${name} needs something after it: --${name} ${known[0]}.`, command)
      if (!Array.isArray(known) && value !== undefined) throw new Unclear(`--${name} takes nothing after it.`, command)
      options[name] = !Array.isArray(known) ? true : NUMBERS[name] ? number(value, `--${name}`, command, { whole: NUMBERS[name] === 'whole' }) : value
    }
    const [least, most] = spec.args
    if (args.length < least) throw new Unclear(`Something is missing after \`canon ${command}\`.`, command)
    if (args.length > most) {
      if (!spec.rest) throw new Unclear(`There is too much after \`canon ${command}\`: ${args.slice(most).join(' ')}`, command)
      args.push(args.splice(most - 1).join(' '))
    }
    return { command, args, options }
  } catch (error) { fail(error) }
}

const row = (a, b, wide) => a.length > wide ? `  ${a}\n  ${' '.repeat(wide)}  ${b}` : `  ${a.padEnd(wide)}  ${b}`
export const commandRows = () => Object.values(COMMANDS).map(one => row(one.usage, one.about, 30))

export function helpText(command) {
  const spec = COMMANDS[command]
  const option = ([name, what]) => row(`--${name}${Array.isArray(what) ? ' ' + what[0] : ''}`, Array.isArray(what) ? what[1] : what, 20)
  if (spec && command !== 'canon') return [spec.usage, `  ${spec.about}.`, ...(spec.more ? [`  ${spec.more}`] : []), '', ...Object.entries(spec.options ?? {}).map(option), ...(spec.own ? [] : Object.entries(EVERYWHERE).slice(0, 4).map(option))].join('\n')
  const own = Object.entries(COMMANDS).filter(([, one]) => one.options).map(([name, one]) => {
    const list = Object.entries(one.options).filter(([key]) => !(one.works && key in WORK) && !(!one.works && key in AGREE))
    return list.length ? `  ${name.padEnd(9)} ${list.map(([key, what]) => `--${key}${Array.isArray(what) ? ' ' + what[0] : ''}`).join('  ')}` : null
  }).filter(Boolean)
  return ['Canon: you describe software in plain words, an AI builds it, and every line shows whether it is true.', '', ...commandRows(),
    '', 'For whatever has an AI do work, which is round, read, build, check, say, light and explain:', ...Object.entries(WORK).map(option),
    '', 'For some of them (`canon help COMMAND` says what they do):', ...own,
    '', 'Everywhere:', ...Object.entries(EVERYWHERE).map(option)].join('\n')
}
