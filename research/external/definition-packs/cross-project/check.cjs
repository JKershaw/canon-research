// Evaluator for Canon V1 trial 5: one rendered editorial stylesheet, two delivery interfaces.
// Usage: NODE_PATH=<dir with playwright-core>/node_modules node check.cjs > result.json
// Needs Python 3 (render_theme.py), playwright-core and a cached Playwright Chromium.
'use strict';
const { chromium } = require('playwright-core');
const { execFileSync, spawn } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');

const HERE = __dirname;
const PACKS = path.join(HERE, '..');
const GUIDE = path.join(PACKS, 'sites/field-guide/index.html');
const SERVICE = path.join(PACKS, '../stock-service/v4/service.cjs');
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const rgb = (hex) => `rgb(${[1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(', ')})`;
const checks = [];
const check = (name, pass, detail) => { checks.push({ name, pass: !!pass, ...(detail === undefined ? {} : { detail }) }); };

function staticServer(dir) {
  const server = http.createServer((req, res) => {
    const p = req.url.split('?')[0] === '/' ? '/index.html' : req.url.split('?')[0];
    const types = { '.html': 'text/html; charset=utf-8', '.css': 'text/css' };
    fs.readFile(path.join(dir, path.normalize(p).replace(/^([/\\])+/, '')), (err, data) => {
      if (err) { res.writeHead(404); return res.end(); }
      res.writeHead(200, { 'content-type': types[path.extname(p)] || 'application/octet-stream' });
      res.end(data);
    });
  });
  return new Promise((r) => server.listen(0, '127.0.0.1', () => r(server)));
}

function startStock(dir) {
  const child = spawn(process.execPath, [path.join(dir, 'service.cjs')], {
    env: { PATH: process.env.PATH, PORT: '0', STOCK_FILE: path.join(dir, 'state.log') }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('stock service did not start')), 5000);
    child.stdout.on('data', (d) => {
      const m = /LISTENING (\d+)/.exec(String(d));
      if (m) { clearTimeout(t); resolve({ child, port: Number(m[1]) }); }
    });
  });
}

async function tabTo(page, selector, max = 25) {
  for (let i = 0; i < max; i++) {
    await page.keyboard.press('Tab');
    if (await page.evaluate((s) => document.activeElement && document.activeElement.matches(s), selector)) return true;
  }
  return false;
}

async function themeChecks(page, label, palette, cssBytes, base) {
  const served = await page.evaluate(async () => { const r = await fetch('./theme.css', { cache: 'no-store' }); return { type: r.headers.get('content-type'), text: await r.text() }; });
  check(`${label}: served theme.css bytes equal rendered`, sha(Buffer.from(served.text, 'utf8')) === sha(cssBytes), { type: served.type });
  const action = await page.$eval('[data-primary-action]', (e) => { const s = getComputedStyle(e); return { bg: s.backgroundColor, fg: s.color }; });
  check(`${label}: action background = accent`, action.bg === rgb(palette.accent), action.bg);
  check(`${label}: action text = accentText`, action.fg === rgb(palette.accentText), action.fg);
  const reached = await tabTo(page, '[data-primary-action]');
  check(`${label}: primary action reachable by Tab`, reached);
  const focus = await page.evaluate(() => { const e = document.activeElement; const s = getComputedStyle(e); return { visible: e.matches(':focus-visible'), color: s.outlineColor, style: s.outlineStyle, width: s.outlineWidth, offset: s.outlineOffset }; });
  check(`${label}: keyboard focus outline = 3px solid focus, offset 3px`,
    focus.visible && focus.color === rgb(palette.focus) && focus.style === 'solid' && focus.width === '3px' && focus.offset === '3px', focus);
}

