import * as T from './text.js';

const meta = n => document.querySelector(`meta[name="canon-${n}"]`).content;
const word = meta('word'), mode = meta('mode'), id = meta('id'), copy = mode === 'copy';
const root = document.getElementById('app');
const S = { view: null, live: [], opened: {}, mark: null, open: new Set(), notices: [], edit: null, newAt: -1, watched: new Map(), changes: null, lost: 0 };

function h(tag, props, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'value' || k === 'checked' || k === 'disabled') e[k] = v;
    else if (k === 'vars') for (const [n, x] of Object.entries(v)) e.style.setProperty(n, x);
    else e.setAttribute(k, v === true ? '' : v);
  }
  e.append(...kids.flat(9).filter(k => k != null && k !== false && k !== ''));
  return e;
}
const btn = (text, onclick, more = {}) => h('button', { type: 'button', onclick, ...more }, text);

async function call(action, args = {}, who = id) {
  let r;
  try { r = await fetch(`/api/${who}/${action}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Canon-Secret': word }, body: JSON.stringify(args) }); }
  catch { throw Object.assign(new Error('The app isn’t running any more. Type `canon` in the folder to start it again. What you have typed here stays.'), { off: true }); }
  const j = await r.json(); if (!r.ok) throw Object.assign(new Error(j.error), j.more || {}); return j;
}
const tell = (text, more = {}) => { S.notices = S.notices.filter(n => n.text !== text); S.notices.push({ text, ...more }); drawNotices(); };
const safely = fn => async (...a) => { try { return await fn(...a); } catch (e) { tell(e.message, { bad: true }); } };

// --- text, shown as text
const MISS = (page, href) => {
  const p = T.resolve(page, href); if (p == null) return {};
  if (S.view.pages[p]) return { page: p };
  if (!p.endsWith('.md')) return { file: p };
  const n = T.isPackPath(p) && p.split('/').at(-1).slice(0, -3), k = n && S.view.shelf.find(x => x.name === n);
  return { page: p, missing: true, shelf: k };
};
function words(tokens, page) {
  return tokens.map(t => {
    if (t.t === 'text') return t.v;
    if (t.t === 'code') return h('code', null, t.v);
    if (t.t === 'bold') return h('strong', null, words(t.c, page));
    if (t.t === 'em') return h('em', null, words(t.c, page));
    if (/^(https?:|mailto:)/i.test(t.href)) return h('a', { href: t.href, target: '_blank', rel: 'noopener noreferrer' }, words(t.c, page));
    const m = page != null ? MISS(page, t.href) : {};
    if (m.page && !m.missing) return h('a', { href: '#/' + m.page }, words(t.c, page));
    if (m.shelf) return h('a', { href: '#/' + m.page, class: 'shelved', title: 'A pack from the shelf that isn’t in this folder yet' }, words(t.c, page));
    if (m.missing) return h('a', { href: '#/' + m.page, class: 'missing', title: S.view.can.change ? 'This page isn’t written yet. Open it to write it' : 'There is no such page' }, words(t.c, page), h('span', { class: 'hide' }, ' (not written yet)'));
    return h('span', { title: 'Not a page: ' + t.href }, words(t.c, page));
  });
}
const inl = (s, page) => words(T.inline(s), page);
function plainBlocks(bs, page) {
  return bs.map(b => {
    if (b.type === 'heading') return h('h' + Math.min(6, b.level + 1), null, inl(b.text, page));
    if (b.type === 'para') return h('p', null, inl(b.text, page));
    if (b.type === 'code') return h('pre', null, b.text);
    if (b.type === 'rule') return h('hr');
    if (b.type === 'quote') return h('blockquote', null, plainBlocks(b.blocks, page));
    if (b.type === 'list') return h(b.ordered ? 'ol' : 'ul', b.ordered && b.start !== 1 ? { start: b.start } : null, b.items.map(i => h('li', null, item(i.blocks, page))));
    if (b.type === 'table') return h('div', { class: 'scroll' }, h('table', { class: 'rows' }, h('thead', null, h('tr', null, b.head.map(c => h('th', { scope: 'col' }, inl(c, page))))), h('tbody', null, b.rows.map(r => h('tr', null, r.cells.map(c => h('td', null, inl(c, page))))))));
    return '';
  });
}
const item = (bs, page) => (bs[0]?.type === 'para' ? [h('span', null, inl(bs[0].text, page)), ...plainBlocks(bs.slice(1), page)] : plainBlocks(bs, page));
const prose = (text, page = null) => h('div', { class: 'text' }, plainBlocks(T.blocks(text || ''), page));

const SIGN = { never_built: '○', changed: '◆', perhaps_changed: '◇', not_true: '✕', not_checked: '◎', to_look_at: '?', done: '✓', unknown: '–' };
const sign = (s, more = '') => (s ? h('span', { class: `sign s-${s}`, title: T.STATES[s] + more }, h('span', { 'aria-hidden': 'true' }, SIGN[s]), h('span', { class: 'hide' }, T.STATES[s] + more)) : h('span', { class: 'sign' }));
const KIND = l => (l.accepted ? ['accepted', '✓', 'accepted'] : l.answer === true ? ['true', '✓', 'true'] : l.answer === false ? ['not_true', '✕', 'not true'] : l.answer === null ? ['cannot_tell', '?', 'can’t tell'] : ['untried', '·', 'not tried']);

// --- where we are
function route() {
  let r = location.hash.replace(/^#\/?/, ''); try { r = decodeURIComponent(r); } catch { /* as it is */ }
  const at = /^(.*\.md)@(\d+)$/.exec(r); if (at) return { page: at[1], line: +at[2] };
  if (r.startsWith('-/')) { const [, a, ...b] = r.split('/'); return { a, b: b.join('/') }; }
  return r ? { page: r } : { a: 'overview' };
}
const goTo = r => { const n = '#/' + r; if (location.hash === n) show(); else location.hash = n; };
const partOn = page => S.view.parts.filter(p => p.page === page);
const partNamed = n => S.view.parts.find(p => p.name === n);

// --- the frame
function frame() {
  const v = S.view, r = route();
  root.replaceChildren(
    h('a', { href: '#main', class: 'hide', onclick: e => { e.preventDefault(); document.getElementById('main').focus(); } }, 'To the page'),
    h('header', { class: 'top', id: 'top' }), h('div', { id: 'strip', 'aria-live': 'off' }),
    h('div', { class: 'body' }, h('div', { class: 'side', id: 'side' }), h('div', { class: 'scrim', onclick: () => side(false) }), h('main', { id: 'main', tabindex: '-1' }, h('div', { id: 'notices', 'aria-live': 'polite' }), h('div', { id: 'content' }))));
}
function side(open) { const s = document.getElementById('side'); s.classList.toggle('open', open); document.getElementById('menu')?.setAttribute('aria-expanded', String(open)); if (open) s.querySelector('a')?.focus(); }
function drawTop() {
  const v = S.view, n = S.view.next, live = S.live.length;
  document.getElementById('top').replaceChildren(
    btn('☰', () => side(!document.getElementById('side').classList.contains('open')), { id: 'menu', 'aria-label': 'Pages', 'aria-expanded': 'false', 'aria-controls': 'side' }),
    copy ? h('a', { class: 'name', href: '#/' }, v.title) : btn(`${v.name} ▾`, projectsDialog, { class: 'name', title: 'Other projects' }),
    h('div', { class: 'next', id: 'next' }, h('span', null, inl(n.text)), n.do && n.label ? btn(n.label, safely(() => doNext(n)), { class: 'main' }) : null),
    v.first ? h('a', { class: 'cost', href: '#/-/cost', title: 'What the worker reports. With a subscription it counts towards that and isn’t charged.' }, `Cost ${v.cost.count && v.cost.unknown === v.cost.count ? 'not known' : T.money(v.cost.total)}`) : '');
}
async function doNext(n) {
  if (n.do === 'build') return n.part ? workDialog('build', [n.part]) : workDialog('build');
  if (n.do === 'check') return workDialog('check', [n.part], n.again);
  if (n.do === 'line') { S.open.add(n.page + '#' + n.line); return goTo(`${n.page}@${n.line}`); }
  if (n.do === 'page') return goTo(n.page);
  if (n.do === 'news') return nextNew();
  if (n.do === 'open') return openMade(S.view.parts.find(p => p.start)?.name);
  if (n.do === 'builds') return goTo('-/builds/' + n.part);
  if (n.do === 'fetch') return fetchNow();
  if (n.do === 'work') { document.getElementById('strip').scrollIntoView(); document.querySelector('#strip summary, #strip button')?.focus(); return; }
  goTo(''); document.querySelector('#content textarea, #content button')?.focus();
}
function drawSide() {
  const v = S.view, r = route(), s = document.getElementById('side'); if (!s) return;
  const n = Object.keys(v.pages).length + (v.loose.length ? 1 : 0);
  if (!n) { s.replaceChildren(h('p', { class: 'soft small' }, 'The pages will be here.')); return; }
  // The whole tree is in sight: the rows get closer, and then there are more columns.
  const high = innerHeight - 52 - 145, narrow = innerWidth <= 860, cols = narrow ? 1 : Math.min(3, Math.max(1, Math.ceil(n * 18 / high))), row = Math.max(18, Math.min(26, Math.floor(high / Math.ceil(n / cols + (cols > 1 ? 1 : 0)))));
  s.style.setProperty('--row', row + 'px'); s.style.setProperty('--tree', (row < 21 ? 0.8 : row < 24 ? 0.86 : 0.92) + 'rem'); s.style.setProperty('--cols', cols);
  s.parentElement.style.setProperty('--side', [17.5, 24, 32][cols - 1] + 'rem');
  const link = (href, t, on, sg, dot) => h('a', { href, 'aria-current': on ? 'page' : null, title: t, onclick: () => side(false) }, sg, h('span', { class: 't' }, t), dot ? h('span', { class: 'dot', title: 'Something is new here' }, h('span', { class: 'hide' }, 'new')) : '');
  const tree = pages => h('ul', null, pages.map(p => { const q = v.pages[p]; return h('li', null, link('#/' + p, q.title, r.page === p, sign(q.state), q.new), q.kids.length ? tree(q.kids) : ''); }));
  const keep = s.scrollTop;
  s.replaceChildren(h('nav', { 'aria-label': 'The project', class: 'more' }, link('#/', 'How it stands', r.a === 'overview', h('span', { class: 'sign' })), link('#/-/changes', 'Changes', r.a === 'changes', h('span', { class: 'sign' })), link('#/-/packs', 'Packs', r.a === 'packs' || r.a === 'pack', h('span', { class: 'sign' })), link('#/-/cost', 'Work and cost', r.a === 'cost', h('span', { class: 'sign' }))),
    h('nav', { 'aria-label': 'Pages', class: 'tree' }, v.first ? tree([v.first]) : tree(Object.keys(v.pages)), v.first && v.loose.length ? [h('h2', null, 'No page links to these'), tree(v.loose)] : ''));
  s.scrollTop = keep;
}
function drawStrip() {
  const el = document.getElementById('strip'); if (!el) return;
  const shown = new Set([...el.querySelectorAll('details[open]')].map(d => d.dataset.n)), at = document.activeElement?.dataset?.k;
  el.className = S.live.length ? 'strip' : '';
  el.replaceChildren(...S.live.map(j => {
    const g = j.progress, name = `${{ build: 'Building', check: 'Checking', explain: 'Explaining' }[j.kind]} ${j.part || S.view.name}`;
    const d = g && g.files.length ? h('details', { 'data-n': j.number }, h('summary', { 'data-k': 's' + j.number }, `${T.cap(T.count(g.files.length, 'file'))}, the last one ${T.ago(g.last, S.now)} ago`), h('ul', null, g.files.map(f => h('li', null, f)))) : '';
    if (d && shown.has(String(j.number))) d.open = true;
    return h('div', { class: 'job' }, h('strong', null, name), h('span', null, j.state === 'waiting' ? 'waiting for its turn' : `${T.ago(j.started, S.now)} so far, ${j.minutes} minutes at most`), h('span', { class: 'soft' }, `${j.worker}${j.model ? ', ' + j.model : ''}`), h('span', { class: 'soft' }, j.cost != null ? T.money(j.cost) + ' so far' : 'its cost is known when it ends'), j.state === 'running' && !(g && g.files.length) ? h('span', { class: 'soft' }, 'no files yet') : '',
      S.view.can.build || S.view.can.explain ? btn('Stop', safely(async () => { await call('stop', { jobs: [j.number] }); poll(); }), { 'data-k': 'b' + j.number, 'aria-label': 'Stop ' + name }) : '', d);
  }));
  if (at) el.querySelector(`[data-k="${at}"]`)?.focus();
}
function drawNotices() {
  const el = document.getElementById('notices'); if (!el) return;
  el.replaceChildren(...S.notices.map(n => h('div', { class: 'card notice ' + (n.bad ? 'bad' : 'note'), role: n.bad ? 'alert' : null }, h('span', { class: 'grow' }, inl(n.text)), n.link ? h('a', { href: n.link, target: '_blank', rel: 'noopener' }, n.link) : '', n.act ? btn(n.act[0], n.act[1]) : '', btn('Close', () => { S.notices = S.notices.filter(x => x !== n); drawNotices(); n.closed?.(); }))));
}
function draw() { if (!document.getElementById('content')) frame(); drawTop(); drawSide(); drawStrip(); drawNotices(); content(); }

let drawn;
function content(force) {
  const el = document.getElementById('content'), r = route(), key = JSON.stringify([r.page, r.a, r.b]);
  // Whatever somebody is typing stays as it is.
  const dirty = [...el.querySelectorAll('input[type=text], textarea')].some(i => i.value !== (i.dataset.was ?? '')) || (el.contains(document.activeElement) && /^(INPUT|TEXTAREA)$/.test(document.activeElement.tagName));
  if (!force && drawn === key && (dirty || S.edit)) return;
  if (drawn !== key) { if (S.edit && S.edit.page !== r.page) S.edit = null; }
  const at = document.activeElement?.dataset?.k, v = S.view, y = scrollY, same = drawn === key; drawn = key;
  let c;
  if (!v.first && !copy && (v.missing || v.empty || v.choose || !Object.keys(v.pages).length)) c = beginning();
  else if (r.page) c = page(r.page);
  else c = ({ changes: changesView, packs: packsView, pack: () => packView(r.b), cost: costView, builds: () => buildsView(r.b) }[r.a] || overview)();
  el.replaceChildren(...[c].flat(5).filter(Boolean));
  document.title = `${r.page && v.pages[r.page] ? v.pages[r.page].title + ' · ' : ''}${v.title}`;
  if (same) { scrollTo(0, y); if (at) el.querySelector(`[data-k="${CSS.escape(at)}"]`)?.focus({ preventScroll: true }); }
}
function show() {
  content(true); drawSide(); const r = route();
  const l = r.line && document.getElementById('l' + r.line);
  if (l) { l.scrollIntoView({ block: 'center' }); l.classList.add('at'); l.querySelector('.chip')?.focus({ preventScroll: true }); } else { scrollTo(0, 0); document.getElementById('main').focus({ preventScroll: true }); }
}

// --- views
const costNote = () => h('p', { class: 'soft small' }, T.NOTE_COST);
const when = iso => { const s = T.dayName(iso); return h('time', { datetime: iso, title: new Date(iso).toLocaleString() }, s); };
const tally = c => [c.true && `${c.true} true`, c.not_true && `${c.not_true} not true`, c.cannot_tell && `${c.cannot_tell} can’t tell`, c.accepted && `${c.accepted} accepted`, c.untried && `${c.untried} not tried`].filter(Boolean).join(', ');

function overview() {
  const v = S.view, own = v.parts.filter(p => !p.together), sum = k => v.parts.reduce((s, p) => s + p[k], 0), built = own.filter(p => p.built).length;
  const c = { true: sum('true'), not_true: sum('not_true'), cannot_tell: sum('cannot_tell'), accepted: sum('accepted'), untried: sum('untried') }, total = sum('total');
  return [
    v.problem && h('div', { class: 'card bad' }, inl(v.problem)),
    v.worker_here && h('p', { class: 'card note' }, 'This is the folder of a worker, and a worker can’t start workers. So nothing can be built or checked here.'),
    copy && h('p', { class: 'card note' }, `This is a copy to look at, from ${new Date(v.day).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })}. `, h('a', { href: 'https://www.jkershaw.com/canon-research/' }, 'Get Canon'), ' to make something of your own.'),
    v.kind === 'repo' && lookingNote(),
    h('h1', null, v.title), v.about && h('div', { class: 'lead text' }, h('p', null, inl(v.about, v.first))),
    h('p', null, h('a', { href: '#/' + v.first }, 'Read the first page')),
    h('dl', { class: 'facts' },
      h('dt', null, 'Built'), h('dd', null, v.unknown ? 'It isn’t known what was built and what is true, because nothing about it is kept with this project.' : own.length > 1 ? `${built} of ${own.length} parts` + (own.some(p => p.state === 'changed') ? `, ${T.count(own.filter(p => p.state === 'changed').length, 'one')} changed since` : '') : built ? T.cap(T.STATES[own[0].state]) + '. ' + own[0].why : 'Not yet'),
      h('dt', null, 'Lines'), h('dd', null, v.unknown ? `${total}` : [h('div', { class: 'meter', 'aria-hidden': 'true' }, ['true', 'accepted', 'cannot_tell', 'not_true'].map(k => c[k] > 0 && h('span', { class: 'm-' + k, vars: { flex: `0 0 ${c[k] / total * 100}%` } }))), `${c.true} true, ${c.not_true} not true, ${c.cannot_tell} nobody could tell, ${c.accepted} accepted, ${c.untried} not tried`]),
      !copy && [h('dt', null, 'New'), h('dd', null, v.new.count ? [`${T.cap(T.count(v.new.count, 'line'))} on ${T.count(v.new.pages.length, 'page')} since `, when(v.new.since), '. ', btn('Go to the first one', nextNew, { class: 'plain' }), ' ', btn('Seen', seen)] : 'Nothing since last time')],
      h('dt', null, 'Cost'), h('dd', null, h('a', { href: '#/-/cost' }, costSum(v.cost)), costNote())),
    own.length > 1 && [h('h2', null, 'Parts'), h('div', { class: 'scroll' }, h('table', { class: 'rows' }, h('thead', null, h('tr', null, ['Part', 'How it stands', 'Lines', 'Cost'].map(t => h('th', { scope: 'col' }, t)))), h('tbody', null, v.parts.map(p => h('tr', null, h('td', null, h('a', { href: '#/' + p.page }, p.name)), h('td', null, sign(p.state), ' ', p.why, p.beside ? ` ${p.beside} was built again since this was checked.` : ''), h('td', null, tally(p)), h('td', null, T.money(p.cost)))))))],
    v.can.build && own.length > 1 && h('div', { class: 'acts' }, btn('Build what needs it', safely(() => workDialog('build'))), btn('Check what needs it', safely(() => workDialog('check')))),
    h('h2', null, 'In a few sentences'),
    v.explained ? h('div', { class: 'card' }, prose(v.explained.text, v.first), h('p', { class: 'soft small' }, `${v.explained.worker} wrote this, `, when(v.explained.when), '.')) : h('p', { class: 'soft' }, copy ? 'Nobody has had this explained.' : 'An AI can read the pages and the latest changes, and say what this is and what has been going on.'),
    v.can.explain && btn(v.explained ? 'Explain it again' : 'Explain', safely(() => workDialog('explain')))
  ];
}
const costSum = c => (!c.count ? 'Nothing so far' : c.unknown === c.count ? 'Not known' : `${T.money(c.total)} for ${T.count(c.count, 'piece')} of work${c.unknown ? `, and ${T.count(c.unknown, 'time')} it isn’t known` : ''}`);

function lookingNote() {
  const v = S.view;
  return h('div', { class: 'card note small' }, h('p', null, v.shipped ? 'These are the pages that came with the app. The newest haven’t been fetched yet. ' : 'This project is for looking. Nothing in it can be changed, built or started here. ', 'To work in a folder of your own, type ', h('code', null, `git clone ${v.place}`), ' in a terminal, and open that folder.'),
    v.fetch_failed && h('p', { class: 'saw' }, 'It couldn’t be fetched. git said: ' + v.fetch_failed.said + ' It isn’t tried again until you press.'), v.in_browser && h('p', null, 'There is no git in this browser, so the newest can’t be fetched here.'),
    h('div', { class: 'acts' }, h('span', { class: 'soft' }, S.fetching ? 'Fetching the newest…' : v.fetched ? ['Fetched ', when(v.fetched)] : ''), !v.in_browser && btn('Fetch the newest', fetchNow, { disabled: S.fetching, 'data-k': 'fetch' }),
      v.branches?.length > 1 && h('label', null, 'Branch ', h('select', { 'data-k': 'branch', onchange: safely(async e => { await call('branch', { branch: e.target.value }); poll(); }) }, v.branches.map(b => { const o = h('option', { value: b }, b); o.selected = b === v.branch; return o; })))));
}
const fetchNow = safely(async () => { S.fetching = true; content(true); try { await call('fetch'); } finally { S.fetching = false; await poll(); content(true); } });
const seen = safely(async () => { await call('seen'); await poll(); });
function nextNew() {
  const v = S.view, all = v.new.pages.flatMap(p => v.new.at[p].map(i => [p, i])); if (!all.length) return;
  S.newAt = (S.newAt + 1) % all.length; const [p, i] = all[S.newAt]; S.going = i; if (route().page !== p) { location.hash = '#/' + p; } setTimeout(() => { const e = document.querySelector(`[data-piece="${i}"]`); e?.scrollIntoView({ block: 'center' }); for (const x of document.querySelectorAll('.ln.at')) x.classList.remove('at'); e?.classList.add('at'); }, 60);
}

function page(p) {
  const v = S.view, q = v.pages[p];
  if (!q || (S.edit && S.edit.page === p)) return q || S.edit ? editor(p) : notThere(p);
  const parts = partOn(p), part = parts[0], mine = partNamed(q.part), up = []; for (let x = q.parent; x; x = v.pages[x]?.parent) up.unshift(x);
  const pack = p.startsWith('packs/') && v.shelf.find(s => 'packs/' + s.name + '.md' === p);
  return [
    v.kind === 'repo' && p === v.first && lookingNote(),
    h('div', { class: 'crumbs' }, up.length ? up.map(x => [h('a', { href: '#/' + x }, v.pages[x].title), ' / ']) : '', h('span', null, p)),
    h('div', { class: 'bar' }, h('span', { class: 'grow' }, q.state ? [sign(q.state), ' ', T.cap(T.STATES[q.state]), !v.unknown && tally(q.counts) ? h('span', { class: 'soft' }, ' · ' + tally(q.counts) + (q.kids.length ? ', with the pages below' : '')) : ''] : pack ? h('span', { class: 'soft' }, 'A pack') : v.several ? h('span', { class: 'soft' }, 'This page belongs to no part, so it isn’t built or checked by itself.') : ''),
      q.new && [btn(`${T.count(q.new.length, 'new line')}: next`, nextNew), btn('Seen', seen)],
      v.can.change && btn('Edit', () => edit(p), { 'data-k': 'edit' }),
      v.can.build && part && [btn('Build', safely(() => workDialog('build', [part.name])), { 'data-k': 'build' }), part.built && btn('Check', safely(() => workDialog('check', [part.name])), { 'data-k': 'check' })],
      v.can.open && part && !part.together && part.start && openButton(part)),
    part?.why && !v.unknown && !['done', 'never_built'].includes(part.state) && q.state === part.state && h('p', { class: 'soft small' }, part.why),
    pack && packAbout(pack),
    article(p, q),
    parts.map(x => after(x))
  ];
}
// A page as text to read, with the answer beside each line.
function article(p, q) {
  const bs = T.blocks(q.text), order = T.pieces(bs), lines = T.checkable(bs), fresh = new Set(q.new || []), known = !S.view.unknown;
  const info = new Map(lines.map((b, i) => [b, q.lines[i]]));
  const wrap = (b, inner, cls = '') => {
    const i = order.indexOf(b), l = info.get(b), k = l && p + '#' + l.number, on = l && S.open.has(k);
    if (!l || !known) return h('div', { class: `ln ${cls} ${fresh.has(i) ? 'new' : ''}`, 'data-piece': i }, h('div', { class: 'w' }, inner), fresh.has(i) ? h('span', { class: 'hide' }, 'new') : '');
    const [c, s, t] = KIND(l);
    return h('div', { class: `ln ${cls} ${fresh.has(i) ? 'new' : ''}`, 'data-piece': i, id: 'l' + l.number }, h('div', { class: 'w' }, inner),
      h('button', { type: 'button', class: `chip s-${c} ${c === 'untried' || c === 'accepted' ? 'soft' : ''}`, 'data-k': k, 'aria-expanded': String(!!on), 'aria-label': `Line ${l.number}: ${t}`, title: `Line ${l.number}: ${t}${c === 'untried' ? ' since it was built or changed' : ''}`, onclick: () => { on ? S.open.delete(k) : S.open.add(k); content(true); } }, s, ' ', h('span', { class: 'cw' }, t)), on ? answer(p, q, l, b) : '');
  };
  const go = bs => bs.map(b => {
    if (b.type === 'heading') { const x = h('h' + Math.min(6, b.level), null, inl(b.text, p)); return fresh.has(order.indexOf(b)) ? wrap(b, x) : x; }
    if (b.type === 'para') return wrap(b, h('p', null, inl(b.text, p)), 'p');
    if (b.type === 'list') return h('div', { role: 'list' }, b.items.map((it, i) => { const w = wrap(it, h('div', { class: 'li' }, h('span', { class: 'b' }, b.ordered ? `${b.start + i}.` : '•'), h('div', null, item(it.blocks, p)))); w.setAttribute('role', 'listitem'); return w; }));
    if (b.type === 'table') return h('div', { class: `table cols-${b.head.length}`, vars: { '--cols': b.head.length } }, h('div', { class: 'tr th' }, b.head.map(c => h('div', null, inl(c, p)))), b.rows.map(r => wrap(r, h('div', { class: 'tr' }, r.cells.map(c => h('div', null, inl(c, p)))))));
    if (b.type === 'quote') return h('blockquote', null, go(b.blocks));
    if (b.type === 'code') return wrap(b, h('pre', null, b.text));
    return h('hr');
  });
  return h('article', { class: 'text' }, go(bs));
}
function answer(p, q, l, b) {
  const v = S.view, part = partNamed(q.part), can = v.can.change, was = l.was, input = h('input', { type: 'text', 'aria-label': 'Why you accept it', placeholder: 'Why it is all right as it is' });
  const accept = safely(async e => { e?.preventDefault(); await call('accept', { part: part.name, line: l.number, text: b.text, why: input.value }); input.value = ''; document.activeElement?.blur(); await poll(); });
  return h('div', { class: 'answer' },
    h('p', null, h('strong', null, `Line ${l.number}: ${KIND(l)[2]}`), l.check ? h('span', { class: 'soft' }, ` · check ${l.check} of build ${l.build}`) : ''),
    l.accepted && h('p', null, `Accepted as it is: ${l.accepted}`),
    l.answer !== undefined ? h('p', { class: 'saw' }, l.saw || 'Nobody wrote down what was seen.') : h('p', null, !part.built ? 'It hasn’t been built yet, so it can’t be tried.' : was ? 'It hasn’t been tried since it was built again or changed.' : 'Nobody has tried it yet.'),
    l.answer === undefined && was && h('p', { class: 'soft' }, `Before, with build ${was.build}, it was ${KIND(was)[2]}. `, h('span', { class: 'saw' }, was.saw || '')),
    l.answer === null && h('p', { class: 'soft' }, 'Say it so that somebody can try it, or look at it yourself.'),
    h('div', { class: 'acts' }, can && btn('Change the line', () => edit(p, b.text)), v.can.build && l.answer !== true && part && btn(part.built ? 'Build this part again' : 'Build', safely(() => workDialog('build', [part.together ? part.name : part.name]))), v.can.build && part?.built && l.answer === undefined && btn('Check', safely(() => workDialog('check', [part.name]))),
      l.accepted && can && btn('Take that back', safely(async () => { await call('accept', { part: part.name, line: l.number, text: b.text, why: null }); await poll(); }))),
    can && !l.accepted && (l.answer === false || l.answer === null) && h('form', { class: 'acts', onsubmit: accept }, input, h('button', { type: 'submit' }, 'Accept it as it is')));
}
function openButton(part) {
  const o = S.opened[part.name];
  if (o && !o.ended) return [o.address ? h('a', { href: o.address, target: '_blank', rel: 'noopener' }, 'It runs at ' + o.address.replace('http://', '')) : 'It is running', btn('Close it', safely(async () => { await call('shut', { part: part.name }); await poll(); }))];
  return btn('Open', safely(() => openMade(part.name)), { 'data-k': 'open' });
}
async function openMade(name, trust) {
  let r;
  try { r = await call('open', { part: name, trust }); }
  catch (e) {
    if (!e.command) throw e;
    return dialog(`Start ${e.part}?`, [h('p', null, 'An AI wrote this command. It runs on this computer, so look at it first. You are asked once for each command.'), h('pre', null, e.command)], [['Start it', () => openMade(e.part, e.command), true]]);
  }
  if (r.address) { window.open(r.address, '_blank', 'noopener'); tell(`${r.part} runs here:`, { link: r.address }); }
  else tell(r.output ? `It said: ${r.output}` : 'It was started. It has no address of its own.', { bad: r.ended > 0 });
  poll();
}
// What the builder left, under the page of its part.
function after(x) {
  const v = S.view; if (x.together) return '';
  return [
    x.packs.length > 0 && h('section', null, h('h2', null, 'Packs it was built with'), x.packs.map(k => h('div', { class: 'proj' }, h('span', { class: 'grow' }, h('a', { href: '#/-/pack/' + k.name }, k.name), k.chosen ? h('span', { class: 'soft' }, k.not ? ' · not to be used next time' : k.kept ? ' · kept' : ' · the builder chose it by itself') : ''), k.chosen && !k.kept && !k.not && v.can.change && [btn('Keep', safely(async () => { await call('keep', { name: k.name, part: x.name }); await poll(); }), { 'aria-label': 'Keep ' + k.name }), btn('Not this one', safely(async () => { await call('keep', { name: k.name, part: x.name, not: true }); await poll(); }), { 'aria-label': 'Not ' + k.name })]))),
    x.notes && h('section', null, h('h2', null, 'What the builder wrote down'), h('p', { class: 'soft small' }, 'What you want to keep from this belongs on a page. Otherwise it may be different next time.'), h('div', { class: 'card keep' }, prose(x.notes))),
    (x.kept.length > 0 || v.jobs.some(j => j.part === x.name)) && h('p', null, h('a', { href: '#/-/builds/' + x.name }, 'All builds and checks'))
  ];
}
function notThere(p) {
  const v = S.view, m = T.isPackPath(p) && v.shelf.find(x => 'packs/' + x.name + '.md' === p);
  if (m) return [h('h1', null, m.title), h('p', { class: 'card note' }, 'This pack is on the shelf and not in this folder. Builders get it all the same.', v.can.change ? ' With a copy here, you can change it.' : ''), v.can.change && h('p', null, btn('Copy it here', safely(async () => { await call('copypack', { name: m.name }); await poll(); content(true); }), { class: 'main' })), h('div', { class: 'card' }, prose(m.text, p))];
  if (!p.endsWith('.md')) return [h('h1', null, 'There is no such page'), h('p', null, h('a', { href: '#/' }, 'How it stands'))];
  return [h('h1', null, 'This page isn’t written yet'), h('p', null, h('code', null, p)), v.can.change ? btn('Write it', () => edit(p), { class: 'main' }) : h('p', null, h('a', { href: '#/' + (v.first || '') }, 'To the first page'))];
}

// --- changing a page
const draftKey = p => `canon:${id}:${p}`;
async function pageHash(t) { const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(T.normal(t))); return [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('').slice(0, 16); }
function edit(p, line) {
  const q = S.view.pages[p]; let d = null; try { d = JSON.parse(localStorage.getItem(draftKey(p))); } catch { /* none */ }
  const name = p.split('/').at(-1).slice(0, -3).replace(/[-_]+/g, ' ');
  S.edit = { page: p, base: d?.base ?? (q ? q.text : null), text: d?.text ?? (q ? T.normal(q.text) : `# ${T.cap(name)}\n\n`), draft: !!d, line };
  if (route().page !== p) location.hash = '#/' + p; else content(true);
}
function editor(p) {
  const e = S.edit, v = S.view, pack = p.startsWith('packs/') && v.shelf.find(s => 'packs/' + s.name + '.md' === p);
  const box = h('textarea', { class: 'page', 'aria-label': 'The text of ' + p, spellcheck: 'true', 'data-was': e.text });
  box.value = e.text;
  box.addEventListener('input', () => { e.text = box.value; try { localStorage.setItem(draftKey(p), JSON.stringify({ base: e.base, text: e.text })); } catch { /* full */ } });
  const forget = () => { try { localStorage.removeItem(draftKey(p)); } catch { /* none */ } };
  const save = async over => {
    try { const r = await call('save', { page: p, text: box.value, base: e.base == null ? 'none' : await pageHash(e.base), over }); forget(); S.edit = null; if (r.kept) tell(`Saved. The other version is kept in \`${r.kept}\`.`); await poll(); content(true); document.querySelector('[data-k=edit]')?.focus(); }
    catch (x) { if (x.conflict) { e.conflict = { now: x.now, hash: x.hash }; content(true); } else tell(x.message, { bad: true }); }
  };
  box.addEventListener('keydown', k => { if ((k.ctrlKey || k.metaKey) && k.key === 's') { k.preventDefault(); save(); } });
  setTimeout(() => { if (!box.isConnected || e.placed) return; e.placed = true; box.focus(); const t = e.line?.split('\n')[0], i = t ? box.value.indexOf(t) : -1; if (i >= 0) { box.setSelectionRange(i, i + t.length); const lh = parseFloat(getComputedStyle(box).lineHeight), rows = box.value.slice(0, i).split('\n').reduce((s, l) => s + Math.max(1, Math.ceil(l.length * 7.6 / box.clientWidth)), 0); box.scrollTop = Math.max(0, rows * lh - 120); } else if (!v.pages[p]) box.setSelectionRange(box.value.length, box.value.length); });
  return [
    h('div', { class: 'crumbs' }, p), h('h1', null, v.pages[p]?.title || 'A new page'),
    e.draft && !e.conflict && h('p', { class: 'card note small' }, 'This is what you were writing before, and it isn’t saved yet. ', btn('Throw it away', () => { forget(); S.edit = null; content(true); }, { class: 'plain' })),
    pack && pack.parts.length > 0 && h('p', { class: 'card note small' }, `${T.cap(T.count(pack.parts.length, 'part'))} ${pack.parts.length === 1 ? 'was' : 'were'} built with this pack, and would have to be built again: ${T.listed(pack.parts)}.`),
    e.conflict && h('div', { class: 'card bad' }, h('p', null, h('strong', null, 'This page was changed elsewhere since you began.'), ' Yours is in the box below. This is what differs between the other version and yours:'), diffLines(T.changesBetween(e.conflict.now ?? '', e.text)), h('div', { class: 'acts' }, btn('Save mine, and keep the other in a file', () => save(e.conflict.hash)), btn('Go on from the other version', () => { const mine = e.text; S.edit = { page: p, base: e.conflict.now, text: T.normal(e.conflict.now ?? '') }; content(true); showText('Yours, to copy from', mine); }))),
    box, h('p', { class: 'soft small' }, 'A line that starts with “- ” is a point that can be checked. A link such as ', h('code', null, '[Colours](colours.md)'), ' to a page that isn’t there yet is how you add one.'),
    h('div', { class: 'acts' }, btn('Save', () => save(), { class: 'main' }), btn('Cancel', () => { if (box.value !== (e.base == null ? box.dataset.was : T.normal(e.base)) && !confirm('Leave without saving? What you typed is lost.')) return; forget(); S.edit = null; if (v.pages[p]) content(true); else history.back(); }))
  ];
}
const showText = (title, t) => dialog(title, [h('textarea', { class: 'page', readonly: true, 'aria-label': title }, t)], []);

