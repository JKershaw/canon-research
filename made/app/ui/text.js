// Reads the Markdown of a page. The app and its window both use this file,
// so a line has the same number and the same text everywhere.

const LIST = /^( {0,3})([-*+]|\d{1,9}[.)])( +|\t|$)/;
const indentOf = s => { let n = 0; for (const c of s) { if (c === ' ') n++; else if (c === '\t') n += 4; else break; } return n; };
const blank = s => !s.trim();
const dedent = (s, n) => { let i = 0; while (i < n && s[i] === ' ') i++; if (i < n && s[i] === '\t') i++; return s.slice(i); };
const isTableRule = s => /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/.test(s) && s.includes('|');
const startsBlock = s => /^ {0,3}(#{1,6}\s|>|```|~~~)/.test(s) || LIST.test(s) || /^ {0,3}([-*_])( *\1){2,} *$/.test(s);

export function cells(row) {
  let s = row.trim();
  if (s.startsWith('|')) s = s.slice(1);
  const out = []; let cur = '', code = false;
  for (let i = 0; i < s.length; i++) {
    if (s[i] === '\\' && s[i + 1] === '|') { cur += '|'; i++; }
    else if (s[i] === '`') { code = !code; cur += '`'; }
    else if (s[i] === '|' && !(code && s.indexOf('`', i) > 0)) { out.push(cur.trim()); cur = ''; }
    else cur += s[i];
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

export function normal(text) { return String(text).replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n'); }

export function blocks(text, depth = 0) {
  const L = Array.isArray(text) ? text : normal(text).split('\n');
  const out = [];
  let i = 0;
  while (i < L.length) {
    const s = L[i];
    if (blank(s)) { i++; continue; }
    let m;
    if ((m = /^ {0,3}(```+|~~~+)\s*(.*)$/.exec(s))) {
      const body = []; i++;
      while (i < L.length && !(L[i].trim().startsWith(m[1]))) body.push(L[i++]);
      i++;
      out.push({ type: 'code', text: body.join('\n') });
    } else if ((m = /^ {0,3}(#{1,6})\s+(.*?)\s*#*\s*$/.exec(s))) {
      out.push({ type: 'heading', level: m[1].length, text: m[2] }); i++;
    } else if (/^ {0,3}([-*_])( *\1){2,} *$/.test(s)) {
      out.push({ type: 'rule' }); i++;
    } else if (/^ {0,3}>/.test(s) && depth < 20) {
      const body = [];
      while (i < L.length && (/^ {0,3}>/.test(L[i]) || (!blank(L[i]) && body.length && !blank(body.at(-1)) && !startsBlock(L[i])))) body.push(L[i++].replace(/^ {0,3}> ?/, ''));
      out.push({ type: 'quote', blocks: blocks(body, depth + 1) });
    } else if (LIST.test(s) && depth < 20) {
      const kind = /\d/.test(LIST.exec(s)[2]);
      const list = { type: 'list', ordered: kind, start: kind ? parseInt(LIST.exec(s)[2], 10) : 1, items: [] };
      while (i < L.length) {
        const f = LIST.exec(L[i]);
        if (!f || /\d/.test(f[2]) !== kind) break;
        const marker = f[1].length + f[2].length;
        const width = marker + (f[3].length > 4 || !f[3].length ? 1 : f[3].length);
        const least = f[1].length + (kind ? 3 : 2);
        const body = [L[i].slice(Math.min(width, L[i].length))]; i++;
        while (i < L.length) {
          if (blank(L[i])) {
            let j = i; while (j < L.length && blank(L[j])) j++;
            if (j < L.length && indentOf(L[j]) >= least) { while (i < j) { body.push(''); i++; } continue; }
            break;
          }
          if (indentOf(L[i]) >= least) body.push(dedent(L[i++], width));
          else if (!startsBlock(L[i]) && !blank(body.at(-1))) body.push(L[i++].trim());
          else break;
        }
        list.items.push({ text: body.join('\n').trim(), blocks: blocks(body, depth + 1) });
        let j = i; while (j < L.length && blank(L[j])) j++;
        const g = j < L.length && LIST.exec(L[j]);
        if (g && /\d/.test(g[2]) === kind) i = j; else break;
      }
      out.push(list);
    } else if (s.includes('|') && i + 1 < L.length && isTableRule(L[i + 1])) {
      const t = { type: 'table', head: cells(s), rows: [] }; i += 2;
      while (i < L.length && !blank(L[i]) && L[i].includes('|')) { t.rows.push({ text: L[i].trim(), cells: cells(L[i]) }); i++; }
      out.push(t);
    } else {
      const body = [s.trim()]; i++;
      while (i < L.length && !blank(L[i]) && !startsBlock(L[i]) && !(L[i].includes('|') && isTableRule(L[i + 1] || ''))) body.push(L[i++].trim());
      out.push({ type: 'para', text: body.join('\n') });
    }
  }
  return out;
}

const LINK = /!?\[((?:[^\[\]]|\[[^\]]*\])*)\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)/g;
export const linksIn = text => [...String(text).replace(/```[\s\S]*?(```|$)|`[^`\n]*`/g, '').matchAll(LINK)].map(m => ({ text: m[1], href: m[2] }));
export const isPackPath = p => /(^|\/)packs\/[^/]+\.md$/.test(p);

// A line that only names packs isn't one that can be checked.
export function onlyPacks(text) {
  if (/^Made without\s/i.test(text)) return true;
  const links = linksIn(text);
  const rest = text.replace(LINK, '').replace(/^Made with\b/i, '').replace(/\band\b|[,.;\s]/g, '');
  if (/^Made with\b/i.test(text)) return !rest;
  return links.length > 0 && !rest && links.every(l => isPackPath(l.href));
}

// Everything on a page that can be checked, in the order it is read.
export function checkable(bs, out = []) {
  for (const b of bs) {
    if (b.type === 'para') { if (!onlyPacks(b.text)) out.push(b); }
    else if (b.type === 'list') { for (const it of b.items) if (it.text && !onlyPacks(it.text)) out.push(it); }
    else if (b.type === 'table') out.push(...b.rows);
    else if (b.type === 'quote') checkable(b.blocks, out);
  }
  return out;
}
export const linesOf = text => checkable(blocks(text)).map(b => b.text);

export function titleOf(text, path = '') {
  const h = blocks(text).find(b => b.type === 'heading');
  return h ? plain(h.text) : path.split('/').at(-1).replace(/\.md$/, '');
}
export function openingOf(text) {
  const bs = blocks(text);
  const p = bs.find(b => b.type === 'para');
  return p && !onlyPacks(p.text) ? p.text : '';
}
export const plain = s => String(s).replace(LINK, '$1').replace(/(\*\*|__|`)/g, '').replace(/(^|\W)[*_](\S[^*_]*)[*_](?=\W|$)/g, '$1$2');

// Where a link on a page goes, as a path from the folder of the pages. Null if it isn't one.
export function resolve(from, href) {
  if (/^[a-z][a-z0-9+.-]*:/i.test(href) || href.startsWith('//') || href.startsWith('#')) return null;
  let h = href.split('#')[0].split('?')[0];
  try { h = decodeURIComponent(h); } catch { /* as it is */ }
  const parts = h.startsWith('/') ? [] : from.split('/').slice(0, -1);
  for (const p of h.split('/')) {
    if (!p || p === '.') continue;
    if (p === '..') { if (!parts.length) return null; parts.pop(); } else parts.push(p);
  }
  return parts.join('/');
}
export function relative(from, to) {
  const a = from.split('/').slice(0, -1), b = to.split('/');
  while (a.length && b.length > 1 && a[0] === b[0]) { a.shift(); b.shift(); }
  return [...a.map(() => '..'), ...b].join('/');
}

export function inline(text) {
  const out = []; let buf = '';
  const flush = () => { if (buf) { out.push({ t: 'text', v: buf }); buf = ''; } };
  const s = String(text);
  for (let i = 0; i < s.length;) {
    const r = s.slice(i); let m;
    if ((m = /^\\([\\`*_{}\[\]()#+\-.!|<>~])/.exec(r))) { buf += m[1]; i += 2; }
    else if ((m = /^(`+)([\s\S]*?[^`])\1(?!`)/.exec(r))) { flush(); out.push({ t: 'code', v: m[2].trim() || m[2] }); i += m[0].length; }
    else if ((m = /^!?\[((?:[^\[\]]|\[[^\]]*\])*)\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)/.exec(r))) { flush(); out.push({ t: 'link', href: m[2], c: inline(m[1]) }); i += m[0].length; }
    else if ((m = /^(\*\*|__)(?=\S)([\s\S]*?\S)\1/.exec(r))) { flush(); out.push({ t: 'bold', c: inline(m[2]) }); i += m[0].length; }
    else if ((m = /^\*(?=[^\s*])([^*]*?[^\s*])\*(?!\*)/.exec(r)) || (!/\w$/.test(buf) && (m = /^_(?=[^\s_])([^_]*?[^\s_])_(?!\w)/.exec(r)))) { flush(); out.push({ t: 'em', c: inline(m[1]) }); i += m[0].length; }
    else if (!/\w$/.test(buf) && (m = /^https?:\/\/[^\s<>()]*[^\s<>().,;:!?'"]/.exec(r))) { flush(); out.push({ t: 'link', href: m[0], c: [{ t: 'text', v: m[0] }] }); i += m[0].length; }
    else buf += s[i++];
  }
  flush();
  return out;
}

// What is different between two lists: [{ op: 'same' | 'del' | 'add', v }]
export function diff(a, b) {
  let s = 0, e = 0;
  while (s < a.length && s < b.length && a[s] === b[s]) s++;
  while (e < a.length - s && e < b.length - s && a[a.length - 1 - e] === b[b.length - 1 - e]) e++;
  const x = a.slice(s, a.length - e), y = b.slice(s, b.length - e), mid = [];
  if (x.length * y.length > 4e6) { for (const v of x) mid.push({ op: 'del', v }); for (const v of y) mid.push({ op: 'add', v }); }
  else {
    const w = y.length + 1, t = new Uint32Array((x.length + 1) * w);
    for (let i = x.length - 1; i >= 0; i--) for (let j = y.length - 1; j >= 0; j--)
      t[i * w + j] = x[i] === y[j] ? t[(i + 1) * w + j + 1] + 1 : Math.max(t[(i + 1) * w + j], t[i * w + j + 1]);
    let i = 0, j = 0;
    while (i < x.length || j < y.length) {
      if (i < x.length && j < y.length && x[i] === y[j]) { mid.push({ op: 'same', v: x[i] }); i++; j++; }
      else if (i < x.length && (j >= y.length || t[(i + 1) * w + j] >= t[i * w + j + 1])) mid.push({ op: 'del', v: x[i++] });
      else mid.push({ op: 'add', v: y[j++] });
    }
  }
  return [...a.slice(0, s).map(v => ({ op: 'same', v })), ...mid, ...a.slice(a.length - e).map(v => ({ op: 'same', v }))];
}

// The lines that came, went or are different: [{ del?, add?, words? }]
export function changesBetween(before, after) {
  const cut = t => normal(t || '').split('\n').map(l => l.trimEnd()).filter(l => l);
  const out = []; let dels = [], adds = [];
  const words = l => l.match(/\s+|[\w'’]+|[^\w\s]/g) || [];
  const flush = () => {
    const used = new Set();
    for (const d of dels) {
      let best = -1, score = 0.4;
      adds.forEach((a, k) => {
        if (used.has(k)) return;
        const A = new Set(words(d).filter(w => w.trim())), B = new Set(words(a).filter(w => w.trim()));
        const n = 2 * [...A].filter(w => B.has(w)).length / (A.size + B.size || 1);
        if (n > score) { score = n; best = k; }
      });
      if (best >= 0) { used.add(best); out.push({ del: d, add: adds[best], words: diff(words(d), words(adds[best])).reduce((r, p) => { if (r.at(-1)?.op === p.op) r.at(-1).v += p.v; else r.push({ ...p }); return r; }, []) }); }
      else out.push({ del: d });
    }
    adds.forEach((a, k) => { if (!used.has(k)) out.push({ add: a }); });
    dels = []; adds = [];
  };
  for (const p of diff(cut(before), cut(after))) { if (p.op === 'same') flush(); else (p.op === 'del' ? dels : adds).push(p.v); }
  flush();
  return out;
}

const NUM = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'];
export const num = n => NUM[n] || String(n);
export const count = (n, one, many = one + 's') => `${num(n)} ${n === 1 ? one : many}`;
export const cap = s => s ? s[0].toUpperCase() + s.slice(1) : s;
export const money = n => n == null ? 'not known' : n > 0 && n < 0.01 ? 'less than $0.01' : '$' + n.toFixed(2);
export const listed = a => a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + ' and ' + a.at(-1);
export const STATES = {
  never_built: 'never built', changed: 'changed since it was built', perhaps_changed: 'perhaps changed',
  not_true: 'something is not true', not_checked: 'built and not checked', to_look_at: 'something to look at yourself',
  done: 'done', unknown: 'not known',
};
export const NOTE_COST = 'This is what the worker reports. With a subscription it counts towards that and isn’t charged.';
export function ago(iso, now = Date.now()) {
  const s = Math.max(0, (now - new Date(iso)) / 1000);
  if (s < 60) return `${Math.floor(s)} s`;
  if (s < 3600) return `${Math.floor(s / 60)} min`;
  if (s < 86400) return `${Math.floor(s / 3600)} h`;
  return `${Math.floor(s / 86400)} days`;
}
export function dayName(iso, now = new Date()) {
  const d = new Date(iso), days = (new Date(now).setHours(0, 0, 0, 0) - new Date(d).setHours(0, 0, 0, 0)) / 864e5;
  if (days < 1) return 'today at ' + d.toTimeString().slice(0, 5);
  if (days < 2) return 'yesterday';
  if (days < 7) return ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][d.getDay()];
  return `${d.getDate()} ${['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'][d.getMonth()]} ${d.getFullYear()}`;
}
// Every piece of a page that can be new.
export function pieces(bs, out = []) {
  for (const b of bs) {
    if (b.type === 'list') out.push(...b.items);
    else if (b.type === 'table') out.push(...b.rows);
    else if (b.type === 'quote') pieces(b.blocks, out);
    else if (b.type !== 'rule') out.push(b);
  }
  return out;
}
