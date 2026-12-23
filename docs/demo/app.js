/* The window. It also shows a copy made with `canon share`, which has project.json and nothing running. */
'use strict';
const TOKEN = document.querySelector('meta[name=canon-token]').content;
const COPY = !TOKEN;
const $ = (s) => document.querySelector(s);
const esc = md.esc;
const view = $('#view');
const dialog = $('#dialog');

let S = null;            // the snapshot of the project in view
let route = {};
let last = '';
let editing = null;      // { page, text, base, conflict }
const open = new Set();  // answers and changes that are unfolded
const typed = {};        // what somebody has typed and not yet sent
let changes = null;
let message = '';
let projects = null;
let browsing = null;
let freshAt = -1;
let scrollTo = null;

const STATE = { never_built: ['○', 'never built'], changed: ['✎', 'changed since it was built'], perhaps_changed: ['≈', 'perhaps changed: the page about the whole did'], not_checked: ['◔', 'built and not checked'], not_true: ['✗', 'something not true'], to_look_at: ['?', 'something to look at yourself'], done: ['✓', 'done'], unknown: ['', 'not known'] };
const money = (c) => (c === null || c === undefined ? 'not known' : '$' + (c < 0.01 && c > 0 ? c.toFixed(4) : c.toFixed(2)));
const day = (t) => (t ? new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '');
const when = (t) => (t ? new Date(t).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '');
const ago = (t) => { const s = Math.max(0, Math.round((Date.now() - Date.parse(t)) / 1000)); return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${s % 60} s`; };
const sign = (s) => (s ? `<span class="sign ${s}" title="${STATE[s][1]}" aria-label="${STATE[s][1]}">${STATE[s][0]}</span>` : '<span class="sign"></span>');
const btn = (act, label, data = {}, cls = '') => `<button type="button" class="${cls}" data-act="${act}" data-key="${esc(act + Object.values(data).join('|'))}" ${Object.entries(data).map(([k, v]) => `data-${k}="${esc(v)}"`).join(' ')}>${label}</button>`;
const link = (to, label, cls = '') => `<a class="${cls}" href="${href(to)}">${label}</a>`;
const href = (to) => '#/' + (to === 'projects' ? 'projects' : `p/${route.id || (S && S.id) || '-'}/${to}`);
const pageHref = (p) => href('page/' + p.split('/').map(encodeURIComponent).join('/'));
const can = () => !COPY && S && !S.looking;

async function api(op, args = {}, project = route.id) {
  if (COPY) throw new Error('This is a copy to look at.');
  const r = await fetch('/api/' + op, { method: 'POST', headers: { 'content-type': 'application/json', 'x-canon-token': TOKEN }, body: JSON.stringify({ args, project: project === '-' ? undefined : project }) });
  const o = await r.json();
  if (!r.ok) {
    if (o.stale) location.reload(); // the app was started again
    const e = new Error(o.error); Object.assign(e, o); throw e;
  }
  return o;
}

function parseRoute() {
  const h = location.hash.replace(/^#\/?/, '');
  if (h === 'projects') return { view: 'projects', id: route.id };
  const m = h.match(/^p\/([^/]+)\/?([^/]*)\/?(.*)$/);
  if (!m) return { view: '', id: undefined };
  let arg = m[3];
  try { arg = decodeURIComponent(arg); } catch { /* as written */ }
  return { id: m[1] === '-' ? undefined : m[1], view: m[2], arg };
}

let loading = 0;
async function load(opened) {
  const mine = ++loading;
  let s;
  try {
    if (COPY) s = S || await (await fetch('project.json')).json();
    else s = await api('snapshot', { opened: !!opened });
  } catch (e) {
    if (mine !== loading) return;
    if (route.view === 'projects') { render(); return; }
    view.innerHTML = `<div class="column"><p class="error">${esc(e.message === 'Failed to fetch' ? "The app isn't running any more. Start it again with: canon" : e.message)}</p><p>${link('projects', 'Projects')}</p></div>`;
    $('#top').innerHTML = link('projects', 'Projects', 'name');
    last = '';
    return;
  }
  if (mine !== loading) return;
  const pagesNow = (x) => (x && x.pages ? Object.values(x.pages).map((p) => p.hash).join() : '');
  if (route.view === 'changes' && S && pagesNow(S) !== pagesNow(s)) fetchChanges();
  S = s;
  const now = JSON.stringify(S) + location.hash;
  if (now !== last) { last = now; render(); }
}

function render() {
  if (!S) return;
  document.title = S.name + ' · Canon';
  header();
  tree();
  const a = document.activeElement;
  // never take away what somebody is typing
  if (editing && view.querySelector('textarea.editor')) return;
  if (a && view.contains(a) && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName) && view.dataset.hash === location.hash) return;
  const key = a && a.dataset && a.dataset.key;
  const y = view.scrollTop;
  view.innerHTML = `<div class="column">${banner()}${body()}</div>`;
  if (view.dataset.hash === location.hash) view.scrollTop = y; else view.scrollTop = 0;
  view.dataset.hash = location.hash;
  if (key) { const el = view.querySelector(`[data-key="${CSS.escape(key)}"]`); if (el) el.focus({ preventScroll: true }); }
  if (scrollTo !== null) {
    const el = view.querySelector(`[data-block="${scrollTo}"]`);
    if (el) { el.scrollIntoView({ block: 'center' }); scrollTo = null; }
  }
}

function header() {
  const n = S.next;
  const w = S.working || [];
  $('#top').innerHTML = `<button type="button" id="menu" data-act="menu" aria-label="Pages">☰</button>
    ${COPY ? `<a class="name" href="${href('')}">${esc(S.name)}</a>` : `<a class="name" href="#/projects" title="Projects">${esc(S.name)} ▾</a>`}
    <div class="next">${n ? `<span>${esc(n.sentence)}</span> ${btn('next', esc(n.label), {}, 'primary')}` : ''}</div>
    ${w.length ? `<span>${link('work', `⏳ ${esc(w.map((j) => j.kind + ' ' + (j.part || '')).join(', '))} <span data-since="${w[0].started || ''}"></span>`)} ${btn('stop', 'Stop')}</span>` : ''}
    ${S.kind === 'project' ? `${link('', 'How it stands')} ${link('changes', 'Changes')} ${link('cost', 'Cost ' + money(S.cost))}` : ''}`;
  tick();
}

function tree() {
  const t = $('#tree');
  if (!S.pages) { t.innerHTML = ''; t.hidden = true; return; }
  t.hidden = false;
  const current = route.view === 'page' ? route.arg : route.view === 'edit' ? route.arg : null;
  const fresh = (p) => S.pages[p].fresh.length || S.pages[p].children.some(fresh);
  const node = (p) => `<li><a href="${pageHref(p)}" ${p === current ? 'aria-current="page"' : ''}>${sign(S.pages[p].sign)}<span>${esc(S.pages[p].title)}</span>${fresh(p) ? '<span class="dot" title="Something new">●</span>' : ''}</a>${S.pages[p].children.length ? `<ul>${S.pages[p].children.map(node).join('')}</ul>` : ''}</li>`;
  const packs = S.roots.filter((p) => p.startsWith('packs/'));
  const others = S.roots.filter((p) => !p.startsWith('packs/'));
  const y = t.scrollTop;
  const html = `<ul>${others.map(node).join('')}</ul>${packs.length ? `<h2>Packs</h2><ul>${packs.map(node).join('')}</ul>` : ''}`;
  if (t.dataset.html !== html) { t.innerHTML = html; t.dataset.html = html; t.scrollTop = y; }
}

function banner() {
  let h = '';
  if (COPY) h += `<div class="banner">This is a copy to look at, from ${day(S.shared)}. Get Canon at <a href="${esc(S.from)}">${esc(S.from)}</a>.</div>`;
  else if (S.looking) {
    const f = S.fetch || {};
    h += `<div class="banner">Only for looking: nothing here can be changed, built, checked or started. To work on it, get a folder of your own with <code>git clone ${esc(S.where)}</code> and run <code>canon</code> in it.
      <div class="tools">${f.busy ? 'Fetching…' : f.at ? 'Fetched ' + when(f.at) : 'Not fetched yet'} ${btn('fetch', 'Fetch now')}
      ${f.branches && f.branches.length > 1 ? `<label>Branch <select data-act="branch" data-key="branch">${f.branches.map((b) => `<option ${b === f.branch ? 'selected' : ''}>${esc(b)}</option>`).join('')}</select></label>` : ''}</div>
      ${f.error ? `<div class="error">${esc(f.error)}</div>` : ''}</div>`;
    if (S.kind === 'project' && !S.hasRecords) h += '<div class="banner">The app doesn\'t know what was built here and what is true.</div>';
  }
  if (message) h += `<div class="banner error" role="alert">${esc(message)} ${btn('dismiss', 'Close', {}, 'plain')}</div>`;
  return h;
}

function body() {
  if (route.view === 'projects') return projectsView();
  if (S.kind === 'unfetched') return `<h1>${esc(S.name)}</h1><p>${S.fetch && S.fetch.error ? "It couldn't be fetched." : 'Fetching it…'}</p>`;
  if (route.view === 'look') return example();
  if (S.kind !== 'project') return startView();
  if (route.view === 'page') return S.pages[route.arg] ? pageView(route.arg) : missing(route.arg);
  if (route.view === 'edit') return editView(route.arg);
  if (route.view === 'changes') return changesView();
  if (route.view === 'cost') return costView();
  if (route.view === 'job') return jobView(+route.arg);
  if (route.view === 'work') return workView();
  return standing();
}

// ---- starting with nothing ----
function askForm(label) {
  return `<h1>${label}</h1><textarea class="ask" id="sentence" data-key="sentence" aria-label="${label}" placeholder="A sentence or two">${esc(typed.sentence || '')}</textarea>
  <p>${btn('new', 'Make the first page', {}, 'primary')}</p>`;
}
function startView() {
  if (S.kind === 'other') return projectsView('This folder has nothing to do with software. Which folder would you like to use?');
  if (S.kind === 'nothing') return '<p>There is no description in this repository.</p>';
  return `${S.kind === 'software' ? '<p class="banner">There is software in this folder and no description of it. Nothing which is there will be touched.</p>' : ''}
  ${askForm('What would you like to make?')}
  <p class="small">You write down what you want.<br>An AI builds it, and every line then shows whether it is true.<br>If something isn't as you like it, you change the words and not the code.</p>
  <p><a href="${href('look')}">Look at an example</a></p>`;
}
function example() {
  return `<p><a href="${href('')}">← Back</a></p><h1>Bakery</h1><p class="small">An example of a description. An AI builds a website from it.</p>
  <div class="card">${md.html('A website for a bakery that only opens when it rains.\n\n- It says whether the bakery is open.\n  - In the rain, the sign says exactly OPEN. Firm.\n- It shows what is in the oven.\n  - Puddle buns.\n  - Thunder loaf.\n- It tells you how to get there.\n  - By puddle, never by map.', (h, t) => t)}</div>`;
}

// ---- how it stands ----
function standing() {
  const m = S.summary;
  const stat = (n, label, cls = '') => `<span><b class="${cls}">${n}</b>${label}</span>`;
  if (!S.first) return `<h1>Which page is about the whole?</h1><p>It isn't clear from the pages. Choose it${can() ? ' and the app writes it into canon.json' : ''}.</p>${Object.keys(S.pages).filter((p) => !p.includes('/')).map((p) => `<p>${btn('first', esc(S.pages[p].title + ' (' + p + ')'), { page: p })}</p>`).join('')}`;
  const whole = S.parts.find((p) => p.whole) || (S.parts.length === 1 ? S.parts[0] : null);
  return `<h1>${esc(S.name)}</h1><p>${md.inline(S.about, (h, t) => pageLink(S.first, h, t))}</p>
  <p>${link('page/' + encodeURIComponent(S.first), 'Read the first page')}</p>
  ${S.hasRecords || !S.looking ? `<div class="stats">${stat(`${m.built} of ${m.parts}`, m.parts === 1 ? 'part built' : 'parts built')}${stat(m.true, 'lines true', 'true')}${stat(m.not_true, 'not true', m.not_true ? 'not_true' : '')}${stat(m.cannot_tell, "can't tell")}${stat(m.accepted, 'accepted')}${stat(m.untried, 'not tried')}${stat(money(S.cost), 'cost')}</div>` : ''}
  ${freshBar()}
  ${can() ? `<div class="tools">${btn('plan', 'Build', { kind: 'build' })} ${btn('plan', 'Check', { kind: 'check' })} ${S.parts.length === 1 && S.parts[0].build ? btn('run', 'Open', { part: S.parts[0].name }) : ''}</div>${softwareHtml()}` : ''}
  ${S.parts.length > 1 ? `<h2>Parts</h2><div class="scroll"><table><tr><th>Part</th><th>How it stands</th><th>Cost</th><th></th></tr>${S.parts.map((p) => `<tr><td>${link('page/' + encodeURIComponent(p.page), esc(p.name) + (p.whole ? ' (the whole)' : ''))}</td><td>${sign(p.state === 'unknown' ? null : p.state)} ${esc(p.why)}</td><td>${money(p.cost)}</td><td>${can() && p.build && p.start ? btn('run', 'Open', { part: p.name }) : ''}</td></tr>`).join('')}</table></div>` : ''}
  <h2>What this is, and what has been going on</h2>
  ${S.explanation ? `<div class="card"><div class="text">${esc(S.explanation.text || '')}</div><div class="small">A worker said this on ${day(S.explanation.at)}.</div></div>` : `<p class="small">No worker has explained it yet.${COPY ? '' : ' It costs money, so you are asked first.'}</p>`}
  ${COPY ? '' : `<p>${btn('plan', 'Explain', { kind: 'explain' })}</p>`}
  ${whole && whole.notes && S.parts.length === 1 ? notes(whole) : ''}`;
}
const freshBar = () => (S.fresh && S.fresh.lines ? `<div class="banner tools">${S.fresh.lines} new ${S.fresh.lines === 1 ? 'line' : 'lines'} since last time. ${btn('fresh', 'Next one')} ${btn('seen', 'Seen')}</div>` : '');
const notes = (p) => `<h2>The builder's notes${S.parts.length > 1 ? ': ' + esc(p.name) : ''}</h2><div class="card">${md.html(p.notes, (h, t) => t)}</div>`;