// --- changes
const diffLines = ls => h('div', { class: 'diff' }, ls.map(l => (l.words ? h('div', { class: 'chg' }, l.words.map(w => (w.op === 'same' ? w.v : h(w.op === 'add' ? 'ins' : 'del', null, w.v)))) : l.add != null ? h('div', { class: 'add' }, h('span', { class: 'hide' }, 'Came: '), '+ ' + l.add) : h('div', { class: 'del' }, h('span', { class: 'hide' }, 'Went: '), '− ' + l.del))));
function changesView() {
  const v = S.view; if (copy) S.changes = v.changes;
  if (!copy && S.changesFor !== S.mark) { S.changesFor = S.mark; call('changes').then(c => { S.changes = c; if (route().a === 'changes') content(true); }).catch(e => tell(e.message, { bad: true })); }
  const c = S.changes;
  return [h('h1', null, 'Changes'), h('p', { class: 'soft' }, 'What has changed in the description, the newest first.'),
    v.new.count > 0 && h('div', { class: 'card notice' }, h('span', { class: 'grow' }, `${T.cap(T.count(v.new.count, 'line'))} ${v.new.count === 1 ? 'is' : 'are'} new since `, when(v.new.since), '.'), btn('Go to the next one', nextNew), btn('Seen', seen)),
    !c ? h('p', null, 'Looking…') : c.none ? h('p', { class: 'card' }, c.none) : !c.list.length ? h('p', null, 'Nothing has changed yet.') : c.list.map((x, i) => { const k = 'c' + (x.id || i), d = h('details', { class: 'card', ontoggle: e => (e.target.open ? S.open.add(k) : S.open.delete(k)) }, h('summary', { 'data-k': k }, x.when ? [when(x.when), ': '] : '', h('strong', null, x.what.split('\n')[0]), h('span', { class: 'soft' }, ' · ', x.pages.map(p => p.page).join(', '), x.made ? `${x.pages.length ? ', and ' : ''}what was built changed` : '')),
      x.what.includes('\n') && h('p', { class: 'saw' }, x.what.split('\n').slice(1).join('\n').trim()), x.pages.map(p => [h('h3', null, v.pages[p.page] ? h('a', { href: '#/' + p.page }, p.page) : p.page, p.kind === 'new' ? ' (new)' : p.kind === 'gone' ? ' (removed)' : ''), diffLines(p.lines)])); d.open = S.open.has(k); return d; })];
}

