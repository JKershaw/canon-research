```html
<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Canon: software, kept as words</title>
<meta name="description" content="Canon is software kept as words. Say what a thing is, and a builder can make it.">
<style>
:root{
  color-scheme:light dark;
  --bg:#faf5ec; --tint:#f2eadb; --card:#fffcf6; --ink:#2b2420; --soft:#62554b; --rule:#d9ccb8;
  --accent:#1f5f6b; --on-accent:#fffcf6; --wash:#dcebea;
}
@media (prefers-color-scheme:dark){
  :root{
    --bg:#1d1916; --tint:#25201c; --card:#2b2521; --ink:#f3eadf; --soft:#c5b7a8; --rule:#4b4139;
    --accent:#8fcbd2; --on-accent:#1d1916; --wash:#24434a;
  }
}
*{box-sizing:border-box}
html{scroll-padding-top:4.5rem;-webkit-text-size-adjust:100%}
body{margin:0;background:var(--bg);color:var(--ink);font:1.125rem/1.6 "Iowan Old Style","Palatino Linotype",Palatino,Georgia,serif}
h1,h2,h3,h4,h5,h6{line-height:1.2;margin:0 0 .6em;text-wrap:balance}
h1{font-size:clamp(2.3rem,7vw,4.2rem);margin-bottom:.25em}
h2{font-size:clamp(1.6rem,4vw,2.3rem)}
p{margin:0 0 1em}
a{color:var(--accent);text-underline-offset:.18em}
:focus-visible{outline:3px solid var(--accent);outline-offset:3px}
button,input,textarea{font:inherit;color:inherit}
.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
.skip{position:absolute;left:-999px;z-index:20;background:var(--card);padding:.6rem 1rem}
.skip:focus{left:.5rem;top:.5rem}
.wrap{max-width:76rem;margin:0 auto;padding-inline:clamp(1rem,4vw,3rem)}
.prose{max-width:40rem}

.nav{position:sticky;top:0;z-index:10;background:var(--bg);border-bottom:1px solid var(--rule)}
.nav .wrap{display:flex;align-items:center;gap:clamp(.6rem,3vw,2rem)}
.nav a{display:block;padding:.55rem 0;font-size:1rem;text-decoration:none;color:var(--ink);white-space:nowrap}
.nav a:hover{text-decoration:underline}
.nav a:first-child{font-weight:bold;color:var(--accent);margin-right:auto}

.hero{padding-block:clamp(1.3rem,7vw,5.5rem) 0}
.hero p{font-size:clamp(1.1rem,2.6vw,1.5rem);line-height:1.45;max-width:38rem;margin:0}
.part{padding-block:clamp(4.5rem,10vw,8rem);border-top:1px solid var(--rule)}
.part.tint{background:var(--tint)}
#example{border:0;padding-top:clamp(1.8rem,6vw,4.5rem)}
.intro{margin-bottom:1rem}

.btn{border:1.5px solid var(--accent);background:transparent;color:var(--accent);border-radius:.5rem;padding:.4rem .8rem;font-size:1rem;line-height:1.35;cursor:pointer;min-height:2.6rem}
.btn:hover{background:var(--wash);color:var(--ink)}
.btn.main{background:var(--accent);color:var(--on-accent)}
.btn.main:hover{text-decoration:underline}
.btn[aria-disabled=true]{background:transparent;color:var(--soft);border-color:var(--rule);cursor:default;text-decoration:none}
.link{background:none;border:0;padding:.3rem 0;color:var(--accent);text-decoration:underline;text-underline-offset:.18em;cursor:pointer}

/* The example. --fixed is everything on screen that is not a pane, measured by the script. */
.ws{--fixed:15rem;--room:calc(100vh - var(--fixed));display:grid;gap:.5rem;grid-template-columns:minmax(0,1fr)}
@supports (height:100svh){.ws{--room:calc(100svh - var(--fixed))}}
.bar{display:flex;flex-wrap:wrap;gap:.5rem}
.stage{display:grid;gap:.5rem;grid-template-columns:minmax(0,1fr);align-items:start}
.col{position:relative;min-width:0}
.label{font-size:.8rem;line-height:1.3;color:var(--soft);margin:0 0 .2rem;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.pane{overflow:auto;position:relative}
.words{max-height:max(5.5rem,calc(var(--room)*.4));background:var(--card);border:1px solid var(--rule);border-radius:.6rem;padding:.4rem}
.built{max-height:max(8rem,calc(var(--room)*.6));container-type:inline-size;border-radius:.6rem}
.words ul{list-style:none;margin:0;padding:0}
.words ul ul{margin-left:.55rem;padding-left:.45rem;border-left:2px solid var(--rule)}
.line{display:block;width:100%;text-align:left;border:0;background:none;border-radius:.35rem;padding:.3rem .5rem;font-size:1.02rem;line-height:1.4}
.words>ul>li>.line{font-size:1.15rem}
button.line{cursor:pointer}
button.line:hover{background:var(--tint)}
.line:focus-visible{outline-offset:-3px}
.more{display:inline-block;margin-left:.35rem;padding:0 .45rem;border-radius:1rem;background:var(--accent);color:var(--on-accent);font-size:.8rem;line-height:1.5}
.line.picked,button.line.picked:hover{background:var(--wash);box-shadow:inset 4px 0 0 var(--accent)}
.looks{border:0;margin:0;padding:0;min-width:0;display:flex;flex-wrap:wrap;gap:.25rem;align-items:center}
.looks legend{float:left;padding:0}
.looks label{position:relative;cursor:pointer}
.looks input{position:absolute;opacity:0;inset:0;width:100%;height:100%;margin:0;cursor:pointer}
.looks span{display:block;white-space:nowrap;font-size:.8rem;padding:.45rem .5rem;border:1.5px solid var(--rule);border-radius:.5rem;line-height:1.3}
.looks input:checked+span{border-color:var(--accent);background:var(--wash);font-weight:bold}
.looks input:focus-visible+span{outline:3px solid var(--accent);outline-offset:2px}
.note{margin-top:1.4rem;max-width:44rem}
.note p{margin:0 0 .4rem}
@media (min-width:46rem),(orientation:landscape) and (max-height:30rem){
  .ws{grid-template-columns:minmax(0,1fr) auto;gap:.7rem 1rem}
  .stage{grid-column:1/-1;grid-row:2;grid-template-columns:minmax(0,1fr) minmax(0,1.15fr);gap:clamp(1rem,3vw,2.5rem)}
  .looks{grid-column:2;grid-row:1}
  .words,.built{max-height:max(7rem,var(--room))}
}
@media (min-width:46rem){.looks span{font-size:.95rem;padding:.5rem .8rem}.words{padding:.8rem}}

/* The bakery, before it has a look */
.site{--dough:#e7b873;--jam:#a8324a;--water:#a9d0d6;--pap:#fffaf0;--awn:#7fb0b6;--pick:var(--accent);--pick2:var(--wash);overflow:hidden;font-size:1rem;line-height:1.35}
.site p{margin:0}
.site svg{display:block;stroke:currentColor;stroke-width:2;fill:none;stroke-linecap:round;stroke-linejoin:round;flex:none}
.site svg text{stroke:none;fill:currentColor;font:bold 13px sans-serif}
.dough{fill:var(--dough)}.jam{fill:var(--jam)}.water{fill:var(--water)}.pap{fill:var(--pap)}.awn{fill:var(--awn)}.dot{fill:currentColor}
.b-head,.b-status,.b-oven,.b-way,.b-foot{padding:.7rem .8rem}
.b-name{font-size:1.6rem;line-height:1.1;font-weight:bold}
.b-head svg{width:100%;height:7rem;margin-top:.3rem}
.b-weather{display:flex;gap:.6rem;align-items:center;padding:.45rem}
.b-weather svg{width:3rem;height:2.4rem}
.b-door{display:flex;flex-wrap:wrap;gap:.5rem;align-items:center}
.b-sign{border:3px solid currentColor;padding:.35rem 1rem;font-size:1.7rem;line-height:1.15;font-weight:bold;text-align:center}
.b-dog{display:flex;align-items:center;gap:.4rem;padding:.45rem;flex:1 1 11rem;min-width:0;font-size:.95rem}
.b-dog svg{width:4.2rem;height:4.2rem}
.b-h{font-weight:bold;font-size:1.15rem;padding:0 .45rem}
.b-item{display:flex;align-items:center;gap:.7rem;padding:.45rem}
.b-item svg{width:4.6rem;height:3.4rem}
.b-item div{flex:1;min-width:0}
.b-item b{display:block}
.b-price{white-space:nowrap}
.b-trail{list-style:none;margin:0;padding:0;display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:.3rem}
.b-trail li{padding:.45rem;text-align:center;font-size:.9rem;line-height:1.25}
.b-trail svg{width:100%;height:3.2rem;margin-bottom:.2rem}
.b-foot{font-size:.9rem}
@container (min-width:34rem){
  .b-items{display:grid;grid-template-columns:repeat(auto-fit,minmax(9rem,1fr));gap:.4rem}
  .b-items.many .b-item{flex-direction:column;text-align:center}
  .b-head svg{height:8.5rem}
  .b-items.many .b-item div{flex:none}
}
.site .picked{outline:3px solid var(--pick);outline-offset:-3px;box-shadow:inset 0 0 0 6px var(--pick2)}

.calm{background:var(--card);border:1px solid var(--rule);border-radius:.6rem}
.calm>*+*{border-top:1px solid var(--rule)}
.calm .b-sign{border-color:var(--accent);color:var(--accent);border-radius:.4rem}
.calm .b-tag,.calm .b-foot{color:var(--soft)}
@media (prefers-color-scheme:dark){.calm{--dough:#96662f;--water:#33656e;--pap:#3a322c;--awn:#3c717a}}

.poster{--dough:#ff9d2e;--jam:#d4142a;--water:#5cc8f5;--pap:#fff6d8;--awn:#d4142a;--pick:#000;--pick2:#fff;
  background:#ffd21f;color:#1a1446;border:8px double #b3001b;font-family:Impact,Haettenschweiler,"Arial Narrow Bold","Arial Narrow",sans-serif;text-transform:uppercase;letter-spacing:.02em;text-align:center}
.poster .b-name{font-size:min(16cqi,5.6rem);line-height:.95;font-weight:normal;color:#b3001b;overflow-wrap:break-word}
.poster .b-tag{font-size:1.2rem}
.poster .b-head svg{height:5.5rem}
.poster .b-status{background:#b3001b;color:#fff6d8;border-block:5px solid #1a1446}
.poster .b-weather,.poster .b-door{justify-content:center;font-size:1.15rem}
.poster .b-sign{font-size:min(15cqi,4.6rem);line-height:1;background:#fff6d8;color:#1a1446;border:5px double #1a1446;font-weight:normal}
.poster .b-dog,.poster .b-item{text-align:left}
.poster .b-dog{--dough:#c96a10}
.poster .b-h{font-size:min(10cqi,3.2rem);line-height:1.05;font-weight:normal}
.poster .b-item b{font-size:1.6rem;line-height:1.05;font-weight:normal;color:#b3001b}
.poster .b-price{font-size:1.5rem}
.poster .b-way{background:#1a1446;color:#fff6d8;--water:#1c86c4}
.poster .b-way .b-item b{color:#ffd21f}
.poster .b-foot{border-top:5px solid #b3001b;font-size:1.05rem}

.receipt{--dough:#fff;--jam:#777;--water:#ddd;--pap:#fff;--awn:#ccc;--pick:#222;--pick2:#e2e2da;
  width:min(100%,20rem);margin-inline:auto;background:#fdfdf8;color:#222;border:1px solid #c9c9bf;font:0.88rem/1.4 ui-monospace,Menlo,Consolas,"Courier New",monospace}
.receipt>*+*{border-top:2px dashed #777}
.receipt .b-head,.receipt .b-foot{text-align:center}
.receipt .b-name{font-size:1.1rem;text-transform:uppercase}
.receipt .b-head svg{height:4.6rem}
.receipt .b-sign{font-size:1.2rem;border:2px dashed #222;padding:.3rem .7rem}
.receipt .b-h{font-size:.95rem;text-transform:uppercase}
.receipt .b-item+.b-item{border-top:1px dashed #aaa}
.receipt .b-item svg{width:2.9rem;height:2.4rem}
.receipt .b-dog{font-size:.82rem}
.receipt .b-dog svg{width:3.2rem;height:3.2rem}
.receipt .b-trail li,.receipt .b-foot{font-size:.8rem}

.real{margin-top:clamp(4rem,9vw,6.5rem)}
.shots{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,16rem),1fr));gap:2rem;margin-top:1.8rem}
.shots figure{margin:0}
.shots img{display:block;width:100%;height:auto;aspect-ratio:4/3;object-fit:cover;background:var(--tint);border:1px solid var(--rule);border-radius:.5rem;margin-bottom:.7rem}
.shots a{font-weight:bold}
.shots p{margin:.3rem 0 0}

.steps{list-style:none;padding:0;margin:2rem 0 0;counter-reset:s;display:grid;gap:2.6rem;max-width:44rem}
.steps>li{counter-increment:s}
.steps h3::before{content:counter(s) ". ";color:var(--accent)}
.steps h3{font-size:1.25rem}
textarea{display:block;width:100%;background:var(--card);border:1.5px solid var(--soft);border-radius:.5rem;padding:.7rem .9rem;resize:vertical;line-height:1.5}
.msg{white-space:pre-wrap;overflow-wrap:anywhere;font:inherit;font-size:1.02rem;background:var(--card);border:1px solid var(--rule);border-radius:.5rem;padding:1rem;margin:0 0 .8rem}
.copied{margin-left:.7rem;color:var(--soft)}

.ex{display:grid;gap:3rem;grid-template-columns:minmax(0,1fr);margin-top:2rem}
.where{display:flex;flex-wrap:wrap;gap:.2rem 1.2rem;align-items:baseline;justify-content:space-between;padding-bottom:.7rem;margin-bottom:1.5rem;border-bottom:1px solid var(--rule);font-size:1rem}
.crumbs ol{list-style:none;display:flex;flex-wrap:wrap;margin:0;padding:0}
.crumbs li+li::before{content:"/";margin-inline:.5rem;color:var(--soft)}
.page{overflow-wrap:break-word}
.page h3{font-size:clamp(1.6rem,4vw,2.1rem)}
.page h4{font-size:1.3rem;margin-top:1.8em}
.page h5,.page h6{font-size:1.1rem;margin-top:1.5em}
.page ul{padding-left:1.3rem;margin:0 0 1em}
.page ul ul{margin:.3em 0}
.page li{margin-bottom:.4em}
.page code{font:.88em ui-monospace,Menlo,Consolas,monospace;background:var(--wash);padding:.1em .3em;border-radius:.25em;overflow-wrap:anywhere}
.tablebox{overflow-x:auto;margin-bottom:1.2em}
table{border-collapse:collapse;width:100%;font-size:1rem}
th,td{text-align:left;vertical-align:top;padding:.5rem .8rem .5rem 0;border-bottom:1px solid var(--rule)}
.tree{font-size:1rem;line-height:1.35}
.tree h3,.shelf h3{font-size:1.3rem}
.tree ul{list-style:none;margin:0;padding:0}
.tree ul ul{margin-left:.4rem;padding-left:.8rem;border-left:1px solid var(--rule)}
.tree a{display:inline-block;padding:.22rem .4rem;border-radius:.3rem;text-decoration:none}
.tree a:hover{text-decoration:underline}
.tree a[aria-current]{background:var(--accent);color:var(--on-accent)}
.shelf{margin-top:clamp(4rem,9vw,6rem)}
.shelf h4{font-size:1.1rem;margin:2rem 0 .8rem}
.cards{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,16rem),1fr));gap:1rem;list-style:none;margin:0;padding:0}
.cards a{display:block;height:100%;background:var(--card);border:1px solid var(--rule);border-radius:.6rem;padding:1rem 1.1rem;text-decoration:none;color:var(--ink)}
.cards a:hover{border-color:var(--accent)}
.cards b{display:block;color:var(--accent);text-decoration:underline;text-underline-offset:.18em;margin-bottom:.25rem}
.cards span{font-size:1rem;line-height:1.45;display:block}
@media (min-width:58rem){
  .ex{grid-template-columns:minmax(0,1fr) 19rem;gap:4rem}
  .page>*{max-width:42rem}
  #to-tree{display:none}
}
footer{border-top:1px solid var(--rule);padding-block:3rem 4rem}
</style>
</head>
<body id="top">
<a class="skip" href="#example">Skip to the example</a>
<nav class="nav" id="nav" aria-label="Parts of this page"><div class="wrap">
  <a href="#top">Canon</a><a href="#example">Example</a><a href="#try-it">Try it</a><a href="#explorer">Explorer</a>
</div></nav>

<main>
<header class="hero"><div class="wrap">
  <h1>Canon</h1>
  <p>Software, kept as words. You say what a thing is, and a builder, usually an AI, makes it.</p>
</div></header>

<section class="part" id="example" aria-labelledby="h-example"><div class="wrap">
  <h2 id="h-example">Here is a bakery</h2>
  <p class="intro prose">It starts as one sentence. Open a line and watch the bakery change.</p>

  <div class="ws" id="ws">
    <div class="bar">
      <button class="btn main" id="next" type="button">Open the next line</button>
      <button class="btn" id="again" type="button">Build it again</button>
    </div>
    <div class="stage" id="stage">
      <div class="col">
        <p class="label">The words</p>
        <div class="pane words" id="words" role="region" aria-label="The words"><ul><li><div class="line">A website for a bakery that only opens when it rains.</div></li></ul></div>
      </div>
      <div class="col">
        <p class="label">What a pretend builder made</p>
        <div class="pane built" id="built" role="region" aria-label="What a pretend builder made" tabindex="0"></div>
      </div>
    </div>
    <fieldset class="looks" id="looks">
      <legend class="sr">Look</legend>
      <label><input type="radio" name="look" value="calm" checked><span>Calm page</span></label>
      <label><input type="radio" name="look" value="poster"><span>Fairground poster</span></label>
      <label><input type="radio" name="look" value="receipt"><span>Till receipt</span></label>
    </fieldset>
  </div>
  <p class="sr" id="say" aria-live="polite"></p>
  <noscript><p>The lines open with JavaScript, which seems to be switched off here.</p></noscript>

  <div class="note">
    <p id="note"></p>
    <p>This builder is a pretend one. It works from answers written in advance, so that it can be quick. The real ones are just below.</p>
    <button class="link" id="reset" type="button" hidden>Close all the lines</button>
  </div>

  <div class="real">
    <h2>What a real builder made</h2>
    <p class="prose">We gave the same words to a real AI builder. These are the pages it made, exactly as they came. Each picture opens its page.</p>
    <div class="shots">
      <figure><a href="bakery/one-line.html"><img src="bakery/one-line.jpg" width="1200" height="900" alt="Picture of the bakery page built from one sentence">From the first sentence alone</a>
        <figcaption><p>The builder put the shop in Bergen, Norway, and opens it by the real forecast there. Nobody asked for that.</p></figcaption></figure>
      <figure><a href="bakery/opened.html"><img src="bakery/opened.jpg" width="1200" height="900" alt="Picture of the bakery page built from every line">From every line</a>
        <figcaption><p>The sign, the buns, the puddles and the duck are all there, because now the words say so.</p></figcaption></figure>
      <figure><a href="bakery/poster.html"><img src="bakery/poster.jpg" width="1200" height="900" alt="Picture of the bakery page built as a fairground poster">From every line, with Fairground poster</a>
        <figcaption><p>The same bakery, shouting.</p></figcaption></figure>
    </div>
  </div>
</div></section>

<section class="part tint" aria-labelledby="h-why"><div class="wrap"><div class="prose">
  <h2 id="h-why">Why would anybody do this?</h2>
  <p>Because words are easier than code. You can read them on the bus, change them with a pencil, and send them to somebody who has never written a program.</p>
  <p>They also keep. The same words can be made again next year, in a different style or a different programming language, and it will still be your bakery. When something is wrong, you change the words and have it built again.</p>
  <p>You only write down the parts you care about. The builder decides the rest, and sometimes it decides on Norway.</p>
  <p><strong>Canon is an experiment.</strong> Some of it works, and some of it is still being found out. It all happens in the open, at <a href="https://github.com/JKershaw/canon-research">the project on GitHub</a>.</p>
</div></div></section>

<section class="part" id="try-it" aria-labelledby="h-try"><div class="wrap">
  <h2 id="h-try">Try it</h2>
  <p class="prose">You need one sentence and an AI assistant you already use.</p>
  <ol class="steps">
    <li>
      <h3><label for="sentence">Write one sentence about something you want</label></h3>
      <textarea id="sentence" rows="3">A page that tells me which of my houseplants is sulking.</textarea>
    </li>
    <li>
      <h3>Give this to your AI</h3>
      <pre class="msg" id="msg" tabindex="0" aria-label="Message to copy"></pre>
      <button class="btn main" id="copy" type="button">Copy the message</button><span class="copied" id="copied" role="status"></span>
    </li>
    <li>
      <h3>Open the line that came out wrong</h3>
      <p>Something will be not quite what you meant. Leave the page alone and go back to your words. Under your sentence, add a line that says what you did mean, then ask again. The box above has room for more lines.</p>
      <p>Stop when you like what comes back. Anything you never mention can stay a surprise.</p>
    </li>
  </ol>
</div></section>

<section class="part tint" id="explorer" aria-labelledby="h-explorer"><div class="wrap">
  <h2 id="h-explorer">Explorer</h2>
  <p class="prose">Canon is written down in its own way, as pages that open into other pages. This website was made from some of them. Wander about.</p>
  <div class="ex" id="ex">
    <div id="reader">
      <div class="where"><nav class="crumbs" id="crumbs" aria-label="Where you are"></nav><button class="link" id="to-tree" type="button">See the whole tree</button></div>
      <article class="page" id="page"></article>
    </div>
    <nav class="tree" id="tree" aria-labelledby="h-tree" tabindex="-1"><h3 id="h-tree">The whole tree</h3><div id="tree-list"></div></nav>
  </div>
  <div class="shelf" id="shelf"><h3>Packs</h3><p class="prose">Pages that many projects share.</p><div id="shelf-list"></div></div>
</div></section>
</main>

<footer><div class="wrap"><p class="prose">Canon is an experiment, and this page was built from its words. The words, and everything else, are at <a href="https://github.com/JKershaw/canon-research">github.com/JKershaw/canon-research</a>.</p></div></footer>

<script type="application/json" id="pages">{}</script>
<script>
(function(){
'use strict';
const $=id=>document.getElementById(id);
const make=(tag,props,...kids)=>{const e=Object.assign(document.createElement(tag),props||{});e.append(...kids);return e};

/* ---------- Example ---------- */
const LINES=[
  ['A website for a bakery that only opens when it rains.',-1],
  ['It says whether the bakery is open.',0],
  ['In the rain, the sign says exactly OPEN. Firm.',1],
  ["The baker's dog reads the sign. It is the only word he knows.",2],
  ['It treats the rain as good news.',1],
  ['It shows what is in the oven.',0],
  ['Puddle buns.',5],
  ['Round, with a dip in the middle for the jam.',6],
  ['Thunder loaf.',5],
  ['You can hear the crust from the street.',8],
  ['Drizzle cake, obviously.',5],
  ['It tells you how to get there.',0],
  ['By puddle, never by map.',11],
  ['The last puddle is shaped like a duck.',12]
];
const TARGET=['.b-head','.b-status','.b-sign','.b-dog','.b-weather','.b-oven','.i-bun','.i-bun','.i-loaf','.i-loaf','.i-cake','.b-way','.b-way','.b-last'];
const ws=$('ws'),stage=$('stage'),words=$('words'),built=$('built'),nav=$('nav');
let open=new Set([0]),look='calm',last=0,timer=0;
const choice={},sizes={};
const has=n=>open.has(n);
const pick=(key,list)=>{sizes[key]=list.length;if(!(key in choice))choice[key]=0;return list[choice[key]]};
const svg=(w,h,body)=>`<svg viewBox="0 0 ${w} ${h}" aria-hidden="true" focusable="false">${body}</svg>`;

function shopArt(){
  let rain='';
  for(let i=0;i<30;i++)rain+=`M${8+(i*47)%288} ${4+(i*31)%92}l-3 9`;
  const awning=pick('awning',[
    '<path class="awn" d="M88 42H212L206 62H94Z"/><path d="M113 42l-3 20M138 42l-1 20M162 42l1 20M187 42l3 20"/>',
    '<path class="awn" d="M86 44L150 12L214 44Z"/><circle class="pap" cx="150" cy="32" r="6"/>',
    '<path class="awn" d="M88 42H212V54'+'q-10.3 14 -20.67 0'.repeat(6)+'Z"/>'
  ]);
  return svg(300,120,`<path d="${rain}" opacity=".55"/><rect class="pap" x="95" y="42" width="110" height="70"/>${awning}<rect class="water" x="105" y="74" width="46" height="24"/><path d="M128 74v24"/><rect class="dough" x="166" y="70" width="26" height="42"/><circle class="dot" cx="186" cy="92" r="1.5"/><path d="M20 112H280"/><ellipse class="water" cx="52" cy="113" rx="24" ry="4"/><ellipse class="water" cx="246" cy="113" rx="18" ry="4"/>`);
}
const cloudArt=happy=>svg(60,48,`<path class="water" d="M16 32C4 32 4 18 15 18C17 6 35 5 38 14C50 11 56 30 44 32Z"/><circle class="dot" cx="24" cy="20" r="1.4"/><circle class="dot" cx="36" cy="20" r="1.4"/><path d="${happy?'M24 24q6 6 12 0':'M25 27q5 -4 10 0'}M18 38l-2 6M30 38l-2 6M42 38l-2 6"/>`);
const dogArt=svg(90,90,'<path d="M71 78C84 78 86 66 82 60"/><path class="dough" d="M34 84C30 60 36 48 46 44C62 46 74 62 72 84Z"/><path d="M42 84V66"/><path class="dough" d="M20 34C20 20 32 14 44 16C56 18 58 34 52 44C46 50 36 48 32 44L16 43C12 42 12 36 16 35Z"/><path class="jam" d="M46 18C58 18 62 32 56 42C50 40 46 30 46 18Z"/><circle class="dot" cx="33" cy="28" r="2"/><circle class="dot" cx="14" cy="37" r="3"/>');
const ovenArt=svg(80,60,'<rect class="pap" x="12" y="4" width="56" height="52" rx="4"/><path d="M12 17H68"/><circle class="dot" cx="24" cy="11" r="2"/><circle class="dot" cx="34" cy="11" r="2"/><rect class="dough" x="20" y="25" width="40" height="22" rx="3"/><path d="M28 41q12 -16 24 0Z"/>');

function item(cls,art,name,text,price){
  return `<div class="b-item ${cls}">${art}<div><b>${name}</b><p>${text}</p></div>${price?`<span class="b-price">${price}</span>`:''}</div>`;
}
function ovenItems(){
  const out=[];
  if(has(6)){
    const price=pick('p1',['£1.80','£2.20','£1.45']);
    if(has(7)){
      const jam=pick('jam',['raspberry','apricot','plum','gooseberry']);
      out.push(item('i-bun',svg(80,60,'<ellipse class="dough" cx="40" cy="32" rx="31" ry="24"/><ellipse class="jam" cx="40" cy="28" rx="14" ry="9"/><path d="M33 25q5 -3 9 -1"/>'),'Puddle buns',`Round, with a dip full of ${jam} jam.`,price));
    }else{
      const b=pick('bun',[
        ['<rect class="dough" x="16" y="10" width="48" height="42" rx="6"/><path d="M26 22h12"/>','Square, for some reason.'],
        ['<rect class="dough" x="5" y="20" width="70" height="24" rx="12"/><path d="M22 27l6 8M37 27l6 8M52 27l6 8"/>','Long, like a wet sock.'],
        ['<path class="dough" d="M40 8Q46 8 68 46Q68 53 60 53H20Q12 53 12 46Q34 8 40 8Z"/><path d="M34 28h12"/>','Three corners. Nobody said otherwise.']
      ]);
      out.push(item('i-bun',svg(80,60,b[0]),'Puddle buns',b[1],price));
    }
  }
  if(has(8)){
    const loaf='<path class="dough" d="M14 50C6 30 18 18 40 18C62 18 74 30 66 50Z"/><path d="M28 28l5 10M40 26l5 10M52 28l5 10"/>';
    const price=pick('p2',['£3.90','£4.25','£3.50']);
    if(has(9)){
      const noise=pick('noise',['KRAKK!','CRUNCH!','KA-RACK!']);
      out.push(item('i-loaf',svg(80,60,loaf+`<path d="M8 22L2 17M72 22L78 17M5 36H0M75 36H80"/><text x="40" y="12" text-anchor="middle">${noise}</text>`),'Thunder loaf','That noise was the crust. You heard it from the street.',price));
    }else out.push(item('i-loaf',svg(80,60,loaf),'Thunder loaf',pick('loaf',['A big loaf with a serious name.','Dark on top. Keeps to itself.','Heavier than it looks.']),price));
  }
  if(has(10))out.push(item('i-cake',svg(80,60,'<path class="dough" d="M10 26H70V52H10Z"/><path class="pap" d="M8 26Q8 14 20 14H60Q72 14 72 26V32q-4 7 -8 0t-8 0v7q-4 6 -8 0v-7q-4 -5 -8 0v3q-4 6 -8 0v-3q-4 -5 -8 0t-8 0t-8 0Z"/>'),'Drizzle cake',pick('cake',['Lemon. Obviously.','Lime. Obviously.','Orange. Obviously.']),pick('p3',['£2.60','£2.95','£2.40'])));
  if(!out.length)out.push(item('i-guess',ovenArt,pick('guess',['Bread of some kind','Something with seeds','Scones, at a guess']),'Ready when it is ready.',''));
  return `<div class="b-items${out.length>1?' many':''}">${out.join('')}</div>`;
}
function way(){
  const head=`<p class="b-h">${pick('wayh',['Finding us','How to get here','The way in'])}</p>`;
  if(!has(12)){
    const m=pick('map',[['M58 14l8 8m0 -8l-8 8','Next to the bank','Here is a map, as is usual.'],['M14 38l8 8m0 -8l-8 8','Behind the station','Here is a map. North is up.'],['M58 38l8 8m0 -8l-8 8','Opposite the post office','Here is a map. It folds.']]);
    return head+item('i-map',svg(80,60,`<path class="pap" d="M4 8L28 4L52 8L76 4V52L52 56L28 52L4 56Z"/><path d="M28 4V52M52 8V56M4 30L76 28" opacity=".5"/><path d="${m[0]}" stroke-width="4"/>`),m[1],m[2],'');
  }
  const steps=pick('steps',[['Left at the long one','Around the deep one'],['Start at the shallow one','Jump the wide one'],['Follow the muddy one','Straight through the cold one']]);
  const blobs=['<path class="water" d="M6 28C8 14 30 20 44 16C64 10 86 18 83 30C80 42 58 36 42 40C24 44 4 42 6 28Z"/><path d="M28 28q10 -4 20 0"/>','<ellipse class="water" cx="45" cy="28" rx="32" ry="17"/><ellipse cx="45" cy="28" rx="18" ry="8"/>'];
  const duck='<path class="water" d="M8 22C14 30 22 26 34 24C42 22 46 20 46 14C46 5 62 3 66 12L78 15L67 19C66 25 74 28 72 36C70 46 50 47 36 46C18 45 8 36 8 22Z"/><circle class="dot" cx="58" cy="11" r="1.8"/><path d="M30 34q10 6 20 -1"/>';
  const plain=pick('lastp',[['<ellipse class="water" cx="45" cy="28" rx="22" ry="14"/>','Stop at the small one'],['<path class="water" d="M20 14H70V42H20Z"/>','Stop at the square one'],['<path class="water" d="M45 8L74 42H16Z"/>','Stop at the pointed one']]);
  const end=has(13)?[duck,pick('duck',['Stop at the duck','At the duck, you are here','Knock when you see the duck'])]:plain;
  return head+`<ol class="b-trail"><li>${svg(90,52,blobs[0])}${steps[0]}</li><li>${svg(90,52,blobs[1])}${steps[1]}</li><li class="b-last">${svg(90,52,end[0])}${end[1]}</li></ol>`;
}
function site(){
  let h=`<div class="b-head"><p class="b-name">${pick('name',['The Damp Crumb','Wet Flour','Cloud & Sons','Soggy Bottom Street'])}</p><p class="b-tag">${pick('tag',['A bakery for rainy days.','No rain, no bread.','Baking when it is wet out.'])}</p>${shopArt()}</div>`;
  if(has(1)){
    const weather=has(4)?pick('good',['Wonderful news: rain all day.','It is pouring! Congratulations, everyone.','Drizzle now, downpour by three. What a day.']):pick('dull',['It is raining, unfortunately.','Rain at present. Sorry about that.','Wet outside. Mind the step.']);
    const sign=has(2)?'OPEN':pick('sign',['Come in','We are here','Yes, today']);
    let dog='';
    if(has(3)){
      const name=pick('dog',['Biscuit','Gravy','Admiral','Colin']);
      dog=`<div class="b-dog">${dogArt}<p>${name} ${pick('dogsays',['has read the sign. He is very proud.','reads it aloud to everyone who passes.','has read it twice, to be sure.'])}</p></div>`;
    }
    h+=`<div class="b-status"><div class="b-weather">${cloudArt(has(4))}<p>${weather}</p></div><div class="b-door"><p class="b-sign">${sign}</p>${dog}</div></div>`;
  }
  if(has(5))h+=`<div class="b-oven"><p class="b-h">${pick('ovenh',['In the oven','Baking now','Warm at the moment'])}</p>${ovenItems()}</div>`;
  if(has(11))h+=`<div class="b-way">${way()}</div>`;
  return h+`<p class="b-foot">${pick('foot',['Please drip on the mat.','Umbrellas may be left in the bucket.','We pay no attention to sunshine.'])}</p>`;
}
const hiddenKids=i=>LINES.map((l,n)=>n).filter(n=>LINES[n][1]===i&&!has(n));

function drawWords(){
  const branch=i=>{
    const li=make('li'),left=hiddenKids(i).length;
    let el;
    if(left){
      el=make('button',{type:'button',className:'line'},LINES[i][0]);
      const more=make('span',{className:'more'},'+'+left);more.setAttribute('aria-hidden','true');
      el.append(more,make('span',{className:'sr'},` ${left} closed under this. Open one.`));
      el.onclick=()=>openLine(hiddenKids(i)[0],i);
    }else el=make('div',{className:'line',tabIndex:-1},LINES[i][0]);
    el.dataset.n=i;li.append(el);
    const kids=LINES.map((l,n)=>n).filter(n=>LINES[n][1]===i&&has(n));
    if(kids.length)li.append(make('ul',null,...kids.map(branch)));
    return li;
  };
  words.replaceChildren(make('ul',null,branch(0)));
}
function drawBuilt(){
  const keep=built.scrollTop;
  built.innerHTML=`<div class="site ${look}">${site()}</div>`;
  built.scrollTop=keep;
}
function drawNote(){
  const n=[];
  if(open.size===1)n.push('the name','the shop front','nearly everything else');
  else{
    n.push('the name','the shop front');
    if(has(1)&&!has(2))n.push('what the sign says');
    if(has(1)&&!has(4))n.push('how to feel about rain');
    if(has(3))n.push("the dog's name");
    if(has(5)&&!has(6)&&!has(8)&&!has(10))n.push('what is in the oven');
    if(has(6))n.push(has(7)?'the kind of jam':'the shape of a bun');
    if(has(8)&&!has(9))n.push('what is special about the loaf');
    if(has(10))n.push('the flavour of the cake');
    if(has(6)||has(8)||has(10))n.push('the prices');
    if(has(11)&&!has(12))n.push('a map');
    if(has(12)&&!has(13))n.push('the shape of the last puddle');
  }
  $('note').textContent='At this depth the builder had to make up '+n.slice(0,-1).join(', ')+' and '+n[n.length-1]+'.'+(has(2)?' It had no say in the sign. That line is firm, so it says OPEN every time.':'');
  const done=open.size===LINES.length;
  $('next').setAttribute('aria-disabled',done);
  $('next').textContent=done?'Every line is open':'Open the next line';
  $('reset').hidden=open.size===1;
}
/* Measure everything around the panes, so that panes and controls fit one screen. */
function fit(){
  const cols=stage.children,stacked=cols[1].offsetTop>cols[0].offsetTop+4;
  const around=ws.offsetHeight-stage.offsetHeight;
  const inside=stacked?stage.offsetHeight-words.offsetHeight-built.offsetHeight:Math.max(words.offsetTop,built.offsetTop);
  ws.style.setProperty('--fixed',Math.ceil(nav.offsetHeight+16+around+inside)+'px');
}
function settle(){
  fit();
  const r=ws.getBoundingClientRect(),top=nav.offsetHeight+8;
  if(r.top<top-1||r.bottom>window.innerHeight)window.scrollBy(0,r.top-top);
}
function reveal(pane,el){
  if(!el)return;
  const p=pane.getBoundingClientRect(),e=el.getBoundingClientRect();
  if(e.top>=p.top&&e.bottom<=p.bottom)return;
  pane.scrollTop+=e.top-p.top-Math.max(2,(p.height-e.height)/2);
}
function unpick(){clearTimeout(timer);ws.querySelectorAll('.picked').forEach(e=>e.classList.remove('picked'))}
function openLine(n,from){
  unpick();open.add(n);last=n;
  drawWords();drawBuilt();drawNote();
  const line=words.querySelector(`[data-n="${n}"]`),thing=built.querySelector(TARGET[n]);
  if(from!==undefined){
    const parent=words.querySelector(`button[data-n="${from}"]`);
    (parent||line).focus({preventScroll:true});
  }
  settle();reveal(words,line);reveal(built,thing);
  line.classList.add('picked');thing.classList.add('picked');
  timer=setTimeout(unpick,2200);
  $('say').textContent='Opened: '+LINES[n][0]+' The bakery now has: '+thing.textContent.replace(/\s+/g,' ');
}
$('next').onclick=()=>{const n=LINES.findIndex((l,i)=>!has(i));if(n>0)openLine(n)};
$('again').onclick=()=>{
  unpick();
  for(const k in sizes)choice[k]=(choice[k]+1+Math.floor(Math.random()*(sizes[k]-1)))%sizes[k];
  drawBuilt();drawNote();settle();
  $('say').textContent='Built again. The bakery is now called '+built.querySelector('.b-name').textContent+'.';
};
$('reset').onclick=()=>{
  unpick();open=new Set([0]);last=0;
  drawWords();drawBuilt();drawNote();words.scrollTop=built.scrollTop=0;settle();
  $('next').focus({preventScroll:true});$('say').textContent='Back to one sentence.';
};
$('looks').onchange=e=>{look=e.target.value;unpick();drawBuilt();settle();reveal(built,built.querySelector(TARGET[last]))};
drawWords();drawBuilt();drawNote();fit();
window.addEventListener('resize',fit);

/* ---------- Try it ---------- */
const sentence=$('sentence'),msg=$('msg'),copied=$('copied');
function drawMessage(){
  const s=sentence.value.trim();
  msg.textContent=s?`Please build this:\n\n${s}\n\nWhatever that leaves out is your choice, so decide it yourself and don't ask me about it. Give me a working page in one HTML file that I can open in my browser.`:'Write a sentence above and the message will appear here.';
  copied.textContent='';
}
sentence.oninput=drawMessage;drawMessage();
$('copy').onclick=async()=>{
  if(!sentence.value.trim()){copied.textContent='It needs a sentence first.';sentence.focus();return}
  let ok=false;
  try{await navigator.clipboard.writeText(msg.textContent);ok=true}catch(e){
    const r=document.createRange();r.selectNodeContents(msg);
    const s=getSelection();s.removeAllRanges();s.addRange(r);
    try{ok=document.execCommand('copy')}catch(e2){}
  }
  copied.textContent=ok?'Copied.':'The message is selected, ready for you to copy.';
};

