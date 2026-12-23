// The computer's own window for choosing a folder.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { inBrowser } from './git.js'

const ASKS = 'Choose the folder of a project'
const find = names => { for (const d of (process.env.PATH || '').split(path.delimiter).filter(Boolean)) for (const n of names) { const p = path.join(d, n); try { fs.accessSync(p, fs.constants.X_OK); if (fs.statSync(p).isFile()) return p } catch { /* not here */ } } return null }
const WINDOWS = [
  [['osascript'], at => ['-e', 'on run argv', '-e', 'activate', '-e', 'POSIX path of (choose folder with prompt (item 1 of argv) default location (POSIX file (item 2 of argv)))', '-e', 'end run', ASKS, at]],
  [['zenity'], at => ['--file-selection', '--directory', '--title=' + ASKS, '--filename=' + at.replace(/\/*$/, '/')]],
  [['kdialog'], at => ['--title', ASKS, '--getexistingdirectory', at]],
  ...(process.platform === 'win32' ? [[['powershell.exe'], () => ['-NoProfile', '-STA', '-Command', `Add-Type -AssemblyName System.Windows.Forms; [Console]::OutputEncoding = [Text.Encoding]::UTF8; $d = New-Object System.Windows.Forms.FolderBrowserDialog; $d.Description = '${ASKS}'; $d.SelectedPath = $env:CANON_START; $f = New-Object System.Windows.Forms.Form; $f.TopMost = $true; if ($d.ShowDialog($f) -eq 'OK') { $d.SelectedPath }`]]] : []),
]
// Somebody who closes the window has chosen nothing. A program that says something else couldn't show one.
const closed = (code, said) => code === 0 || (code === 1 && !/display|init server|could not connect|platform plugin/i.test(said) && (!said.trim() || !/execution error|osascript/i.test(said))) || /-128\b/.test(said)

let open = null
// Gives { folder }, { closed: true }, or { none: true } if this computer has no such window. Two who ask share one.
export function choose(at) { return (open ||= ask(at && fs.existsSync(at) ? at : os.homedir()).finally(() => { open = null; child = null })) }
export function end() { child?.kill() }
let child = null
async function ask(at) {
  if (inBrowser) return { none: true }
  for (const [names, args] of WINDOWS) {
    const program = find(names); if (!program) continue
    const got = await new Promise(ok => {
      let out = '', err = ''; child = spawn(program, args(at), { stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, CANON_START: at }, windowsHide: true })
      child.stdout.setEncoding('utf8'); child.stderr.setEncoding('utf8'); child.stdout.on('data', d => { out += d }); child.stderr.on('data', d => { err = (err + d).slice(-4000) })
      child.on('error', () => ok(null)); child.on('close', (code, signal) => ok(signal ? { closed: true } : code === 0 && out.trim() ? { folder: out.replace(/\r?\n$/, '') } : closed(code, err) ? { closed: true } : null))
    })
    if (got) return got
  }
  return { none: true }
}