// --- packs
function packAbout(k) {
  const v = S.view;
  if (!copy && !(S.used ??= {})[k.name]) { S.used[k.name] = []; call('usedpack', { name: k.name }).then(r => { S.used[k.name] = r.used; if (r.used.length) content(); }).catch(() => {}); }
  const other = S.used?.[k.name] || [], ls = a => a.map((n, i) => [i ? ', ' : '', n]);
  return h('div', { class: 'card small' }, h('p', null, 'Leads to: ', k.leads.length ? ls(k.leads.map(n => h('a', { href: '#/-/pack/' + n }, n))) : 'no other pack', '. Named on: ', k.used_by.length || other.length ? ls([...k.used_by.map(p => h('a', { href: '#/' + p }, v.pages[p]?.title || p)), ...other.map(o => h('a', { href: `/p/${o.id}/#/${o.page}` }, `${o.page} in ${o.project}`))]) : 'no page', '.', k.parts.length ? ` Built with it: ${T.listed(k.parts)}.` : ''),
    k.origin && h('p', null, 'It came from ', k.origin, k.mine ? ', and was changed here.' : '.'),
    k.newer && [h('p', null, h('strong', null, 'It has changed where it came from.'), k.newer.mine ? ' You have changed yours too, so the app leaves it alone. What is different there:' : ' What is different:'), diffLines(k.newer.lines), !k.newer.mine && v.can.change && btn('Take it over', safely(async () => { await call('updatepack', { name: k.name }); await poll(); content(true); }))]);
}
function packsView() {
  const v = S.view, name = h('input', { type: 'text', 'aria-label': 'Name of the pack', placeholder: 'Name, such as storage' }), from = h('input', { type: 'text', 'aria-label': 'Folder or address', placeholder: 'Folder, or https://github.com/NAME/PROJECT' });
  const group = (t, l) => l.length > 0 && [h('h2', null, t), l.map(k => h('div', { class: 'proj' }, h('span', { class: 'grow' }, h('a', { href: '#/-/pack/' + k.name }, h('strong', null, k.title)), h('br'), h('span', { class: 'soft' }, k.about)), k.newer && h('span', { class: 's-changed' }, 'changed where it came from'), k.used_by.length || k.parts.length ? h('span', { class: 'soft small' }, 'used here') : ''))];
  return [h('h1', null, 'Packs'), h('p', { class: 'soft' }, 'A pack is a page that many projects can reuse. A builder gets all of these. It follows those that your pages name, and takes from the others what fits.'),
    group('In this project', v.shelf.filter(k => k.from === 'project')), group('From other projects', v.shelf.filter(k => k.from === 'elsewhere')), group('That come with Canon', v.shelf.filter(k => k.from === 'canon')),
    v.can.change && [h('h2', null, 'Get one from another project'), h('form', { class: 'acts', onsubmit: safely(async e => { e.preventDefault(); const b = e.target.querySelector('button'); b.disabled = true; try { await takePack(name.value.trim(), from.value.trim()); } finally { b.disabled = false; } }) }, name, from, h('button', { type: 'submit' }, 'Look at it'))],
    v.can.change && v.shelf.some(k => k.origin) && h('p', null, btn('Look for newer ones where they came from', safely(async () => { const r = await call('updatepack'); await poll(); tell([r.updated.length && `Taken over: ${r.updated.map(x => x.name).join(', ')}.`, r.yours.length && `Changed there and here, and left alone: ${r.yours.map(x => x.name).join(', ')}.`, ...r.failed.map(x => `${x.name}: ${x.why}`)].filter(Boolean).join(' ') || 'Every pack is up to date.'); })), h('span', { class: 'soft small' }, ' This takes over those that you haven’t changed.'))];
}
async function takePack(name, address) {
  const l = await call('lookpack', { name, address });
  dialog(`Copy ${T.listed(l.packs.map(p => p.name))}?`, [h('p', null, 'A pack tells an AI what to do on this computer. So read it before you use it.'), l.packs.map(p => h('div', { class: 'card' }, h('h3', null, p.name), h('pre', null, p.text)))], [['Copy it here', async () => { const r = await call('takepack', { name, address, mark: l.mark }); await poll(); tell(r.copied.length ? `Copied: ${r.copied.join(', ')}.` : 'It was here already.'); goTo('packs/' + name + '.md'); }, true]]);
}
function packView(n) {
  const v = S.view, k = v.shelf.find(x => x.name === n); if (!k) return [h('h1', null, 'There is no such pack'), h('a', { href: '#/-/packs' }, 'All packs')];
  const parts = v.parts.filter(p => !p.together && !p.named.includes(n));
  return [h('div', { class: 'crumbs' }, h('a', { href: '#/-/packs' }, 'Packs')), h('h1', null, k.title), packAbout(k),
    v.can.change && h('div', { class: 'acts' }, k.from === 'project' ? h('a', { href: `#/packs/${n}.md` }, 'Open its page to change it') : '', parts.map(p => btn(parts.length > 1 || v.several ? `Keep it for ${p.name}` : 'Keep it for this project', safely(async () => { await call('keep', { name: n, part: p.name }); await poll(); tell(`Every builder of ${p.name} uses it from now on.`); })))),
    h('div', { class: 'card' }, prose(k.text, `packs/${n}.md`))];
}

