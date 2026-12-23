#!/usr/bin/env node
const [major] = process.versions.node.split('.').map(Number);
if (major < 22) {
  console.error(`Canon needs Node 22 or later. This is Node ${process.versions.node}. Get a newer one from https://nodejs.org.`);
  process.exit(1);
}
const { main } = await import('../src/cli.js');
await main(process.argv.slice(2));
