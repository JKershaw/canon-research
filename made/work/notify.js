// A message from the computer, where it has a way to show one.
import { execFile } from 'node:child_process'

export const message = text => new Promise(done => {
  const short = text.length > 240 ? text.slice(0, 237) + '…' : text
  const [file, args] = process.platform === 'darwin'
    ? ['osascript', ['-e', 'on run argv', '-e', 'display notification (item 1 of argv) with title "Canon"', '-e', 'end run', short]]
    : ['notify-send', ['--app-name=Canon', 'Canon', short]]
  // If there is neither, it is the first thing to be seen the next time.
  execFile(file, args, { timeout: 5000 }, error => done(!error))
})