function softwareHtml() {
  return Object.entries(S.software || {}).map(([part, s]) => `<div class="card"><b>${esc(part)}</b>: ${s.running ? 'running' : 'it has ended'}. ${s.url && s.running ? `<a href="${esc(s.url)}" target="_blank" rel="noopener">${esc(s.url)}</a>` : ''} ${s.running ? btn('close', 'Stop it', { part }) : ''}${s.output ? `<pre>${esc(s.output)}</pre>` : ''}</div>`).join('');
}

// ---- a page ----
function resolve(from, h) {
  if (/^[a-z][a-z0-9+.-]*:/i.test(h) || h.startsWith('#') || h.startsWith('/')) return null;
  const bits = from.split('/').slice(0, -1);
  let p = h.split('#')[0];
  try { p = decodeURIComponent(p); } catch { /* as written */ }
  for (const s of p.split('/')) {
    if (s === '..') { if (!bits.length) return null; bits.pop(); } else if (s && s !== '.') bits.push(s);
  }
  const r = bits.join('/');
  return r.endsWith('.md') ? r : null;
}
function pageLink(from, h, inner) {
  if (/^(https?:|mailto:)/i.test(h)) return `<a href="${esc(h)}" target="_blank" rel="noopener noreferrer">${inner}</a>`;
  const p = resolve(from, h);
  if (p && S.pages[p]) return `<a href="${pageHref(p)}">${inner}</a>`;
  if (p) return `<a class="dead" href="${pageHref(p)}" title="There is no page ${esc(p)}">${inner}</a>`;
  return `<span title="${esc(h)}">${inner}</span>`;
}

