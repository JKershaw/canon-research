// The computer's own window for choosing a folder, where it has one.
import { spawn } from 'node:child_process'
import { Refusal, inWebContainer, isFolder, path } from './util.js'

const TITLE = 'Choose the folder of a project'
/** The programs that can show such a window here, the first one that is there counts. */
function programs(from) {
  if (inWebContainer()) return []
  const start = path.join(from, path.sep)
  if (process.platform === 'darwin') return process.env.SSH_CONNECTION ? [] : [['osascript', ['-e', 'on run argv', '-e', 'activate', '-e', `POSIX path of (choose folder with prompt "${TITLE}" default location POSIX file (item 1 of argv))`, '-e', 'end run', from]]]
  if (process.platform === 'win32') return [['powershell.exe', ['-NoProfile', '-STA', '-Command', `[Console]::OutputEncoding=[Text.Encoding]::UTF8; Add-Type -AssemblyName System.Windows.Forms; $d = New-Object System.Windows.Forms.FolderBrowserDialog; $d.Description = '${TITLE}'; $d.SelectedPath = $env:CANON_FROM; if ($d.ShowDialog() -eq 'OK') { $d.SelectedPath } else { exit 1 }`]]]
  return [['zenity', ['--file-selection', '--directory', `--title=${TITLE}`, `--filename=${start}`]], ['kdialog', ['--title', TITLE, '--getexistingdirectory', from]]]
}

const ask = ([file, args], from, going) => new Promise(done => {
  let out = '', err = ''
  const child = spawn(file, args, { stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, CANON_FROM: from } })
  going.child = child
  child.stdout.setEncoding('utf8').on('data', more => { out += more })
  child.stderr.setEncoding('utf8').on('data', more => { err += more })
  child.on('error', () => done({ none: true })).on('close', code => {
    const place = out.replace(/\r?\n$/, '')
    if (code === 0 && place) return done({ place: path.resolve(place) })
    // Somebody who changes their mind ends it with 1 as well, but then it has no complaint about the screen.
    done(code !== 1 || /display|init server|DISPLAY|cannot connect|could not connect|xcb|not allowed|-1743|-10810/i.test(err) && !/-128/.test(err) ? { none: true } : { place: null })
  })
})

/** Gives { place }, or `null` if somebody has changed their mind. Refuses if there is no such window here. */
export function chooser() {
  let now = null
  async function show(from) {
    for (const program of programs(from)) {
      const got = await ask(program, from, now)
      if (got.none) continue
      if (got.place && !isFolder(got.place)) throw new Refusal('not_found', `There is no folder ${got.place}.`, 'Choose another one.')
      return got.place ? got : null
    }
    throw new Refusal('not_found', 'There is no window for choosing a folder here.', 'Look through the folders in the window of Canon, or type where it is.')
  }
  return {
    // It is open once, also when somebody presses twice.
    choose: from => {
      if (!now) { now = {}; now.done = show(from).finally(() => { now = null }) }
      return now.done
    },
    end: () => now?.child?.kill(),
  }
}
