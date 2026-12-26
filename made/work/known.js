// What is known about a project and may be shown to somebody else: what a git repository gets, without the paths on this computer.
import { tmpdir } from 'node:os'
import { execFile } from 'node:child_process'
import { homeOf, filesIn, fs, os, path } from './util.js'

const PICTURE = /\.(png|jpe?g|webp|gif|svg)$/i
/** The files in `.canon/` that its `.gitignore` lets through, and that are of a kind that the app writes. What checkers saw stays on this computer. */
const PUBLIC = [/^(answers|decided|decide|rounds)\.json$/, /^light\/light\.json$/, /^light\/[^/]+$/, /^builds\/\d+\/(job\.json|notes\.md)$/]

/** Which of these files a repository wouldn't get, because somebody has written so. Without git, or outside of a repository, nothing says so. */
const ignored = (place, names) => new Promise(done => {
  const child = execFile('git', ['-c', 'core.fsmonitor=false', 'check-ignore', '--no-index', '--stdin', '-z'], { cwd: place, maxBuffer: 64e6 }, (error, out) => done(new Set((out ?? '').split('\0').filter(Boolean))))
  child.stdin.on('error', () => {})
  child.stdin.end(names.map(name => name + '\0').join(''))
})

/** The files of `.canon/` in this folder that somebody else may see, as names in it. */
export async function known(place) {
  const names = []
  for (const name of await filesIn(path.join(place, '.canon'))) {
    if (!PUBLIC.some(one => one.test(name)) || (/^light\//.test(name) && name !== 'light/light.json' && !PICTURE.test(name))) continue
    if ((await fs.lstat(path.join(place, '.canon', name))).isFile()) names.push(name)
  }
  const not = await ignored(place, names.map(name => '.canon/' + name))
  return names.filter(name => !not.has('.canon/' + name))
}

/** Takes the paths on this computer out of a text, or out of all texts in a value. Whatever `keep` holds, such as a line of a page, stays word for word, and whatever `hide` holds, such as the ID of a Harbour dispatch, is taken out as well. */
export function cleaner({ place, home, keep = new Set(), hide = [] }) {
  const plain = one => one.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), real = one => fs.realpath(one).catch(() => one)
  return (async () => {
    const each = async list => [...new Set((await Promise.all(list.filter(Boolean).map(async one => [one, await real(one)]))).flat())].filter(one => one.length > 1).sort((a, b) => b.length - a.length)
    const rules = [
      ...(await each([tmpdir(), '/tmp'])).map(one => [new RegExp(`${plain(one)}/[^/\\s\`"')]+`, 'g'), '…']),
      ...(await each([place])).map(one => [new RegExp(`${plain(one)}(?![\\w-])`, 'g'), '…']),
      ...(await each([homeOf(home), os.homedir()])).map((one, at, all) => [new RegExp(`${plain(one)}(?![\\w-])`, 'g'), one.startsWith(all.at(-1)) ? '~' + one.slice(all.at(-1).length) : '…']),
    ]
    // The project may lie in a folder for temporary files itself, so it comes first.
    rules.sort((a, b) => b[0].source.length - a[0].source.length)
    // How somebody starts their workers is their own business, also where it stands in a fault.
    const words = [], from = async file => { try { return Object.values(JSON.parse(await fs.readFile(file, 'utf8')).workers ?? {}).map(one => one?.command).filter(one => typeof one === 'string' && one.trim()) } catch { return [] } }
    words.push(...hide)
    for (const command of [...(place ? await from(path.join(place, 'canon', 'canon.json')) : []), ...await from(path.join(homeOf(home), 'settings.json'))]) {
      const program = command.trim().split(/\s+/)[0]
      words.push(command.trim(), ...(/[\\/]/.test(program) ? [place && path.resolve(place, program), program, path.basename(program)] : []))
    }
    const own = [...new Set(words.filter(one => one && one.length > 3))].sort((a, b) => b.length - a.length).map(one => [new RegExp(`(?<![\\w-])${plain(one)}(?![\\w-])`, 'g'), '…'])
    rules.unshift(...own)
    const text = one => keep.has(one) ? one : rules.reduce((now, [from, to]) => now.replace(from, to), one)
    const deep = value => typeof value === 'string' ? text(value) : Array.isArray(value) ? value.map(deep) : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).map(([key, one]) => [key, deep(one)])) : value
    return deep
  })()
}