function missing(p) {
  const pack = p.match(/^packs\/([\w-]+)\.md$/);
  return `<h1>There is no page ${esc(p)}</h1>${can() ? `${pack ? `<p>Canon has a pack with that name. ${btn('pack', 'Copy it here', { name: pack[1] })}</p>` : ''}<p>${btn('write', 'Write this page', { page: p }, 'primary')}</p><p class="small">The file is there once you have saved it.</p>` : '<p>A link leads here, and nothing has been written.</p>'}`;
}

const answerClass = (a) => (a.accepted ? 'accepted' : !a.tried ? 'untried' : a.answer === true ? 'true' : a.answer === false ? 'not_true' : 'cannot_tell');
const answerWord = (a) => ({ accepted: 'accepted', untried: 'not tried', true: '✓ true', not_true: '✗ not true', cannot_tell: "? can't tell" }[answerClass(a)]);
const words = (a) => (a.accepted ? 'Accepted' : a.answer === true ? 'True' : a.answer === false ? 'Not true' : "Can't tell");

function badge(page, i) {
  const a = S.pages[page].answers[i];
  if (!a || (S.looking && !S.hasRecords)) return '';
  return `<button type="button" class="badge ${answerClass(a)}" data-act="answer" data-block="${i}" data-key="badge${i}" aria-expanded="${open.has(page + i)}" title="Line ${a.number} of ${esc(a.part)}">${a.number} · ${answerWord(a)}</button>`;
}
function details(page, i) {
  const a = S.pages[page].answers[i];
  if (!a || !open.has(page + i)) return '';
  const k = 'why:' + page + ':' + i;
  return `<div class="answer"><div class="small">Line ${a.number} of ${esc(a.part)}</div>
    ${a.tried ? `<b>${words(a)}.</b> <span class="text">${esc(a.saw || 'Nothing was said about what was tried.')}</span>${a.check ? ` <span class="small">(check ${a.check}, of build ${a.build})</span>` : ''}` : `<b>Not tried</b>${a.built ? ' since it was changed or built.' : '. It has not been built.'}`}
    ${a.accepted ? `<div>Accepted as it is: <span class="text">${esc(a.accepted)}</span></div>` : ''}
    ${a.before ? `<div class="small">Before, with build ${a.before.build}: ${words(a.before)}. ${esc(a.before.saw || a.before.accepted || '')}</div>` : ''}
    ${can() ? `<div class="row">${btn('edit', 'Change the line', { page, block: i })} ${btn('plan', 'Build the part again', { kind: 'build', part: a.part })} ${a.built && !a.accepted && a.answer !== true ? `<input type="text" data-key="${esc(k)}" data-typed="${esc(k)}" value="${esc(typed[k] || '')}" placeholder="Why is it fine as it is?" aria-label="Reason">${btn('accept', 'Accept it', { part: a.part, number: a.number, typed: k })}` : ''}</div>` : ''}
  </div>`;
}

