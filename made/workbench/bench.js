// The workbench: what builders make of a page's words, laid in ink over what is really there.
// A module that loads nothing else. See NOTES.md beside it.

const PAGE = 1000;                       // places are given on a page that is this wide
const BLUE = [0.10, 0.47, 0.62];         // what each ink lets through, on paper
const RED = [0.80, 0.13, 0.12];
const GREY = [0.17, 0.15, 0.17];
// In the dark the inks are light on a dark sheet: what each of them adds. Together they are as white as what is the same.
const GLOW = { blue: [0.47, 0.80, 0.95], red: [1, 0.54, 0.48], grey: [0.95, 0.95, 0.92] };
const benches = new WeakMap();
let everTouched = false;                 // somebody has touched a bench since the window was opened

// ---------------------------------------------------------------- small helpers

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const mix = (a, b, f) => a + (b - a) * f;
const ease = f => { f = clamp(f, 0, 1); return f * f * (3 - 2 * f); };
const NUMBERS = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'];
const count = n => NUMBERS[n] || String(n);
const upper = s => s.charAt(0).toUpperCase() + s.slice(1);

function make(tag, cls, ...kids) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (tag === 'button') e.type = 'button';
  for (const k of kids.flat()) if (k != null && k !== false) e.append(k);
  return e;
}

// A line of a page is Markdown. It is shown as text, with bold and code, and nothing in it can run.
const bare = s => String(s ?? '').replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/\*\*([^*]+)\*\*/g, '$1').replace(/`([^`]+)`/g, '$1');
function rich(s) {
  return String(s ?? '').replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1').split(/(\*\*[^*]+\*\*|`[^`]+`)/).filter(Boolean).map(p =>
    /^\*\*[^*]+\*\*$/.test(p) ? make('b', '', p.slice(2, -2)) : /^`[^`]+`$/.test(p) ? make('code', '', p.slice(1, -1)) : document.createTextNode(p));
}

// ---------------------------------------------------------------- laying answers on each other

const STOP = new Set('a an the it is are be was of to in on at and or that this with for as its by so then you your they their one'.split(' '));
const key = w => { const k = w.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ''); return k.length > 3 ? k.replace(/s$/, '') : k; };
const tokens = s => String(s).trim().split(/\s+/).filter(Boolean).map(w => ({ w, k: key(w) }));

function lcs(a, b) {                     // pairs of positions with the same word, in order
  const m = a.length, n = b.length, L = Array.from({ length: m + 1 }, () => new Uint16Array(n + 1));
  for (let i = m - 1; i >= 0; i--) for (let j = n - 1; j >= 0; j--)
    L[i][j] = a[i] && a[i] === b[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  const out = [];
  for (let i = 0, j = 0; i < m && j < n;) {
    if (a[i] && a[i] === b[j]) { out.push([i, j]); i++; j++; }
    else if (L[i + 1][j] >= L[i][j + 1]) i++; else j++;
  }
  return out;
}
const alike = (a, b) => { const x = tokens(a), y = tokens(b); return x.length && y.length ? 2 * lcs(x.map(t => t.k), y.map(t => t.k)).length / (x.length + y.length) : 0; };

// versions: [{ text, ... }] -> parts: { text } for what all have in common, { ways: [{ text, from: [version] }] } where they part
function lay(versions) {
  const T = versions.map(v => tokens(v.text));
  let common = T[0].map((_, i) => [i]);
  for (let v = 1; v < T.length; v++) {
    const pairs = lcs(common.map(c => T[0][c[0]].k), T[v].map(t => t.k));
    common = pairs.map(([i, j]) => [...common[i], j]);
  }
  let runs = [];
  for (const c of common) {
    const last = runs.at(-1)?.at(-1);
    if (last && c.every((x, v) => x === last[v] + 1)) runs.at(-1).push(c); else runs.push([c]);
  }
  const weight = r => r.reduce((s, c) => s + (STOP.has(T[0][c[0]].k) ? 0.4 : 1), 0);
  const edge = r => r[0].every(x => x === 0) || r.at(-1).every((x, v) => x === T[v].length - 1);
  runs = runs.filter(r => weight(r) >= (edge(r) ? 1 : 2));
  while (runs.length > 3) runs.splice(runs.reduce((m, r, i) => weight(r) < weight(runs[m]) ? i : m, 0), 1);
  const shared = runs.reduce((s, r) => s + r.length, 0);
  if (shared < 0.3 * Math.min(...T.map(t => t.length))) runs = [];
  const parts = [], at = T.map(() => 0);
  const fork = to => {
    const ways = [];
    T.forEach((t, v) => {
      const text = t.slice(at[v], to[v]).map(x => x.w).join(' '), same = ways.find(w => w.text.toLowerCase() === text.toLowerCase());
      if (same) same.from.push(v); else ways.push({ text, from: [v] });
    });
    if (ways.some(w => w.text)) parts.push(ways.length > 1 ? { ways } : { text: ways[0].text });
  };
  for (const r of runs) {
    fork(r[0]);
    parts.push({ text: r.map(c => T[0][c[0]].w).join(' ') });
    r.at(-1).forEach((x, v) => { at[v] = x + 1; });
  }
  fork(T.map(t => t.length));
  return parts;
}

// Steps: together as far as they are the same, and then apart.
const ACTOR = /^(a|the|somebody|someone|visitor|visitors|person|user|you|they)$/;
const stem = k => k.replace(/(ing|ed|es|s)$/, '').replace(/e$/, '');
const EXACT = /\d|["“”]|\b(no|not|never|nothing|nobody|one|two|three|four|five|six|seven|eight|nine|ten)\b/gi;
const steps = text => String(text ?? '').split(/\n+/).flatMap(s => {
  const m = s.match(/^([^"“:]{8,}?): (\S.*\s.*)$/);
  return m ? [m[1], m[2]] : [s];
}).map(s => s.trim()).filter(Boolean);
function sameStep(a, b) {
  const words = s => new Set(tokens(s).map(t => t.k).filter(k => k && !ACTOR.test(k) && !STOP.has(k)).map(stem));
  const x = words(a), y = words(b), both = [...x].filter(k => y.has(k)).length;
  const exact = s => (s.match(EXACT) || []).map(t => t.toLowerCase()).filter(t => !/["“”]/.test(t)).sort().join();
  return both > 0 && both / (x.size + y.size - both) >= 0.6 && exact(a) === exact(b);
}
function trie(versions) {                // -> [{ text, from, next }]
  const grow = (list, depth) => {
    const nodes = [];
    for (const v of list) {
      const s = v.steps[depth];
      if (s == null) continue;
      const n = nodes.find(n => sameStep(n.text, s));
      if (n) n.list.push(v); else nodes.push({ text: s, list: [v] });
    }
    return nodes.map(n => ({ text: n.text, from: n.list.map(v => v.index), next: grow(n.list, depth + 1), ends: n.list.filter(v => v.steps.length === depth + 1).map(v => v.index) }));
  };
  return grow(versions.map((v, index) => ({ index, steps: steps(v.text) })), 0);
}

// ---------------------------------------------------------------- what is known about a thing

// How one thing stands in one round, for the sheets that are lying on it.
function weigh(thing, off) {
  const seen = [], groups = new Map();
  thing.sheets.forEach((s, i) => {
    if (off && off[i]) return;
    seen.push(i);
    if (!groups.has(s.group)) groups.set(s.group, []);
    groups.get(s.group).push(i);
  });
  const list = [...groups].map(([group, who]) => ({ group, who })).sort((a, b) => b.who.length - a.who.length || (a.group === 0 ? -1 : b.group === 0 ? 1 : a.group - b.group));
  const n = seen.length, most = list.length ? list[0].who.length : 0;
  const loose = n ? 1 - most / n : 0;
  const red = n && thing.now ? 1 - (groups.get(0)?.length || 0) / n : 0;
  return { n, seen, list, loose, red, now: !!thing.now, rest: loose === 0 && red === 0, asks: loose === 0 && red === 1 && n > 0 };
}

// One version for each group: what somebody really gave, the original's for group 0.
function versions(thing, w) {
  const out = [];
  const zero = w.list.find(g => g.group === 0);
  if (thing.now) out.push({ now: true, group: 0, who: zero ? zero.who : [], text: thing.now.text ?? '', picture: thing.now.picture });
  const base = out[0]?.text || null;
  for (const g of w.list) {
    if (thing.now && g.group === 0) continue;
    const members = g.who.map(i => thing.sheets[i]);
    const texts = members.map(s => s.text).filter(Boolean);
    const against = base || out[0]?.text, others = w.list.filter(o => o !== g);
    // of several answers that mean the same, the one that has most in common with the others
    const score = t => against ? alike(t, against) : others.reduce((s, o) => s + Math.max(...o.who.map(i => alike(t, thing.sheets[i].text || ''))), 0) + texts.reduce((s, u) => s + alike(t, u), 0) / texts.length / 10;
    const text = texts.length ? texts.reduce((a, b) => score(b) > score(a) + 1e-6 ? b : a) : null;
    const pic = members.find(s => s.picture);
    out.push({ now: false, group: g.group, who: g.who, text: text ?? 'Nothing of the kind.', picture: pic?.picture, own: members.filter(s => s.own).length });
  }
  return out;
}

const onPaper = t => t.kind !== 'happens' && [t.now, ...t.sheets].some(s => s && s.picture && Array.isArray(s.place));
const boxOf = (t, w) => {
  if (t.now?.place && t.now.picture) return t.now.place;
  const g = (w || weigh(t)).list.map(g => g.who.map(i => t.sheets[i]).find(s => s.place && s.picture)).find(Boolean) || t.sheets.find(s => s.place && s.picture);
  return t.now?.place || g?.place || null;
};
// A builder's cut-out, laid upon the original's.
function upon(place, box) {
  const s = Math.min(1, box[2] * 1.2 / place[2], Math.max(box[3] * 1.3, box[3] + 40) / place[3]);
  const w = place[2] * s, h = place[3] * s;
  return [box[0] + (w <= box[2] * 0.75 && box[0] < 120 ? 0 : (box[2] - w) / 2), box[1] + (box[3] - h) / 2, w, h];
}

// ---------------------------------------------------------------- how it looks

const CSS = `
.cb{--bg:#e9e7de;--bg2:#f1efe7;--text:#2a2225;--soft:#5d574f;--line:#c9c4b6;--paper:#fdfaf1;--tag:rgba(253,250,241,.92);--tagtext:#4d473f;--blue:#12678b;--card:#fffdf6;--shade:rgba(60,50,30,.16);--mark:#12678b;--redsolid:#b3231c;--lit:rgba(18,103,139,.13);
 position:relative;display:grid;width:100%;height:100%;box-sizing:border-box;overflow:hidden;background:linear-gradient(var(--bg2),var(--bg));color:var(--text);
 font:16px/1.4 Georgia,"Iowan Old Style","Palatino Linotype","Liberation Serif",serif;text-align:left;-webkit-text-size-adjust:100%;letter-spacing:normal;
 grid-template:minmax(0,1fr) auto/minmax(0,1fr);-webkit-tap-highlight-color:transparent}
