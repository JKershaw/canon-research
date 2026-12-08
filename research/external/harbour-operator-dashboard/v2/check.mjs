// Evaluator for the trial 2b (v2) Harbour snapshot dashboard. Replays every v1 check unchanged, then adds
// workspace-totals checks. Synthetic fixtures, plus an optional private live snapshot (aggregates only).
// Usage: node check.mjs <path to index.html> [live-snapshot.json]   (needs playwright-core and a cached Chromium)
import { chromium } from 'playwright-core';
import { writeFileSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const page_path = resolve(process.argv[2]);
const dir = mkdtempSync(join(tmpdir(), 'hod-'));
const T = '2026-12-08T10:00:00Z';
const it = (id, status, extra = {}) => ({ id, status, promptName: `Task ${id}`, ...extra });
const main = {
  format: 'harbour-dashboard-snapshot/1', capturedAt: T,
  dispatch: { total: 20, truncated: false, items: [
    it('w1', 'pending', { dispatchedAt: '2026-12-08T09:30:00Z' }),
    it('w2', 'queued'),
    it('b1', 'taken', { stepState: 'blocked', stepLastActivityAt: '2026-12-08T09:59:00Z' }),
    it('b2', 'blocked'),
    it('a1', 'taken', { stepLastActivityAt: '2026-12-08T09:55:00Z', promptName: '<img src=x onerror="window.__xss=1">', issueUrl: 'https://example.invalid/secret-link' }),
    it('q1', 'taken', { stepLastActivityAt: '2026-12-08T09:40:00Z' }),
    it('u1', 'working'),
    it('u2', 'taken', { stepLastActivityAt: 'garbage' }),
    it('e1', 'taken', { stepLastActivityAt: '2026-12-08T09:45:00Z' }),
    it('c1', 'done', { completedAt: '2026-12-08T09:00:00Z' }),
    it('c2', 'done', { completedAt: '2026-12-06T09:00:00Z' }),
    it('c3', 'done', { completedAt: null }),
    it('c4', 'DONE', { completedAt: '2026-12-07T10:00:00Z' }),
    it('o1', 'paused'),
    { id: 'n1', status: 'pending' },
  ] },
  heartbeats: { heartbeats: [
    { consumerKind: 'kind-old', instanceId: 'host-SECRET-123', receivedAt: '2026-12-08T09:00:00Z', stale: true, fields: { platform: 'PLATFORM-SECRET' } },
    { consumerKind: 'kind-new', instanceId: 'host-SECRET-456', receivedAt: '2026-12-08T09:59:30Z', stale: false, fields: {} },
    { consumerKind: 'kind-bad', instanceId: 'host-SECRET-789', receivedAt: 'nope', stale: false },
  ] },
};
const expectMain = { waiting: 3, active: 5, quiet: 1, 'activity-unknown': 2, blocked: 2, 'recent-completed': 2, 'older-completed': 1, 'completion-unknown': 1, other: 1, listed: 15, total: 20 };
const full = { format: main.format, capturedAt: T, dispatch: { total: 1, truncated: false, items: [it('x', 'pending')] } };
const trunc = { format: main.format, capturedAt: T, dispatch: { truncated: true, items: [it('x', 'pending')] }, heartbeats: { heartbeats: [] } };
const files = {
  main: JSON.stringify(main), full: JSON.stringify(full), trunc: JSON.stringify(trunc),
  notjson: '{"format": ', badformat: JSON.stringify({ ...full, format: 'other/1' }),
  noid: JSON.stringify({ ...full, dispatch: { items: [{ status: 'pending' }] } }),
  badtime: JSON.stringify({ ...full, capturedAt: 'yesterday' }),
};
const W = '2026-12-08T10:00:02Z';
const done20 = Array.from({ length: 20 }, (_, i) => it(`d${i}`, 'done', { completedAt: '2026-12-08T08:00:00Z' }));
const page20 = { format: main.format, capturedAt: T, dispatch: { total: 36, truncated: false, items: done20 } };
const v2 = {
  hidden: { ...page20, workspaceTotals: { capturedAt: W, queued: 2, taken: 0, blocked: 1 } },
  clear: { ...page20, workspaceTotals: { capturedAt: W, queued: 0, taken: 1, blocked: 0 } },
  someTotals: { ...page20, workspaceTotals: { capturedAt: W, queued: 0, taken: '3', blocked: null } },
  wtBadShape: { ...page20, workspaceTotals: 'n/a' },
  wtBadTime: { ...page20, workspaceTotals: { capturedAt: 'soon', queued: 0, taken: 0, blocked: 0 } },
  wtBadNums: { ...page20, workspaceTotals: { capturedAt: W, queued: -1, taken: 1.5, blocked: true } },
  listOnly: page20,
};
for (const [k, v] of Object.entries(v2)) files[k] = JSON.stringify(v);
const livePath = process.argv[3] ? resolve(process.argv[3]) : null;
if (livePath) files.live = readFileSync(livePath, 'utf8');
for (const [k, v] of Object.entries(files)) writeFileSync(join(dir, `${k}.json`), v);

const results = [];
const check = (name, ok, detail = '') => results.push({ name, ok: !!ok, detail: ok ? undefined : String(detail) });
const browser = await chromium.launch();
const requests = [];
const errors = [];

async function open(width) {
  const ctx = await browser.newContext({ viewport: { width, height: 900 } });
  const page = await ctx.newPage();
  page.on('request', r => { if (r.url() !== pathToFileURL(page_path).href) requests.push(r.url()); });
  page.on('pageerror', e => errors.push(String(e)));
  await page.goto(pathToFileURL(page_path).href);
  return page;
}
async function load(page, name) {
  await page.setInputFiles('#snapshot-file', join(dir, `${name}.json`));
  await page.waitForTimeout(250);
}
const metrics = page => page.$$eval('[data-metric]', els => Object.fromEntries(els.filter(e => e.offsetParent !== null || e.getClientRects().length).map(e => [e.dataset.metric, e.textContent.trim()])));
const rows = (page, g) => page.$$eval(`[data-group="${g}"]`, els => els.map(e => e.dataset.itemId));
const errText = page => page.$eval('#error', e => (e.offsetParent !== null || e.getClientRects().length) ? e.textContent.trim() : '').catch(() => '');
const visible = (page, sel) => page.$eval(sel, e => !!(e.offsetParent !== null || e.getClientRects().length) && e.textContent.trim() !== '').catch(() => false);

for (const width of [320, 390, 1440]) {
  const page = await open(width);
  if (width === 390) {
    const intro = await page.textContent('body');
    check('intro text before load', intro.trim().length > 20, intro.slice(0, 80));
  }
  await load(page, 'main');
  const m = await metrics(page);
  for (const [k, v] of Object.entries(expectMain)) check(`${width}: metric ${k}=${v}`, m[k] === String(v), `got ${m[k]}`);
  const body = await page.textContent('body');
  check(`${width}: overflow`, await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), 'horizontal scroll');
  if (width !== 1440) continue;
  check('partial warning shown', await visible(page, '#partial-warning'));
  check('partial warning mentions 15 and 20', /15/.test(await page.textContent('#partial-warning').catch(() => '')) && /20/.test(await page.textContent('#partial-warning').catch(() => '')));
  check('blocked rows', JSON.stringify((await rows(page, 'blocked')).sort()) === '["b1","b2"]', await rows(page, 'blocked'));
  check('quiet rows (15 min boundary not quiet)', JSON.stringify(await rows(page, 'quiet')) === '["q1"]', await rows(page, 'quiet'));
  check('activity-unknown rows', JSON.stringify((await rows(page, 'activity-unknown')).sort()) === '["u1","u2"]', await rows(page, 'activity-unknown'));
  check('active rows', JSON.stringify((await rows(page, 'active')).sort()) === '["a1","e1","q1","u1","u2"]', await rows(page, 'active'));
  check('waiting rows', JSON.stringify((await rows(page, 'waiting')).sort()) === '["n1","w1","w2"]', await rows(page, 'waiting'));
  check('recent completed newest first, 24h inclusive', JSON.stringify(await rows(page, 'recent-completed')) === '["c1","c4"]', await rows(page, 'recent-completed'));
  check('attention order blocked→quiet→unknown', await page.evaluate(() => {
    const seq = [...document.querySelectorAll('[data-group]')].map(e => e.dataset.group).filter(g => ['blocked', 'quiet', 'activity-unknown'].includes(g));
    const rank = { blocked: 0, quiet: 1, 'activity-unknown': 2 };
    return seq.every((g, i) => i === 0 || rank[seq[i - 1]] <= rank[g]);
  }));
  check('id used when title missing', /n1/.test(body));
  check('hostile title rendered as text', body.includes('<img src=x onerror="window.__xss=1">') && !(await page.evaluate(() => window.__xss)));
  check('no links rendered', (await page.$$('a[href]')).length === 0);
  check('no URL displayed', !body.includes('example.invalid'));
  check('no instanceId or heartbeat fields', !/SECRET/.test(body));
  const hb = await page.textContent('#heartbeat').catch(() => '');
  check('latest heartbeat is newest parseable', /kind-new/.test(hb) && !/kind-old|kind-bad/.test(hb), hb);
  check('snapshot capture time shown', /2026-12-08/.test(body));
  check('quiet reason shows 20 min', /20\s*min/.test(await page.$eval('[data-group="quiet"]', e => e.textContent).catch(() => '')));
  check('valid: error empty', (await errText(page)) === '');

  await load(page, 'full');
  check('full list: no partial warning', !(await visible(page, '#partial-warning')));
  check('full list: no heartbeat message', /No heartbeat recorded/i.test(await page.textContent('#heartbeat').catch(() => '')));
  check('full list: total metric 1', (await metrics(page)).total === '1');
  await load(page, 'trunc');
  check('truncated without total: warning', await visible(page, '#partial-warning'));
  check('truncated: unknown total wording', /unknown/i.test(await page.textContent('#partial-warning').catch(() => '')));
  await load(page, 'main');
  for (const bad of ['notjson', 'badformat', 'noid', 'badtime']) {
    await load(page, bad);
    const e = await errText(page);
    const m2 = await metrics(page);
    check(`invalid ${bad}: error shown`, e.length > 0);
    check(`invalid ${bad}: no counts/rows`, Object.values(m2).every(v => v === '') && (await page.$$('[data-item-id]')).length === 0, JSON.stringify(m2));
    await load(page, 'main');
  }
  check('recovers after invalid', (await metrics(page)).blocked === '2' && (await errText(page)) === '');
}
{
  const page = await open(390);
  const cov = () => page.$eval('#workspace-totals', e => e.dataset.coverage).catch(() => null);
  const txt = sel => page.textContent(sel).catch(() => '');
  // v1 main fixture has no workspaceTotals: old snapshot stays readable, list-only.
  await load(page, 'main');
  let m = await metrics(page);
  check('v2 old snapshot: valid, listed counts unchanged', (await errText(page)) === '' && m.blocked === '2' && m.listed === '15');
  check('v2 old snapshot: coverage list-only', (await cov()) === 'list-only', await cov());
  check('v2 old snapshot: ws metrics unavailable', ['ws-queued', 'ws-taken', 'ws-blocked'].every(k => m[k] === 'unavailable'), JSON.stringify(m));
  check('v2 old snapshot: coverage note (partial, no totals)', await visible(page, '#coverage-note'));
  check('v2 old snapshot: no all-clear', !(await visible(page, '#all-clear')));
  check('v2 old snapshot: no unlisted warning', !(await visible(page, '#unlisted-warning')));
  // Synthetic: page of 20 done items, no queued/blocked rows, but nonzero workspace totals.
  await load(page, 'hidden');
  m = await metrics(page);
  check('v2 hidden: listed waiting/blocked 0', m.waiting === '0' && m.blocked === '0', JSON.stringify(m));
  check('v2 hidden: ws counts 2/0/1', m['ws-queued'] === '2' && m['ws-taken'] === '0' && m['ws-blocked'] === '1', JSON.stringify(m));
  check('v2 hidden: coverage workspace', (await cov()) === 'workspace', await cov());
  const uw = await txt('#unlisted-warning');
  check('v2 hidden: unlisted warning visible', await visible(page, '#unlisted-warning'));
  check('v2 hidden: warning names queued 2 and blocked 1', /queued/i.test(uw) && /blocked/i.test(uw) && /2/.test(uw) && /1/.test(uw), uw);
  check('v2 hidden: no all-clear', !(await visible(page, '#all-clear')));
  check('v2 hidden: totals capture time shown', /10:00/.test(await txt('#workspace-totals')));
  check('v2 hidden: no rows in waiting/blocked groups', (await rows(page, 'waiting')).length === 0 && (await rows(page, 'blocked')).length === 0);
  // Real all-clear only from workspace totals.
  await load(page, 'clear');
  check('v2 clear: all-clear visible', await visible(page, '#all-clear'));
  check('v2 clear: all-clear says status', /status/i.test(await txt('#all-clear')), await txt('#all-clear'));
  check('v2 clear: no coverage note / unlisted', !(await visible(page, '#coverage-note')) && !(await visible(page, '#unlisted-warning')));
  check('v2 clear: partial warning still shown', await visible(page, '#partial-warning'));
  for (const [name, want] of [['someTotals', 'partial-totals'], ['wtBadShape', 'list-only'], ['wtBadTime', 'list-only'], ['wtBadNums', 'list-only'], ['listOnly', 'list-only']]) {
    await load(page, name);
    m = await metrics(page);
    check(`v2 ${name}: valid file`, (await errText(page)) === '' && m.listed === '20');
    check(`v2 ${name}: coverage ${want}`, (await cov()) === want, await cov());
    check(`v2 ${name}: no all-clear`, !(await visible(page, '#all-clear')));
    check(`v2 ${name}: coverage note`, await visible(page, '#coverage-note'));
  }
  await load(page, 'someTotals');
  m = await metrics(page);
  check('v2 someTotals: queued 0, taken/blocked unavailable', m['ws-queued'] === '0' && m['ws-taken'] === 'unavailable' && m['ws-blocked'] === 'unavailable', JSON.stringify(m));
  await load(page, 'notjson');
  m = await metrics(page);
  check('v2 invalid: no ws counts, no all-clear', Object.values(m).every(v => v === '') && !(await visible(page, '#all-clear')), JSON.stringify(m));
  check('v2 390: overflow', await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth));
  if (livePath) {
    const snap = JSON.parse(files.live), items = snap.dispatch.items, lc = s => String(s).toLowerCase();
    const wt = snap.workspaceTotals || {};
    const ok = v => Number.isInteger(v) && v >= 0;
    const want = ok(wt.queued) && ok(wt.taken) && ok(wt.blocked) ? 'workspace' : 'list-only';
    await load(page, 'live');
    m = await metrics(page);
    const listedBlocked = items.filter(i => [i.status, i.stepState, i.runState].some(x => x != null && lc(x) === 'blocked')).length;
    const unlisted = ['queued', 'blocked'].some(s => ok(wt[s]) && wt[s] > items.filter(i => lc(i.status) === s).length);
    const clear = ok(wt.queued) && ok(wt.blocked) && wt.queued === 0 && wt.blocked === 0;
    check('live: valid', (await errText(page)) === '');
    check('live: listed/total', m.listed === String(items.length) && m.total === String(snap.dispatch.total ?? ''), JSON.stringify(m));
    check('live: listed blocked matches independent count', m.blocked === String(listedBlocked));
    check('live: ws metrics match totals', ['queued', 'taken', 'blocked'].every(k => m[`ws-${k}`] === (ok(wt[k]) ? String(wt[k]) : 'unavailable')));
    check('live: coverage', (await cov()) === want);
    check('live: all-clear iff totals 0/0', (await visible(page, '#all-clear')) === clear);
    check('live: unlisted warning iff hidden work', (await visible(page, '#unlisted-warning')) === unlisted);
    console.error(JSON.stringify({ live: { listed: items.length, total: snap.dispatch.total, coverage: await cov(), ws: { queued: m['ws-queued'], taken: m['ws-taken'], blocked: m['ws-blocked'] }, listedWaiting: m.waiting, listedBlocked: m.blocked, allClear: clear, unlistedWarning: unlisted } }));
  }
}
check('no network requests', requests.length === 0, requests.join(' '));
check('no page errors', errors.length === 0, errors.join(' | '));
await browser.close();
const passed = results.filter(r => r.ok).length;
console.log(JSON.stringify({ chromium: browser.version?.() ?? null, passed, total: results.length, failures: results.filter(r => !r.ok) }, null, 1));