function pageView(path) {
  const pg = S.pages[path];
  const L = (h, t) => pageLink(path, h, t);
  const blocks = md.parse(pg.text);
  const fresh = (i) => (pg.fresh.includes(i) ? ' fresh' : '');
  let out = '';
  let group = null; // { tag, quote }
  const close = () => {
    if (!group) return;
    out += group.tag === 'table' ? '</table></div>' : `</${group.tag}>`;
    group = null;
  };
  let quote = 0;
  const setQuote = (q) => {
    if (q === quote) return;
    close();
    while (quote < q) { out += '<blockquote>'; quote++; }
    while (quote > q) { out += '</blockquote>'; quote--; }
  };
  blocks.forEach((b, i) => {
    setQuote(b.quote);
    if (b.type === 'item') {
      const tag = b.ordered ? 'ol' : 'ul';
      if (!group || group.tag !== tag) { close(); out += `<${tag} class="lines" ${b.ordered ? `start="${parseInt(b.marker, 10)}"` : ''}>`; group = { tag }; }
      out += `<li class="line${fresh(i)}" data-block="${i}">${badge(path, i)}${md.itemHtml(b.raw, L)}${details(path, i)}</li>`;
      return;
    }
    if (b.type === 'row' || b.type === 'tablehead') {
      if (!group || group.tag !== 'table') { close(); out += `<div class="scroll"><table><tr>${b.header.map((c) => `<th>${md.inline(c, L)}</th>`).join('')}<th></th></tr>`; group = { tag: 'table' }; }
      if (b.type === 'row') {
        out += `<tr class="${fresh(i)}" data-block="${i}">${b.cells.map((c) => `<td>${md.inline(c, L)}</td>`).join('')}<td class="ans">${badge(path, i)}</td></tr>`;
        const d = details(path, i);
        if (d) out += `<tr><td colspan="${b.cells.length + 1}">${d}</td></tr>`;
      }
      return;
    }
    close();
    if (b.type === 'heading') out += `<h${b.level} data-block="${i}">${md.inline(b.raw, L)}</h${b.level}>`;
    else if (b.type === 'code') out += `<div class="line${fresh(i)}" data-block="${i}">${badge(path, i)}<pre><code>${esc(b.code)}</code></pre>${details(path, i)}</div>`;
    else out += `<p class="line${fresh(i)}" data-block="${i}">${badge(path, i)}${md.inline(b.raw, L)}</p>${details(path, i)}`;
  });
  setQuote(0);
  close();
  const part = S.parts.find((p) => !p.whole && p.page === path) || S.parts.find((p) => p.page === path);
  const count = () => {
    const below = [];
    const go = (q) => { below.push(...Object.values(S.pages[q].answers)); S.pages[q].children.forEach(go); };
    go(path);
    if (!below.length || (S.looking && !S.hasRecords)) return '';
    const n = (c) => below.filter((a) => answerClass(a) === c).length;
    return `${n('true')} true · ${n('not_true')} not true · ${n('cannot_tell')} can't tell · ${n('untried')} not tried${n('accepted') ? ` · ${n('accepted')} accepted` : ''}${pg.children.length ? ' (with the pages below)' : ''}`;
  };
  return `<div class="tools">${sign(pg.sign)}<span>${pg.sign ? STATE[pg.sign][1] + '. ' : ''}${count()}</span></div>
  <div class="tools">${can() ? `${btn('edit', 'Edit', { page: path })}
    ${part ? `${btn('plan', part.whole ? 'Build what needs it' : 'Build', part.whole || path === S.first ? { kind: 'build' } : { kind: 'build', part: part.name })} ${btn('plan', 'Check', { kind: 'check', part: part.name })} ${part.build && part.start ? btn('run', 'Open', { part: part.name }) : ''}` : ''}
    ${part && !part.whole && S.parts.length > 1 ? btn('plan', 'All that need building', { kind: 'build' }) : ''}
    ${part ? '' : `${btn('plan', 'Build what needs it', { kind: 'build' })} ${btn('plan', 'Check what needs it', { kind: 'check' })}`}` : ''}</div>
  ${freshBar()}${part && can() ? softwareHtml() : ''}
  <article>${out || '<p class="small">This page is empty.</p>'}</article>
  ${part && part.notes ? notes(part) : ''}`;
}

