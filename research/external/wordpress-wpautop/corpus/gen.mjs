// Deterministic corpus for the wpautop trial. Synthetic inputs only.
// node corpus/gen.mjs > corpus/cases.json
// Each case: { id, group, text, br }. Every text is run with br=true and br=false.
import { fixed } from './fixed.mjs';

function rng(seed) { // mulberry32
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const WORDS = ['alpha', 'beta', 'gamma', 'delta', 'one', 'two', 'x', 'Lorem', 'ipsum', 'café', 'naïve', 'done.', '42', 'a&amp;b', '—', '"q"', "it's"];
const NL = ['\n', '\n', '\n\n', '\n\n\n', '\r\n', '\r\n\r\n', ' \n', '\n \n', '\t\n\n', '\n\t'];
const INLINE = [
  w => `<b>${w}</b>`, w => `<em>${w}</em>`, w => `<a href="https://example.test/">${w}</a>`, w => `<span class="s">${w}</span>`,
  w => `<code>${w}</code>`, () => '<img src="i.png" alt="i">', () => '<br>', () => '<br/>', () => '<br />', w => `<strong>${w}</strong>`,
];
const BLOCK_WRAP = [
  b => `<div>${b}</div>`, b => `<p>${b}</p>`, b => `<blockquote>${b}</blockquote>`, b => `<h2>${b}</h2>`,
  b => `<ul>\n<li>${b}</li>\n<li>${b}</li>\n</ul>`, b => `<ol><li>${b}</li></ol>`, b => `<table><tr><td>${b}</td></tr></table>`,
  b => `<section class="c">\n${b}\n</section>`, b => `<figure>${b}<figcaption>${b}</figcaption></figure>`, b => `<dl><dt>${b}</dt><dd>${b}</dd></dl>`,
  b => `<address>${b}</address>`, b => `<form action="/f">${b}</form>`, b => `<details><summary>${b}</summary>${b}</details>`,
];
const EDGE = [
  () => '<P>up\ncase</P>', () => '<DIV>x</DIV>', () => '<param name="a">', () => '<preview>p\nq</preview>', () => '<link rel="x">',
  () => '<track src="t">', () => '<br>\n<br>', () => '<br />  <br/>', () => '<hr>', () => '<hr />', () => '<hr class="h">',
  () => '<select>\n<option>a</option>\n<option>b</option>\n</select>', () => '<object data="o">\n<param name="p" value="v">\n<embed src="e">\n</object>',
  () => '<video controls>\n<source src="v.mp4">\n<track src="t.vtt">\n</video>', () => '[audio src="a.mp3"]\n<source src="a.ogg">\n[/audio]',
  () => '<figure><img src="f">\n<figcaption>cap</figcaption>\n</figure>', () => '<!-- note\nmore -->', () => '<!--x-->', () => '<!-->',
  () => '<![CDATA[a\nb]]>', () => '<a\nhref="m">multi</a>', () => '<p class="a\nb">attr</p>', () => '<blockquote cite=\'a>b\'>bq</blockquote>',
  () => '<script>var a=1;\nvar b=2;</script>', () => '<style>p{}\na{}</style>', () => '<svg>\n<path d="M0"/>\n</svg>', () => '<math>\n<mi>x</mi>\n</math>',
  () => 'nb sp \n ', () => 'ls sep', () => '<li>loose\nitem</li>', () => 'tail <', () => '<b>unclosed', () => '</p>', () => '<p>',
  () => '<br /> \nafter', () => 'x\t\n\ty', () => '<pre class="c">a\n\n  b</pre>', () => '</pre>', () => '<pre>z',
];
const PRE_RAW = [
  () => '<pre>code\n\n  indented\n</pre>', () => '<pre><b>x</b>\r\ny</pre>', () => 'before<pre>mid</pre>after', () => '<pre>a</pre><pre>b\nc</pre>',
  () => '<script>\nif (a < b) {\n}\n</script>', () => '<style>\n.a { }\n\n.b { }\n</style>', () => '<!--\n\ncomment\n\n-->',
  () => '<div\nclass="x"\n>body</div>', () => '<img\nsrc="a"\nalt="b">', () => '<textarea>t\n\nu</textarea>', () => '<code>c\nd</code>',
];

function pick(r, arr) { return arr[Math.floor(r() * arr.length)]; }
function words(r, n) { let s = []; for (let i = 0; i < n; i++) s.push(pick(r, WORDS)); return s.join(' '); }
function inline(r) { return r() < 0.35 ? pick(r, INLINE)(words(r, 1 + Math.floor(r() * 2))) : words(r, 1 + Math.floor(r() * 4)); }
function line(r) { let s = inline(r); const k = Math.floor(r() * 3); for (let i = 0; i < k; i++) s += (r() < 0.7 ? ' ' : '') + inline(r); return s; }

const PROFILES = {
  prose(r) { let s = r() < 0.15 ? pick(r, ['\n', ' ', '\r\n']) : ''; const n = 2 + Math.floor(r() * 6); for (let i = 0; i < n; i++) s += line(r) + (i < n - 1 || r() < 0.3 ? pick(r, NL) : ''); return s; },
  blocks(r) { let s = ''; const n = 2 + Math.floor(r() * 5); for (let i = 0; i < n; i++) { s += r() < 0.55 ? pick(r, BLOCK_WRAP)(r() < 0.3 ? line(r) + '\n' + line(r) : line(r)) : line(r); s += pick(r, ['', '\n', '\n\n', ' ', '\r\n']); } return s; },
  preraw(r) { let s = ''; const n = 2 + Math.floor(r() * 4); for (let i = 0; i < n; i++) { s += r() < 0.5 ? pick(r, PRE_RAW)() : r() < 0.5 ? pick(r, BLOCK_WRAP)(line(r)) : line(r); s += pick(r, ['', '\n', '\n\n', '\r\n\r\n']); } return s; },
  edge(r) { let s = ''; const n = 2 + Math.floor(r() * 5); for (let i = 0; i < n; i++) { s += r() < 0.6 ? pick(r, EDGE)() : r() < 0.5 ? pick(r, BLOCK_WRAP)(line(r)) : line(r); s += pick(r, ['', '\n', '\n\n', ' ', '\n \n']); } return s; },
};

export const HELD_OUT_SEEDS = { first: 1001, count: 200 };

export function buildCases() {
  const cases = [];
  for (const [name, text] of fixed) for (const br of [true, false]) cases.push({ id: `fixed/${name}/${br ? 'br' : 'nobr'}`, group: 'fixed', text, br });
  for (const [profile, make] of Object.entries(PROFILES)) {
    for (let seed = HELD_OUT_SEEDS.first; seed < HELD_OUT_SEEDS.first + HELD_OUT_SEEDS.count; seed++) {
      const text = make(rng(seed * 7919 + profile.length));
      for (const br of [true, false]) cases.push({ id: `heldout-${profile}/${seed}/${br ? 'br' : 'nobr'}`, group: `heldout-${profile}`, text, br });
    }
  }
  for (const c of cases) {
    if (/<!-- nl -->|<KEEP-NL \/>|slot-|wpnl|WPPreserveNewline|wp-pre-tag/.test(c.text)) throw new Error('placeholder in ' + c.id);
    if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\ud800-\udfff]/.test(c.text)) throw new Error('out of domain ' + c.id);
  }
  return cases;
}

if (import.meta.url === `file://${process.argv[1]}`) process.stdout.write(JSON.stringify(buildCases(), null, 1) + '\n');