/* ---------- Explorer ---------- */
const TOP='canon.md',GITHUB='https://github.com/JKershaw/canon-research/blob/main/canon/tree/';
let raw={};
try{raw=JSON.parse($('pages').textContent)||{}}catch(e){}
const pages=new Map(Object.entries(raw).filter(p=>typeof p[1]==='string'));
const folder=path=>path.slice(0,path.lastIndexOf('/')+1);
const address=path=>'#/'+path.split('/').map(encodeURIComponent).join('/');

function resolve(from,href){
  const clean=href.split(/[?#]/)[0];
  if(!clean)return from;
  const out=[];
  for(const part of (folder(from)+clean).split('/')){
    if(part==='..'){if(!out.length)return null;out.pop()}
    else if(part&&part!=='.')out.push(part);
  }
  let path=out.join('/');
  try{if(!pages.has(path))path=decodeURIComponent(path)}catch(e){}
  return path;
}
function destination(from,href){
  if(/^[a-z][a-z0-9+.-]*:/i.test(href))return /^(https?|mailto):/i.test(href)?href:null;
  const path=resolve(from,href);
  return pages.has(path)?address(path):GITHUB+folder(from)+href;
}
const TOKEN=/(`+)(.+?)\1(?!`)|\*\*(.+?)\*\*|\[((?:`[^`]*`|[^\]`])+)\]\(([^()\s]+)\)/;
function inline(text,from){
  const out=[];let m;
  while((m=TOKEN.exec(text))){
    if(m.index)out.push(text.slice(0,m.index));
    if(m[1])out.push(make('code',null,m[2]));
    else if(m[3])out.push(make('strong',null,...inline(m[3],from)));
    else{
      const to=destination(from,m[5]),kids=inline(m[4],from);
      if(to)out.push(make('a',{href:to},...kids));else out.push(...kids);
    }
    text=text.slice(m.index+m[0].length);
  }
  if(text)out.push(text);
  return out;
}
function linksIn(text){
  const out=[];let m;
  while((m=TOKEN.exec(text))){
    if(m[3])out.push(...linksIn(m[3]));else if(m[5])out.push(m[5]);
    text=text.slice(m.index+m[0].length);
  }
  return out;
}
function cells(row){
  const out=[];let cur='',code=false;
  row=row.trim().replace(/^\|/,'');
  for(let i=0;i<row.length;i++){
    const c=row[i];
    if(c==='\\'&&row[i+1]==='|'){cur+='|';i++}
    else if(c==='|'&&!code){out.push(cur.trim());cur=''}
    else{if(c==='`')code=!code;cur+=c}
  }
  if(cur.trim())out.push(cur.trim());
  return out;
}
const HEAD=/^(#{1,6})\s+(.*)$/,ROW=/^\s*\|/,BULLET=/^(\s*)[-*]\s+(.*)$/;
function parse(md){
  const lines=md.replace(/\r/g,'').split('\n'),out=[];let i=0,m;
  while(i<lines.length){
    const s=lines[i];
    if(!s.trim()){i++;continue}
    if((m=HEAD.exec(s))){out.push({t:'h',n:m[1].length,x:m[2].trim()});i++;continue}
    if(ROW.test(s)){
      const rows=[];
      while(i<lines.length&&ROW.test(lines[i]))rows.push(cells(lines[i++]));
      const headed=rows[1]&&rows[1].length&&rows[1].every(c=>/^:?-+:?$/.test(c));
      out.push({t:'table',head:headed?rows[0]:null,rows:headed?rows.slice(2):rows});continue;
    }
    if(BULLET.test(s)){
      const root=[],stack=[{d:-1,kids:root}];let item=null;
      while(i<lines.length){
        const l=lines[i];
        if((m=BULLET.exec(l))){
          const d=Math.floor(m[1].length/2);
          while(stack[stack.length-1].d>=d)stack.pop();
          item={x:m[2],kids:[]};stack[stack.length-1].kids.push(item);stack.push({d:d,kids:item.kids});
        }else if(!l.trim()){if(!(i+1<lines.length&&BULLET.test(lines[i+1])))break}
        else if(HEAD.test(l)||ROW.test(l))break;
        else item.x+=' '+l.trim();
        i++;
      }
      out.push({t:'ul',items:root});continue;
    }
    const para=[];
    while(i<lines.length&&lines[i].trim()&&!HEAD.test(lines[i])&&!ROW.test(lines[i])&&!BULLET.test(lines[i]))para.push(lines[i++].trim());
    out.push({t:'p',x:para.join(' ')});
  }
  return out;
}
const list=(items,from)=>make('ul',null,...items.map(it=>{const li=make('li',null,...inline(it.x,from));if(it.kids.length)li.append(list(it.kids,from));return li}));
function render(blocks,from){
  return blocks.map(b=>{
    if(b.t==='h')return make('h'+Math.min(6,b.n+2),null,...inline(b.x,from));
    if(b.t==='p')return make('p',null,...inline(b.x,from));
    if(b.t==='ul')return list(b.items,from);
    const table=make('table'),row=(tag,r)=>make('tr',null,...r.map(c=>make(tag,null,...inline(c,from))));
    if(b.head)table.append(make('thead',null,row('th',b.head)));
    table.append(make('tbody',null,...b.rows.map(r=>row('td',r))));
    return make('div',{className:'tablebox'},table);
  });
}
function blockLinks(b){
  if(b.t==='table')return (b.head?[b.head]:[]).concat(b.rows).flat().flatMap(linksIn);
  if(b.t==='ul'){const walk=its=>its.flatMap(it=>linksIn(it.x).concat(walk(it.kids)));return walk(b.items)}
  return linksIn(b.x);
}
const parsed=new Map([...pages].map(([p,md])=>[p,parse(md)]));
const plain=text=>make('span',null,...inline(text,TOP)).textContent;
function title(path){const h=parsed.get(path).find(b=>b.t==='h'&&b.n===1);return h?plain(h.x):path}
function opening(path){const b=parsed.get(path),i=b.findIndex(x=>x.t==='h'&&x.n===1),p=b.slice(i+1).find(x=>x.t==='p');return p?plain(p.x):''}

const parent=new Map(),kids=new Map();
if(pages.has(TOP)){
  parent.set(TOP,null);
  const queue=[TOP];
  while(queue.length){
    const p=queue.shift(),mine=[];
    for(const href of parsed.get(p).flatMap(blockLinks)){
      if(/^[a-z][a-z0-9+.-]*:/i.test(href))continue;
      const to=resolve(p,href);
      if(pages.has(to)&&!parent.has(to)){parent.set(to,p);mine.push(to);queue.push(to)}
    }
    kids.set(p,mine);
  }
}
const pageLink=path=>make('a',{href:address(path)},title(path));
function drawTree(){
  const box=$('tree-list');
  const branch=p=>{const a=pageLink(p);a.dataset.path=p;const li=make('li',null,a),k=kids.get(p)||[];if(k.length)li.append(make('ul',null,...k.map(branch)));return li};
  if(pages.has(TOP))box.append(make('ul',null,branch(TOP)));
  const loose=[...pages.keys()].filter(p=>!parent.has(p));
  if(loose.length)box.append(make('p',null,'Not linked from the tree yet:'),make('ul',null,...loose.map(branch)));
}
function drawShelf(){
  const box=$('shelf-list');let group=null;
  for(const b of parsed.get('packs.md')||[]){
    if(b.t==='h'){group=b.n>1?{x:b.x,ul:null,seen:new Set()}:null;continue}
    if(!group)continue;
    for(const href of blockLinks(b)){
      if(/^[a-z][a-z0-9+.-]*:/i.test(href))continue;
      const p=resolve('packs.md',href);
      if(!pages.has(p)||group.seen.has(p))continue;
      if(!group.ul){group.ul=make('ul',{className:'cards'});box.append(make('h4',null,plain(group.x)),group.ul)}
      group.seen.add(p);
      group.ul.append(make('li',null,make('a',{href:address(p)},make('b',null,title(p)),make('span',null,opening(p)))));
    }
  }
  if(!box.children.length)$('shelf').hidden=true;
}
const isRoute=h=>h.startsWith('#/');
function routeOf(hash){
  if(!isRoute(hash))return TOP;
  const p=hash.slice(2);
  try{return decodeURIComponent(p)||TOP}catch(e){return p}
}
const siteTitle=document.title;
function show(){
  const path=routeOf(location.hash),page=$('page'),crumbs=$('crumbs');
  crumbs.replaceChildren();
  if(!pages.size){
    page.replaceChildren(make('h3',null,'The pages are not here yet'),make('p',null,'They are added when the site is published. Until then you can ',make('a',{href:GITHUB+TOP},'read them on GitHub'),'.'));
    $('tree').hidden=true;$('to-tree').hidden=true;
  }else if(!pages.has(path)){
    page.replaceChildren(make('h3',null,'There is no page here'),make('p',null,'Nothing lives at ',make('code',null,path),'. It may have moved, or never existed.'),make('p',null,make('a',{href:address(TOP)},'Go to the top page')));
    if(pages.has(TOP))crumbs.append(make('ol',null,make('li',null,pageLink(TOP)),make('li',null,'Nowhere')));
  }else{
    page.replaceChildren(...render(parsed.get(path),path));
    const trail=[];
    for(let p=path;p;p=parent.get(p))trail.unshift(p);
    if(!parent.has(path)&&pages.has(TOP))trail.unshift(TOP);
    crumbs.append(make('ol',null,...trail.map(p=>{
      if(p!==path)return make('li',null,pageLink(p));
      const here=make('strong',null,title(p));here.setAttribute('aria-current','page');return make('li',null,here);
    })));
  }
  $('tree').querySelectorAll('a').forEach(a=>{if(a.dataset.path===path)a.setAttribute('aria-current','page');else a.removeAttribute('aria-current')});
  document.title=isRoute(location.hash)&&pages.has(path)?title(path)+' · Canon':siteTitle;
}
function toPageTop(focus){
  const h=$('page').querySelector('h3,h4,p');
  if(focus&&h){h.tabIndex=-1;h.style.outline='none';h.focus({preventScroll:true})}
  window.scrollTo(0,window.scrollY+$('reader').getBoundingClientRect().top-nav.offsetHeight-12);
}
drawTree();drawShelf();show();
let before=location.hash;
window.addEventListener('hashchange',()=>{
  const now=location.hash,was=before;before=now;
  show();
  if(isRoute(now)||(isRoute(was)&&now===''))toPageTop(true);
  else if(now==='#explorer')$('explorer').scrollIntoView();
});
/* A link to the page already open changes no address, so take the reader to its top here. */
document.addEventListener('click',e=>{
  const a=e.target.closest&&e.target.closest('a[href^="#/"]');
  if(a&&a.getAttribute('href')===location.hash&&!e.ctrlKey&&!e.metaKey&&!e.shiftKey){e.preventDefault();toPageTop(true)}
});
$('to-tree').onclick=()=>{$('tree').scrollIntoView();$('tree').focus({preventScroll:true})};
if(isRoute(location.hash)){
  toPageTop(true);
  window.addEventListener('load',()=>requestAnimationFrame(()=>toPageTop(false)));
}
})();
</script>
</body>
</html>
```

I haven't run this in a browser. When you do, check the example on a small phone first, because that layout depends most on measured sizes. Until `{}` is replaced at publishing, the explorer says its pages aren't there yet and links to GitHub. The three bakery pictures appear once the `bakery/` folder sits beside the file.