function editView(path) {
  if (!can()) return missing(path);
  if (!editing || editing.page !== path) {
    const pg = S.pages[path];
    const name = path.split('/').pop().slice(0, -3).replace(/-/g, ' ');
    editing = { page: path, text: pg ? pg.text : `# ${name[0].toUpperCase() + name.slice(1)}\n\n`, base: pg ? pg.hash : null };
  }
  const c = editing.conflict;
  return `<h2>${esc(path)}</h2>
  ${c ? `<div class="card"><p class="error">The page was changed elsewhere while you were editing it. Neither version is lost: theirs is in the file, and yours is below (also kept in ${esc(c.kept)}). Bring over what you want from theirs, then press Save again.</p><details open><summary>The page as it is now</summary><pre>${esc(c.current)}</pre></details></div>` : ''}
  <textarea class="editor" id="editor" data-key="editor" aria-label="The text of the page">${esc(editing.text)}</textarea>
  <div class="tools">${btn('save', 'Save', {}, 'primary')} ${btn('cancel', 'Cancel')} <span>Ctrl+S saves. A link to a page that isn't there yet, such as [Menu](menu.md), is how you add one.</span></div>`;
}

// ---- changes ----
function wordDiff(a, b) {
  const x = a.split(/(\s+)/);
  const y = b.split(/(\s+)/);
  if (x.length * y.length > 4e5) return `<del>${esc(a)}</del> <ins>${esc(b)}</ins>`;
  const t = Array.from({ length: x.length + 1 }, () => new Array(y.length + 1).fill(0));
  for (let i = x.length - 1; i >= 0; i--) for (let j = y.length - 1; j >= 0; j--) t[i][j] = x[i] === y[j] ? t[i + 1][j + 1] + 1 : Math.max(t[i + 1][j], t[i][j + 1]);
  let out = '';
  let i = 0;
  let j = 0;
  while (i < x.length || j < y.length) {
    if (i < x.length && j < y.length && x[i] === y[j]) { out += esc(x[i]); i++; j++; } else if (j < y.length && (i >= x.length || t[i][j + 1] >= t[i + 1][j])) { out += `<ins>${esc(y[j++])}</ins>`; } else out += `<del>${esc(x[i++])}</del>`;
  }
  return out;
}
function changesView() {
  const c = COPY ? S.changes : changes;
  if (!c) return '<h1>Changes</h1><p>Looking…</p>';
  if (c.none) return `<h1>Changes</h1><p>${esc(c.none)}</p>`;
  return `<h1>Changes</h1>${freshBar()}${c.list.length ? '' : '<p>Nothing has changed.</p>'}${c.list.map((e) => `<div class="card">
    ${btn('change', `${open.has(e.id) ? '▾' : '▸'} ${esc(e.when ? when(e.when) + ' · ' : '')}${esc(e.text.split('\n')[0])}`, { id: e.id }, 'plain')}
    <div class="small">${e.pages.map((g) => (S.pages[g.page] ? link('page/' + encodeURIComponent(g.page), esc(g.page)) : esc(g.page))).join(', ')}${e.built ? ' · what was built changed' : ''}</div>
    ${open.has(e.id) ? `${e.text.includes('\n') ? `<div class="text small">${esc(e.text.split('\n').slice(1).join('\n').trim())}</div>` : ''}${e.pages.map((g) => `<h3>${esc(g.page)}</h3>${g.came.map((l) => `<p class="text"><ins>+ ${esc(l)}</ins></p>`).join('')}${g.went.map((l) => `<p class="text"><del>− ${esc(l)}</del></p>`).join('')}${g.different.map((d) => `<p class="text">${wordDiff(d.old, d.new)}</p>`).join('')}`).join('')}` : ''}
  </div>`).join('')}`;
}

// ---- cost, jobs, work ----
function costView() {
  const list = S.jobs.filter((j) => j.started || j.kind === 'build').sort((a, b) => b.number - a.number);
  return `<h1>What it has cost</h1><p>All together: <b>${money(S.cost)}</b>${S.unknownCost ? `, and ${S.unknownCost} more whose cost is not known` : ''}.</p>
  <p class="small">This is what the worker reports. With a subscription it counts towards that.</p>
  <div class="scroll"><table><tr><th>No.</th><th>What</th><th>When</th><th>How it went</th><th>Cost</th><th></th></tr>${list.map((j) => `<tr><td>${j.number}</td><td>${esc(j.kind)} ${esc(j.part || '')}${j.model ? `<div class="small">${esc(j.model)}</div>` : ''}</td><td>${when(j.started || j.ended)}</td><td>${esc(j.state.replace('_', ' '))}${j.in_use ? ', <b>in use</b>' : ''}<div class="small">${esc(j.why || '')}</div></td><td>${money(j.cost)}</td><td>${COPY ? '' : link('job/' + j.number, 'What was said')} ${can() && j.kept && !j.in_use && !['running', 'waiting'].includes(j.state) ? btn('use', 'Use this build', { part: j.part, number: j.number }) : ''}</td></tr>`).join('')}</table></div>
  ${list.length ? '' : '<p>Nothing has been built yet.</p>'}`;
}
let job = null;
function jobView(n) {
  if (!job || job.n !== n) { job = { n }; api('job', { number: n }).then((r) => { Object.assign(job, r, { got: true }); render(); }); }
  const part = (t, v) => (v ? `<h2>${t}</h2><pre>${esc(v)}</pre>` : '');
  return `<p>${link('cost', '← Cost')}</p><h1>Number ${n}</h1>${job.got ? part('What was said to the worker', job.message) + part('What it answered', job.answer) + part("The builder's notes", job.notes) || '<p>Nothing is kept of it.</p>' : '<p>Looking…</p>'}`;
}
function workView() {
  const w = S.working;
  const failed = S.jobs.filter((j) => j.started && !['running', 'waiting'].includes(j.state)).slice(-3).reverse();
  return `<h1>Work that is going on</h1>${w.length ? '' : '<p>Nothing is going on.</p>'}${w.map((j) => {
    const p = j.progress;
    return `<div class="card"><b>${esc(j.kind)} ${esc(j.part || '')}</b> · ${j.state === 'waiting' ? 'waiting for its turn' : `going for <span data-since="${j.started}"></span>`} · ${esc(j.worker)}
    ${p && p.count ? `<div>${p.count} ${p.count === 1 ? 'file' : 'files'} written; the last one <span data-since="${p.last}"></span> ago.</div><div class="small">${p.files.map(esc).join('<br>')}</div>` : '<div class="small">No files written yet.</div>'}
    <div>Cost so far: ${typeof j.cost === 'number' ? money(j.cost) : 'the worker tells it at the end'}</div>${btn('stop', 'Stop', { number: j.number })}</div>`;
  }).join('')}
  ${failed.length ? `<h2>Lately</h2>${failed.map((j) => `<div class="card">${esc(j.kind)} ${esc(j.part || '')}: ${esc(j.state.replace('_', ' '))}. <span class="text">${esc(j.why)}</span> ${link('job/' + j.number, 'What was said')}</div>`).join('')}` : ''}`;
}
function tick() { document.querySelectorAll('[data-since]').forEach((e) => { if (e.dataset.since && e.dataset.since !== 'null') e.textContent = ago(e.dataset.since); }); }

