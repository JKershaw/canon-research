// A stand-in for an AI. What it does is chosen by STANDIN in the environment.
import fs from 'node:fs';
import { spawn } from 'node:child_process';
const m = fs.readFileSync(0, 'utf8'), how = process.env.STANDIN || '', say = o => console.log(JSON.stringify(o));
const wait = ms => new Promise(r => setTimeout(r, ms));
if (process.env.STANDIN_LOG) fs.appendFileSync(process.env.STANDIN_LOG, JSON.stringify({ cwd: process.cwd(), dollars: process.env.CANON_DOLLARS, minutes: process.env.CANON_MINUTES, model: process.env.CANON_MODEL, at: Date.now(), files: fs.readdirSync('.') }) + '\n');
if (how === 'fail') { say({ is_error: true, result: 'Not logged in · Please run /login', total_cost_usd: 0 }); process.exit(1); }
if (how === 'crash') { console.error('no such model'); process.exit(3); }
if (how === 'empty') { fs.writeFileSync('made/NOTES.md', 'Start: x\n'); say({ result: 'nothing', cost: 0.1 }); process.exit(0); }
if (fs.existsSync('tries')) {
  const lines = m.split('\n').filter(l => /^\d+\. /.test(l)).filter(l => !/^[123]\. \*\*/.test(l));
  for (const l of lines) {
    const n = parseInt(l), a = /wrong/.test(l) && how !== 'good' ? false : /vague/.test(l) ? null : true;
    fs.appendFileSync('tries/answers.jsonl', JSON.stringify({ line: n, answer: a, saw: `I tried it in ${process.cwd()} and saw <b>this</b>` }) + '\n');
    await wait(+process.env.STANDIN_WAIT || 5);
  }
  say({ result: 'checked', total_cost_usd: 0.25 });
} else if (fs.existsSync('made')) {
  if (how === 'hang' || how === 'forget') { spawn('setsid', ['sleep', '4242'], { stdio: 'ignore', detached: true }).unref(); }
  fs.writeFileSync('made/server.mjs', `import http from 'node:http';import fs from 'node:fs';\nhttp.createServer((q,r)=>{fs.appendFileSync(process.env.DATA_DIR+'/log','x');r.end('made ${Date.now()} '+process.env.DATA_DIR)}).listen(process.env.PORT,'127.0.0.1');\n`);
  fs.writeFileSync('made/index.html', `<!doctype html><title>Plants</title><h1>Plants ${Date.now()}</h1>`);
  if (how === 'hang') await wait(1e6);
  await wait(+process.env.STANDIN_WAIT || 5);
  fs.writeFileSync('made/NOTES.md', `Start: ${how === 'page' ? 'index.html' : 'node server.mjs'}\nPacks: node, storage\n\nI decided on **green**. <script>alert(1)</script>\n`);
  say({ result: 'done', total_cost_usd: 0.5 });
  if (how === 'forget') await wait(1e6);
} else say({ result: 'This is about plants. Read plants.md first.', total_cost_usd: 0.05 });