// --- what was done, and what it cost
const DONE = { done: 'done', failed: 'failed', stopped: 'stopped', cut_off: 'cut off', running: 'going on', waiting: 'waiting' };
function jobsTable(jobs) {
  return h('div', { class: 'scroll' }, h('table', { class: 'rows' }, h('thead', null, h('tr', null, ['', 'What', 'When', 'By', 'How it went', 'Cost', ''].map(t => h('th', { scope: 'col' }, t)))), h('tbody', null, jobs.map(j => {
    const p = partNamed(j.part), kept = p?.kept.includes(j.number);
    return h('tr', null, h('td', null, String(j.number)), h('td', null, `${j.kind}${j.part ? ' ' + j.part : ''}`, j.in_use ? h('strong', null, ' · in use') : ''), h('td', null, j.started ? when(j.started) : ''), h('td', null, j.worker || '', j.model ? `, ${j.model}` : ''), h('td', null, DONE[j.state] || j.state, j.why ? h('div', { class: 'soft' }, inl(j.why)) : ''), h('td', null, j.worker == null || !j.started ? '' : T.money(j.cost)),
      h('td', null, !copy && j.worker != null && btn('What was said', safely(async () => { const m = await call('message', { number: j.number }); dialog(`${T.cap(j.kind)} ${j.number}`, [m.message && [h('h3', null, 'To the worker'), h('pre', null, m.message)], m.answer && [h('h3', null, 'Its answer'), h('pre', null, m.answer)], !m.message && !m.answer && h('p', null, 'The messages aren’t in this folder. Only the person who had it built has them.')], []); }), { class: 'plain', 'aria-label': `What was said in ${j.kind} ${j.number}` }),
        S.view.can.change && j.kind === 'build' && kept && !j.in_use && !['running', 'waiting'].includes(j.state) && btn('Put it in use', safely(() => useBuild(j.part, j.number)), { 'aria-label': `Put build ${j.number} in use` })));
  }))));
}
async function useBuild(part, number, agree) {
  try { const r = await call('use', { part, number, agree }); await poll(); content(true); tell(r.already ? 'It is in use already.' : `Build ${r.number} is in use now.${r.kept ? ` What was there is kept as build ${r.kept}.` : ''}`); }
  catch (e) { if (!e.replace) throw e; dialog('Put it in use?', [replaceText(e.replace), h('p', null, 'It is kept with the build that it belongs to, and won’t be in use.')], [['Put it in use', () => useBuild(part, number, { replace: true, mark: e.mark }), true]]); }
}
const replaceText = rs => rs.map(r => [h('p', null, `In \`${r.folder}/\` ${r.files.length === 1 ? 'is a file' : `are ${r.files.length} files`} that the app didn’t put there, or that changed since:`.replaceAll('`', '')), h('ul', null, r.files.slice(0, 20).map(f => h('li', null, h('code', null, f.path), f.how === 'changed' ? ' (changed)' : '')), r.files.length > 20 ? h('li', null, `and ${r.files.length - 20} more`) : '')]);
const buildsView = n => { const p = partNamed(n); return p ? [h('div', { class: 'crumbs' }, h('a', { href: '#/' + p.page }, n)), h('h1', null, `Builds and checks of ${n}`), h('p', { class: 'soft' }, 'The last five builds that were finished are kept, and any in which something was saved.'), jobsTable(S.view.jobs.filter(j => j.part === n)), costNote()] : [h('h1', null, 'There is no such part')]; };
const costView = () => { const v = S.view; return [h('h1', null, 'Work and cost'), h('p', { class: 'lead' }, costSum(v.cost)), costNote(), v.jobs.length ? jobsTable(v.jobs) : h('p', null, 'Nothing has been built or checked yet.')]; };