// ---- projects ----
function projectsView(intro) {
  if (!projects) { projects = []; refreshProjects(); }
  const b = browsing;
  return `<h1>Projects</h1>${intro ? `<p>${esc(intro)}</p>` : ''}
  ${projects.map((p) => `<div class="card"><a href="#/p/${p.id}/">${esc(p.name)}</a> · ${esc(p.says)} ${p.changed ? `<span class="small">changed ${day(p.changed)}</span>` : ''}<div class="small">${esc(p.where)}${p.looking ? ' (for looking)' : ''}</div>${btn('forget', 'Take off the list', { id: p.id })}</div>`).join('')}
  <p class="small">Taking one off the list deletes nothing.</p>
  <h2>Open</h2><div class="tools"><input type="text" id="where" data-key="where" data-typed="where" value="${esc(typed.where || '')}" placeholder="A folder, https://github.com/NAME/PROJECT or NAME/PROJECT" size="48" aria-label="Folder or address">${btn('open', 'Open', {}, 'primary')} ${btn('browse', 'Look through the folders', { dir: '' })}</div>
  ${b ? `<div class="card"><b>${esc(b.dir)}</b> ${btn('openthis', 'Open this folder', { where: b.dir })}<div>${btn('browse', '↑ up', { dir: b.up }, 'plain')}</div>${b.folders.map((f) => `<div>${btn('browse', '📁 ' + esc(f), { dir: b.dir.replace(/\/$/, '') + '/' + f }, 'plain')}${b.described.includes(f) ? ' <span class="small">has a description</span>' : ''}</div>`).join('')}</div>` : ''}`;
}
async function refreshProjects() {
  try { projects = (await api('projects')).projects; render(); } catch (e) { say(e); }
}

