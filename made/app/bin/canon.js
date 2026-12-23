#!/usr/bin/env node
if (+process.versions.node.split('.')[0] < 22) { console.error('Canon needs Node 22 or later. This is ' + process.version + '. Get a newer one from https://nodejs.org.'); process.exit(1) }
const { main } = await import('../lib/cli.js')
const code = await main(process.argv.slice(2))
process.exitCode = code
// Nothing is left to do. What was printed goes out first.
process.stdout.write('', () => process.stderr.write('', () => process.exit(code)))