async function main() {
  const before = { guide: sha(fs.readFileSync(GUIDE)), service: sha(fs.readFileSync(SERVICE)) };
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'canon-t5-'));
  const browser = await chromium.launch();
  const css = {};
  const external = [];
  try {
    for (const v of ['v1', 'v2']) {
      const palettePath = path.join(PACKS, `packs/editorial-palette-${v}.json`);
      const palette = JSON.parse(fs.readFileSync(palettePath, 'utf8'));
      const bytes = execFileSync('python3', ['-I', path.join(PACKS, 'render_theme.py'), palettePath]);
      const again = execFileSync('python3', ['-I', path.join(PACKS, 'render_theme.py'), palettePath]);
      check(`${v}: renderer deterministic`, bytes.equals(again));
      css[v] = sha(bytes);

      const site = path.join(tmp, `guide-${v}`); fs.mkdirSync(site);
      fs.copyFileSync(GUIDE, path.join(site, 'index.html')); fs.writeFileSync(path.join(site, 'theme.css'), bytes);
      const app = path.join(tmp, `stock-${v}`); fs.mkdirSync(app);
      fs.copyFileSync(SERVICE, path.join(app, 'service.cjs')); fs.writeFileSync(path.join(app, 'theme.css'), bytes);
      check(`${v}: identical stylesheet bytes in both apps`, sha(fs.readFileSync(path.join(site, 'theme.css'))) === sha(fs.readFileSync(path.join(app, 'theme.css'))));

      // reducedMotion: the guide's own rule switches smooth scrolling to auto; headless Chromium did not progress smooth scroll in run 2.
      const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
      await ctx.route('**/*', (route) => {
        const u = new URL(route.request().url());
        if (u.hostname === '127.0.0.1') return route.continue();
        external.push(u.href); return route.abort();
      });

      // Field guide: static file server.
      const srv = await staticServer(site);
      const gp = await ctx.newPage();
      await gp.goto(`http://127.0.0.1:${srv.address().port}/`);
      await themeChecks(gp, `${v} field-guide`, palette, bytes);
      await gp.keyboard.press('Enter');
      // The guide uses smooth scrolling; wait for the Steps heading to settle near the top (run 1 measured too early).
      await gp.waitForFunction(() => { const h = document.getElementById('steps-heading'); const t = h && h.getBoundingClientRect().top; return location.hash === '#steps' && t >= 0 && t < innerHeight / 2; }, null, { timeout: 3000 }).catch(() => {});
      const jump = await gp.evaluate(() => { const h = document.getElementById('steps-heading'); const r = h ? h.getBoundingClientRect() : null; return { hash: location.hash, headingTop: r && Math.round(r.top), scrollY: Math.round(scrollY), inView: !!r && r.top >= 0 && r.top < innerHeight / 2 && scrollY > 0 }; });
      check(`${v} field-guide: keyboard action jumps to #steps`, jump.hash === '#steps' && jump.inView, jump);
      check(`${v} field-guide: Steps lists three actions`, (await gp.$$eval('#steps ol li', (l) => l.length)) === 3);
      await gp.close(); srv.close();

      // Stock Tally v4: its own HTTP service serves theme.css from its directory.
      const { child, port } = await startStock(app);
      try {
        const base = `http://127.0.0.1:${port}`;
        const sp = await ctx.newPage();
        await sp.goto(`${base}/`);
        await sp.waitForFunction(() => !/Loading/.test(document.getElementById('status').textContent), null, { timeout: 3000 });
        await sp.fill('#code', 'ab12'); await sp.fill('#adjustment', '7');
        await sp.focus('#code');
        await themeChecks(sp, `${v} stock-tally`, palette, bytes);
        const respP = sp.waitForResponse((r) => r.url().endsWith('/adjustments'));
        await sp.keyboard.press('Enter');
        const resp = await respP;
        await sp.waitForFunction(() => /Recorded/.test(document.getElementById('status').textContent), null, { timeout: 3000 }).catch(() => {});
        const statusText = await sp.textContent('#status');
        const post = await fetch(`${base}/adjustments`, { method: 'POST', body: JSON.stringify(['AB12', '-2']) });
        const totals = await (await fetch(`${base}/totals`)).json();
        await sp.reload();
        await sp.waitForSelector('#totals td');
        const cells = await sp.$$eval('#totals td', (tds) => tds.map((t) => t.textContent));
        check(`${v} stock-tally: keyboard submit recorded`, resp.status() === 204 && /Recorded/.test(statusText), { status: resp.status(), statusText });
        check(`${v} stock-tally: write then total`, post.status === 204 && JSON.stringify(totals) === JSON.stringify([['AB12', 5]]), { post: post.status, totals });
        check(`${v} stock-tally: page shows total`, JSON.stringify(cells) === JSON.stringify(['AB12', '5']), cells);
        await sp.close();
      } finally { child.kill(); }
      await ctx.close();
    }
  } finally {
    await browser.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  check('palettes render different stylesheets', css.v1 !== css.v2);
  check('no request left 127.0.0.1', external.length === 0, external);
  check('subject source unchanged', sha(fs.readFileSync(GUIDE)) === before.guide && sha(fs.readFileSync(SERVICE)) === before.service, before);
  const passed = checks.filter((c) => c.pass).length;
  process.stdout.write(JSON.stringify({ chromium: browser.version(), node: process.version, viewport: '390x844', reducedMotion: 'reduce', themeSha256: css, passed, total: checks.length, checks }, null, 2) + '\n');
  process.exitCode = passed === checks.length ? 0 : 1;
}

main().catch((e) => { console.error(e); process.exitCode = 2; });