// ---- build and check ----
let plan = null;
async function showPlan(kind, part) {
  plan = { kind, parts: part ? [part] : [], worker: '', model: '', again: false, agree: {} };
  await replan();
  if (!dialog.open) dialog.showModal();
}
async function replan() {
  const args = { kind: plan.kind, parts: plan.parts, worker: plan.worker.trim() || undefined, model: plan.model.trim() || undefined, again: plan.again };
  try { plan.data = await api('plan', args); plan.error = null; } catch (e) { plan.data = null; plan.error = e.message; }
  plan.args = args;
  drawPlan();
}
function drawPlan() {
  const d = plan.data;
  const verb = { build: 'Build', check: 'Check', explain: 'Explain' }[plan.kind];
  const parts = plan.kind === 'explain' ? [] : S.parts.filter((p) => (plan.kind === 'build' ? !p.whole : p.build || (p.whole && S.summary.built === S.summary.parts)));
  const chosen = plan.parts.length ? plan.parts : d ? d.jobs.map((j) => j.part) : [];
  dialog.innerHTML = `<h2>${verb}</h2>${plan.error ? `<p class="error">${esc(plan.error)}</p>` : ''}
  ${parts.length > 1 ? `<fieldset>${parts.map((p) => `<label><input type="checkbox" data-plan="part" value="${esc(p.name)}" ${chosen.includes(p.name) ? 'checked' : ''}> ${esc(p.name)} <span class="small">${esc(p.why)}</span></label>`).join('')}</fieldset>` : ''}
  ${plan.kind === 'check' ? `<label><input type="checkbox" data-plan="again" ${plan.again ? 'checked' : ''}> Try all lines again, also those with an answer</label>` : ''}
  ${d && d.already.length ? `<p>Going on already: ${esc(d.already.join(', '))}.</p>` : ''}
  ${d ? `${d.left.length ? `<p class="small">Left out, because only the page about the whole changed: ${esc(d.left.join(', '))}.</p>` : ''}
    ${d.jobs.length ? `<p>${plan.kind === 'explain' ? 'A worker reads the pages and the latest changes, and explains in at most ten sentences.' : `This will ${plan.kind}: <b>${esc(d.jobs.map((j) => j.part + (j.lines ? ` (${j.lines} ${j.lines === 1 ? 'line' : 'lines'})` : '')).join(', '))}</b>.`}<br>
    It costs at most about <b>${money(d.most)}</b> (${money(d.limit)} and ${d.minutes} minutes for each).<br>
    ${d.jobs.map((j) => `Last time${j.part ? ' for ' + esc(j.part) : ''}: ${j.last === null ? 'not known, or never done' : money(j.last)}`).join('<br>')}</p>` : `<p>${plan.kind === 'build' ? 'Nothing needs building. Tick a part to build it again.' : 'Nothing needs checking.'}${parts.length === 1 && plan.kind === 'build' ? ' ' + btn('again', 'Build ' + esc(parts[0].name) + ' again', { part: parts[0].name }) : ''}</p>`}
    <label>Worker <input type="text" data-plan="worker" value="${esc(plan.worker)}" placeholder="${esc(d.worker ? d.worker.name : 'A command that can do the work')}"></label>
    <label>Model <input type="text" data-plan="model" value="${esc(plan.model)}" placeholder="${esc((d.worker && d.worker.model) || 'the usual one')}"></label>
    ${d.problem ? `<p class="error">${esc(d.problem)}</p>` : ''}
    ${d.read_first && d.jobs.length ? '<p class="banner">This is the first build in this folder. What the pages say, an AI does on this computer, so read them first.</p>' : ''}
    ${d.trust ? `<label><input type="checkbox" data-plan="trust" ${plan.agree.trust ? 'checked' : ''}> canon.json wants to run this command on your computer. Run it:<pre>${esc(d.trust)}</pre></label>` : ''}
    ${d.foreign.length ? `<label><input type="checkbox" data-plan="replace" ${plan.agree.replace ? 'checked' : ''}> Replace these. The app didn't put them there, or they have changed. They are kept with the old build.<pre>${esc(d.foreign.slice(0, 20).join('\n'))}${d.foreign.length > 20 ? '\n…' : ''}</pre></label>` : ''}` : ''}
  <div class="tools">${d && d.jobs.length && !d.problem ? `<button type="button" class="primary" data-act="start" ${(d.trust && !plan.agree.trust) || (d.foreign.length && !plan.agree.replace) ? 'disabled' : ''}>Start</button>` : ''} ${btn('closedialog', 'Cancel')}</div>`;
}
dialog.addEventListener('change', (e) => {
  const k = e.target.dataset.plan;
  if (!k) return;
  if (k === 'trust' || k === 'replace') { plan.agree[k] = e.target.checked; drawPlan(); return; }
  if (k === 'part') { plan.parts = [...dialog.querySelectorAll('[data-plan=part]:checked')].map((x) => x.value); if (!plan.parts.length) { plan.data.jobs = []; drawPlan(); return; } }
  else if (k === 'again') plan.again = e.target.checked;
  else plan[k] = e.target.value;
  replan();
});

function say(e) { message = e.message || String(e); last = ''; render(); }

async function runSoftware(part, agree) {
  const r = await api('run', { part, agree });
  if (r.ask) {
    dialog.innerHTML = `<h2>Start it?</h2><p>The builder says to start it with this command. An AI wrote it.</p><pre>${esc(r.ask)}</pre><div class="tools">${btn('agreerun', 'Run it', { part: r.part, cmd: r.ask }, 'primary')} ${btn('closedialog', 'Cancel')}</div>`;
    dialog.showModal();
    return;
  }
  const text = r.url ? `<p>It is at <a href="${esc(r.url)}" target="_blank" rel="noopener">${esc(r.url)}</a></p>` : `<p>${r.running ? 'It is running. It has no address.' : 'It ran and ended.'}</p><pre>${esc(r.output || '(it printed nothing)')}</pre>`;
  dialog.innerHTML = `<h2>${esc(r.part)}</h2>${text}<div class="tools">${btn('closedialog', 'Close')}</div>`;
  if (!dialog.open) dialog.showModal();
}

function goFresh() {
  const all = [];
  const order = [];
  const go = (p) => { order.push(p); S.pages[p].children.forEach(go); };
  S.roots.forEach(go);
  for (const p of order) for (const b of S.pages[p].fresh) all.push([p, b]);
  if (!all.length) return;
  freshAt = (freshAt + 1) % all.length;
  const [p, b] = all[freshAt];
  scrollTo = b;
  if (location.hash === pageHref(p)) render(); else location.hash = pageHref(p);
}

