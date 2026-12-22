```html
<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Canon: software, kept as words</title>
<meta name="description" content="Say what a thing is, and a builder can make it. An experiment, with a bakery that only opens when it rains.">
<style>
:root{
  color-scheme:light dark;
  --bg:#f7f1e6; --raised:#fffbf3; --text:#2a251f; --soft:#5f564a; --line:#d9cdb8; --accent:#1d5a78; --on-accent:#fff;
  --bar:52px;
  --sans:Seravek,"Gill Sans Nova",Ubuntu,Calibri,"DejaVu Sans","Segoe UI",sans-serif;
  --serif:"Iowan Old Style","Palatino Linotype",Palatino,Charter,Georgia,serif;
  --mono:ui-monospace,"Cascadia Code",Menlo,Consolas,"DejaVu Sans Mono",monospace;
}
@media (prefers-color-scheme:dark){
  :root{--bg:#1e1a16; --raised:#28231e; --text:#f1e9dc; --soft:#bdb1a0; --line:#4a4238; --accent:#8fc8e2; --on-accent:#14232b;}
}
*{box-sizing:border-box}
[hidden]{display:none!important}
html{-webkit-text-size-adjust:100%}
body{margin:0;background:var(--bg);color:var(--text);font:1.09rem/1.6 var(--sans);overflow-wrap:break-word}
a{color:var(--accent);text-underline-offset:.18em}
a:hover{text-decoration-thickness:2px}
:focus-visible{outline:3px solid var(--accent);outline-offset:3px;border-radius:3px}
button,textarea{font:inherit;color:inherit}
button{cursor:pointer}
.wrap{max-width:1120px;margin:0 auto;padding:0 16px}
.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}

.bar{position:sticky;top:0;z-index:10;background:var(--bg);border-bottom:1px solid var(--line)}
.bar .wrap{height:var(--bar);display:flex;align-items:center;justify-content:space-between;gap:12px}
.bar a{text-decoration:none;color:var(--text);padding:10px 0}
.bar a:hover{color:var(--accent);text-decoration:underline}
.bar .brand{font-family:var(--serif);font-weight:700;font-size:1.2rem}
.bar nav{display:flex;gap:clamp(14px,4vw,30px)}

.hero{padding-top:clamp(36px,8vw,84px);padding-bottom:clamp(28px,5vw,52px)}
h1,h2{font-family:var(--serif);line-height:1.12;text-wrap:balance;margin:0}
h1{font-size:clamp(2.3rem,7vw,4.2rem);letter-spacing:-.015em;max-width:16ch}
.hero p{font-size:clamp(1.15rem,2.4vw,1.4rem);max-width:36em;margin:.9em 0 0}
h2{font-size:clamp(1.7rem,4vw,2.5rem)}
section{scroll-margin-top:var(--bar);padding-top:28px;padding-bottom:clamp(48px,8vw,96px)}
.lead{max-width:40em;margin:.6em 0 1.4em}

/* Example */
.pair{display:flex;gap:40px;align-items:flex-start}
.words{flex:1 1 42%;min-width:0}
.stage{flex:1 1 58%;min-width:0;position:sticky;top:calc(var(--bar) + 12px);height:min(740px,calc(100vh - var(--bar) - 28px));height:min(740px,calc(100svh - var(--bar) - 28px));display:flex;flex-direction:column;background:var(--bg)}
.controls{display:flex;flex-wrap:wrap;gap:6px;justify-content:space-between;padding-bottom:8px}
.looks{display:flex;gap:4px}
.controls button,.copy{min-height:40px;padding:4px 12px;border:1px solid var(--line);border-radius:8px;background:var(--raised);font-size:.95rem;line-height:1.2}
.controls button:hover{border-color:var(--accent)}
.controls [aria-pressed=true]{border-color:var(--accent);box-shadow:inset 0 0 0 1px var(--accent);font-weight:700}
#again,.copy{background:var(--accent);color:var(--on-accent);border-color:var(--accent);font-weight:700}
.view{flex:1;min-height:0;overflow:auto;border:1px solid var(--line);border-radius:10px;container-type:inline-size;background:var(--raised)}
.view:focus-visible{outline-offset:-3px}

.tree-words{font-family:var(--serif)}
.tree-words ul{list-style:none;margin:0;padding:0 0 0 18px;border-left:1px solid var(--line);margin-left:11px}
.tree-words button,.tree-words .leaf{display:flex;gap:10px;width:100%;text-align:left;padding:8px 6px;line-height:1.4;border-radius:6px}
.tree-words button{background:none;border:0;scroll-margin-top:calc(var(--bar) + 12px);min-height:44px;align-items:flex-start}
.tree-words button:hover{background:var(--raised)}
.tree-words button::before{content:"+";flex:none;width:1.3em;height:1.3em;line-height:1.2em;text-align:center;border:1px solid var(--accent);border-radius:50%;color:var(--accent);font-family:var(--sans);font-weight:700;margin-top:.05em}
.tree-words button[aria-expanded=true]::before{content:"\2212";background:var(--accent);color:var(--on-accent)}
.tree-words .leaf::before{content:"";flex:none;width:6px;height:6px;margin:.6em .5em 0;border-radius:50%;background:var(--soft)}
.tree-words>button{font-size:1.4rem;line-height:1.3}
.note{border-top:1px solid var(--line);margin-top:22px;padding-top:14px}
.note p{margin:0 0 .8em}
.small{font-size:1rem;color:var(--soft)}
.small ul{margin:.3em 0 0;padding-left:1.2em}
.small li{padding:3px 0}

@media (max-width:639px){
  .pair{flex-direction:column;gap:14px;align-items:stretch}
  .words,.stage{flex:none}
  .stage{order:-1;top:var(--bar);height:50vh;height:50svh;z-index:5;padding:8px 0;margin:0 -16px;padding-inline:16px;border-bottom:1px solid var(--line)}
  .controls{gap:4px}
  .controls button{padding:4px 9px;font-size:.86rem;min-height:38px}
  .controls .long{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}
  .tree-words button{scroll-margin-top:calc(50vh + 70px)}
  .tree-words ul{padding-left:10px}
}
@media (max-width:639px) and (max-height:380px){.stage{position:static;height:300px}}

/* The bakery being built: shared bones */
.build{--ink:var(--text);--f1:#e2b170;--f2:var(--accent);--f3:#d7e3e6;--rain:var(--accent);--mark:var(--accent);min-height:100%;padding:22px;font-family:var(--sans);line-height:1.45}
.build h3,.build h4,.build p,.build ol,.build ul{margin:0}
.build svg{display:block}
.build svg *{vector-effect:non-scaling-stroke}
.b-pic{width:100%;max-width:340px;height:auto}
.b-things{display:grid;gap:22px;margin-top:22px}
.b-things.fresh,.fresh{outline:3px solid var(--mark);outline-offset:6px;border-radius:2px}
.b-row{display:flex;align-items:flex-end;gap:14px;flex-wrap:wrap;margin:8px 0}
.b-dog{display:flex;align-items:center;gap:12px;margin-top:10px}
.b-dog svg{width:104px;flex:none}
.b-items{list-style:none;padding:0;display:grid;gap:12px}
.b-items>li{display:flex;gap:14px;align-items:center}
.b-items svg{width:74px;flex:none}
.b-items div{flex:1;min-width:0}
.b-items .t{font-weight:700}
.b-noise{font-weight:900;letter-spacing:.06em}
.b-way ol{padding-left:1.4em}
.b-way svg{width:100%;max-width:340px;height:auto;margin:8px 0}

/* Look: Calm page */
.calm{background:var(--raised);color:var(--text)}
.calm h3{font:700 2.1rem/1.15 var(--serif)}
.calm h4{font:700 1.25rem/1.3 var(--serif);margin-bottom:6px}
.calm .b-line{font-size:1.15rem;color:var(--soft)}
.calm .b-board{display:inline-block;padding:8px 22px;border:2px solid var(--accent);border-radius:8px;color:var(--accent);font:700 1.7rem/1.2 var(--serif)}
.calm .b-things{gap:30px}
.calm .b-guess{margin-top:24px;padding-top:18px;border-top:1px solid var(--line)}

/* Look: Fairground poster */
.poster{--ink:#14235c;--f1:#ff9d2e;--f2:#c8102e;--f3:#fff;--rain:#0a63b8;--mark:#0a7a3c;background:#ffd21f;color:#14235c;border:10px double #c8102e;padding:16px;text-align:center;font-weight:600}
.poster h3{font:400 clamp(2.7rem,16cqi,6.4rem)/.95 Impact,Haettenschweiler,"Arial Narrow Bold","Arial Black",sans-serif;text-transform:uppercase;color:#c8102e}
.poster .b-line{font-size:clamp(1.2rem,5cqi,1.9rem);line-height:1.15;font-weight:800;margin:10px 0}
.poster .b-pic,.poster .b-way svg{margin-inline:auto}
.poster h4{font:400 clamp(1.8rem,9cqi,3.4rem)/1 Impact,Haettenschweiler,"Arial Narrow Bold","Arial Black",sans-serif;text-transform:uppercase;margin-bottom:10px}
.poster .b-things>*,.poster .b-guess{border:5px solid #14235c;padding:14px;background:#fff}
.poster .b-guess{margin-top:16px}
.poster .b-row{justify-content:center}
.poster .b-sign{background:#c8102e;color:#fff;--mark:#14235c}
.poster .b-board{background:#ffd21f;color:#14235c;border:6px double #14235c;padding:6px 18px;font:400 clamp(2.6rem,17cqi,6.5rem)/1 Impact,Haettenschweiler,"Arial Narrow Bold","Arial Black",sans-serif}
.poster .b-dog{justify-content:center;text-align:left;font-size:1.1rem}
.poster .b-items .t{font:400 1.7rem/1.05 Impact,Haettenschweiler,"Arial Narrow Bold","Arial Black",sans-serif;text-transform:uppercase;color:#c8102e}
.poster .b-items>li{text-align:left;border-bottom:4px dotted #14235c;padding-bottom:10px}
.poster .b-items .price{font-size:1.4rem;font-weight:900}
.poster .b-noise{font-size:1.5rem}
.poster .b-way ol{text-align:left;font-size:1.1rem}

/* Look: Till receipt */
.receipt-desk{background:#8b8173;min-height:100%;padding:18px 10px}
.receipt{--ink:#222;--f1:#e4e4e0;--f2:#8a8a86;--f3:#fbfbf8;--rain:#777;--mark:#222;background:#fbfbf8;color:#222;max-width:310px;min-height:0;margin:0 auto;padding:20px 16px;font:.88rem/1.5 var(--mono);box-shadow:0 2px 10px #0005}
.receipt header{text-align:center}
.receipt h3{font:700 1.15rem/1.3 var(--mono);text-transform:uppercase}
.receipt h4{font:700 .88rem/1.5 var(--mono);text-transform:uppercase}
.receipt .b-pic{max-width:170px;margin:0 auto 6px}
.receipt .b-things{gap:0;margin-top:14px}
.receipt .b-things>*,.receipt .b-guess{border-top:2px dashed #777;padding:12px 0}
.receipt .b-guess{margin-top:14px}
.receipt .b-row{justify-content:space-between;align-items:baseline;margin:0}
.receipt .b-board{font-weight:700;font-size:1.5rem}
.receipt .b-dog svg{width:62px}
.receipt .b-items{gap:6px}
.receipt .b-items>li{align-items:flex-start;gap:8px}
.receipt .b-items svg{width:40px}
.receipt .b-way svg{max-width:220px}
.receipt::after{content:"";display:block;height:44px;margin:14px auto 0;width:80%;background:repeating-linear-gradient(90deg,#222 0 2px,transparent 2px 5px,#222 5px 6px,transparent 6px 10px,#222 10px 13px,transparent 13px 15px)}

/* Try it */
.steps{list-style:none;margin:0;padding:0;max-width:44em;display:grid;gap:34px}
.steps h3{font:700 1.35rem/1.3 var(--serif);margin:0 0 .3em}
.steps p{margin:0 0 .7em}
textarea{display:block;width:100%;padding:12px 14px;border:1px solid var(--soft);border-radius:8px;background:var(--raised);font:1.15rem/1.45 var(--serif);resize:vertical}
.message{white-space:pre-wrap;overflow-wrap:anywhere;background:var(--raised);border:1px solid var(--line);border-radius:8px;padding:14px 16px;margin:0 0 12px;font:1rem/1.55 var(--sans)}
.copy{min-height:46px;padding:8px 20px;font-size:1.05rem}
.said{margin-left:12px}

/* Explorer */
.ex{display:flex;gap:40px;align-items:flex-start}
.treebox{flex:0 0 270px;position:sticky;top:calc(var(--bar) + 12px);max-height:calc(100vh - var(--bar) - 24px);overflow:auto;border:1px solid var(--line);border-radius:10px;padding:4px 14px}
.treebox summary{cursor:pointer;font-weight:700;padding:10px 0}
.treebox ul{list-style:none;margin:0;padding:0 0 0 14px;border-left:1px solid var(--line)}
.treebox nav>ul{padding:0 0 10px;border:0}
.treebox li a{display:block;padding:3px 6px;font-size:.98rem;line-height:1.35;text-decoration:none;border-radius:5px}
.treebox li a:hover{text-decoration:underline}
.treebox [aria-current]{background:var(--accent);color:var(--on-accent);font-weight:700}
.reader{flex:1;min-width:0;scroll-margin-top:var(--bar);min-height:60vh}
.crumbs{position:sticky;top:var(--bar);z-index:3;background:var(--bg);border-bottom:1px solid var(--line);padding:9px 0;font-size:1rem}
.crumbs ol{list-style:none;display:flex;flex-wrap:wrap;margin:0;padding:0}
.crumbs li+li::before{content:"\203A";margin:0 .5em;color:var(--soft)}
.crumbs [aria-current]{font-weight:700}
article{max-width:42em;padding-top:20px}
article :focus{outline:none}
article h3{font:700 2.1rem/1.15 var(--serif);margin:0 0 .5em}
article h4{font:700 1.4rem/1.25 var(--serif);margin:1.6em 0 .4em}
article h5,article h6{font:700 1.1rem/1.3 var(--sans);margin:1.4em 0 .3em}
article p{margin:0 0 1em}
article ul{padding-left:1.25em;margin:0 0 1em}
article ul ul{margin:.25em 0}
article li{margin:.3em 0}
code{font:.88em var(--mono);background:var(--raised);border:1px solid var(--line);border-radius:4px;padding:.05em .3em;overflow-wrap:anywhere}
.scroll{overflow-x:auto;margin:0 0 1em}
table{border-collapse:collapse}
th,td{text-align:left;vertical-align:top;padding:8px 14px 8px 0;border-bottom:1px solid var(--line);min-width:7em}
.up{border-top:1px solid var(--line);margin-top:2em;padding-top:.8em}
.shelf{margin-top:56px;padding-top:28px;border-top:1px solid var(--line)}
.shelf>h3{font:700 1.7rem/1.2 var(--serif);margin:0}
.shelf h4{font:700 1.1rem/1.3 var(--sans);margin:1.6em 0 .6em}
.shelf ul{list-style:none;margin:0;padding:0;display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,250px),1fr));gap:22px 32px}
.shelf li>a{font:700 1.2rem/1.3 var(--serif)}
.shelf li p{margin:.25em 0 0}
@media (max-width:799px){
  .ex{flex-direction:column;gap:14px;align-items:stretch}
  .treebox{position:static;max-height:none;flex:none}
  .treebox li a{padding:8px 6px}
}
footer{border-top:1px solid var(--line);padding:28px 0 48px}
footer p{max-width:40em;margin:0}
</style>
</head>
<body>

<header class="bar">
  <div class="wrap">
    <a class="brand" href="#top">Canon</a>
    <nav aria-label="Parts of this page">
      <a href="#example">Example</a>
      <a href="#try-it">Try it</a>
      <a href="#explorer">Explorer</a>
    </nav>
  </div>
</header>

<main id="top">
  <div class="wrap hero">
    <h1>Canon is software, kept as words.</h1>
    <p>You say what a thing is, and a builder, usually an AI, makes it. It’s an experiment, and <a href="https://github.com/JKershaw/canon-research">the project is on GitHub</a>.</p>
  </div>

  <section id="example" class="wrap" aria-labelledby="ex-h">
    <h2 id="ex-h">Here is a bakery, in one sentence</h2>
    <p class="lead">Press a line to open it, and watch what gets built. Whatever the words don’t say, the builder has to guess.</p>
    <div class="pair">
      <div class="words">
        <div class="tree-words" id="words"></div>
        <div class="note">
          <p id="madeup"></p>
          <div class="small">
            <p>The builder here is a pretend one, working from answers written in advance. A real builder made these three pages from the same words:</p>
            <ul>
              <li><a href="bakery/one-line.html">Only the first sentence</a></li>
              <li><a href="bakery/opened.html">All of it</a></li>
              <li><a href="bakery/poster.html">All of it, with the Fairground poster</a></li>
            </ul>
          </div>
        </div>
      </div>
      <div class="stage">
        <div class="controls">
          <div class="looks" role="group" aria-label="Look">
            <button type="button" data-look="calm" aria-pressed="true">Calm<span class="long"> page</span></button>
            <button type="button" data-look="poster" aria-pressed="false">Fairground<span class="long"> poster</span></button>
            <button type="button" data-look="receipt" aria-pressed="false"><span class="long">Till </span>receipt</button>
          </div>
          <button type="button" id="again">Build it again</button>
        </div>
        <div class="view" id="view" tabindex="0" role="region" aria-label="What the builder made"></div>
        <p class="sr" id="changed" role="status"></p>
      </div>
    </div>
  </section>

  <section id="try-it" class="wrap" aria-labelledby="try-h">
    <h2 id="try-h">Try it with your own sentence</h2>
    <p class="lead">You need one sentence and an AI assistant you already use.</p>
    <ol class="steps">
      <li>
        <h3><label for="sentence">1. Write one sentence about something you want</label></h3>
        <textarea id="sentence" rows="3">A scoreboard for two people who can’t agree whose turn it is to make the tea.</textarea>
      </li>
      <li>
        <h3>2. Give it to your AI</h3>
        <p>Copy this and paste it in.</p>
        <div class="message" id="message"></div>
        <button type="button" class="copy" id="copy">Copy the message</button><span class="said" id="said" role="status"></span>
      </li>
      <li>
        <h3>3. Open the line that came out wrong</h3>
        <p>Something will be not quite what you meant. Go back to the box and add a line under your sentence about that one thing, such as “The loser’s name is shown very large.” Then copy the message and ask again.</p>
        <p>Leave alone the parts you like, and the parts you don’t mind about. You never have to finish.</p>
      </li>
    </ol>
  </section>

  <section id="explorer" class="wrap" aria-labelledby="exp-h">
    <h2 id="exp-h">Wander through Canon itself</h2>
    <p class="lead">Canon is written down the same way as the bakery. These are its own pages, word for word, and this website was made from them.</p>
    <noscript><p>The explorer needs JavaScript. You can also <a href="https://github.com/JKershaw/canon-research/blob/main/canon/tree/canon.md">read the pages on GitHub</a>.</p></noscript>
    <div class="ex">
      <details class="treebox" id="treebox" hidden>
        <summary>The whole tree</summary>
        <nav id="tree" aria-label="The whole tree"></nav>
      </details>
      <div class="reader" id="reader">
        <nav class="crumbs" id="crumbs" aria-label="Where you are" hidden></nav>
        <article id="article"></article>
      </div>
    </div>
    <div class="shelf" id="shelf" hidden></div>
  </section>
</main>

<footer>
  <div class="wrap">
    <p>Canon is an experiment. It might be a good way to make software, or it might just be a nice way to describe a bakery. You can follow along, or argue with it, at <a href="https://github.com/JKershaw/canon-research">github.com/JKershaw/canon-research</a>.</p>
  </div>
</footer>

<script type="application/json" id="pages">{}</script>

<script>
(function(){
'use strict';
const $ = id => document.getElementById(id);

/* ---------- Example: the words ---------- */
const BAKERY = {id:'root', t:"A website for a bakery that only opens when it rains.", k:[
  {id:'a', t:"It says whether the bakery is open.", k:[
    {id:'a1', t:"In the rain, the sign says exactly OPEN. Firm.", k:[
      {t:"The baker's dog reads the sign. It is the only word he knows."}]},
    {t:"It treats the rain as good news."}]},
  {id:'b', t:"It shows what is in the oven.", k:[
    {id:'b1', t:"Puddle buns.", k:[{t:"Round, with a dip in the middle for the jam."}]},
    {id:'b2', t:"Thunder loaf.", k:[{t:"You can hear the crust from the street."}]},
    {t:"Drizzle cake, obviously."}]},
  {id:'c', t:"It tells you how to get there.", k:[
    {id:'c1', t:"By puddle, never by map.", k:[{t:"The last puddle is shaped like a duck."}]}]}
]};
const open = new Set();
const has = id => open.has(id);

function line(node, into){
  if(!node.k){
    const s = document.createElement('span');
    s.className = 'leaf';
    const t = document.createElement('span');
    t.textContent = node.t;
    s.append(t); into.append(s);
    return;
  }
  const b = document.createElement('button'), ul = document.createElement('ul');
  const t = document.createElement('span');
  t.textContent = node.t;
  b.type = 'button'; b.append(t);
  b.setAttribute('aria-expanded','false');
  ul.id = 'w-' + node.id; ul.hidden = true;
  b.setAttribute('aria-controls', ul.id);
  node.b = b; node.ul = ul;
  b.addEventListener('click', () => toggle(node));
  node.k.forEach(k => { const li = document.createElement('li'); line(k, li); ul.append(li); });
  into.append(b, ul);
}
function shut(node){
  if(!node.k) return;
  open.delete(node.id);
  node.ul.hidden = true;
  node.b.setAttribute('aria-expanded','false');
  node.k.forEach(shut);
}
function toggle(node){
  const opening = !has(node.id);
  if(opening){
    open.add(node.id);
    node.ul.hidden = false;
    node.b.setAttribute('aria-expanded','true');
  } else shut(node);
  build(MARK[node.id]);
  $('changed').textContent = opening ? SAID[node.id] : 'Closed. The builder is guessing again.';
  if(opening){
    /* bring the new lines into view without losing the one just pressed */
    const stage = document.querySelector('.stage').getBoundingClientRect();
    const btn = node.b.getBoundingClientRect();
    const stacked = stage.left < btn.right && stage.right > btn.left;
    const ceiling = (stacked ? stage.bottom : 52) + 8;
    const by = Math.min(node.ul.getBoundingClientRect().bottom - innerHeight + 12, btn.top - ceiling);
    if(by > 0) scrollBy(0, by);
  }
}
const MARK = {root:['things','guess'], a:['sign'], a1:['dog','sign'], b:['oven'], b1:['bun'], b2:['loaf'], c:['way'], c1:['trail']};
const SAID = {
  root:'The page now has a sign, an oven and a way to get there.',
  a:'The sign now says OPEN, and the rain is good news.',
  a1:'A dog has arrived, and is reading the sign.',
  b:'The oven now holds puddle buns, a thunder loaf and drizzle cake.',
  b1:'The buns are now round, with a dip for the jam.',
  b2:'The loaf can now be heard from the street.',
  c:'The map has gone. The directions are now by puddle.',
  c1:'The last puddle is now shaped like a duck.'
};

/* ---------- Example: the pretend builder's answers ---------- */
const A = {
  name:['The Wet Loaf','Cloud & Crumb','Nimbus Bakery','Drench & Daughters','Pour'],
  line:['Bread, weather permitting.','If you’re dry, we’re shut.','Bring a coat. Leave with a loaf.','Fresh when it’s foul.','We bake when it pours.'],
  pic:[0,1,2],
  guess:[
    ['Our umbrella stand','It holds forty umbrellas, and we have never once given back the right one.'],
    ['About us','A family bakery since the last big storm. On sunny days we sit indoors and wait.'],
    ['Join our mailing list','One letter every time a cloud looks promising.'],
    ['Opening hours','Monday to Sunday, from the first drop to the last.']],
  board:['Yes, come in','We’re baking','Door’s unlocked','Now serving'],
  sorry:['Sorry about the weather.','Please mind the wet floor.','We’re here in spite of the rain.'],
  good:['It’s raining. Isn’t it marvellous?','Lovely and wet out there. Well done, sky.','Today’s forecast is glorious: rain until teatime.','Good news! It’s absolutely tipping down.'],
  dog:['Biscuit','Crumpet','Kevin','Admiral'],
  dogline:[
    d => d + ', the baker’s dog, has read the sign. It is the only word he knows.',
    d => d + ' reads the sign to everybody who comes in. It’s the only word he knows.',
    d => 'That’s ' + d + ', the baker’s dog, reading the sign. He knows one word, and that’s it.'],
  coat:['--f1','--f3','--f2'],
  items:[
    ['Sourdough','Croissants','Something with seeds'],
    ['White loaf','Brown loaf','A loaf in between'],
    ['Scones','Baguettes','A pie, we think'],
    ['Bagels','Flapjacks','Cheese straws']],
  shape:['Square, at a guess.','Tied in a sort of knot.','Three-sided, probably.'],
  jam:[['Raspberry','#b3173f'],['Plum','#6d2a6b'],['Apricot','#e07b12']],
  loaf:['A large, dark loaf.','Named after the oven, which rumbles.','Grey, with a flash of butter.'],
  boom:['KRRACK','BADOOM','CRRUNCH','KA-KRUMP'],
  cake:['Lemon.','Lemon, and then more lemon.','Orange, for a change.'],
  price:[['£1.80','£4.20','£3.10'],['£2.00','£5.50','£2.75'],['95p','£3.80','£2.40'],['£1.45','£4.75','£3.60']],
  address:['12 Mill Lane, behind the library.','4 Station Road, next to the bank.','The old chapel, Church Street.','Unit 7, by the canal.'],
  route:[
    ['Start at the puddle outside the post office.','Go left at the long one that used to be a pothole.'],
    ['Find the puddle with the bus ticket in it.','Follow the small ones downhill, two at a time.'],
    ['Begin at the deep one by the school gate. Go round.','Cross at the puddle that reflects the church.'],
    ['Look for the puddle everybody steps over.','Turn right at the one nobody manages to.']]
};
const pick = {};
function choose(){
  for(const k in A){
    const n = A[k].length;
    pick[k] = pick[k] === undefined ? Math.floor(Math.random()*n)
      : (pick[k] + 1 + Math.floor(Math.random()*(n-1))) % n;
  }
}
const get = k => A[k][pick[k]];

/* ---------- Example: drawings ---------- */
const svg = (w,h,inner,cls) => `<svg viewBox="0 0 ${w} ${h}" class="${cls||''}" aria-hidden="true" fill="none" stroke="var(--ink)" stroke-width="2" stroke-linejoin="round" stroke-linecap="round">${inner}</svg>`;
const RAIN = '<path stroke="var(--rain)" d="M22 12l-6 18M52 50l-6 18M78 14l-6 18M30 88l-6 18M84 82l-6 18M246 12l-6 18M272 48l-6 18M302 16l-6 18M250 84l-6 18M298 84l-6 18"/>';
const PICS = [
  '<rect x="105" y="50" width="110" height="62" fill="var(--f1)"/><path d="M97 50l10-24h106l10 24z" fill="var(--f2)"/><path d="M133 26l-5 24M160 26v24M187 26l5 24"/><rect x="117" y="64" width="44" height="28" fill="var(--f3)"/><rect x="175" y="64" width="28" height="48" fill="var(--f3)"/><path d="M90 112h140"/>',
  '<path d="M134 112V98q-10-15 9-18h34q19 3 9 18v14z" fill="var(--f1)"/><path d="M150 88l5 9M164 88l5 9"/><path d="M98 64a62 50 0 0 1 124 0q-15-10-31 0-15-10-31 0-15-10-31 0-16-10-31 0z" fill="var(--f2)"/><path d="M160 14V7M160 60v18"/>',
  '<path d="M114 74a20 20 0 0 1 3-38 30 30 0 0 1 55-9 24 24 0 0 1 37 14 17 17 0 0 1 0 33z" fill="var(--f3)"/><ellipse cx="128" cy="94" rx="13" ry="8" fill="var(--f1)"/><ellipse cx="164" cy="104" rx="13" ry="8" fill="var(--f1)"/><ellipse cx="200" cy="92" rx="13" ry="8" fill="var(--f1)"/>'
];
const BUNS = [
  '<rect x="16" y="12" width="48" height="40" rx="6" fill="var(--f1)"/><path d="M26 24h28M26 34h28"/>',
  '<path d="M14 42q8-34 26-14t26-12q8 26-14 32-12 2-14-12-4 16-24 6z" fill="var(--f1)"/><path d="M38 36q4-8 12-8"/>',
  '<path d="M40 8l28 42H12z" fill="var(--f1)"/><path d="M40 24v12"/>'
];
const bunRound = jam => `<ellipse cx="40" cy="34" rx="34" ry="21" fill="var(--f1)"/><ellipse cx="40" cy="28" rx="17" ry="9" fill="${jam}"/>`;
const LOAF = '<path d="M12 50V32Q4 14 24 12h32q20 2 12 20v18z" fill="var(--f1)"/><path d="M26 22l7 11M40 22l7 11"/>';
const LOUD = '<path d="M12 50V32Q4 14 24 12h32q20 2 12 20v18z" fill="var(--f1)"/><path d="M42 12l-9 14 11 3-8 17" stroke-width="3"/><path d="M4 8L1 2M20 5l-1-5M60 5l2-5M75 9l4-6M76 24h4M4 24H0"/>';
const CAKE = '<path d="M10 26h60v26H10z" fill="var(--f1)"/><path d="M10 26q0-10 10-10h40q10 0 10 10v6q-5 8-9 0-5-5-9 2-5 10-10 0-4-6-9 0-5 7-10-1-5-5-9 1-3 3-4-2z" fill="var(--f3)"/>';
const dogPic = c => svg(120,90,
  `<path d="M38 82q-22-2-19-24" stroke-width="5"/><path d="M36 84q-4-38 20-46l24 2q12 20 8 44z" fill="var(${c})"/><path d="M72 84V62"/><rect x="82" y="25" width="25" height="16" rx="7" fill="var(${c})"/><rect x="56" y="12" width="36" height="31" rx="13" fill="var(${c})"/><path d="M62 14q-14 5-9 27 11-1 14-18z" fill="var(--ink)"/><circle cx="81" cy="24" r="2" fill="var(--ink)"/><circle cx="105" cy="29" r="3" fill="var(--ink)"/>`);
const MAP = svg(300,90,'<rect x="2" y="2" width="296" height="86" fill="var(--f3)"/><path d="M2 34h296M2 64h180M70 2v86M182 2v86M240 34v54"/><path d="M204 44l14 14M218 44l-14 14" stroke="var(--f2)" stroke-width="5"/>');
const trail = duck => svg(300,80,'<g fill="var(--rain)" stroke="none"><ellipse cx="26" cy="58" rx="20" ry="7"/><ellipse cx="82" cy="40" rx="26" ry="9"/><ellipse cx="146" cy="58" rx="30" ry="9"/>' +
  (duck ? '<path d="M202 36q14 12 32 6 10-6 20-10l22 2q10 26-14 34-40 8-54-10-7-9-6-22z"/><circle cx="266" cy="25" r="14"/><path d="M277 20l19 7-18 6z"/>' : '<ellipse cx="240" cy="46" rx="44" ry="14"/>') + '</g>');

/* ---------- Example: building ---------- */
let look = 'calm';
function item(part, pic, title, text, price){
  return `<li data-part="${part}">${pic}<div><p class="t">${title}</p>${text ? `<p>${text}</p>` : ''}</div><span class="price">${price}</span></li>`;
}
function page(){
  let h = `<header>${svg(320,120,RAIN + PICS[get('pic')],'b-pic')}<h3>${get('name').replace('&','&amp;')}</h3><p class="b-line">${get('line')}</p></header>`;
  if(!has('root')){
    const g = get('guess');
    return h + `<div class="b-guess" data-part="guess"><h4>${g[0]}</h4><p>${g[1]}</p></div>`;
  }
  h += '<div class="b-things" data-part="things">';
  h += `<div class="b-sign" data-part="sign"><h4>Are we open?</h4><div class="b-row"><p class="b-board">${has('a') ? 'OPEN' : get('board')}</p></div><p>${has('a') ? get('good') : get('sorry')}</p>`;
  if(has('a1')) h += `<div class="b-dog" data-part="dog">${dogPic(get('coat'))}<p>${get('dogline')(get('dog'))}</p></div>`;
  h += '</div>';

  const p = get('price');
  h += '<div class="b-oven" data-part="oven"><h4>In the oven</h4><ul class="b-items">';
  if(!has('b')) h += get('items').map((t,i) => item('x','',t,'',p[i])).join('');
  else {
    const jam = get('jam');
    h += has('b1')
      ? item('bun', svg(80,60,bunRound(jam[1])), 'Puddle buns', `Round, with a dip in the middle for the jam. ${jam[0]} today.`, p[0])
      : item('bun', svg(80,60,BUNS[pick.shape]), 'Puddle buns', get('shape'), p[0]);
    h += has('b2')
      ? item('loaf', svg(80,60,LOUD), 'Thunder loaf', `<span class="b-noise">${get('boom')}</span><br>That was the crust. You can hear it from the street.`, p[1])
      : item('loaf', svg(80,60,LOAF), 'Thunder loaf', get('loaf'), p[1]);
    h += item('cake', svg(80,60,CAKE), 'Drizzle cake', get('cake'), p[2]);
  }
  h += '</ul></div>';

  h += '<div class="b-way" data-part="way"><h4>Getting here</h4>';
  if(!has('c')) h += `<p>${get('address')}</p>${MAP}`;
  else h += `<div data-part="trail">${trail(has('c1'))}<ol>${get('route').map(r => `<li>${r}</li>`).join('')}<li>${has('c1') ? 'Stop at the last puddle, which is shaped like a duck.' : 'Stop at the last puddle. That’s us.'}</li></ol></div>`;
  return h + '</div></div>';
}
function note(){
  const m = ['the name','the greeting','the picture'];
  if(!has('root')) m.push('what else to put on the page');
  else {
    if(!has('a')) m.push('what the sign says','how to feel about the rain');
    else m.push('how to cheer about the rain');
    if(has('a1')) m.push('the dog’s name');
    if(!has('b')) m.push('everything in the oven');
    else m.push(has('b1') ? 'the jam' : 'the shape of the buns', has('b2') ? 'the noise of the crust' : 'what’s thundery about the loaf', 'the flavour of the cake', 'the prices');
    m.push(has('c') ? 'which puddles to follow' : 'the address, with a map');
  }
  const last = m.pop();
  $('madeup').textContent = 'The words don’t say, so the builder made up ' + m.join(', ') + ' and ' + last + '.' +
    (has('a') ? ' The sign is firm, so it says OPEN every time.' : '');
}
function build(parts){
  const v = $('view'), keep = v.scrollTop;
  const body = `<div class="build ${look}">${page()}</div>`;
  v.innerHTML = look === 'receipt' ? `<div class="receipt-desk">${body}</div>` : body;
  v.scrollTop = keep;
  note();
  if(!parts) return;
  const el = parts.map(p => v.querySelector(`[data-part="${p}"]`)).find(Boolean);
  if(!el) return;
  el.classList.add('fresh');
  const e = el.getBoundingClientRect(), b = v.getBoundingClientRect();
  if(e.top < b.top + 10 || e.bottom > b.bottom - 10) v.scrollTop += e.top - b.top - 14;
}
line(BAKERY, $('words'));
choose();
build();
$('again').addEventListener('click', () => {
  choose(); build();
  $('changed').textContent = 'Built again. It is now called ' + get('name') + '.';
});
document.querySelectorAll('[data-look]').forEach(b => b.addEventListener('click', () => {
  look = b.dataset.look;
  document.querySelectorAll('[data-look]').forEach(o => o.setAttribute('aria-pressed', String(o === b)));
  build();
}));

/* ---------- Try it ---------- */
const box = $('sentence');
function message(){
  const s = box.value.trim();
  $('message').textContent = 'Please build this for me:\n\n' + (s || '(your sentence goes here)') +
    '\n\nWhatever that leaves out is your choice, so decide for yourself instead of asking me. Give me a working page in one file: a single HTML file that I can open in a browser, with everything it needs inside it.';
  $('said').textContent = '';
}
box.addEventListener('input', message);
message();
$('copy').addEventListener('click', async () => {
  if(!box.value.trim()){ $('said').textContent = 'Write a sentence first.'; box.focus(); return; }
  const text = $('message').textContent;
  let ok = false;
  try { await navigator.clipboard.writeText(text); ok = true; }
  catch(e){
    const t = document.createElement('textarea');
    t.value = text; t.style.cssText = 'position:fixed;top:0;left:0;opacity:0';
    document.body.append(t); t.select();
    try { ok = document.execCommand('copy'); } catch(e2){}
    t.remove(); $('copy').focus({preventScroll:true});
  }
  if(!ok){
    const r = document.createRange(); r.selectNodeContents($('message'));
    const s = getSelection(); s.removeAllRanges(); s.addRange(r);
  }
  $('said').textContent = ok ? 'Copied.' : 'It’s selected. Copy it from here.';
});

/* ---------- Explorer: reading Markdown ---------- */
const BASE = 'https://github.com/JKershaw/canon-research/blob/main/canon/tree/';
const START = 'canon.md';
let pages = {};
try { pages = JSON.parse($('pages').textContent) || {}; } catch(e){}
const exists = p => Object.prototype.hasOwnProperty.call(pages, p);
const el = (tag, text) => { const e = document.createElement(tag); if(text !== undefined) e.textContent = text; return e; };
const decode = s => { try { return decodeURIComponent(s); } catch(e){ return s; } };
const address = p => '#/' + encodeURI(p);

function anchor(href, from){
  const a = el('a');
  if(/^[a-z][a-z0-9+.-]*:/i.test(href)){
    if(!/^(https?|mailto):/i.test(href)) return el('span');
    a.href = href;
    return a;
  }
  let url;
  try { url = new URL(href, BASE + from.slice(0, from.lastIndexOf('/') + 1)).href; } catch(e){ return el('span'); }
  const path = url.startsWith(BASE) ? decode(url.slice(BASE.length).split('#')[0]) : '';
  if(path && exists(path)){ a.setAttribute('href', address(path)); a.dataset.page = path; }
  else a.href = url;
  return a;
}
function inline(text, into, from){
  const re = /`([^`]+)`|\*\*(.+?)\*\*|\[((?:`[^`]*`|[^\]`])*)\]\(([^)\s]+)\)/g;
  let at = 0, m;
  while((m = re.exec(text))){
    into.append(text.slice(at, m.index));
    if(m[1] !== undefined) into.append(el('code', m[1]));
    else {
      const e = m[2] !== undefined ? el('strong') : anchor(m[4], from);
      inline(m[2] !== undefined ? m[2] : m[3], e, from);
      into.append(e);
    }
    at = re.lastIndex;
  }
  into.append(text.slice(at));
  return into;
}
const HEAD = /^(#{1,6})\s+(.*)$/, BULLET = /^(\s*)[-*]\s+(.*)$/;
function cells(row){
  return row.trim().replace(/\\\|/g, '\u0000').replace(/^\||\|$/g, '').split('|').map(c => c.replace(/\u0000/g, '|').trim());
}
function render(path){
  const out = document.createDocumentFragment();
  const L = String(pages[path]).replace(/\r\n?/g, '\n').split('\n');
  const blank = i => i >= L.length || !L[i].trim();
  const table = i => i + 1 < L.length && L[i].includes('|') && L[i+1].includes('|') && L[i+1].includes('-') && /^[\s|:-]+$/.test(L[i+1]);
  let i = 0, m;
  while(i < L.length){
    if(blank(i)){ i++; continue; }
    if((m = HEAD.exec(L[i]))){
      const h = inline(m[2], el('h' + Math.min(6, m[1].length + 2)), path);
      h.dataset.level = m[1].length;
      out.append(h); i++; continue;
    }
    if(table(i)){
      const t = el('table'), th = el('thead'), tb = el('tbody'), hr = el('tr');
      cells(L[i]).forEach(c => { const x = inline(c, el('th'), path); x.scope = 'col'; hr.append(x); });
      th.append(hr); i += 2;
      while(!blank(i) && L[i].includes('|')){
        const r = el('tr');
        cells(L[i]).forEach(c => r.append(inline(c, el('td'), path)));
        tb.append(r); i++;
      }
      t.append(th, tb);
      const w = el('div'); w.className = 'scroll'; w.tabIndex = 0;
      w.setAttribute('role','region'); w.setAttribute('aria-label','Table');
      w.append(t); out.append(w); continue;
    }
    if(BULLET.test(L[i])){
      const items = [];
      while(i < L.length){
        if(blank(i)){
          let j = i; while(j < L.length && blank(j)) j++;
          if(j < L.length && BULLET.test(L[j])){ i = j; continue; }
          break;
        }
        if((m = BULLET.exec(L[i]))) items.push({n:m[1].length, t:m[2]});
        else if(HEAD.test(L[i])) break;
        else items[items.length-1].t += ' ' + L[i].trim();
        i++;
      }
      const top = el('ul'), stack = [{n:items[0].n, ul:top}];
      items.forEach(it => {
        while(stack.length > 1 && stack[stack.length-1].n > it.n) stack.pop();
        let s = stack[stack.length-1];
        if(it.n > s.n && s.ul.lastElementChild){
          const ul = el('ul'); s.ul.lastElementChild.append(ul);
          s = {n:it.n, ul}; stack.push(s);
        }
        s.ul.append(inline(it.t, el('li'), path));
      });
      out.append(top); continue;
    }
    const para = [L[i++].trim()];
    while(!blank(i) && !HEAD.test(L[i]) && !BULLET.test(L[i]) && !table(i)) para.push(L[i++].trim());
    out.append(inline(para.join(' '), el('p'), path));
  }
  return out;
}

/* ---------- Explorer: the shape of the tree ---------- */
const info = {}, parent = {}, kids = {};
Object.keys(pages).forEach(p => {
  const f = render(p), all = [...f.children];
  const at = all.findIndex(e => e.dataset.level === '1');
  info[p] = {
    title: at >= 0 ? all[at].textContent : p,
    opening: all.slice(at + 1).find(e => e.tagName === 'P'),
    links: [...f.querySelectorAll('a[data-page]')].map(a => a.dataset.page)
  };
  kids[p] = [];
});
if(exists(START)){
  parent[START] = null;
  const queue = [START];
  while(queue.length){
    const p = queue.shift();
    info[p].links.forEach(q => { if(!(q in parent)){ parent[q] = p; kids[p].push(q); queue.push(q); } });
  }
}
function pageLink(p){
  const a = el('a', info[p].title);
  a.setAttribute('href', address(p));
  return a;
}
function drawTree(p){
  const li = el('li'), a = pageLink(p);
  a.dataset.tree = p; li.append(a);
  if(kids[p].length){ const ul = el('ul'); kids[p].forEach(k => ul.append(drawTree(k))); li.append(ul); }
  return li;
}
function drawShelf(){
  if(!exists('packs.md')) return;
  const s = $('shelf'), seen = new Set();
  let name = null, list = null;
  s.append(el('h3', 'The packs shelf'));
  [...render('packs.md').children].forEach(b => {
    if(b.dataset.level){ name = Number(b.dataset.level) > 1 ? b.textContent : null; list = null; return; }
    if(name === null) return;
    b.querySelectorAll('a[data-page]').forEach(a => {
      const p = a.dataset.page;
      if(seen.has(p)) return;
      seen.add(p);
      if(!list){ list = el('ul'); s.append(el('h4', name), list); }
      const li = el('li'); li.append(pageLink(p));
      if(info[p].opening) li.append(info[p].opening.cloneNode(true));
      list.append(li);
    });
  });
  s.hidden = !seen.size;
}

/* ---------- Explorer: opening pages ---------- */
const siteTitle = document.title;
function show(path){
  const art = $('article'), crumbs = $('crumbs');
  art.textContent = ''; crumbs.textContent = '';
  if(!Object.keys(pages).length){
    const p = el('p', 'The pages are added when this site is published, and this copy hasn’t been yet. Until then you can ');
    const a = el('a', 'read them on GitHub'); a.href = BASE + START;
    p.append(a, '.'); art.append(p);
    return null;
  }
  crumbs.hidden = false;
  const ol = el('ol'); crumbs.append(ol);
  const add = n => { const li = el('li'); li.append(n); ol.append(li); };
  const found = exists(path), up = [];
  if(found) for(let p = parent[path]; p; p = parent[p]) up.unshift(p);
  else if(exists(START)) up.push(START);
  up.forEach(p => add(pageLink(p)));
  const here = el('span', found ? info[path].title : 'Not found');
  here.setAttribute('aria-current','page'); add(here);
  document.querySelectorAll('[data-tree]').forEach(a => {
    if(a.dataset.tree === path) a.setAttribute('aria-current','page'); else a.removeAttribute('aria-current');
  });
  if(found) art.append(render(path));
  else art.append(el('h3', 'There’s no page here'), el('p', 'Nothing in the tree is called ' + path + '. It may have moved, or been renamed.'));
  const above = found ? parent[path] : exists(START) ? START : null;
  if(above){
    const p = el('p', 'Back up to '); p.className = 'up';
    p.append(pageLink(above)); art.append(p);
  }
  return found ? info[path].title : 'Not found';
}
function toTop(){
  $('reader').scrollIntoView();
  const h = $('article').firstElementChild;
  if(h){ h.tabIndex = -1; h.focus({preventScroll:true}); }
}
function route(){
  const deep = location.hash.startsWith('#/');
  const title = show(deep && decode(location.hash.slice(2)) || START);
  document.title = deep && title ? title + ' · Canon' : siteTitle;
  if(deep){ toTop(); requestAnimationFrame(() => $('reader').scrollIntoView()); }
}
if(exists(START)){
  const ul = el('ul'); ul.append(drawTree(START));
  $('tree').append(ul);
  $('treebox').hidden = false;
  $('treebox').open = matchMedia('(min-width:800px)').matches;
}
drawShelf();
route();
addEventListener('hashchange', route);
addEventListener('load', () => { if(location.hash.startsWith('#/')) requestAnimationFrame(toTop); });
document.addEventListener('click', e => {
  const a = e.target.closest && e.target.closest('a[href^="#/"]');
  if(a && a.getAttribute('href') === location.hash) toTop();
});
})();
</script>
</body>
</html>
```