// --- dialogs
function dialog(title, body, buttons, { onclose } = {}) {
  const back = document.activeElement, err = h('div', { role: 'alert' });
  const d = h('dialog', { 'aria-labelledby': 'dt' }, h('h2', { id: 'dt' }, title), h('div', null, body), err, h('div', { class: 'end' }, btn(buttons.length ? 'Cancel' : 'Close', () => d.close()), buttons.map(([t, fn, main, off]) => btn(t, async e => { const b = e.currentTarget; b.disabled = true; try { await fn(); d.close(); } catch (x) { err.replaceChildren(h('p', { class: 'card bad' }, inl(x.message))); b.disabled = false; } }, { class: main ? 'main' : '', disabled: off }))));
  d.addEventListener('close', () => { d.remove(); onclose?.(); if (back?.isConnected) back.focus(); });
  document.body.append(d); d.showModal(); d.querySelector('.main')?.focus(); return d;
}
// What will be done, by whom, and the most it can cost. Nothing starts before Start.
async function workDialog(kind, parts = [], again = false) {
  const args = { kind, parts, again }, box = h('div'), verb = { build: 'Build', check: 'Check', explain: 'Explain' }[kind];
  const start = btn('Start', null, { class: 'main', disabled: true }), err = h('div', { role: 'alert' }), back = document.activeElement;
  const d = h('dialog', { 'aria-labelledby': 'dt' }, h('h2', { id: 'dt' }, verb), box, err, h('div', { class: 'end' }, btn('Cancel', () => d.close()), start));
  d.addEventListener('close', () => { d.remove(); if (back?.isConnected) back.focus(); });
  let plan, agree = {};
  const ready = () => { start.disabled = !plan || !plan.jobs.length || !!plan.error || (plan.trust && !agree.trust) || (plan.replace.length > 0 && !agree.replace); };
  const load = async () => {
    start.disabled = true;
    try { plan = (await call('plan', args)).plan; } catch (e) { box.replaceChildren(h('p', { class: 'card bad' }, inl(e.message))); plan = null; return; }
    agree = {}; err.replaceChildren();
    const w = plan.worker, cmd = h('input', { type: 'text', id: 'wc', value: w?.command || '', spellcheck: 'false' }), mod = h('input', { type: 'text', id: 'wm', value: w?.model || '', placeholder: 'the one it chooses by itself', spellcheck: 'false' });
    const change = () => { const c = cmd.value.trim(); if (c && c !== w?.command) { args.worker = c; args.remember = true; } if (mod.value.trim() !== (w?.model || '')) { args.model = mod.value.trim() || undefined; args.remember = true; } load(); };
    cmd.addEventListener('change', change); mod.addEventListener('change', change);
    const tick = (k, t) => h('label', { class: 'agree' }, h('input', { type: 'checkbox', onchange: e => { agree[k] = e.target.checked; ready(); } }), h('span', null, t));
    box.replaceChildren(...[
      !plan.jobs.length && h('p', null, plan.joined.length ? 'This is being done already. Nothing is started twice.' : kind === 'check' ? 'Every line has an answer. You can have them all tried again.' : 'Nothing needs building.'),
      plan.left_out.map(l => h('p', { class: 'soft' }, `${l.name} is left out: ${l.why} Build it from its own page if you want to.`)),
      plan.jobs.length > 0 && h('table', { class: 'rows' }, h('thead', null, h('tr', null, [kind === 'explain' ? 'What' : 'Part', 'At most', 'Last time'].map(t => h('th', { scope: 'col' }, t)))), h('tbody', null, plan.jobs.map(j => h('tr', null, h('td', null, j.part || 'What this is, and what has been going on', j.lines ? h('span', { class: 'soft' }, `, ${T.count(j.lines.length, 'line')}${j.goes > 1 ? ` in ${T.num(j.goes)} goes` : ''}`) : ''), h('td', null, `${T.money(j.dollars)}, ${j.minutes} minutes`), h('td', null, j.last ? [T.money(j.last.cost), ', ', when(j.last.when)] : 'not done before'))))),
      plan.jobs.length > 0 && h('p', null, 'It can cost ', h('strong', null, `about ${T.money(plan.most)}`), ' at the most. ', h('span', { class: 'soft' }, T.NOTE_COST)),
      kind === 'check' && h('label', { class: 'agree' }, h('input', { type: 'checkbox', checked: args.again, onchange: e => { args.again = e.target.checked; load(); } }), 'Try every line again, also those that have an answer'),
      plan.first_build && h('p', { class: 'card note' }, 'What the pages say, an AI does on this computer. So read them before you go on, all of them, if you haven’t written them yourself.'),
      plan.error && h('p', { class: 'card bad' }, inl(plan.no_worker ? 'There is no Claude Code on this computer. Get it from https://code.claude.com, start `claude` once and sign in. Or type another command below: any that reads a message and prints an answer will do.' : plan.error)),
      h('p', null, w ? [`By `, h('strong', null, w.name), w.model ? `, model ${w.model}.` : ', with the model that it chooses by itself.'] : ''),
      h('details', plan.error ? { open: true } : null, h('summary', null, 'Another worker or model'), h('p', null, h('label', { for: 'wm' }, 'Model'), mod), h('p', null, h('label', { for: 'wc' }, 'Command'), cmd), h('p', { class: 'soft small' }, 'It is remembered for the next time in this project.')),
      plan.trust && h('div', { class: 'card note' }, h('p', null, 'This command comes from ', h('code', null, 'canon/canon.json'), ' in this folder, and runs on this computer:'), h('pre', null, plan.trust), tick('trust', 'I have looked at it, and it may run')),
      plan.replace.length > 0 && h('div', { class: 'card note' }, replaceText(plan.replace), plan.saved.length > 0 && h('p', null, 'If the software has saved that itself, the next build won’t have it.'), plan.storage && h('p', null, 'The pack Storage tells the builder to save things where the next build finds them. ', btn('Copy that pack', async e => { try { await call('keep', { name: 'storage', part: plan.saved[0] }); poll(); load(); } catch (x) { err.replaceChildren(h('p', { class: 'card bad' }, x.message)); } })), tick('replace', 'Keep it with the old build, and put the new one in its place')),
      kind === 'build' && plan.jobs.length > 0 && h('p', { class: 'soft small' }, 'What is there now is replaced only when the new one is finished. It is kept, and one step brings it back.')
    ].flat(5).filter(Boolean));
    ready();
  };
  start.addEventListener('click', async () => { start.disabled = true; try { await call('start', { ...args, mark: plan.mark, agree: { cost: true, trust: agree.trust, replace: agree.replace } }); d.close(); poll(); } catch (e) { if (e.again) await load(); err.replaceChildren(h('p', { class: 'card bad' }, inl(e.message))); if (!e.again) ready(); } });
  document.body.append(d); d.showModal(); await load(); if (!start.disabled) start.focus();
}

