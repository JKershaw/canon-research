// The kind `command`: any command that reads a message and works in the folder that it is started in.
import { run } from './process.js'

export const kind = 'command'
export const start = ({ command, folder, message, dollars, minutes, model, env, mark }) =>
  run({ command, shell: true, folder, message, minutes, mark, env: { ...env, CANON_DOLLARS: String(dollars), CANON_MINUTES: String(minutes), ...(model ? { CANON_MODEL: model } : {}) } })
export const models = () => []
export const name = w => w.name || w.command
export const explain = why => why