const actions = {
  menu: () => $('#tree').classList.toggle('open'),
  dismiss: () => { message = ''; },
  closedialog: () => dialog.close(),
  async next() {
    const n = S.next;
    switch (n.action) {
      case 'build': case 'check': if (!n.part && n.action === 'build') return showPlan('build'); await showPlan(n.action, n.part); if (n.again) { plan.again = true; await replan(); } return;
      case 'line': scrollTo = n.block; open.add(n.page + n.block); if (location.hash === pageHref(n.page)) render(); else location.hash = pageHref(n.page); return;
      case 'work': location.hash = href('work'); return;
      case 'fresh': return goFresh();
      case 'read': location.hash = pageHref(S.first); return;
      case 'open': { if (COPY) { location.hash = pageHref(S.first); return; } const p = S.parts.find((x) => x.build && x.start); if (p) return runSoftware(p.name); throw new Error("The builder didn't say how to start it. Its notes are with the part."); }
      case 'new': location.hash = href(''); setTimeout(() => $('#sentence') && $('#sentence').focus(), 50); return;
      default: location.hash = href('');
    }
  },
  plan: (d) => showPlan(d.kind, d.part),
  again: (d) => { plan.parts = [d.part]; return replan(); },
  async start() {
    const p = plan.data;
    try {
      await api('start', Object.assign({}, plan.args, { agree: { cost: p.most, trust: plan.agree.trust ? p.trust : false, replace: !!plan.agree.replace } }));
      dialog.close();
      location.hash = href('work');
    } catch (e) { plan.error = e.message; if (e.plan) plan.data = e.plan; drawPlan(); }
  },
  stop: (d) => api('stop', d.number ? { numbers: [+d.number] } : {}),
  run: (d) => runSoftware(d.part),
  agreerun: (d) => runSoftware(d.part, d.cmd),
  close: (d) => api('software', { part: d.part, stop: true }),
  answer: (d) => { const k = route.arg + d.block; if (open.has(k)) open.delete(k); else open.add(k); render(); },
  change: (d) => { if (open.has(d.id)) open.delete(d.id); else open.add(d.id); render(); },
  async accept(d) {
    const why = (typed[d.typed] || '').trim();
    if (!why) throw new Error('Write why it is fine as it is, then press Accept.');
    await api('accept', { part: d.part, number: +d.number, why });
    delete typed[d.typed];
    message = '';
    document.activeElement.blur();
  },
  edit(d) {
    editing = null;
    const to = href('edit/' + d.page.split('/').map(encodeURIComponent).join('/'));
    const line = d.block === undefined ? null : md.parse(S.pages[d.page].text)[+d.block].start;
    location.hash = to;
    if (line !== null) {
      setTimeout(() => {
        const t = $('#editor');
        if (!t) return;
        const at = t.value.split('\n').slice(0, line).join('\n').length + (line ? 1 : 0);
        const end = t.value.indexOf('\n', at);
        t.focus(); t.setSelectionRange(at, end < 0 ? t.value.length : end);
        t.scrollTop = Math.max(0, line * 20 - 100);
      }, 60);
    }
  },
  write: (d) => { editing = null; location.hash = href('edit/' + d.page.split('/').map(encodeURIComponent).join('/')); },
  cancel() { const p = editing.page; editing = null; location.hash = S.pages[p] ? pageHref(p) : href(''); },
  async save() {
    editing.text = $('#editor').value;
    const r = await api('save', { page: editing.page, text: editing.text, base: editing.base });
    if (r.conflict) { editing.conflict = r; editing.base = r.hash; view.innerHTML = `<div class="column">${editView(editing.page)}</div>`; return; }
    const p = editing.page;
    editing = null;
    message = '';
    await load();
    location.hash = pageHref(p);
  },
  async pack(d) { await api('pack', { name: d.name }); },
  async first(d) { await api('first', { page: d.page }); },
  async new() { await api('new', { sentence: typed.sentence }); delete typed.sentence; message = ''; document.activeElement.blur(); },
  async use(d) {
    try { await api('use', { part: d.part, number: +d.number }); message = ''; } catch (e) {
      if (!e.missing) throw e;
      dialog.innerHTML = `<h2>Replace these?</h2><pre>${esc(e.foreign.slice(0, 20).join('\n'))}</pre><p>The app didn't put them there, or they have changed. They are kept with the build that is in use now.</p><div class="tools">${btn('usereplace', 'Replace', d, 'primary')} ${btn('closedialog', 'Cancel')}</div>`;
      dialog.showModal();
    }
  },
  async usereplace(d) { await api('use', { part: d.part, number: +d.number, replace: true }); dialog.close(); },
  async seen() { await api('seen'); freshAt = -1; changes = null; fetchChanges(); },
  fresh: () => goFresh(),
  async fetch() { try { await api('fetch'); } catch (e) { say(e); } },
  async forget(d) { await api('forget', { name: d.id }); await refreshProjects(); },
  async open() { const r = await api('open', { where: typed.where }); delete typed.where; browsing = null; projects = null; location.hash = `#/p/${r.id}/`; },
  async openthis(d) { typed.where = d.where; await actions.open(); },
  async browse(d) { browsing = await api('browse', { dir: d.dir || undefined }); render(); },
};

document.addEventListener('click', async (e) => {
  const el = e.target.closest('[data-act]');
  if (!el || el.tagName === 'SELECT') {
    if (!e.target.closest('#tree') || e.target.closest('a')) $('#tree').classList.remove('open');
    return;
  }
  const act = el.dataset.act;
  if (act !== 'menu') $('#tree').classList.remove('open');
  try {
    await actions[act](Object.assign({}, el.dataset));
    if (act !== 'save' && act !== 'menu') { last = ''; await load(); }
  } catch (err) { if (dialog.open) dialog.close(); say(err); }
});
document.addEventListener('input', (e) => {
  if (e.target.dataset.typed) typed[e.target.dataset.typed] = e.target.value;
  if (e.target.id === 'sentence') typed.sentence = e.target.value;
  if (e.target.id === 'editor' && editing) editing.text = e.target.value;
});
document.addEventListener('change', async (e) => {
  if (e.target.dataset.act === 'branch') { await api('branch', { branch: e.target.value }).catch(say); changes = null; e.target.blur(); last = ''; load(); }
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') $('#tree').classList.remove('open');
  if ((e.ctrlKey || e.metaKey) && e.key === 's' && editing && $('#editor')) { e.preventDefault(); actions.save().catch(say); }
  if (e.key === 'Enter' && e.target.id === 'where') actions.open().catch(say);
});

function fetchChanges() {
  if (COPY) return;
  const at = route.id;
  api('changes').then((c) => { if (at === route.id) { changes = c; last = ''; render(); } }).catch(say);
}
async function go() {
  const next = parseRoute();
  const other = next.id !== route.id;
  if (other) { S = null; changes = null; editing = null; job = null; freshAt = -1; message = ''; view.innerHTML = '<div class="column">Loading…</div>'; }
  if (next.view !== 'edit') editing = null;
  if (next.view === 'projects') { projects = null; browsing = null; }
  route = next;
  last = '';
  await load(other || !S);
  if (route.view === 'changes') fetchChanges();
}
window.addEventListener('hashchange', go);
route = parseRoute();
load(true).then(() => { if (route.view === 'changes') fetchChanges(); });
if (!COPY) setInterval(() => { if (!document.hidden) load(); }, 1000);
setInterval(tick, 1000);