// --- the list of projects, and opening one
function projectList(done) {
  const list = h('div', null, h('p', { class: 'soft' }, 'Looking…')), err = h('div', { role: 'alert' }), what = h('input', { type: 'text', 'aria-label': 'Folder or address', placeholder: 'A folder, or https://github.com/NAME/PROJECT' }), look = h('div');
  const fail = e => err.replaceChildren(h('p', { class: 'card bad' }, inl(e.message)));
  const openIt = async w => { err.replaceChildren(); try { const r = await call('open', { what: w }, 'app'); location.href = `/p/${r.id}/`; } catch (e) { fail(e); } };
  const load = async () => { try { const { projects } = await call('projects', {}, 'app'); list.replaceChildren(...projects.map(p => h('div', { class: 'proj' }, h('span', { class: 'grow' }, h('a', { href: `/p/${p.id}/`, 'aria-current': p.id === id ? 'true' : null }, h('strong', null, p.name)), ' ', h('span', { class: 'soft small' }, p.place), h('br'), p.how, p.changed ? [', last changed ', when(p.changed)] : ''), p.open && p.id !== id ? btn('Close', async () => { if (p.busy && !confirm('Something is being built or checked there. Closing stops it.')) return; try { await call('close', { id: p.id }, 'app'); load(); } catch (e) { fail(e); } }, { title: 'Stops what is going on there. The others stay as they are', 'aria-label': 'Close ' + p.name }) : '', btn('Take off the list', async () => { try { await call('forget', { id: p.id }, 'app'); load(); } catch (e) { fail(e); } }, { class: 'plain small', title: 'Deletes nothing', 'aria-label': `Take ${p.name} off the list` })))); } catch (e) { fail(e); } };
  const browse = async folder => {
    try {
      const b = await call('browse', { folder }, 'app'), nm = h('input', { type: 'text', 'aria-label': 'Name of the new folder', placeholder: 'Name of a new folder' });
      look.replaceChildren(h('div', { class: 'card' }, h('p', null, h('code', null, b.folder)), h('div', { class: 'acts' }, btn('Use this folder', () => openIt(b.folder), { class: 'main' }), b.up && btn('↑ Up', () => browse(b.up))), h('div', null, b.folders.map(f => h('div', null, btn(f.name + '/', () => browse(f.path), { class: 'plain' }), f.described ? h('span', { class: 'soft small' }, ' has a description') : ''))), !b.folders.length && h('p', { class: 'soft' }, 'There are no folders in it.'),
        h('form', { class: 'acts', onsubmit: async e => { e.preventDefault(); try { const r = await call('makeFolder', { folder: b.folder, name: nm.value.trim() }, 'app'); openIt(r.folder); } catch (x) { fail(x); } } }, nm, h('button', { type: 'submit' }, 'Make it and use it'))));
      look.querySelector('button')?.focus();
    } catch (e) { fail(e); }
  };
  load();
  return [list, h('h2', null, mode === 'list' ? 'Which folder would you like to use?' : 'Open another'), h('p', { class: 'soft small' }, 'A folder on this computer, to work in. Or the address of a git repository, to look at and follow.'), h('form', { class: 'acts', onsubmit: e => { e.preventDefault(); openIt(what.value); } }, what, h('button', { type: 'submit' }, 'Open'), btn('Look through the folders', () => browse())), err, look];
}
const projectsDialog = () => dialog('Projects', projectList(), []);

