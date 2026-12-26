// The app for one project: `node work/app.js PLACE [BRANCH]`. It runs until nobody needs it any more.
import { fileURLToPath } from 'node:url'
import { service, claim, announce, release, newWord, current } from './work.js'
import { placeOf, homeOf, path, existsSync, inWebContainer } from './util.js'

const [given, branch] = process.argv.slice(2)
if (!given) { console.error('Name the folder or the address of the project: node work/app.js PLACE [BRANCH]'); process.exit(2) }

const beside = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const TEN_MINUTES = 10 * 60000

let claimed = null, keeper = null, running = null, ending = false
const place = placeOf(given), home = homeOf()

async function end(code = 0, forgetWord = false) {
  if (ending) return
  ending = true
  try {
    await running?.end()
    await keeper?.end()
    if (forgetWord) await newWord({ place, home, branch })
  } catch (error) { console.error(error); code ||= 1 } finally {
    if (claimed) await release(claimed).catch(() => {})
    process.exit(code)
  }
}

try {
  await current({ place, home, branch })
  claimed = await claim({ place, home, branch })
  if (!claimed) { console.log('The app is running for this project already.'); process.exit(0) }
  for (const name of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(name, () => {
    // `canon stop --all` stops the work and then ends the app. After that the old word opens nothing any more.
    const all = name === 'SIGTERM' && running?.stoppedAll && Date.now() - running.stoppedAll < 15000
    end(0, all)
  })
  const shelf = [path.join(beside, 'canon'), path.join(beside, '..', 'canon')].find(existsSync)
  const window = ['window', 'picture', 'workbench'].map(name => path.join(beside, name)).filter((folder, at) => at === 0 || existsSync(folder))
  // A copy to show that came with the package. It is served at /example/, and is no window of this project.
  const example = [path.join(beside, 'example')].find(folder => existsSync(path.join(folder, 'index.html'))) ?? null
  const { keeper: make } = await import(new URL('../keeper/keeper.js', import.meta.url))
  keeper = await make({ place, branch, home, shelf })
  const port = Number(process.env.PORT)
  running = await service({ keeper, place, home, shelf, window, example, branch, ...(inWebContainer() && port ? { port } : {}) })
  if (!ending) {
    await announce(claimed, running)
    if (running.says) console.log(running.says)
    console.log(running.address)
  }
} catch (error) {
  console.error(error.code && error.next ? `${error.message} ${error.next}` : error.stack ?? error)
  await end(1)
}

const began = Date.now()
setInterval(() => {
  const last = running?.needed()
  if (last != null && Date.now() - Math.max(last, began) >= TEN_MINUTES) end()
}, 1000)