.cb.cb-dark{--bg:#12222a;--bg2:#1a303a;--text:#f3f3ec;--soft:#a9bbbf;--line:#3d5560;--paper:#0d1a20;--tag:rgba(13,26,32,.9);--tagtext:#d5d9d2;--blue:#79cdf2;--card:#1f3742;--shade:rgba(0,0,0,.45);--mark:#79cdf2;--redsolid:#ff9185;--lit:rgba(121,205,242,.17)}
.cb :where(:not(style,svg,svg *)){all:revert}
.cb *,.cb *::before,.cb *::after{box-sizing:border-box}
.cb button{all:unset;box-sizing:border-box;cursor:pointer;color:inherit;font:inherit;-webkit-tap-highlight-color:transparent}
.cb :focus-visible{outline:3px solid var(--mark);outline-offset:2px;border-radius:4px}
.cb b{font-weight:700}.cb code{font:.92em ui-monospace,Menlo,monospace}
.cb [hidden]{display:none!important}
.cb .cb-hide{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
.cb .cb-stage{position:relative;min-width:0;min-height:0;overflow:hidden}
.cb .cb-scroll{position:absolute;inset:0;overflow:hidden auto;overscroll-behavior:contain;padding:14px 12px 20px;transition:opacity .3s}
.cb .cb-scroll.cb-away{opacity:0;visibility:hidden;transition:opacity .3s,visibility 0s .3s}
.cb .cb-name{font-size:22px;line-height:1.2;font-weight:700;margin:0 2px 10px}
.cb .cb-paper{position:relative;background:var(--paper);border-radius:6px;box-shadow:0 2px 14px var(--shade);touch-action:pan-y;user-select:none;-webkit-user-select:none;overflow:hidden}
.cb.cb-dark .cb-paper,.cb.cb-dark .cb-slot{box-shadow:0 0 46px rgba(246,241,227,.20)}
.cb .cb-paper canvas{position:absolute;inset:0;width:100%;height:100%;pointer-events:none}
.cb .cb-spot{position:absolute!important;border-radius:6px}
.cb .cb-spot.cb-lit{box-shadow:0 0 0 2px var(--mark)}
.cb .cb-tag{position:absolute;width:max-content;pointer-events:none;display:flex;gap:0 4px;flex-wrap:wrap;justify-content:center;align-items:center;font-size:13px;line-height:1.15;color:var(--tagtext);white-space:nowrap;transform:translate(-50%,-20%);background:var(--tag);border-radius:9px;padding:2px 6px}
.cb .cb-tag.cb-asks{color:var(--redsolid);font-weight:700}
.cb .cb-hole,.cb .cb-pin{flex:none;display:inline-block;width:11px;height:11px;border-radius:50%;border:2px solid currentColor}
.cb .cb-pin{background:var(--mark);border-color:var(--mark);box-shadow:inset -2px -2px 0 rgba(0,0,0,.18),1px 3px 3px var(--shade)}
.cb .cb-paper .cb-pin{position:absolute;width:14px;height:14px;transform:translate(-50%,-50%);background:var(--mark);border-color:var(--mark);pointer-events:none}
.cb .cb-texts{display:flex;flex-direction:column;gap:12px;margin-top:22px;max-width:680px}
.cb .cb-paper[hidden]+.cb-texts{margin:0 auto}
.cb .cb-thing{display:block;width:100%;padding:8px 10px;border-radius:8px;transition:opacity .3s,background .3s}
.cb .cb-thing .cb-title{display:block;font-size:14px;color:var(--soft);line-height:1.3}
.cb .cb-thing .cb-said{display:block;font-size:20px;line-height:1.38;margin-top:3px;overflow-wrap:break-word}
.cb .cb-thing.cb-rest{padding:3px 10px}
.cb .cb-thing.cb-rest .cb-said{font-size:14px;line-height:1.35;color:var(--soft);margin-top:0}
.cb .cb-thing.cb-rest .cb-title{color:var(--text)}
.cb .cb-thing.cb-lit,.cb .cb-line.cb-lit{background:var(--lit)}
.cb .cb-thing.cb-lit{box-shadow:inset 3px 0 0 var(--mark)}
.cb .cb-dim{opacity:.3}
.cb .cb-note{display:flex;gap:6px;align-items:center;font-size:14px;color:var(--soft);margin-top:4px}
.cb .cb-note.cb-asks{color:var(--redsolid);font-weight:700}
.cb .cb-way{mix-blend-mode:multiply}.cb.cb-dark .cb-way{mix-blend-mode:screen}
.cb .cb-fork{display:inline-grid;vertical-align:top;max-width:100%}
.cb .cb-fork.cb-long{display:grid}
.cb .cb-fork>.cb-way{grid-area:1/1;will-change:opacity,transform}
.cb .cb-apart .cb-fork{display:grid;gap:4px;margin:4px 0 4px 2px}
.cb .cb-apart .cb-fork:not(.cb-long){display:inline-grid;vertical-align:middle;margin:0 5px;gap:0}
.cb .cb-apart .cb-fork>.cb-way{grid-area:auto;padding-left:14px;position:relative}
.cb .cb-apart .cb-fork>.cb-way::before{content:"";position:absolute;left:0;top:.2em;bottom:.2em;width:var(--thick,3px);background:currentColor;border-radius:3px}
.cb .cb-step{display:block;position:relative;padding:2px 0 3px 20px}
.cb .cb-step::before{content:"";position:absolute;left:3px;width:9px;height:9px;top:.52em;border-radius:50%;background:currentColor}
.cb .cb-step::after{content:"";position:absolute;left:6px;top:.9em;bottom:-.6em;width:3px;background:currentColor;opacity:.55}
.cb .cb-step.cb-end::after{display:none}
.cb .cb-lanes{display:block;margin-left:6px}
.cb .cb-lane{display:block;position:relative;padding-left:18px;margin-top:7px}
.cb .cb-lane::before{content:"";position:absolute;left:1px;top:-10px;height:calc(.9em + 11px);width:20px;border:solid currentColor;border-width:0 0 var(--thick,3px) var(--thick,3px);border-bottom-left-radius:14px;opacity:.55}
.cb .cb-lanes:not(.cb-root)>.cb-lane:not(:last-child)::after{content:"";position:absolute;left:1px;top:0;bottom:-8px;width:2px;background:var(--soft);opacity:.45}
.cb .cb-root>.cb-lane{margin-top:6px;padding-left:0}.cb .cb-root>.cb-lane::before{display:none}
.cb .cb-root{margin-left:0}
.cb .cb-thing .cb-steps{font-size:17px}
.cb .cb-raw{position:absolute;inset:0;pointer-events:none}

.cb .cb-words{min-height:0;overflow:hidden auto;padding:18px 8px 18px 16px;border-right:1px solid var(--line)}
.cb .cb-words h3,.cb .cb-held h3{font:700 14px/1.3 inherit;font-family:inherit;margin:0 0 6px 8px;color:var(--soft)}
.cb .cb-line{display:grid;grid-template-columns:auto 1fr;gap:9px;padding:7px 8px;border-radius:8px;font-size:15px;line-height:1.38;width:100%;transition:opacity .3s,background .3s;overflow-wrap:anywhere}
.cb .cb-line .cb-pin,.cb .cb-line .cb-hole{margin-top:4px}
.cb .cb-line.cb-idle{color:var(--soft)}
.cb .cb-holds{grid-column:2;font-size:14px;color:var(--soft)}
.cb .cb-chips{display:flex;flex-wrap:wrap;gap:6px;padding:2px 8px 10px 28px}
.cb .cb-chip{padding:10px 14px;border-radius:18px;background:var(--card);box-shadow:0 1px 4px var(--shade);font-size:14px;min-height:36px}
.cb .cb-drawer{position:absolute;left:0;right:0;bottom:0;max-height:52%;overflow:hidden auto;background:var(--bg2);border-radius:14px 14px 0 0;box-shadow:0 -4px 22px var(--shade);padding:10px 6px 12px;z-index:4;overscroll-behavior:contain}
.cb .cb-drawer[hidden]{display:none}
.cb .cb-drawer .cb-bar{position:sticky;top:-10px;background:var(--bg2);z-index:1;padding-top:8px;margin-top:-8px}

.cb .cb-dock{position:relative;z-index:5;padding:8px 14px 8px;display:grid;grid-template-columns:minmax(0,1fr);gap:2px 16px;background:var(--bg);border-top:1px solid var(--line)}
.cb .cb-caption{height:4.05em;line-height:1.35;display:flex;align-items:center;font-size:16px;overflow:hidden}
.cb .cb-caption .cb-pin{margin-right:9px}
.cb .cb-legend{display:flex;flex-wrap:wrap;gap:0 14px;font-size:13px;color:var(--soft);line-height:1.5}
.cb .cb-legend i{display:inline-block;width:11px;height:11px;margin-right:5px;border-radius:2px;vertical-align:-1px}
.cb .cb-tools{display:flex;align-items:center;gap:0 4px;min-height:44px;margin:0 -4px}
.cb .cb-sheets{display:flex}
.cb .cb-sheet{width:32px;height:44px;display:grid!important;place-items:center;touch-action:none}
.cb .cb-sheet i{width:21px;height:27px;border-radius:2px 7px 2px 2px;background:var(--sheet);border:2px solid var(--redsolid);transition:transform .3s,background .3s}
.cb .cb-sheet[aria-pressed=false] i{background:transparent;border-style:dashed;transform:translate(3px,7px) rotate(9deg)}
.cb button.cb-do{padding:0 9px;min-height:44px;display:inline-flex;align-items:center;color:var(--blue);text-decoration:underline;text-underline-offset:3px;font-size:15px;white-space:nowrap}
.cb .cb-tools .cb-do.cb-end{margin-left:auto}
.cb .cb-wave{position:relative;height:58px;touch-action:none;cursor:grab;user-select:none;-webkit-user-select:none;border-radius:6px}
.cb .cb-wave.cb-once{cursor:default}
.cb .cb-wave svg{position:absolute;inset:0;width:100%;height:100%;overflow:visible}
.cb .cb-ends{display:flex;justify-content:space-between;font-size:13px;color:var(--soft);line-height:1.1;margin-top:-2px}

.cb .cb-open{position:absolute;inset:0;overflow:hidden auto;overscroll-behavior:contain;padding:0 0 16px;z-index:3;transition:opacity .3s}
.cb .cb-open.cb-enter{opacity:0}
.cb .cb-open[hidden]{display:none}
.cb .cb-bar{display:flex;align-items:center;padding:2px 6px;min-height:44px}
.cb .cb-open .cb-bar{position:sticky;top:0;z-index:2;background:var(--bg2)}
.cb .cb-bar b{flex:1;text-align:center;font-size:16px;line-height:1.2}
.cb .cb-ask{padding:0 16px;font-size:18px;line-height:1.3;max-width:760px;margin:2px auto 8px}
.cb .cb-slot{position:relative;margin:0 12px;border-radius:6px;overflow:hidden;background:var(--paper);box-shadow:0 2px 14px var(--shade)}
.cb .cb-slot{touch-action:pan-y}
.cb .cb-slot canvas{position:absolute;inset:0;width:100%;height:100%}
.cb .cb-words-up{padding:2px 16px;max-width:760px;margin:0 auto;font-size:19px;line-height:1.4}
.cb .cb-state{padding:8px 16px 2px;max-width:760px;margin:0 auto;font-size:15px;display:grid;gap:4px}
.cb .cb-state .cb-note{font-size:15px;margin:0}
.cb .cb-who{padding:8px 16px 0;max-width:760px;margin:0 auto}
.cb .cb-who h4{font:700 19px/1.2 inherit;font-family:inherit;margin:0 0 8px;color:var(--text)}
.cb .cb-right{display:grid;grid-template-columns:1fr 1fr;gap:10px}
.cb .cb-right button{border-radius:8px;padding:11px 12px;text-align:center;color:#fff;font-size:17px;font-weight:700;line-height:1.2}
.cb .cb-right button span{display:block;font-weight:400;font-size:14px;margin-top:4px;line-height:1.25}
.cb .cb-right .cb-is{background:#12678b}.cb .cb-right .cb-they{background:#ad211a}
.cb .cb-hand{display:flex;gap:16px;overflow:auto hidden;scroll-snap-type:x proximity;padding:16px 16px 18px;align-items:stretch;scroll-padding:16px}
.cb .cb-card{flex:0 0 min(272px,80%);scroll-snap-align:start;background:var(--card);border-radius:9px;padding:12px;display:flex;flex-direction:column;gap:7px;border-top:5px solid var(--edge);transition:transform .25s;box-shadow:var(--stack,0 0 0 0 transparent),0 3px 10px var(--shade);cursor:pointer}
.cb .cb-card.cb-up{transform:translateY(-7px)}
.cb .cb-card .cb-from{font-size:14px;font-weight:700;line-height:1.25;color:var(--edge)}
.cb .cb-card .cb-from small{display:block;font-weight:400;color:var(--soft);font-size:13px}
.cb .cb-card .cb-pic{height:112px;background:#fdfaf1;border-radius:4px;display:grid;place-items:center;padding:6px;overflow:hidden}
.cb.cb-dark .cb-card .cb-pic.cb-drawn{background:var(--paper)}.cb.cb-dark .cb-card .cb-pic.cb-drawn img{filter:invert(1) hue-rotate(180deg)}
.cb .cb-card .cb-pic img{max-width:100%;max-height:100px;object-fit:contain;display:block}
.cb .cb-card .cb-gave{font-size:15px;line-height:1.35;white-space:pre-line;overflow-wrap:anywhere}
.cb .cb-card .cb-lead{margin-top:auto;font-size:15px;line-height:1.35;border-top:1px solid var(--line);padding-top:7px;overflow-wrap:anywhere}
.cb .cb-card .cb-lead small{display:block;color:var(--soft);font-size:13px}
.cb .cb-press{border:2px solid var(--blue)!important;color:var(--blue)!important;border-radius:7px;min-height:44px;padding:6px 10px;text-align:center;font-size:15px;font-weight:700;display:grid!important;place-items:center}
.cb .cb-press[disabled]{opacity:.5;cursor:default}
.cb .cb-card textarea{font:inherit;font-size:16px;color:var(--text);background:transparent;border:1px solid var(--line);border-radius:6px;padding:8px;flex:1;min-height:92px;resize:none;width:100%}
.cb .cb-held{max-width:792px;margin:0 auto;padding:0 8px}
.cb .cb-empty{padding:40px 20px;text-align:center;font-size:18px;max-width:520px;margin:0 auto}
.cb.cb-mid .cb-scroll{padding:20px}
.cb.cb-mid .cb-name{max-width:1120px;margin-left:auto;margin-right:auto}
.cb.cb-mid .cb-layout.cb-both{display:grid;grid-template-columns:minmax(0,1fr) minmax(250px,320px);gap:28px;align-items:start;max-width:1120px;margin:0 auto}
.cb.cb-mid .cb-both .cb-texts{margin-top:0}
.cb.cb-mid .cb-dock{grid-template-columns:minmax(0,1fr) minmax(0,1.15fr);align-items:center}
.cb.cb-mid .cb-dock .cb-talk{grid-column:1;grid-row:1}.cb.cb-mid .cb-dock .cb-tools{grid-column:1;grid-row:2}
.cb.cb-mid .cb-dock .cb-time{grid-column:2;grid-row:1/3}
.cb.cb-mid .cb-hand{justify-content:safe center}
.cb.cb-mid .cb-wave{height:66px}
.cb.cb-mid .cb-ask{text-align:center}.cb.cb-mid .cb-card .cb-pic{height:84px}.cb.cb-mid .cb-card .cb-pic img{max-height:74px}
.cb.cb-close:not(.cb-mid) .cb-caption{display:none!important}
.cb.cb-wide{grid-template:minmax(0,1fr) auto/minmax(250px,22%) minmax(0,1fr)}
.cb.cb-wide .cb-dock{grid-column:1/3}
.cb.cb-low .cb-caption{height:2.7em;font-size:15px}.cb.cb-low .cb-legend{display:none}
.cb.cb-low .cb-wave{height:40px}
@media (prefers-reduced-motion:reduce){.cb,.cb *{transition:none!important;scroll-behavior:auto!important}}
.cb.cb-slim button.cb-do{padding:0 5px;font-size:14px}.cb.cb-slim .cb-sheet{width:26px}
`;

// ---------------------------------------------------------------- the bench

export function bench(element, view, options) {
  const { touched, chosen } = options || {};
  benches.get(element)?.();

  const still = matchMedia('(prefers-reduced-motion: reduce)');
  const darkness = matchMedia('(prefers-color-scheme: dark)');
  const S = {
    rounds: [], lines: [], name: '', pos: 0, goal: 0, open: null, lit: null, focus: null,
    off: [], x: [], swing: 0, swingV: 0, energy: 0, intro: null, unrest: 0, said: new Map(), typed: new Map(),
    words: false, time: 0, dirty: true, dark: false, visible: true, cam: null, shown: -1,
  };
  const pics = new Map(), inks = new Map();

  // ---- the furniture
  const style = make('style'); style.textContent = CSS;
  const wordsBox = make('aside', 'cb-words'); wordsBox.setAttribute('aria-label', 'The words of the page');
  const canvas = make('canvas'), ctx = canvas.getContext('2d');
  const nameBox = make('div', 'cb-name'); nameBox.setAttribute('role', 'heading'); nameBox.setAttribute('aria-level', '2');
  const spots = make('div'), paper = make('div', 'cb-paper', canvas, spots);
  const texts = make('div', 'cb-texts');
  const layout = make('div', 'cb-layout', paper, texts);
  const scroll = make('div', 'cb-scroll', nameBox, layout);
  const open = make('div', 'cb-open'); open.hidden = true; open.setAttribute('role', 'region');
  const drawer = make('div', 'cb-drawer'); drawer.hidden = true;
  const stage = make('div', 'cb-stage', scroll, open, drawer);
  const caption = make('div', 'cb-caption'); caption.setAttribute('aria-live', 'off');
  const legend = make('div', 'cb-legend');
  const sheetsBox = make('span', 'cb-sheets'); sheetsBox.setAttribute('role', 'group'); sheetsBox.setAttribute('aria-label', 'The sheets, one for each builder');
  const allBtn = make('button', 'cb-do', 'Pull off'), shakeBtn = make('button', 'cb-do', 'Shake'), wordsBtn = make('button', 'cb-do cb-end', 'The words');
  const tools = make('div', 'cb-tools', sheetsBox, allBtn, shakeBtn, wordsBtn);
  const wave = make('div', 'cb-wave'), ends = make('div', 'cb-ends', make('span', '', 'the first time'), make('span', '', 'today'));
  const time = make('div', 'cb-time', wave, ends);
  const dock = make('div', 'cb-dock', make('div', 'cb-talk', caption, legend), time, tools);
  const root = make('div', 'cb', style, wordsBox, stage, dock);
  element.replaceChildren(root);

  // ---- reading the view
  const at = r => S.rounds[clamp(r, 0, S.rounds.length - 1)];
  const near = () => clamp(Math.round(S.pos), 0, Math.max(0, S.rounds.length - 1));
  const today = () => near() === S.rounds.length - 1;
  const thingIn = (id, r) => at(r)?.map.get(id) || null;
  const offs = () => S.off.map(o => o.to === 1);
  const weighIn = (id, r) => { const t = thingIn(id, r); return t && weigh(t, offs()); };

  function take(v) {
    S.name = String(v?.name ?? '');
    S.lines = (v?.lines || []).map(l => ({ number: l.number, text: String(l.text ?? '') }));
    S.rounds = (v?.rounds || []).map(r => {
      const things = (r.things || []).map(t => ({ ...t, sheets: t.sheets || [], groups: t.groups || [], lines: t.lines || [], now: t.now || null }));
      const w = things.map(t => weigh(t));
      return {
        ...r, things, map: new Map(things.map(t => [t.id, t])),
        loose: w.length ? w.reduce((s, x) => s + x.loose, 0) / w.length : 0,
        red: w.length ? w.reduce((s, x) => s + x.red, 0) / w.length : 0,
      };
    });
    const n = Math.max(0, ...S.rounds.flatMap(r => r.things.map(t => t.sheets.length)));
    while (S.off.length < n) { S.off.push({ at: 0, to: 0 }); S.x.push(0); }
    S.off.length = S.x.length = n;
    S.ids = []; // everything that was ever asked about, today's first
    for (const r of [...S.rounds].reverse()) for (const t of r.things) if (!S.ids.includes(t.id)) S.ids.push(t.id);
    S.placed = S.ids.filter(id => S.rounds.some(r => r.map.has(id) && onPaper(r.map.get(id))));
    S.high = 200;
    for (const r of S.rounds) for (const t of r.things) if (S.placed.includes(t.id)) {
      const b = boxOf(t); if (b) S.high = Math.max(S.high, b[1] + b[3] + 50);
    }
  }
  const builders = r => at(r)?.things[0]?.sheets.length || at(r)?.by || 0;

  // ---- pictures and ink
  function pic(src) {
    let p = pics.get(src);
    if (!p) {
      p = { img: new Image(), ok: false };
      p.img.onload = () => { p.ok = true; S.dirty = true; };
      p.img.decoding = 'async'; p.img.src = src; pics.set(src, p);
    }
    return p;
  }
  // Whether a picture is drawn in dark on light, or on nothing. In the dark it is shown the other way round, or nobody could see it.
  // A photograph, or anything else that is mostly of middling brightness, stays as it is.
  const drawn = new Map();
  function isDrawn(src) {
    if (drawn.has(src)) return drawn.get(src);
    const p = pic(src); if (!p.ok) return true;
    const c = make('canvas'), n = 48; c.width = c.height = n;
    const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(p.img, 0, 0, n, n);
    let there = 0, middling = 0, is = true;
    try { const d = g.getImageData(0, 0, n, n).data; for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 128) { there++; const l = (d[i] * .3 + d[i + 1] * .59 + d[i + 2] * .11) / 255; if (l > .25 && l < .82) middling++; } is = !(there > n * n * .6 && middling > there * .6); } catch {}
    drawn.set(src, is); return is;
  }
  // The original in its own colours, turned from dark on light to light on dark: only the brightness changes, not the hue.
  function atNight(src) {
    const id = src + '|night', had = inks.get(id); if (had) return had;
    const p = pic(src); if (!p.ok) return null;
    if (!isDrawn(src)) return p.img;
    const c = make('canvas'), w = p.img.naturalWidth || 300, h = p.img.naturalHeight || 150, k = Math.min(1, 900 / w);
    c.width = Math.max(1, Math.round(w * k)); c.height = Math.max(1, Math.round(h * k));
    const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(p.img, 0, 0, c.width, c.height);
    try {
      const d = g.getImageData(0, 0, c.width, c.height), a = d.data;
      for (let i = 0; i < a.length; i += 4) { const turn = 255 - Math.max(a[i], a[i + 1], a[i + 2]) - Math.min(a[i], a[i + 1], a[i + 2]); a[i] += turn; a[i + 1] += turn; a[i + 2] += turn; }
      g.putImageData(d, 0, 0);
    } catch {}
    inks.set(id, c); return c;
  }
  // The picture printed in one ink: what is dark in it lets only the ink's colour through, what is light stays paper.
  function ink(src, colour, share) {
    const id = src + '|' + colour + '|' + share + '|' + S.dark, had = inks.get(id);
    if (had) return had;
    const p = pic(src);
    if (!p.ok) return null;
    const c = make('canvas'), w = p.img.naturalWidth || 300, h = p.img.naturalHeight || 150, k = Math.min(1, 900 / w);
    c.width = Math.max(1, Math.round(w * k)); c.height = Math.max(1, Math.round(h * k));
    const g = c.getContext('2d'), all = (op, fill) => { g.globalCompositeOperation = op; g.fillStyle = fill; g.fillRect(0, 0, c.width, c.height); };
    all('source-over', '#fff');
    g.drawImage(p.img, 0, 0, c.width, c.height);
    all('color', '#fff');
    g.globalCompositeOperation = 'multiply'; g.globalAlpha = 0.6; g.drawImage(c, 0, 0); g.globalAlpha = 1;
    if (S.dark) { // the other way round: light where the picture is dark, and nothing where it is paper
      all('difference', '#fff');
      all('multiply', `rgb(${GLOW[colour].map(x => Math.round(255 * (1 - Math.pow(1 - Math.min(x, .985), share))))})`);
    } else all('screen', `rgb(${{ blue: BLUE, red: RED, grey: GREY }[colour].map(x => Math.round(255 * Math.pow(x, share)))})`);
    inks.set(id, c);
    return c;
  }

  // What to draw of one thing at the place between two rounds: sheets with the same meaning have the same picture,
  // because the ink says how many agree.
  function plan(id) {
    const a = Math.floor(S.pos), b = Math.min(a + 1, S.rounds.length - 1), f = S.pos - a;
    const list = [], add = (o, w) => { const same = list.find(e => e.src === o.src && e.ink === o.ink && e.sheet === o.sheet && e.kind === o.kind); if (same) same.weight += w; else list.push({ ...o, weight: w }); };
    let box = null, own = 0;
    for (const [r, w] of f > 0.001 ? [[a, 1 - f], [b, f]] : [[a, 1]]) {
      const t = thingIn(id, r);
      if (!t) continue;
      const v = weigh(t, offs()), bx = boxOf(t, v);
      if (!bx) continue;
      box = box ? box.map((x, i) => mix(x, bx[i], w)) : bx;
      const main = v.list[0]?.group;
      let restful = t.now ? 1 : 0;
      if (t.now) t.sheets.forEach((s, i) => { if (s.group !== 0) restful *= ease(S.off[i].at); });
      own += restful * w;
      if (t.now?.picture) { add({ kind: 'own', src: t.now.picture, box: bx }, restful * w); add({ kind: 'ink', ink: 'blue', src: t.now.picture, box: bx }, (1 - restful) * w); }
      t.sheets.forEach((s, i) => {
        const same = s.group === 0 && t.now?.picture ? t.now : t.sheets.find(o => o.group === s.group && o.picture && o.place);
        if (!same?.picture) return;
        const order = v.list.findIndex(g => g.group === s.group), place = same.place || bx;
        const at = same === t.now ? bx : t.now?.picture ? upon(place, bx) : s.group === main ? bx : upon(place, bx);
        let dx = place[0] + place[2] / 2 - bx[0] - bx[2] / 2, dy = place[1] + place[3] / 2 - bx[1] - bx[3] / 2;
        const d = Math.hypot(dx, dy); if (d < 4) { dx = i % 2 ? 1 : -1; dy = 0.6; } else { dx /= d; dy /= d; }
        add({ kind: 'ink', ink: t.now ? 'red' : 'grey', sheet: i, src: same.picture, box: at, group: s.group, base: s.group === main, order, of: v.list.length, loose: v.loose, dx, dy, bare: restful }, w);
      });
    }
    return { id, box, own, list };
  }

  // How far forward one of the ways is at this moment. They take turns, slowly.
  const turn = (order, of, seed) => {
    if (of < 2 || still.matches) return order === 0 ? 1 : 0.25;
    const c = (S.time / 3.6 + seed) % of, d = Math.min(Math.abs(c - order), of - Math.abs(c - order));
    return d < 1 ? 0.5 + 0.5 * Math.cos(d * Math.PI) : 0;
  };
  const seedOf = id => [...String(id)].reduce((s, c) => (s * 31 + c.charCodeAt(0)) % 997, 7) / 997 * 3;

  function draw(g, W, H, dpr, k, ox, oy, only) {
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.globalCompositeOperation = 'source-over'; g.globalAlpha = 1;
    g.fillStyle = S.dark ? '#0d1a20' : '#fdfaf1'; g.fillRect(0, 0, W * dpr, H * dpr);
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.imageSmoothingQuality = 'high';
    const lit = S.lit != null && !only ? holds(S.lit) : null;
    const image = (src, b, dx, dy, alpha, turnBy = 0) => {
      const x = ox + b[0] * k + dx, y = oy + b[1] * k + dy, w = b[2] * k, h = b[3] * k;
      if (alpha < 0.004 || !src || x > W || y > H || x + w < 0 || y + h < 0) return;
      g.globalAlpha = Math.min(1, alpha);
      if (turnBy) { g.save(); g.translate(x + w / 2, y + h / 2); g.rotate(turnBy); g.drawImage(src, -w / 2, -h / 2, w, h); g.restore(); } else g.drawImage(src, x, y, w, h);
    };
    // sheets that are on their way off or on are seen as sheets
    S.off.forEach((o, i) => {
      const x = o.at * W * 1.15 + pull(i, 1);
      if (Math.abs(x) < W * 0.2 || o.at > 0.98) return;
      g.globalCompositeOperation = 'source-over'; g.globalAlpha = S.dark ? 0.08 : 0.5; g.fillStyle = '#fff'; g.fillRect(x, 0, W, H);
      g.globalAlpha = 0.35; g.fillStyle = '#8b8577'; g.fillRect(x - 1, 0, 1, H); g.fillRect(x + W, 0, 1, H);
    });
    const reach = clamp(W / 24, 11, 22);
    for (const id of S.placed) {
      const p = plan(id);
      if (!p.box) continue;
      const strength = lit ? (lit.has(id) ? 1 : 0.16) : only && only !== id ? 0.2 : 1, seed = seedOf(id), n = S.off.length || 1;
      for (const e of p.list) {
        if (e.kind === 'own') { const q = pic(e.src), its = S.dark ? atNight(e.src) : q.img; g.globalCompositeOperation = S.dark && its !== q.img ? 'screen' : 'source-over'; if (q.ok) image(its, e.box, 0, 0, e.weight * strength); continue; }
        g.globalCompositeOperation = S.dark ? 'screen' : 'multiply';
        const focus = only === id && S.focus != null;
        if (e.ink === 'blue') { image(ink(e.src, 'blue', 1), e.box, 0, 0, e.weight * strength * (focus ? (S.focus === 0 ? 1 : 0.45) : 1)); continue; }
        const o = S.off[e.sheet], moving = Math.max(o.at > 0 && o.at < 1 ? Math.min(1, 6 * o.at) : 0, Math.min(1, Math.abs(S.x[e.sheet]) / 40));
        let alpha = Math.max(1 - e.bare, moving) * (1 - ease((o.at - 0.6) / 0.4)) * Math.min(1, e.weight) * strength;
        let dx = o.at * W * 1.15 + pull(e.sheet, e.loose, W), dy = 0;
        if (focus) alpha *= e.group === S.focus ? 1 : 0.07;
        else if (!e.base) {
          const t = turn(e.order, e.of, seed), a = reach * (e.loose + S.energy * e.loose * 1.4);
          const s = still.matches ? 0.6 : Math.sin(S.time * 1.05 + seed * 5 + e.order * 2.1);
          dx += e.dx * a * s; dy += e.dy * a * s;
          alpha *= 0.62 + 0.38 * t;
        }
        if (S.unrest) { const u = S.unrest * (14 + 10 * e.sheet); dx += Math.cos(e.sheet * 2.4 + seed) * u; dy += Math.sin(e.sheet * 2.4 + seed) * u; }
        image(ink(e.src, e.ink, 1 / n), e.box, dx, dy, alpha, o.at * 0.06);
      }
    }
    g.globalAlpha = 1; g.globalCompositeOperation = 'source-over';
  }
  // Somebody has a sheet between the fingers. What is still holds on until the whole sheet comes free, and what is loose goes along.
  function pull(i, loose, W = paper.clientWidth || 300) {
    const x = S.x[i] + S.swing;
    const free = ease((Math.abs(S.x[i]) / W - 0.2) / 0.22);
    return x * mix(Math.min(1, loose * 1.3), 1, free);
  }

  const holds = number => {
    const r = near(), text = S.lines.find(l => l.number === number)?.text;
    return new Set((at(r)?.things || []).filter(t => t.lines.includes(number) || (today() && text && S.said.get(t.id)?.sentence === text)).map(t => t.id));
  };
  const linesOf = id => {
    const t = thingIn(id, near()); if (!t) return [];
    const said = today() && S.said.get(id)?.sentence, more = said ? S.lines.filter(l => l.text === said).map(l => l.number) : [];
    return [...new Set([...t.lines, ...more])];
  };

  // ---- the ink of words
  const wordInk = (now, k, hasNow) => {
    const share = k / Math.max(1, S.off.filter(o => !o.to).length), blend = (a, b) => `rgb(${a.map((x, i) => Math.round(mix(x, b[i], share)))})`;
    if (now && k) return 'var(--text)';
    if (now) return 'var(--blue)';
    if (!hasNow) return S.dark ? blend([165, 178, 184], [246, 246, 240]) : blend([112, 104, 104], [42, 34, 37]);
    return S.dark ? blend([240, 140, 128], [255, 112, 98]) : blend([190, 72, 62], [165, 16, 14]);
  };
  const thick = k => 2 + Math.min(6, k * 1.25) + 'px';

  // The words of a thing, in ink. apart: each way on its own, to be read.
  function words(t, w, apart) {
    const vs = versions(t, w), all = vs.filter(v => v.now || v.who.length);
    const box = make('span', 'cb-said' + (apart ? ' cb-apart' : ''));
    const inkOf = from => {
      const v = from.map(i => all[i]);
      return { now: v.some(x => x.now), who: v.flatMap(x => x.who), groups: v.filter(x => x.who.length).map(x => x.group) };
    };
    const paint = (el, from) => {
      const i = inkOf(from);
      el.classList.add('cb-way'); el.style.color = wordInk(i.now, i.who.length, !!t.now); el.style.setProperty('--thick', thick(i.who.length + (i.now ? 1 : 0)));
      el._way = { groups: i.groups, now: i.now };
    };
    if (!all.length) { box.append('Nothing is there yet.'); return box; }
    if (w.rest || !w.n || (w.loose === 0 && !t.now)) {
      box.append(t.kind === 'happens' && apart ? make('span', 'cb-steps cb-lanes cb-root', walk(trie(all.slice(0, 1)), () => {})) : String(all[0].text).replace(/\n+/g, ' '));
      return box;
    }
    if (t.kind === 'happens') {
      box.classList.add('cb-steps');
      box.append(make('span', 'cb-lanes cb-root', walk(trie(all), paint, all.length)));
      return box;
    }
    for (const p of lay(all)) {
      if (p.text != null) { box.append(p.text + ' '); continue; }
      const fork = make('span', 'cb-fork' + (p.ways.some(x => x.text.length > 26) ? ' cb-long' : ''));
      for (const x of p.ways) { if (!x.text) continue; const el = make('span', '', x.text); paint(el, x.from); fork.append(el); }
      box.append(fork, ' ');
    }
    return box;
  }
  function walk(nodes, paint, total) {
    return nodes.map(n => {
      const lane = make('span', 'cb-lane');
      paint(lane, n.from);
      if (n.from.length === total) { lane.style.color = 'var(--text)'; lane._way = null; }
      let cur = n;
      for (;;) {
        const last = !cur.next.length, one = cur.next.length === 1 && cur.next[0].from.length === cur.from.length;
        lane.append(make('span', 'cb-step' + (last ? ' cb-end' : ''), cur.text));
        if (!one) break;
        cur = cur.next[0];
      }
      if (cur.next.length) lane.append(make('span', 'cb-lanes', walk(cur.next, paint, total)));
      return lane;
    });
  }
  const whoSaid = (v, w) => {
    const k = v.who.length, all = k === w.n, b = n => n === 1 ? 'builder' : 'builders';
    if (v.now) return ['As it is now', !w.n ? '' : k ? (all ? (k === 1 ? 'and the builder has the same' : `and all ${count(k)} builders have the same`) : `and ${count(k)} of ${count(w.n)} builders ${k === 1 ? 'has' : 'have'} the same`) : 'and none of the builders has it so'];
    const who = all ? (k === 1 ? 'The builder' : `All ${count(k)} builders`) : `${upper(count(k))} of ${count(w.n)} builders`;
    return [who, v.own === k ? (k === 1 ? 'chose this without being told' : 'chose this without being told') : v.own ? 'partly their own choice' : 'got this from the words'];
  };
  // everything that the ink says, as text
  function spoken(t, w) {
    const held = linesOf(t.id).length;
    const how = !w.n ? 'No sheets on it.' : w.rest ? (t.now ? 'Still, and as it really is.' : 'Still. All builders say the same.') : w.loose === 0 ? 'Still, but the builders all have something else.' : 'Loose. The builders differ.';
    return `${t.name}. ${how} ${versions(t, w).map(v => `${whoSaid(v, w)[0]}: ${String(v.text).replace(/\n+/g, ' ')}`).join(' ')} ${held ? '' : 'No line says anything about it.'}`;
  }

  // ---- things that lie on the bench
  function order(r) {
    return (at(r)?.things || []).map((t, i) => ({ t, i, w: weigh(t, offs()) })).sort((a, b) => b.w.loose - a.w.loose || b.w.red - a.w.red || a.i - b.i);
  }
  function renderSpots() {
    const r = near(), k = 100 / PAGE, lit = S.lit != null ? holds(S.lit) : null, list = order(r).filter(o => S.placed.includes(o.t.id));
    const loners = list.filter(o => !linesOf(o.t.id).length);
    const focus = root.contains(document.activeElement) && document.activeElement._thing;
    const boxes = list.map(o => ({ ...o, b: boxOf(o.t, o.w) })).filter(o => o.b);
    const size = b => b[2] * b[3];
    const kids = [];
    for (const { t, w, b } of [...boxes].sort((x, y) => size(y.b) - size(x.b))) {
      const el = make('button', 'cb-spot' + (lit?.has(t.id) ? ' cb-lit' : '')), min = 28 / (paper.clientWidth || 360) * PAGE, h = Math.max(b[3], min);
      el.style.cssText = `left:${(b[0] - 8) * k}%;width:${(b[2] + 16) * k}%;top:${(b[1] - 6 - (h - b[3]) / 2) / S.high * 100}%;height:${(h + 12) / S.high * 100}%;z-index:1`;
      el._thing = t.id; el.setAttribute('aria-label', spoken(t, w)); el.dataset.thing = t.id;
      el.onclick = () => { if (!S.dragged) enter(t.id, true); };
      kids.push(el);
    }
    kids.sort((x, y) => boxes.findIndex(o => o.t.id === x._thing) - boxes.findIndex(o => o.t.id === y._thing));   // the loosest first, also for the keyboard
    boxes.map(o => ({ id: o.t.id, s: size(o.b) })).sort((x, y) => y.s - x.s).forEach((o, i) => { kids.find(e => e._thing === o.id).style.zIndex = i + 1; });
    for (const { t, w, b } of boxes) {
      const W = paper.clientWidth || 360, tag = (cls, ...c) => { const e = make('span', 'cb-tag ' + cls, ...c), half = 84; if (c.length > 2) e.style.width = '164px'; e.style.left = clamp((b[0] + b[2] / 2) / PAGE * W, half, W - half) + 'px'; e.style.top = `calc(${(b[1] + b[3]) / S.high * 100}% + 4px)`; e.style.zIndex = 99; kids.push(e); };
      if (lit?.has(t.id)) { const p = make('span', 'cb-pin'); p.style.cssText = `left:${(b[0] + b[2]) * k}%;top:${b[1] / S.high * 100}%;z-index:99`; kids.push(p); }
      else if (lit) continue;
      else if (w.asks && today() && !S.said.has(t.id) && !S.intro) tag('cb-asks', ...(linesOf(t.id).length ? ['Who is right?'] : [make('span', 'cb-hole'), 'Nobody has said this.', make('span', '', 'Who is right?')]));
      else if (!linesOf(t.id).length && w.n && !S.intro) {
        if (loners.length <= 3) tag('', make('span', 'cb-hole'), 'Nobody has said this');
        else { const p = make('span', 'cb-hole'); p.style.cssText = `position:absolute;left:${clamp(b[0] + b[2], 0, 975) * k}%;top:${b[1] / S.high * 100}%;transform:translate(-50%,-50%);color:var(--soft);background:var(--paper);pointer-events:none;z-index:99`; kids.push(p); }
      }
    }
    spots.replaceChildren(...kids);
    if (focus) kids.find(e => e._thing === focus)?.focus({ preventScroll: true });
  }
  function renderTexts(fly) {
    const r = near(), lit = S.lit != null ? holds(S.lit) : null, before = new Map([...texts.children].map(e => [e._thing, e.getBoundingClientRect()]));
    const focus = document.activeElement?._thing;
    const list = order(r).filter(o => !S.placed.includes(o.t.id));
    texts.replaceChildren(...list.map(({ t, w }) => {
      const quiet = w.loose === 0 && !w.asks, el = make('button', 'cb-thing' + (quiet ? ' cb-rest' : '') + (lit ? (lit.has(t.id) ? ' cb-lit' : ' cb-dim') : ''));
      el._thing = t.id; el.dataset.thing = t.id; el._loose = w.loose; el._of = w.list.length; el._groups = w.list.map(g => g.group); el._seed = seedOf(t.id);
      el.append(make('span', 'cb-title', t.name), words(t, w, w.asks));   // what is still and red can be read as it lies
      el.setAttribute('aria-label', spoken(t, w));
      if (w.n && !linesOf(t.id).length) el.append(make('span', 'cb-note', make('span', 'cb-hole'), 'Nobody has said this'));
      if (w.asks && today() && !S.said.has(t.id)) el.append(make('span', 'cb-note cb-asks', 'Who is right?'));
      if (today() && S.said.has(t.id)) el.append(make('span', 'cb-note', make('span', 'cb-pin'), 'You have decided this'));
      el.onclick = () => { if (!S.dragged) enter(t.id, true); };
      el._ways = [...el.querySelectorAll('.cb-way')].filter(x => x._way);
      if (S.unrest > 0 && t.sheets.length > 1) {   // all the answers as they were given, before they fall together
        const said = el.querySelector('.cb-said'); said.style.position = 'relative';
        el._raw = t.sheets.filter(s => s.text).map((s, i) => { const x = make('span', 'cb-raw cb-way', String(s.text).replace(/\n+/g, ' ')); x.style.color = wordInk(false, 1, !!t.now); said.append(x); return x; });
      }
      return el;
    }));
    if (focus) [...texts.children].find(e => e._thing === focus)?.focus({ preventScroll: true });
    stayThere();
    if (fly && !still.matches) for (const e of texts.children) {
      const b = before.get(e._thing), n = e.getBoundingClientRect();
      if (b && Math.abs(b.top - n.top) > 2) e.animate([{ transform: `translateY(${b.top - n.top}px)` }, { transform: 'none' }], { duration: 420, easing: 'ease-in-out' });
      else if (!b) e.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 420 });
    }
  }
  function renderBench(fly) {
    S.shown = near();
    nameBox.textContent = S.name; nameBox.hidden = !S.name;
    paper.hidden = !S.placed.length;
    layout.classList.toggle('cb-both', !!S.placed.length && at(near())?.things.some(t => !S.placed.includes(t.id)));
    layout.querySelector('.cb-empty')?.remove();
    if (!S.rounds.length || !S.ids.length) layout.append(make('div', 'cb-empty', 'Nobody has looked at this page yet. When others have said what they would make of its words, it lies here.'));
    renderSpots(); renderTexts(fly); S.dirty = true;
  }

  // ---- the lines, each a pin
  function lineRow(l, inOpen) {
    const held = holds(l.number), on = inOpen || (S.open ? linesOf(S.open).includes(l.number) : S.lit === l.number);
    const el = make('button', 'cb-line' + (on ? ' cb-lit' : '') + (held.size ? '' : ' cb-idle') + (!inOpen && !on && (S.open ? linesOf(S.open).length : S.lit != null) ? ' cb-dim' : ''), make('span', held.size ? 'cb-pin' : 'cb-hole'), make('span', '', ...rich(l.text)));
    el.dataset.line = l.number; el.setAttribute('aria-pressed', String(S.lit === l.number));
    el.onclick = () => { const again = S.lit === l.number; if (S.open) leave(true); light(again ? null : l.number); if (touched) touched({ thing: null, lines: again ? [] : [l.number] }); };
    return el;
  }
  function lineList(compact) {
    const out = [];
    for (const l of S.lines) {
      out.push(lineRow(l));
      if (S.lit === l.number && !S.open) {
        const held = order(near()).filter(o => holds(l.number).has(o.t.id));
        out.push(make('div', 'cb-chips', held.length ? held.map(o => { const c = make('button', 'cb-chip', o.t.name); c.onclick = () => enter(o.t.id, true); return c; }) : make('span', 'cb-holds', 'Nothing that was asked hangs on this line.')));
      }
    }
    return out;
  }
  function renderWords() {
    const wide = root.classList.contains('cb-wide'), box = wide ? wordsBox : drawer, top = box.scrollTop, focus = document.activeElement?.dataset?.line;
    wordsBox.hidden = !wide; wordsBox.style.display = wide ? '' : 'none';
    wordsBtn.hidden = wide || !S.lines.length; wordsBtn.style.display = wordsBtn.hidden ? 'none' : '';
    drawer.hidden = wide || !S.words;
    wordsBtn.setAttribute('aria-expanded', String(!drawer.hidden));
    if (wide) wordsBox.replaceChildren(make('h3', '', 'What the page says'), ...lineList());
    else if (S.words) {
      const close = make('button', 'cb-do', 'Close'); close.onclick = () => { S.words = false; if (S.lit != null && touched) touched({ thing: null, lines: [] }); light(null); wordsBtn.focus({ preventScroll: true }); };
      drawer.replaceChildren(make('div', 'cb-bar', make('b', '', 'What the page says'), close), ...lineList());
    }
    box.scrollTop = top;
    if (focus != null && !S.open) box.querySelector(`[data-line="${CSS_escape(focus)}"]`)?.focus({ preventScroll: true });
    if (S.lit != null || S.open) { const e = box.querySelector('.cb-line.cb-lit'); if (e && box.offsetParent) inView(box, e); }
  }
  const CSS_escape = s => String(s).replace(/["\\]/g, '\\$&');
  function inView(box, e, pad = 54) {
    const b = box.getBoundingClientRect(), r = e.getBoundingClientRect();
    if (r.top < b.top + pad || r.bottom > b.bottom - 20) glide(box, box.scrollTop + r.top - b.top - Math.max(pad, (b.height - r.height) / 3));
  }
  const glide = (box, top) => box.scrollTo({ top: Math.max(0, top), behavior: still.matches ? 'auto' : 'smooth' });

  function light(number) {
    S.lit = number != null && S.lines.some(l => l.number === number) ? number : null;
    if (S.lit != null) {                 // bring what it holds into view
      const held = holds(S.lit);
      renderBench(); renderWords();
      const els = [...scroll.querySelectorAll('[data-thing]')].filter(e => held.has(e._thing));
      if (els.length) {
        const v = scroll.getBoundingClientRect(), hidden = drawer.hidden ? 0 : drawer.offsetHeight, room = v.height - hidden;
        const R = els.map(e => e.getBoundingClientRect()), top = Math.min(...R.map(r => r.top)), bottom = Math.max(...R.map(r => r.bottom));
        const [a, b] = bottom - top <= room - 20 ? [top, bottom] : [R[0].top, R[0].bottom];
        scroll.style.paddingBottom = hidden ? hidden + 20 + 'px' : '';
        if (a < v.top + 8 || b > v.top + room - 8) glide(scroll, scroll.scrollTop + a - v.top - Math.max(16, (room - (b - a)) / 2));
      }
    } else { scroll.style.paddingBottom = drawer.hidden ? '' : drawer.offsetHeight + 20 + 'px'; renderBench(); renderWords(); }
    renderCaption();
  }

  // ---- one thing, close up
  let slot = null;
  function enter(id, byHand) {
    if (!S.ids.includes(id)) return false;
    if (!thingIn(id, near())) { for (let r = S.rounds.length - 1; r >= 0; r--) if (thingIn(id, r)) { S.pos = S.goal = r; break; } }
    const from = S.open ? S.cam : null;
    S.lit = null; S.focus = null; S.words = false; S.back = S.open ? S.back : scroll.scrollTop;
    S.open = id;
    const first = open.hidden;
    open.hidden = false;
    renderOpen();
    open.scrollTop = 0;
    if (first) { open.classList.add('cb-enter'); void open.offsetWidth; open.classList.remove('cb-enter'); }
    scroll.classList.add('cb-away');
    if (slot) {
      const a = paper.getBoundingClientRect(), s = slot.box.getBoundingClientRect(), k = a.width / PAGE;
      S.cam = !still.matches ? from || { k, x: a.left - s.left, y: a.top - s.top } : null;
      S.camFrom = S.cam && { ...S.cam }; S.camT = S.cam ? 0 : 1;
    } else S.cam = null;
    renderWords(); renderCaption(); renderSheets(); S.dirty = true;
    if (byHand) { open.querySelector('.cb-back')?.focus({ preventScroll: true }); if (touched) touched({ thing: id, lines: linesOf(id) }); }
    return true;
  }
  function leave(byHand) {
    if (!S.open) return;
    const id = S.open;
    S.open = null; S.focus = null; slot = null; S.cam = null;
    open.hidden = true; open.replaceChildren(); scroll.classList.remove('cb-away');
    renderBench(); renderWords(); renderCaption(); renderSheets();
    scroll.scrollTop = S.back ?? scroll.scrollTop;
    if (byHand) {
      [...scroll.querySelectorAll('[data-thing]')].find(e => e._thing === id)?.focus({ preventScroll: true });
      if (touched) touched({ thing: null, lines: [] });
    }
  }
  const sentenceOf = (t, group) => t.groups.find(g => g.group === group)?.sentence || (group === 0 ? t.now?.text : t.sheets.find(s => s.group === group)?.text) || '';

  function decide(t, what) {
    S.said.set(t.id, what);
    if (what.mend) chosen({ thing: t.id, mend: true });
    else chosen({ thing: t.id, group: what.group, sentence: what.sentence });
    S.typed.delete(t.id);
    if (S.open === t.id) { renderOpen(true); renderWords(); }
    renderBench();
  }

  function renderOpen(keep) {
    const id = S.open, t = thingIn(id, near());
    if (!t) { leave(true); return; }
    const w = weigh(t, offs()), vs = versions(t, w), lines = linesOf(id), wide = root.classList.contains('cb-wide');
    const oldHand = open.querySelector('.cb-hand')?.scrollLeft || 0, oldTop = open.scrollTop, f = document.activeElement, inHand = open.contains(f) && (f.dataset.role || (f.tagName === 'TEXTAREA' ? 'own' : 'back')), sel = f?.selectionStart;
    open.setAttribute('aria-label', t.name);
    // where one is, and the way to the next
    const back = make('button', 'cb-do cb-back', '‹ Back'), next = make('button', 'cb-do cb-next', 'Next ›'), list = order(near());
    back.dataset.role = 'back'; next.dataset.role = 'next';
    back.onclick = () => leave(true);
    next.onclick = () => { const i = list.findIndex(o => o.t.id === id); enter(list[(i + 1) % list.length].t.id, true); open.querySelector('.cb-next')?.focus({ preventScroll: true }); };
    if (list.length < 2) next.style.visibility = 'hidden';
    const kids = [make('div', 'cb-bar', back, make('b', '', t.name), next), make('div', 'cb-ask', t.ask || '')];
    // the thing itself
    const pictured = S.placed.includes(id) && onPaper(t);
    if (pictured) {
      if (!slot || slot.id !== id) { slot = { id, box: make('div', 'cb-slot', make('canvas')) }; grab(slot.box, () => S.off.map((_, i) => i)); }
      slot.canvas = slot.box.firstChild;
      const box = frame(t, w), W = stage.clientWidth - 24;
      slot.frame = box;
      slot.high = Math.round(clamp(Math.min(W / box[2], 1.35) * box[3] + 20, 110, Math.max(130, stage.clientHeight * 0.35)));
      slot.box.style.height = slot.high + 'px';
      slot.canvas.setAttribute('role', 'img'); slot.canvas.setAttribute('aria-label', spoken(t, w));
      kids.push(slot.box);
    } else {
      slot = null;
      if (w.loose || w.asks || t.kind === 'happens') { const up = make('div', 'cb-words-up', words(t, w, true)); up._loose = w.loose; kids.push(up); }
    }
    // how it stands
    const state = make('div', 'cb-state');
    if (!lines.length) state.append(make('span', 'cb-note', make('span', 'cb-hole'), w.loose === 0 && w.n > 1 ? `Nobody has said this. ${upper(count(w.n))} builders did the same without being told, and the next one may not.` : 'Nobody has said this. No line of the page is about it.'));
    const said = today() && S.said.get(id);
    if (said) state.append(make('span', 'cb-note', make('span', 'cb-pin'), said.mend ? 'You said that the words are right, and the software needs to be built again.' : `You put on the page: “${said.sentence}” Whether it comes to rest is seen when builders have read the page again.`));
    if (state.childNodes.length) kids.push(state);
    if (w.asks && today() && !said) {
      const who = make('div', 'cb-who', make('h4', '', 'Who is right?')), a = 'The builders all have the same, and it isn’t what is there.';
      if (chosen) {
        const is = make('button', 'cb-is', 'What is there', make('span', '', 'The words need to say it.'));
        const they = make('button', 'cb-they', w.n === 1 ? 'The builder' : 'The builders', make('span', '', 'The software needs to be built again.'));
        is.onclick = () => decide(t, { group: 0, sentence: sentenceOf(t, 0) }); they.onclick = () => decide(t, { mend: true });
        who.append(make('div', 'cb-right', is, they));
      } else who.append(a + ' Either the words need to say it, or the software needs to be built again.');
      kids.push(who);
    }
    // the versions, in one's hand
    const hand = make('div', 'cb-hand'); hand.setAttribute('role', 'group'); hand.setAttribute('aria-label', 'The versions');
    for (const v of vs) {
      const [a, b] = whoSaid(v, w), card = make('div', 'cb-card' + (S.focus === v.group ? ' cb-up' : ''));
      card.style.setProperty('--edge', v.now ? 'var(--blue)' : t.now ? 'var(--redsolid)' : 'var(--text)');
      const extra = Math.min(4, v.who.length - (v.now ? 0 : 1));   // as many sheets as builders
      if (extra > 0) card.style.setProperty('--stack', Array.from({ length: extra }, (_, i) => `${(i + 1) * 3}px ${(i + 1) * 3}px 0 -1px var(--card),${(i + 1) * 3}px ${(i + 1) * 3}px 0 0 var(--line)`).join());
      card._group = v.group;
      card.append(make('div', 'cb-from', a, b && make('small', '', b)));
      if (v.picture) { const img = make('img'); img.src = v.picture; img.alt = ''; img.draggable = false; const box = make('div', 'cb-pic', img); img.onerror = () => box.remove(); img.onload = () => box.classList.toggle('cb-drawn', isDrawn(v.picture)); pic(v.picture); card.append(box); }
      const lead = sentenceOf(t, v.group);
      card.append(make('div', 'cb-gave', v.text));
      if (lead) card.append(make('div', 'cb-lead', make('small', '', 'The sentence that would lead here:'), lead));
      if (chosen && today() && lead) {
        const put = make('button', 'cb-press', said && said.group === v.group ? 'On the page' : 'Put this on the page');
        put.dataset.role = 'put' + v.group; put.setAttribute('aria-label', `Put this on the page: ${lead}`);
        if (said && said.group === v.group) { put.disabled = true; } else put.onclick = e => { e.stopPropagation(); decide(t, { group: v.group, sentence: lead }); };
        card.append(put);
      }
      card.tabIndex = 0; card.setAttribute('role', 'group'); card.setAttribute('aria-label', `${a}${b ? ', ' + b : ''}`);
      card.onkeydown = e => { if (e.target === card && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); card.click(); } };
      card.onclick = () => focusOn(S.focus === v.group ? null : v.group);
      hand.append(card);
    }
    if (chosen && today()) {
      const own = make('textarea'), put = make('button', 'cb-press', 'Put this on the page'), card = make('div', 'cb-card cb-mine', make('div', 'cb-from', 'Or in your own words'), own, put);
      card.style.setProperty('--edge', 'var(--text)');
      own.setAttribute('aria-label', 'Your own sentence for the page'); own.placeholder = 'One sentence, as it should stand on the page'; own.value = S.typed.get(id) || '';
      const ready = () => { put.disabled = !own.value.trim(); }; ready();
      own.oninput = () => { S.typed.set(id, own.value); ready(); };
      put.onclick = () => { const sentence = own.value.trim().replace(/\s+/g, ' '); if (sentence) decide(t, { group: null, sentence }); };
      hand.append(card);
    }
    let first = hand.scrollLeft;
    hand.onpointerdown = () => { hand._mine = true; };
    hand.onscroll = () => {              // the card that is in front is the one that lies on the original
      if (!hand._mine || hand.scrollWidth <= hand.clientWidth + 4) return;
      const L = hand.getBoundingClientRect().left + 16, c = [...hand.children].reduce((m, e) => Math.abs(e.getBoundingClientRect().left - L) < Math.abs(m.getBoundingClientRect().left - L) ? e : m);
      if (c._group !== undefined && (S.focus !== null || Math.abs(hand.scrollLeft - first) > 40)) focusOn(c._group);
    };
    kids.push(hand);
    if (lines.length && !wide) kids.push(make('div', 'cb-held', make('h3', '', lines.length === 1 ? 'This line of the page holds it' : 'These lines of the page hold it'), ...S.lines.filter(l => lines.includes(l.number)).map(l => lineRow(l, true))));
    if (!today()) { const go = make('button', 'cb-do', 'Go to today'); go.onclick = () => goTo(S.rounds.length - 1); state.append(go); if (!state.parentNode && !kids.includes(state)) kids.splice(3, 0, state); }
    open.replaceChildren(...kids);
    open._ways = [...open.querySelectorAll('.cb-words-up .cb-way')].filter(x => x._way);
    if (keep) { hand.scrollLeft = oldHand; open.scrollTop = oldTop; first = oldHand; }
    if (!keep && !still.matches) [...hand.children].forEach((c, i) => c.animate([{ transform: `translateY(${90 + i * 26}px) rotate(${3 - i * 1.5}deg)`, opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 380 + i * 90, easing: 'cubic-bezier(.2,.8,.3,1)', fill: 'backwards' }));
    if (inHand) { const e = inHand === 'own' ? open.querySelector('textarea') : open.querySelector(`[data-role="${inHand}"]`); (e || open.querySelector('.cb-back')).focus({ preventScroll: true }); if (inHand === 'own' && e) e.setSelectionRange(sel, sel); }
    S.dirty = true;
  }
  function focusOn(g) {
    if (S.focus === g) return;
    S.focus = g; S.dirty = true;
    for (const c of open.querySelectorAll('.cb-card')) c.classList.toggle('cb-up', c._group === g && g != null);
  }
  function frame(t, w) {                 // what has to be seen close up: the original and what lies upon it
    const b = boxOf(t, w), all = [b, ...t.sheets.filter(s => s.picture && s.place && s.group !== 0).map(s => upon(s.place, b))];
    const l = Math.min(...all.map(b => b[0])), o = Math.min(...all.map(b => b[1]));
    return [l - 14, o - 10, Math.max(...all.map(b => b[0] + b[2])) - l + 28, Math.max(...all.map(b => b[1] + b[3])) - o + 20];
  }

  // ---- what stands under it
  function cameWith(r) {                 // the sentence with which something came to rest
    if (r < 1) return null;
    let best = null;
    const before = new Set(at(r - 1).things.flatMap(t => t.lines));
    for (const t of at(r).things) {
      const old = thingIn(t.id, r - 1); if (!old) continue;
      const a = weigh(old), b = weigh(t), better = a.loose + a.red - b.loose - b.red;
      if (better <= 0) continue;
      for (const n of t.lines) if (!old.lines.includes(n)) {
        const s = better + (before.has(n) ? 0 : 1) + (b.rest ? 1 : 0);
        if (!best || s > best.s) best = { s, n, t, rest: b.rest || (!t.now && b.loose === 0) };
      }
    }
    if (!best) return null;
    const line = S.lines.find(l => l.number === best.n); if (!line) return null;
    const near = (best.t.now?.text || '') + ' ' + best.t.name;   // of a long line, the sentence that is about this
    const parts = bare(line.text).match(/[^.!?]+[.!?]+["”’)]*(?=\s+\p{Lu}|\s*$)|.+$/gu) || [bare(line.text)];
    const says = parts.map(s => s.trim()).filter(s => s.length > 12 && s.length < 170).reduce((m, s) => !m || alike(s, near) > alike(m, near) ? s : m, null);
    return { ...best, text: says && (says.match(/"/g) || []).length % 2 ? says + '"' : says };
  }
  function renderCaption() {
    root.classList.toggle('cb-close', !!S.open);
    const r = near(), n = builders(r), things = at(r)?.things || [], w = things.map(t => ({ t, w: weigh(t, offs()) }));
    const told = at(r)?.how === 'made' ? 'made' : 'said', off = S.off.filter(o => o.to).length;
    const some = things.some(t => t.now), who = n === 1 ? 'One builder, an AI,' : `${upper(count(n))} builders, all of them AIs,`;
    let kids;
    caption.style.display = things.length ? '' : 'none';
    if (!things.length) kids = [''];
    else if (S.lit != null) { const h = holds(S.lit); kids = [make('span', 'cb-pin'), make('span', '', h.size ? `This line holds ${h.size === 1 ? 'one thing' : count(h.size) + ' things'}: ${order(r).filter(o => h.has(o.t.id)).slice(0, 3).map(o => o.t.name).join(', ')}${h.size > 3 ? ' and more' : ''}.` : 'Nothing that was asked hangs on this line.')]; }
    else if (off && off === S.off.length) kids = [some ? 'This is how it really is, without the sheets.' : 'Without the sheets nothing is here, because nothing has been made yet.'];
    else if (S.intro && r === 0) kids = [some ? `${who} got only the words of this page. What each ${told} lies over what is really there.` : `${who} got only these words. What each made of them lies one upon the other.`];
    else {
      const c = cameWith(r), loose = w.filter(x => x.w.loose > 0), asks = w.filter(x => x.w.asks);
      if (c?.text && (S.intro || !today())) kids = [make('span', 'cb-pin'), make('span', '', `“${c.text}”`)];
      else if (loose.length && asks.length && today()) kids = ['Some of this is loose, and some is red: there the builders all have something else. Touch it.'];
      else if (loose.length) kids = [today() ? (loose.length > things.length / 2 ? 'Most of this is loose: the builders differ. Touch it.' : `${loose.length === 1 ? 'One thing is' : 'Some of this is'} loose: the builders differ. Touch it.`) : r === 0 ? 'The first time, most of it was left to the builders.' : `Still loose: ${loose.sort((a, b) => b.w.loose - a.w.loose).slice(0, 2).map(x => x.t.name).join(', ')}.`];
      else if (asks.length) kids = ['All of it is still, and some of it isn’t as it is. Touch what is red.'];
      else kids = [some ? 'All of it is still, and as it really is.' : 'All of it is still: the builders say the same.'];
    }
    // rings that are too many to have words of their own are explained once, here
    if (!S.intro && S.lit == null && !kids.some(k => k.nodeType) && off < S.off.length && things.filter(t => S.placed.includes(t.id) && !linesOf(t.id).length).length > 3)
      kids = [`${today() ? 'Nobody has said' : 'Nobody had said'} what has a ring, so the builders ${today() ? 'choose' : 'chose'} it for themselves.${today() ? ' Touch it.' : ''}`];
    caption.replaceChildren(...kids);
    const sw = (c, ...t) => make('span', '', Object.assign(make('i'), { style: `background:${c}` }), ...t);
    const red = S.dark ? '#ff8a7c' : '#c8402f', dark = S.dark ? '#f3f3ec' : '#2a2225';
    legend.replaceChildren(...(!things.length ? [] : some ? [sw('var(--blue)', 'as it is'), sw(red, n === 1 ? 'as the builder has it' : `as the builders have it`), sw(dark, 'the same')] : [sw(dark, 'the same for all'), sw(S.dark ? '#a5b2b8' : '#8b8383', 'where they part')]));
  }
  function renderSheets() {
    const n = S.off.length, none = !n || !S.ids.length;
    tools.style.display = none && !S.lines.length ? 'none' : ''; allBtn.hidden = shakeBtn.hidden = sheetsBox.hidden = none;
    for (const e of [allBtn, shakeBtn, sheetsBox]) e.style.display = none ? 'none' : '';
    if (still.matches) shakeBtn.style.display = 'none';
    if (sheetsBox.children.length !== n) sheetsBox.replaceChildren(...S.off.map((_, i) => {
      const b = make('button', 'cb-sheet', make('i')); b.dataset.sheet = i;
      if (n > 5) b.style.width = Math.max(14, 150 / n) + 'px';
      return b;
    }));
    const some = at(near())?.things.some(t => t.now);
    [...sheetsBox.children].forEach((b, i) => {
      const on = !S.off[i].to; b.setAttribute('aria-pressed', String(on)); b.setAttribute('aria-label', `Sheet of builder ${i + 1}, ${on ? 'lying on it' : 'pulled off'}`); b.title = on ? 'Pull this sheet off' : 'Lay this sheet on';
      b.style.setProperty('--sheet', S.dark ? (some ? 'rgba(255,112,98,.45)' : 'rgba(200,210,214,.4)') : some ? 'rgba(200,50,40,.32)' : 'rgba(60,50,55,.3)');
      b.firstChild.style.borderColor = some ? '' : 'var(--soft)';
    });
    allBtn.textContent = S.off.every(o => o.to) ? 'Lay on' : 'Pull off'; allBtn.setAttribute('aria-label', S.off.every(o => o.to) ? 'Lay all sheets on again' : 'Pull all sheets off, to see only the original');
  }
  function setOff(i, to) {
    S.off[i].to = to; if (still.matches) S.off[i].at = to;
    after();
  }
  function setAll(to) { S.off.forEach(o => { o.to = to; if (still.matches) o.at = to; }); after(); }
  function after() { renderSheets(); renderBench(); renderCaption(); if (S.open) renderOpen(true); S.dirty = true; }

  // ---- the wave
  let waveParts = null;
  function renderWave() {
    const n = S.rounds.length;
    time.style.display = n ? '' : 'none';
    ends.style.display = n > 1 ? '' : 'none';
    wave.classList.toggle('cb-once', n < 2);
    if (!n) return;
    const W = wave.clientWidth || 300, H = wave.clientHeight || 50, pad = 14, NS = 'http://www.w3.org/2000/svg';
    const el = (tag, o) => { const e = document.createElementNS(NS, tag); for (const k in o) e.setAttribute(k, o[k]); return e; };
    const height = x => { const p = n < 2 ? 0 : clamp((x - pad) / (W - 2 * pad), 0, 1) * (n - 1), a = Math.floor(p), f = ease(p - a); return mix(at(a).loose, at(Math.min(a + 1, n - 1)).loose, f); };
    const y = x => H / 2 + Math.sin((x - pad) / 9.5) * Math.min(1, height(x) / 0.55) * (H / 2 - 6);
    let d = '';
    for (let x = pad; x <= W - pad; x += 1.5) d += (d ? 'L' : 'M') + x.toFixed(1) + ' ' + y(x).toFixed(1);
    const g = el('linearGradient', { id: 'cb' + Math.random().toString(36).slice(2), gradientUnits: 'userSpaceOnUse', x1: pad, x2: W - pad, y1: 0, y2: 0 });
    const ink = S.dark ? [243, 243, 236] : [42, 34, 37], red = S.dark ? [255, 112, 98] : [196, 40, 30];
    S.rounds.forEach((r, i) => g.append(el('stop', { offset: n < 2 ? 0 : i / (n - 1), 'stop-color': `rgb(${ink.map((c, j) => Math.round(mix(c, red[j], Math.min(1, r.red * 1.15))))})` })));
    const line = el('path', { d, fill: 'none', stroke: `url(#${g.id})`, 'stroke-width': 2.6, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' });
    const dots = n > 1 ? S.rounds.map((_, i) => el('circle', { cx: pad + (W - 2 * pad) * i / (n - 1), cy: H - 2, r: 2.2, fill: 'var(--soft)' })) : [];
    const knob = el('circle', { r: 11, fill: S.dark ? '#f3f3ec' : '#fffdf6', stroke: 'var(--mark)', 'stroke-width': 4 });
    const svg = el('svg', { 'aria-hidden': 'true' });
    svg.append(g, line, ...dots, ...(n > 1 ? [knob] : []));
    wave.replaceChildren(svg);
    waveParts = { W, pad, y, knob };
    if (n > 1) { wave.setAttribute('role', 'slider'); wave.tabIndex = 0; wave.setAttribute('aria-label', 'The rounds, from the first to today'); wave.setAttribute('aria-valuemin', 1); wave.setAttribute('aria-valuemax', n); }
    else { wave.setAttribute('role', 'img'); wave.removeAttribute('tabindex'); wave.setAttribute('aria-label', at(0).loose ? 'The builders were asked once, and some of it is loose' : 'The builders were asked once, and all of it is still'); }
    moveKnob();
  }
  function moveKnob() {
    const n = S.rounds.length; if (!waveParts || n < 2) return;
    const x = waveParts.pad + (waveParts.W - 2 * waveParts.pad) * S.pos / (n - 1);
    waveParts.knob.setAttribute('cx', x); waveParts.knob.setAttribute('cy', waveParts.y(x));
    const r = near(), loose = at(r).things.filter(t => weigh(t).loose > 0).map(t => t.name);
    wave.setAttribute('aria-valuenow', r + 1); wave.setAttribute('aria-valuetext', `${r === n - 1 ? 'Today' : `Round ${r + 1} of ${n}`}. ${loose.length ? 'Loose: ' + loose.join(', ') : 'All of it is still'}.`);
  }
  function goTo(r) { S.goal = clamp(r, 0, S.rounds.length - 1); if (still.matches) S.pos = S.goal; S.dirty = true; settle(); }
  function settle() {                    // the words follow when another round is nearer
    moveKnob();
    if (near() === S.shown) return;
    renderBench(true); renderWords(); renderCaption(); renderSheets();
    if (S.open) renderOpen(true);
  }

  // ---- hands
  const hand = () => { everTouched = true; if (S.intro) endIntro(); };
  const endIntro = () => { S.intro = null; S.unrest = 0; S.goal = S.rounds.length - 1; if (still.matches) S.pos = S.goal; renderTexts(); renderSpots(); renderCaption(); };
  // While the show runs, a press holds it as it is, and it ends once the press has reached what lies under it. Whatever is
  // drawn anew before that would take the thing away from under somebody's finger.
  const press = () => {
    if (!S.intro) return hand();
    everTouched = true; S.intro.held = true;
    const over = () => { window.removeEventListener('pointerup', over); window.removeEventListener('pointercancel', over); setTimeout(() => { if (S.intro) endIntro(); }, 0); };
    window.addEventListener('pointerup', over); window.addEventListener('pointercancel', over);
  };
  root.addEventListener('click', () => { if (S.intro) endIntro(); }, true);
  root.addEventListener('pointerdown', press, true); root.addEventListener('wheel', hand, { capture: true, passive: true });
  root.addEventListener('keydown', e => {
    if (!['Shift', 'Control', 'Alt', 'Meta'].includes(e.key)) hand();
    if (e.key === 'Escape') {
      if (S.open) { leave(true); e.stopPropagation(); }
      else if (S.lit != null) { light(null); e.stopPropagation(); }
      else if (S.words) { S.words = false; renderWords(); scroll.style.paddingBottom = ''; wordsBtn.focus(); e.stopPropagation(); }
    }
  }, true);

  wave.addEventListener('pointerdown', e => {
    if (S.rounds.length < 2 || e.button) return;
    const move = ev => { const b = wave.getBoundingClientRect(); S.pos = S.goal = clamp((ev.clientX - b.left - waveParts.pad) / (b.width - 2 * waveParts.pad), 0, 1) * (S.rounds.length - 1); S.dirty = true; settle(); };
    const up = () => { wave.onpointermove = wave.onpointerup = wave.onpointercancel = null; S.sliding = false; goTo(Math.round(S.pos)); };
    try { wave.setPointerCapture(e.pointerId); } catch { /* a pointer that is gone already */ }
    S.sliding = true; wave.onpointermove = move; wave.onpointerup = wave.onpointercancel = up; move(e);
  });
  wave.addEventListener('keydown', e => {
    const n = S.rounds.length; if (n < 2) return;
    const to = { ArrowLeft: S.goal - 1, ArrowDown: S.goal - 1, ArrowRight: S.goal + 1, ArrowUp: S.goal + 1, Home: 0, End: n - 1 }[e.key];
    if (to != null) { e.preventDefault(); goTo(to); }
  });

  // Pulling: on the paper all sheets, at its corner in the dock one of them.
  function grab(target, which) {
    target.addEventListener('pointerdown', e => {
      if (e.button || !S.off.length) return;
      const x0 = e.clientX, y0 = e.clientY, list = which(e); if (!list.length) return;
      let on = false, lastX = x0;
      S.dragged = false;
      const move = ev => {
        const dx = ev.clientX - x0;
        if (!on && Math.abs(dx) > 7 && Math.abs(dx) > Math.abs(ev.clientY - y0)) { on = S.dragged = true; try { target.setPointerCapture(ev.pointerId); } catch { /* gone */ } }
        if (!on) return;
        for (const i of list) if (!S.off[i].to) S.x[i] = dx;
        S.energy = Math.min(1.6, S.energy + Math.abs(ev.clientX - lastX) / 220); lastX = ev.clientX; S.dirty = true;
        if (S.energy > 1.2 && !S.buzz && at(near()).loose > 0) { S.buzz = true; try { navigator.vibrate?.(Math.round(12 + 60 * at(near()).loose)); } catch { /* not here */ } }
      };
      const up = () => {
        window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', up);
        S.buzz = false;
        if (on) {
          const W = paper.clientWidth || stage.clientWidth;
          for (const i of list) if (!S.off[i].to && Math.abs(S.x[i]) > W * 0.36) { S.off[i].at = clamp(Math.abs(S.x[i]) / (W * 1.15), 0, 0.95); S.x[i] = 0; S.off[i].to = 1; }
          if (still.matches) list.forEach(i => { S.off[i].at = S.off[i].to; S.x[i] = 0; });
          after();
          setTimeout(() => { S.dragged = false; }, 60);
        }
      };
      window.addEventListener('pointermove', move); window.addEventListener('pointerup', up); window.addEventListener('pointercancel', up);
    });
  }
  grab(paper, () => S.off.map((_, i) => i));
  grab(texts, () => S.off.map((_, i) => i));
  grab(sheetsBox, e => { const b = e.target.closest('[data-sheet]'); return b ? [+b.dataset.sheet] : []; });
  texts.style.touchAction = 'pan-y';
  sheetsBox.addEventListener('click', e => { const b = e.target.closest('[data-sheet]'); if (b && !S.dragged) setOff(+b.dataset.sheet, S.off[+b.dataset.sheet].to ? 0 : 1); });
  allBtn.onclick = () => setAll(S.off.every(o => o.to) ? 0 : 1);
  const shake = force => { if (still.matches) return; S.swingV += force; S.energy = Math.min(1.6, S.energy + 0.9); S.dirty = true; };
  shakeBtn.onclick = () => shake(1100);
  wordsBtn.onclick = () => { if (S.open) leave(true); S.words = !S.words; S.lit = null; renderWords(); light(null); };
  paper.addEventListener('click', e => {   // a finger is wide: beside a thing is on it
    if (S.dragged || e.target.closest('.cb-spot')) return;
    let best = null;
    for (const s of spots.querySelectorAll('.cb-spot')) { const b = s.getBoundingClientRect(), d = Math.hypot(Math.max(b.left - e.clientX, 0, e.clientX - b.right), Math.max(b.top - e.clientY, 0, e.clientY - b.bottom)); if (!best || d < best.d) best = { d, id: s._thing }; }
    if (best && best.d < 24) enter(best.id, true); else if (S.lit != null) light(null);
  });
  scroll.addEventListener('click', e => { if (S.lit != null && [scroll, layout, texts, nameBox].includes(e.target)) light(null); });
  const motion = e => {
    const a = e.accelerationIncludingGravity || e.acceleration; if (!a || !S.visible) return;
    const was = S.accel; S.accel = a.x || 0;
    if (was != null && Math.abs(S.accel - was) > 9) { hand(); shake(clamp((S.accel - was) * 60, -1300, 1300)); }
  };
  window.addEventListener('devicemotion', motion);

  // ---- every moment
  let last = 0, frameId = 0, wasOn = false;
  function tick(now) {
    frameId = requestAnimationFrame(tick);
    if (!root.isConnected) { if (wasOn) end(); return; }
    wasOn = true;
    const dt = Math.min(0.05, (now - last) / 1000 || 0);
    if (!S.visible || !S.rounds.length || !root.clientWidth) { last = now; return; }
    const busy = S.dirty || S.intro || S.pos !== S.goal || S.off.some(o => o.at !== o.to) || S.x.some(x => x) || Math.abs(S.swing) > 0.2 || Math.abs(S.swingV) > 2 || S.cam;
    if (!busy && now - last < 30) return;  // a slow sway needs no more than this
    last = now;
    if (!still.matches) S.time += dt;
    if (S.intro && !S.intro.held) {
      S.intro.t += dt;
      const n = S.rounds.length, hold = n > 1 ? 3 : 1.6, each = clamp(9 / n, 0.7, 1.5);
      if (n > 1) {
        const p = Math.max(0, S.intro.t - hold) / each, a = Math.floor(p), f = ease(clamp((p - a) / 0.72, 0, 1));
        S.pos = S.goal = Math.min(n - 1, a + f); settle();
        S.unrest = 0.5 * (1 - ease(S.intro.t / 1.2));
        if (p >= n) endIntro();
      } else { S.unrest = 1 - ease((S.intro.t - hold) / 2.2); if (S.intro.t > hold + 2.3) endIntro(); }
      S.dirty = true;
    } else if (S.pos !== S.goal && !S.sliding) {
      const d = S.goal - S.pos, step = dt * Math.max(2.4, Math.abs(d) * 3);
      S.pos = Math.abs(d) <= step ? S.goal : S.pos + Math.sign(d) * step; S.dirty = true; settle();
    }
    for (const o of S.off) if (o.at !== o.to) { const d = dt * 2.4; o.at = o.at < o.to ? Math.min(o.to, o.at + d) : Math.max(o.to, o.at - d); S.dirty = true; }
    if (!S.dragged) S.x = S.x.map(x => still.matches || Math.abs(x) < 0.5 ? 0 : x * Math.exp(-dt * 9));
    if (S.swing || S.swingV) { S.swingV += (-S.swing * 320 - S.swingV * 3.2) * dt; S.swing += S.swingV * dt; if (Math.abs(S.swing) < 0.2 && Math.abs(S.swingV) < 2) S.swing = S.swingV = 0; S.dirty = true; }
    S.energy *= Math.exp(-dt * 1.3); if (S.energy < 0.01) S.energy = 0;

    const loose = at(near()).loose > 0 || (S.pos % 1);
    if (S.open) {
      if (slot) { if (loose || S.dirty || S.cam) closeUp(dt); }
      sway(open._ways || [], open.querySelector('.cb-words-up')?._loose || 0, 0, true);
    } else {
      if (S.placed.length && (S.dirty || (loose && !still.matches))) {
        const W = paper.clientWidth, H = paper.clientHeight, dpr = Math.min(3, window.devicePixelRatio || 1);
        if (canvas.width !== Math.round(W * dpr) || canvas.height !== Math.round(H * dpr)) { canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr); }
        draw(ctx, W, H, dpr, W / PAGE, 0, 0);
      }
      const between = 1 - 0.75 * Math.sin(Math.PI * Math.abs(S.pos - Math.round(S.pos)) );
      for (const el of texts.children) {
        const said = el.children[1]; if (!said) continue;
        said.style.opacity = between < 0.999 ? between.toFixed(3) : '';
        sway(el._ways, el._loose, el._seed, false, el);
        if (el._raw) { const u = S.unrest; for (const c of said.children) if (!c.classList.contains('cb-raw')) c.style.opacity = (1 - u).toFixed(3); said.style.color = u > 0.01 ? 'transparent' : ''; el._raw.forEach((x, i) => { x.style.opacity = (u * 0.8).toFixed(3); x.style.transform = `translate(${Math.cos(i * 2.1) * 12 * u}px,${Math.sin(i * 2.1) * 9 * u}px)`; }); }
      }
    }
    S.dirty = false;
  }
  function sway(ways, loose, seed, apart, el) {
    if (!ways?.length) return;
    const groups = el?._groups || order(near()).find(o => o.t.id === S.open)?.w.list.map(g => g.group) || [], many = groups.length;
    for (const x of ways) {
      const orders = x._way.groups.map(g => groups.indexOf(g)).filter(i => i >= 0);
      const lane = apart || x.classList.contains('cb-lane');
      const f = orders.length ? Math.max(...orders.map(o => turn(o, many, seed))) : 0;
      let o = 1, dx = 0;
      if (loose) {
        o = lane ? 1 - 0.3 * loose * (1 - f) : 1 - (0.5 + 0.45 * Math.min(1, loose * 1.5)) * (1 - f);
        if (!orders.length) o = lane ? 1 : 0.55;
        if (!still.matches && orders.length) dx = Math.sin(S.time * 1.05 + seed * 5 + orders[0] * 2.1) * loose * (lane ? 5 : 8) + S.swing * Math.min(1, loose * 1.3) * 0.7;
      }
      if (orders.length && !S.off.every(o => o.to)) dx += (S.x.find(v => v) || 0) * mix(Math.min(1, loose * 1.3), 1, 0) * 0.8;
      if (S.focus != null && apart) o = x._way.groups.includes(S.focus) || (S.focus === 0 && x._way.now) ? 1 : 0.25;
      if (x.parentElement.closest('.cb-lane')) dx = 0;
      x.style.opacity = o.toFixed(3); x.style.transform = dx ? `translateX(${dx.toFixed(2)}px)` : '';
    }
  }
  function closeUp(dt) {
    const c = slot.canvas, W = slot.box.clientWidth, H = slot.box.clientHeight, dpr = Math.min(3, window.devicePixelRatio || 1);
    if (!W) return;
    if (c.width !== Math.round(W * dpr) || c.height !== Math.round(H * dpr)) { c.width = Math.round(W * dpr); c.height = Math.round(H * dpr); }
    const f = slot.frame, k = Math.min(W / f[2], H / f[3], 1.6), to = { k, x: W / 2 - (f[0] + f[2] / 2) * k, y: H / 2 - (f[1] + f[3] / 2) * k };
    let cam = to;
    if (S.cam && S.camT < 1) {
      S.camT = Math.min(1, S.camT + dt / 0.6);
      const e = ease(S.camT), a = S.camFrom, kk = a.k * Math.pow(k / a.k, e);   // what is in the middle stays the same for the eye
      const g = Math.abs(k - a.k) < 1e-4 ? e : (kk - a.k) / (k - a.k);
      cam = { k: kk, x: mix(a.x, to.x, g), y: mix(a.y, to.y, g) };
    }
    S.cam = S.camT < 1 ? cam : null;
    draw(c.getContext('2d'), W, H, dpr, cam.k, cam.x, cam.y, S.open);
  }

  // ---- size and light
  function size() {
    if (!S.measured && root.clientWidth) {  // an element without a height of its own gets one that can be used
      S.measured = true; root.style.height = '0'; const own = element.clientHeight; root.style.height = own < 40 ? '640px' : '';
    }
    const W = root.clientWidth, H = root.clientHeight; if (!W || !H) return;
    const forced = getComputedStyle(element).colorScheme;
    S.dark = forced === 'dark' ? true : forced === 'light' ? false : darkness.matches;
    root.classList.toggle('cb-dark', S.dark); root.classList.toggle('cb-mid', W >= 720); root.classList.toggle('cb-wide', W >= 1060 && S.lines.length > 0); root.classList.toggle('cb-low', H < 600); root.classList.toggle('cb-slim', W < 372 || (W < 440 && S.off.length > 5));
    if (S.words && root.classList.contains('cb-wide')) S.words = false;
    paper.style.height = Math.round((paper.clientWidth || W) * S.high / PAGE) + 'px';
    renderBench(); paper.style.height = Math.round((paper.clientWidth || W) * S.high / PAGE) + 'px';
    renderSpots(); renderWords(); renderWave(); renderCaption(); renderSheets();
    if (S.open) renderOpen(true);
    S.dirty = true;
  }
  let sized = '';
  const watch = new ResizeObserver(() => { const s = root.clientWidth + 'x' + root.clientHeight; if (s !== sized) { sized = s; size(); } });
  const seen = new IntersectionObserver(e => { S.visible = e.at(-1).isIntersecting; if (S.visible) S.dirty = true; });
  const relight = () => size();
  darkness.addEventListener('change', relight); still.addEventListener('change', relight);
  function end() {
    cancelAnimationFrame(frameId); watch.disconnect(); seen.disconnect(); window.removeEventListener('devicemotion', motion);
    darkness.removeEventListener('change', relight); still.removeEventListener('change', relight); root.remove();
    if (benches.get(element) === end) benches.delete(element);
  }
  benches.set(element, end);

  // ---- begin
  take(view);
  S.pos = S.goal = Math.max(0, S.rounds.length - 1);
  if (!everTouched && !still.matches && S.ids.length && S.off.length > 1) { S.intro = { t: 0 }; S.pos = S.goal = 0; S.unrest = S.rounds.length > 1 ? 0.5 : 1; }
  for (const r of [...S.rounds].reverse()) for (const t of r.things) if (S.placed.includes(t.id)) { if (t.now?.picture) pic(t.now.picture); for (const s of t.sheets) if (s.picture && s.group !== 0) { if (t.sheets.find(o => o.group === s.group && o.picture && o.place) === s) pic(s.picture); } }
  size(); sized = root.clientWidth + 'x' + root.clientHeight;
  watch.observe(root); seen.observe(root);
  frameId = requestAnimationFrame(tick);

  function readingAt() { // the first thing in words whose beginning is in view, and where it stands
    const box = scroll.getBoundingClientRect();
    for (const e of [...texts.children, ...scroll.querySelectorAll('[data-thing]')]) { const r = e.getBoundingClientRect(); if (r.top >= box.top - 4 && r.top < box.bottom) return { id: e.dataset.thing, y: r.top }; }
    return null;
  }
  function stayThere() { // the words can follow a moment later, when the new round has come nearer
    if (!S.hold || S.open || performance.now() > S.hold.until) return;
    const e = [...scroll.querySelectorAll('[data-thing]')].find(x => x.dataset.thing === S.hold.id);
    if (e) scroll.scrollTop += e.getBoundingClientRect().top - S.hold.y;
  }
  for (const what of ['wheel', 'pointerdown', 'touchstart', 'keydown']) root.addEventListener(what, () => { S.hold = null; }, { capture: true, passive: true });
  return {
    update(next) {
      const atEnd = S.goal >= S.rounds.length - 1, number = at(near())?.number, litText = S.lines.find(l => l.number === S.lit)?.text;
      const had = new Map([...S.said].map(([id]) => [id, S.rounds.filter(r => r.map.has(id)).length])), top = scroll.scrollTop;
      // For somebody who hasn't touched it, it goes on coming to rest, also when something new has come.
      const intro = S.intro && !S.intro.held ? S.intro : null, part = intro ? S.rounds.length : 0; S.intro = null; if (!intro) S.unrest = 0;
      const seen = readingAt();
      take(next);
      for (const [id, n] of had) if (S.rounds.filter(r => r.map.has(id)).length > n || !S.ids.includes(id)) S.said.delete(id);
      const end = Math.max(0, S.rounds.length - 1), same = S.rounds.findIndex(r => r.number === number);
      if (atEnd) { S.goal = end; S.pos = same >= 0 && !S.open && !still.matches ? same : end; } else S.pos = S.goal = same >= 0 ? same : end;
      if (S.lit != null) S.lit = S.lines.find(l => l.text === litText)?.number ?? null;
      if (S.open && !thingIn(S.open, near())) { if (thingIn(S.open, end)) S.pos = S.goal = end; else leave(true); }
      if (intro && S.rounds.length >= part) { S.intro = intro; if (S.rounds.length > part) { const n = S.rounds.length, hold = part > 1 ? 3 : 1.6, each = clamp(9 / part, 0.7, 1.5), next = clamp(9 / n, 0.7, 1.5); intro.t = intro.t <= hold ? intro.t : (n > 1 ? 3 : 1.6) + (intro.t - hold) / each * next; } S.dirty = true; }
      size(); scroll.scrollTop = top;
      // What was in view stays where it was, also when something else has moved above it.
      S.hold = seen && { ...seen, until: performance.now() + 3000 }; stayThere();
    },
    show(what) {
      if (S.intro) endIntro();
      if (S.pos !== S.goal && !S.sliding && !what) S.pos = S.goal;
      if (what && what.thing != null) { S.pos = S.goal; settle(); enter(what.thing, false); return; }
      if (S.open) leave(false);
      if (what && what.line != null) { S.pos = S.goal; settle(); light(what.line); return; }
      S.words = false; light(null);
    },
  };
}