// --- starting with nothing
function beginning() {
  const v = S.view;
  if (v.missing) return [h('h1', null, v.name), v.kind === 'repo' && lookingNote(), h('p', null, S.fetching || !v.fetch_failed ? 'Fetching it…' : '')];
  if (v.choose) return [h('h1', null, 'Which page is about the whole?'), h('p', null, 'There is more than one that it could be. Choose the one to read first.', v.kind === 'repo' ? ' The app remembers it for you.' : ' It is written down in canon/canon.json.'), v.choose.map(p => h('div', { class: 'proj' }, h('span', { class: 'grow' }, h('strong', null, v.pages[p].title), ' ', h('code', null, p), h('br'), h('span', { class: 'soft' }, T.plain(T.openingOf(v.pages[p].text)))), btn('Choose', safely(async () => { await call('first', { page: p }); await poll(); goTo(''); }), { 'aria-label': 'Choose ' + p })))];
  if (v.kind === 'repo') return [h('h1', null, v.name), lookingNote(), h('p', null, 'There is no description in this repository: no folder canon/ with pages in it.')];
  const box = h('textarea', { id: 'what', 'data-was': '', placeholder: 'A web page that tells me which of my houseplants needs watering today.' });
  return h('div', { class: 'start' }, v.problem && h('p', { class: 'card bad' }, inl(v.problem)), v.empty?.software && h('p', { class: 'card note' }, 'There is software in this folder, and no description of it. Nothing that is there will be touched.'),
    h('div', { class: 'ask' }, h('form', { onsubmit: safely(async e => { e.preventDefault(); if (!box.value.trim()) return box.focus(); await call('new', { sentence: box.value }); box.value = ''; box.blur(); await poll(); goTo(S.view.first); }) }, h('h1', null, h('label', { for: 'what' }, 'What would you like to make?')), box, h('p', { class: 'soft small' }, 'A sentence or two is enough. It becomes the first page, and you can change it at any time.'), h('button', { type: 'submit', class: 'main' }, 'Write it down')),
      h('div', { class: 'card' }, h('ol', null, h('li', null, 'You write down what you want.'), h('li', null, 'An AI builds it.'), h('li', null, 'Every line then shows whether it is true.')), h('p', null, 'If something isn’t as you like it, you change the words and not the code.'), btn('Look at an example', safely(example)))));
}
async function example() {
  const r = await call('example', {}, 'app');
  dialog('An example', [h('p', null, 'This is the whole description of a small website. From this, an AI wrote a page with a sign, a dog, three things in the oven and directions by puddle.'), h('div', { class: 'card' }, prose(r.text)), h('p', { class: 'soft' }, 'After a check, each of its four points has an answer beside it: true, not true, or can’t tell. A point with more points under it counts as one.')], []);
}

// --- keeping up with what others do
let polling = null;
function poll() { return (polling ??= pull().finally(() => { polling = null; })); }
async function pull() {
  let r;
  try { r = await call('view', { mark: S.mark }); }
  catch (e) { if (!S.gone) { S.gone = e.message; if (S.view) tell(e.message, { bad: true }); else root.replaceChildren(h('p', { class: 'wait' }, e.message)); } return; }
  if (S.gone) { S.notices = S.notices.filter(n => n.text !== S.gone); S.gone = null; if (S.view) drawNotices(); }
  const before = S.live, first = !S.view; S.live = r.live; S.now = Date.parse(r.now); S.opened = r.opened; const fetching = S.fetching; if (S.fetching !== r.fetching) { S.fetching = r.fetching; }
  if (r.view) { S.view = r.view; S.mark = r.mark; S.newAt = Math.min(S.newAt, r.view.new.count - 1); }
  if (first) for (const j of r.view.found || []) tell(`${T.cap(j.kind)} ${j.number}${j.part ? ` of ${j.part}` : ''} was cut off. ${j.why}`, { closed: () => call('found').catch(() => {}) });
  for (const j of before) if (!r.live.some(x => x.number === j.number)) {
    const e = S.view.jobs.find(x => x.number === j.number); if (!e) continue;
    S.notices = S.notices.filter(n => n.part !== e.part || !n.part); const beside = S.view.parts.find(p => p.beside === e.part), n = `${T.cap(e.kind)}${e.part ? ' of ' + e.part : ''}`;
    if (e.state !== 'done') tell(`${n} ${DONE[e.state]}. ${e.why} Cost: ${T.money(e.cost)}.`, { bad: e.state === 'failed' });
    else tell(`${n} is done. ${e.why} Cost: ${T.money(e.cost)}. ${T.NOTE_COST}${beside ? ` ${beside.name} lies beside it. Check that too, because something in it may have stopped working.` : ''}`, e.part && partNamed(e.part) ? { part: e.part, act: e.kind === 'build' && e.in_use ? ['See what the builder wrote', () => goTo(partNamed(e.part).page)] : null } : {});
  }
  if (r.view || first) draw(); else { drawStrip(); if (fetching !== S.fetching && ['overview'].includes(route().a)) content(); }
}

addEventListener('hashchange', () => { if (S.view) { const e = S.edit; if (e && e.page !== route().page) S.edit = null; S.notices = S.notices.filter(n => n.bad || n.link); drawNotices(); show(); } });
addEventListener('beforeunload', e => { if (S.edit && S.edit.text !== T.normal(S.edit.base ?? S.edit.text)) e.preventDefault(); });
addEventListener('resize', () => { if (S.view && document.getElementById('side')) drawSide(); });
addEventListener('keydown', e => { if (e.key === 'Escape' && document.getElementById('side')?.classList.contains('open')) { side(false); document.getElementById('menu').focus(); } });

if (mode === 'list' || mode === 'gone') {
  document.title = 'Canon: projects';
  root.replaceChildren(h('main', { class: 'start', id: 'main' }, h('h1', null, 'Projects'), mode === 'gone' && h('p', { class: 'card note' }, 'This project isn’t open any more. Choose it below, or open it again.'), projectList()));
} else if (copy) {
  try { S.view = await (await fetch('project.json')).json(); S.now = Date.now(); draw(); show(); }
  catch { root.replaceChildren(h('p', { class: 'wait' }, 'The file project.json can’t be read. A copy like this has to be served by a web server, and doesn’t open from the disk.')); }
} else {
  await poll(); if (S.view) show();
  const tick = async () => { if (!document.hidden) await poll(); setTimeout(tick, S.gone ? 3000 : 1000); };
  setTimeout(tick, 1000); document.addEventListener('visibilitychange', () => { if (!document.hidden) poll(); });
}
