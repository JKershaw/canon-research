I haven't opened this in a browser, so check the example on a small phone before you publish.

```html
<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<meta name="description" content="Canon is software, kept as words. Say what a thing is, and a builder can make it.">
<title>Canon: software, kept as words</title>
<style>
:root{
  --bg:#f8f0e1; --card:#fffaf0; --ink:#2a231b; --soft:#5c5043; --rule:#d8c9b0;
  --acc:#1d4f7c; --on:#ffffff; --tint:#dde6ea; --nav:3.25rem;
}
@media (prefers-color-scheme:dark){
  :root{--bg:#1f1a15; --card:#2a241d; --ink:#f5ecdd; --soft:#cdbfa9; --rule:#4d4335;
    --acc:#9fcbf0; --on:#14202b; --tint:#2d3b47}
}
*{box-sizing:border-box}
[hidden]{display:none!important}
html{scroll-padding-top:calc(var(--nav) + 1rem);-webkit-text-size-adjust:100%}
body{margin:0;background:var(--bg);color:var(--ink);
  font:1.125rem/1.6 Seravek,"Gill Sans Nova",Ubuntu,Calibri,"Source Sans Pro","Segoe UI",sans-serif}
a{color:var(--acc);text-underline-offset:.18em}
:focus-visible{outline:3px solid var(--acc);outline-offset:2px}
h1,h2,h3,h4,h5,h6{line-height:1.2;margin:0;text-wrap:balance}
p{margin:0 0 1rem}
button{font:inherit;color:inherit;cursor:pointer}
code,pre{font-family:ui-monospace,Menlo,Consolas,monospace;font-size:.88em}
.wrap{max-width:72rem;margin:0 auto;padding:0 1rem}
.read{max-width:38rem}
.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}

.bar{position:sticky;top:0;z-index:5;background:var(--bg);border-bottom:1px solid var(--rule);min-height:var(--nav)}
.bar .wrap{display:flex;align-items:center;gap:.25rem;min-height:var(--nav)}
.bar a{padding:.55rem .5rem;text-decoration:none;font-size:1rem;color:var(--ink);white-space:nowrap}
.bar a:first-child{font-weight:700;margin-right:auto;padding-left:0;color:var(--acc)}
.bar a:hover{text-decoration:underline}

.hero{padding-top:2.25rem;padding-bottom:2.5rem}
.hero h1{font-size:clamp(2rem,6vw,3.75rem);letter-spacing:-.02em;margin-bottom:.9rem}
.hero p{font-size:clamp(1.125rem,2.2vw,1.4rem);line-height:1.5;margin:0}
.part{border-top:1px solid var(--rule);padding-top:3.5rem;padding-bottom:5rem}
#example{padding-top:2rem}
.part h2{font-size:clamp(1.6rem,3.6vw,2.4rem);margin-bottom:.8rem}
.part h3{font-size:1.45rem}
@media (min-width:800px){
  .hero{padding-top:4.5rem;padding-bottom:4rem}
  .part{padding-top:5.5rem;padding-bottom:8rem}
  #example{padding-top:3.5rem}
}

/* The bench: words on one side, the built thing on the other */
.btn{min-height:44px;padding:.3rem .8rem;border-radius:.5rem;border:1.5px solid var(--acc);
  background:var(--card);color:var(--acc);font-size:1rem;line-height:1.15;font-weight:600}
.btn.main{background:var(--acc);color:var(--on)}
.btn[aria-disabled=true]{background:transparent;color:var(--soft);border-color:var(--rule);cursor:default}
.bench{--room:calc(100svh - var(--nav) - 8.5rem);display:grid;grid-template-columns:minmax(0,1fr);gap:10px;align-items:start}
.side{display:grid;grid-template-columns:minmax(0,1fr);gap:10px;min-width:0}
.tools{display:flex;gap:8px}
.tools .btn{flex:1 1 auto}
.looks{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));border:1.5px solid var(--acc);border-radius:.5rem;overflow:hidden;min-height:44px}
.looks button{border:0;background:var(--card);color:var(--acc);font-size:.95rem;font-weight:600;line-height:1.1;padding:.2rem .3rem;min-height:41px}
.looks button+button{border-left:1.5px solid var(--acc)}
.looks button[aria-pressed=true]{background:var(--acc);color:var(--on)}
.looks button:focus-visible{outline-offset:-5px;outline-color:currentColor}
.words{max-height:max(6.5rem,calc(var(--room)*.42));overflow-y:auto;background:var(--card);
  border:1px solid var(--rule);border-radius:.5rem;padding:.4rem .5rem}
.words ul{list-style:none;margin:0;padding:0 0 0 1.1rem}
.words>ul{padding:0}
.ln{display:grid;grid-template-columns:1.35rem minmax(0,1fr);gap:.4rem;width:100%;text-align:left;
  border:0;background:none;border-radius:.35rem;padding:.35rem .3rem;font-size:1.05rem;line-height:1.35;
  transition:background-color .6s}
.words>ul>li>.ln{font-weight:700;font-size:1.15rem}
.ln::before{content:"\2022";text-align:center;color:var(--soft);line-height:1.35rem;height:1.35rem}
.ln.more::before{content:"+";background:var(--acc);color:var(--on);border-radius:50%;font-weight:700;font-size:1.05rem;line-height:1.3rem}
.ln.more:hover{background:var(--tint)}
.ln[aria-disabled=true]{cursor:default}
.ln:focus-visible{outline-offset:-3px}
.ln.lit{background:var(--tint);box-shadow:inset 0 0 0 2px var(--acc);transition:none}

.built{max-height:max(9rem,calc(var(--room)*.58));overflow-y:auto;container-type:inline-size;width:100%;
  background:var(--dp);color:var(--di);border:1px solid var(--rule);border-radius:.5rem}
@media (min-width:800px),(min-width:540px) and (max-height:520px){
  .bench{--room:calc(100svh - var(--nav) - 5.25rem);grid-template-columns:minmax(0,5fr) minmax(0,6fr);gap:1.5rem}
  .words{max-height:max(6rem,var(--room))}
  .built{max-height:max(6rem,var(--room))}
}
.pc{display:grid;grid-template-columns:6rem minmax(0,1fr);gap:.3rem .9rem;align-items:center;padding:.8rem 1rem}
.pc.top,.pc.way.wide{grid-template-columns:minmax(0,1fr)}
.pc p{margin:0;font-size:1rem;line-height:1.4}
.pc .h{font-weight:700;font-size:1.2rem;line-height:1.2}
.pc .pr{font-weight:600}
.pc .name{font-weight:700;font-size:clamp(1.7rem,9cqi,3rem);line-height:1.1}
.pc.lit{box-shadow:inset 0 0 0 4px var(--da),inset 0 0 0 7px var(--dp)}
.pc svg{display:block;width:100%;height:auto;max-height:10.5rem;stroke:var(--di);stroke-width:2.5;stroke-linejoin:round;stroke-linecap:round;fill:none}
svg .p{fill:var(--dp)} svg .b{fill:var(--db)} svg .w{fill:var(--dw)} svg .a{fill:var(--da)} svg .i{fill:var(--di)}
svg text{fill:var(--di);stroke:none;font-weight:700;text-anchor:middle;dominant-baseline:central}
svg .r{stroke:var(--da)}

.calm{--dp:#fffaf0;--di:#2a231b;--db:#ecd6ae;--dw:#c3d7e4;--da:#1d4f7c}
@media (prefers-color-scheme:dark){.calm{--dp:#2a241d;--di:#f5ecdd;--db:#7a603a;--dw:#3c5a72;--da:#9fcbf0}}
.poster{--dp:#ffd426;--di:#1a1040;--db:#ffb35c;--dw:#7fdcff;--da:#d3122c;
  font-family:Impact,Haettenschweiler,"Arial Narrow Bold","Arial Black",sans-serif;text-transform:uppercase;
  border:8px double #d3122c;border-radius:0}
.poster .pc{color:var(--di);background:var(--dp);border-bottom:6px solid #1a1040}
.poster .pc:last-child{border-bottom:0}
.poster .pc:nth-child(3n+2){--dp:#c40f28;--di:#fff;--da:#ffd426;--db:#e0762a;--dw:#1b6fd0}
.poster .pc:nth-child(3n){--dp:#0b3fa8;--di:#fff;--da:#ffd426;--db:#c9651c;--dw:#2f86e8}
.poster .name{font-weight:400;font-size:clamp(2.6rem,17cqi,7rem);line-height:.95;text-align:center}
.poster .top p{text-align:center}
.poster .pc .h{font-weight:400;font-size:clamp(1.55rem,9cqi,3.4rem);line-height:1}
.poster .pc p:not(.h,.name){font-size:clamp(1rem,4cqi,1.35rem);line-height:1.25;letter-spacing:.02em;font-weight:400}
.receipt{--dp:#fdfcf8;--di:#1f1f1f;--db:#e6e4dc;--dw:#d3d5d6;--da:#5a5a5a;
  font-family:"Courier New",ui-monospace,Menlo,monospace;max-width:20rem;margin:0 auto;border-radius:0;counter-reset:n}
.receipt .pc{grid-template-columns:4.2rem minmax(0,1fr);padding:.7rem .8rem;border-bottom:2px dashed var(--di)}
.receipt .pc p{font-size:.92rem;line-height:1.35}
.receipt .pc .name{font-size:1.4rem;text-align:center}
.receipt .top p{text-align:center}
.receipt .pc:not(.top){counter-increment:n}
.receipt .pc:not(.top) .h::before{content:counter(n,decimal-leading-zero) " "}
.receipt .pc .h{font-size:1rem}
.receipt .pc .pr{text-align:right}

.note{margin-top:1.5rem}
.plain{border:0;background:none;padding:.4rem 0;color:var(--acc);text-decoration:underline;text-underline-offset:.18em}
.real{margin-top:4.5rem}
.shots{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,17rem),1fr));gap:2rem 1.5rem;margin-top:1.75rem}
.shots figure{margin:0}
.shots img{display:block;width:100%;height:auto;aspect-ratio:4/3;object-fit:cover;background:var(--card);border:1px solid var(--rule);border-radius:.5rem}
.shots a{display:block;font-weight:700}
.shots a span{display:block;margin-top:.7rem}
.shots p{margin:.3rem 0 0}

.steps{list-style:none;counter-reset:s;margin:2rem 0 0;padding:0;max-width:44rem}
.steps>li{counter-increment:s;padding-left:2.75rem;position:relative;margin-bottom:2.75rem}
.steps>li::before{content:counter(s);position:absolute;left:0;top:-.1rem;font-size:1.7rem;line-height:1.2;font-weight:700;color:var(--acc)}
.steps h3{margin-bottom:.5rem}
label{display:block}
textarea{font:inherit;width:100%;color:var(--ink);background:var(--card);border:1.5px solid var(--soft);border-radius:.5rem;padding:.7rem .8rem;resize:vertical;margin-top:.4rem}
pre{white-space:pre-wrap;overflow-wrap:anywhere;margin:0 0 .9rem;padding:1rem;background:var(--card);border:1px solid var(--rule);border-radius:.5rem;line-height:1.5}

.exp{display:grid;grid-template-columns:minmax(0,1fr);gap:3rem;margin-top:2rem}
@media (min-width:900px){.exp{grid-template-columns:minmax(0,1fr) 21rem;gap:3.5rem;align-items:start}}
#page{scroll-margin-top:calc(var(--nav) + 1rem);outline:0;min-width:0}
.where{display:flex;flex-wrap:wrap;gap:.2rem 1.1rem;align-items:baseline;border-bottom:1px solid var(--rule);padding-bottom:.6rem;margin-bottom:1.6rem;font-size:1rem}
.where ol{list-style:none;display:flex;flex-wrap:wrap;margin:0;padding:0;flex:1 1 100%}
.where li+li::before{content:"\203A";margin:0 .5rem;color:var(--soft)}
.where [aria-current]{font-weight:700}
.where a,.where button{padding:.3rem 0;display:inline-block}
.doc{overflow-wrap:anywhere;max-width:42rem}
.doc h3{font-size:2rem;margin-bottom:.8rem}
.doc h4{font-size:1.4rem;margin:2.2rem 0 .7rem}
.doc h5,.doc h6{font-size:1.15rem;margin:1.7rem 0 .5rem}
.doc ul{padding-left:1.3rem;margin:0 0 1rem}
.doc li{margin:.4rem 0}
.doc li ul{margin:0}
.doc code,.shelf code{background:var(--tint);padding:.08em .3em;border-radius:.25em}
.tw{overflow-x:auto;margin-bottom:1.2rem}
table{border-collapse:collapse;font-size:1rem;overflow-wrap:normal}
th,td{text-align:left;vertical-align:top;padding:.5rem .9rem .5rem 0;border-bottom:1px solid var(--rule);min-width:6rem}
.map{scroll-margin-top:calc(var(--nav) + 1rem);outline:0}
.map h3,.shelf h3{margin-bottom:.9rem}
.map ul{list-style:none;display:flex;flex-wrap:wrap;gap:.35rem;margin:0;padding:0}
.map li{max-width:100%}
.map li.br{flex:1 0 100%}
.map li.br>ul{margin:.35rem 0 .35rem .5rem;padding-left:.7rem;border-left:2px solid var(--rule)}
.map a{display:inline-block;font-size:.95rem;line-height:1.3;padding:.2rem .5rem;border-radius:.35rem;background:var(--card);border:1px solid var(--rule);text-decoration:none;overflow-wrap:anywhere}
.map a:hover{text-decoration:underline}
.map a[aria-current]{background:var(--acc);color:var(--on);border-color:var(--acc);font-weight:700}
.shelf{margin-top:4.5rem;scroll-margin-top:calc(var(--nav) + 1rem);outline:0}
.shelf h4{font-size:1.15rem;margin:2.2rem 0 .9rem;padding-bottom:.4rem;border-bottom:1px solid var(--rule)}
.shelf ul{list-style:none;margin:0;padding:0;display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,16rem),1fr));gap:1.4rem 2rem}
.shelf li a.t{font-weight:700;font-size:1.15rem}
.shelf li p{margin:.2rem 0 0;font-size:1.02rem;line-height:1.5;overflow-wrap:anywhere}
footer{border-top:1px solid var(--rule);padding:3.5rem 0 5rem}
</style>
</head>
<body id="top">
<nav class="bar" aria-label="Parts of this page"><div class="wrap">
  <a href="#top">Canon</a><a href="#example">Example</a><a href="#try-it">Try it</a><a href="#explorer">Explorer</a>
</div></nav>

<main>
<header class="wrap hero">
  <h1>Canon is software, kept as words.</h1>
  <p class="read">Say what a thing is, and a builder can make it. Whatever you leave out, the builder decides.</p>
</header>

<section class="part" id="example" aria-labelledby="ex-h"><div class="wrap">
  <h2 id="ex-h">Here is a whole bakery</h2>
  <p class="read">It starts as one sentence. Press a line to open it, and watch what gets built.</p>

  <div class="bench" id="bench">
    <div class="side">
      <div class="tools">
        <button class="btn main" id="next" type="button">Open the next line</button>
        <button class="btn" id="again" type="button">Build it again</button>
      </div>
      <div class="words" id="words" role="region" aria-label="The words"></div>
    </div>
    <div class="side">
      <div class="looks" id="looks" role="group" aria-label="Look">
        <button type="button" data-look="calm" aria-pressed="true">Calm page</button>
        <button type="button" data-look="poster" aria-pressed="false">Fairground poster</button>
        <button type="button" data-look="receipt" aria-pressed="false">Till receipt</button>
      </div>
      <div class="built calm" id="built" role="region" aria-label="What the builder made" tabindex="0"></div>
    </div>
  </div>
  <p class="sr" id="said" aria-live="polite"></p>

  <div class="note read">
    <p id="note"></p>
    <p>This builder is a pretend one. It works from answers written in advance, so that you can poke it freely. The words are real, and they live in <a href="#/examples/bakery.md">the bakery's own page</a>.</p>
    <button class="plain" id="reset" type="button" hidden>Close it all and start over</button>
  </div>

  <div class="real">
    <h3>What a real builder made</h3>
    <p class="read" style="margin-top:.7rem">These three pages came from the same words. A real AI builder made them, and each is used exactly as it arrived.</p>
    <div class="shots">
      <figure>
        <a href="bakery/one-line.html"><img src="bakery/one-line.jpg" width="1200" height="900" alt="The bakery page built from one sentence, set in Bergen, Norway"><span>From the first sentence alone</span></a>
        <figcaption><p>The builder put the shop in Bergen, Norway, and opens it by the real forecast there. Nobody asked for that.</p></figcaption>
      </figure>
      <figure>
        <a href="bakery/opened.html"><img src="bakery/opened.jpg" width="1200" height="900" alt="The bakery page built from every line, with its sign, buns and puddles"><span>From every line</span></a>
        <figcaption><p>The sign, the buns, the puddles and the duck are all there, because now the words say so.</p></figcaption>
      </figure>
      <figure>
        <a href="bakery/poster.html"><img src="bakery/poster.jpg" width="1200" height="900" alt="The same bakery page as a loud fairground poster"><span>From every line, with Fairground poster</span></a>
        <figcaption><p>The same bakery, shouting.</p></figcaption>
      </figure>
    </div>
  </div>
</div></section>

<section class="part" aria-labelledby="why-h"><div class="wrap">
  <h2 id="why-h">Why would anybody bother?</h2>
  <div class="read">
    <p>Words are easier to read than code. They are easier to change, and easier to hand to a friend.</p>
    <p>The same words can also be made again. You can have the bakery in a different style, or written in a different programming language, and it is still the bakery. You look after the words, and the code can always be made again.</p>
    <p>Canon is an experiment. It may turn out to be a good idea or only a nice one. Either way, <a href="https://github.com/JKershaw/canon-research">the project is on GitHub</a>.</p>
  </div>
</div></section>

<section class="part" id="try-it" aria-labelledby="try-h"><div class="wrap">
  <h2 id="try-h">Try it with your own sentence</h2>
  <p class="read">You need one sentence and an AI assistant you already use.</p>
  <ol class="steps">
    <li>
      <h3>Write one sentence</h3>
      <label for="mine">Something you want to exist. Small and odd is fine.</label>
      <textarea id="mine" rows="2">A page that tells me which of my houseplants is sulking.</textarea>
    </li>
    <li>
      <h3>Give it to an AI</h3>
      <p>Copy this message and paste it in.</p>
      <pre id="msg"></pre>
      <button class="btn main" id="copy" type="button">Copy the message</button>
      <span id="copied" role="status"></span>
    </li>
    <li>
      <h3>Open the line that came out wrong</h3>
      <p>Something will not be what you meant. Leave the code alone and say more in the words. Add a line under your sentence, then ask for the page again.</p>
      <pre>A page that tells me which of my houseplants is sulking.

- The fern is always sulking. Firm.</pre>
      <p>Leave closed anything you don't mind about. The builder may surprise you.</p>
    </li>
  </ol>
</div></section>

<section class="part" id="explorer" aria-labelledby="exp-h"><div class="wrap">
  <h2 id="exp-h">Wander through Canon itself</h2>
  <p class="read">Canon is kept as words too. These are its own pages, word for word, and this website was made from them.</p>
  <div class="exp">
    <article id="page" tabindex="-1" aria-label="Page"></article>
    <nav class="map" id="map" tabindex="-1" aria-label="The whole tree" hidden><h3>The whole tree</h3><div id="tree"></div></nav>
  </div>
  <section class="shelf" id="shelf" tabindex="-1" aria-labelledby="shelf-h" hidden>
    <h3 id="shelf-h">The packs shelf</h3>
    <p class="read">A pack is a page that many projects share. Take one down and have a look.</p>
    <div id="packs"></div>
  </section>
</div></section>
</main>

<footer><div class="wrap"><p class="read">Canon is an experiment, kept at <a href="https://github.com/JKershaw/canon-research">github.com/JKershaw/canon-research</a>. If it is raining where you are, there may be buns.</p></div></footer>

<noscript><p class="wrap">The example and the explorer need JavaScript, which seems to be switched off.</p></noscript>

<script type="application/json" id="pages">{}</script>
<script>
(function(){
'use strict';
function $(id){return document.getElementById(id)}
function esc(s){return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;')}
var bar=document.querySelector('.bar');

/* ---------- The bakery ---------- */
// id, parent, words, the piece of the built page it changes
var LINES=[
 ['root','','A website for a bakery that only opens when it rains.','top'],
 ['a','root','It says whether the bakery is open.','sign'],
 ['a1','a','In the rain, the sign says exactly OPEN. Firm.','sign'],
 ['a1a','a1',"The baker's dog reads the sign. It is the only word he knows.",'dog'],
 ['a2','a','It treats the rain as good news.','news'],
 ['b','root','It shows what is in the oven.','oven'],
 ['b1','b','Puddle buns.','buns'],
 ['b1a','b1','Round, with a dip in the middle for the jam.','buns'],
 ['b2','b','Thunder loaf.','loaf'],
 ['b2a','b2','You can hear the crust from the street.','loaf'],
 ['b3','b','Drizzle cake, obviously.','cake'],
 ['c','root','It tells you how to get there.','way'],
 ['c1','c','By puddle, never by map.','way'],
 ['c1a','c1','The last puddle is shaped like a duck.','way']
];
var FLUID={
 name:['The Wet Whisk','Drip & Crumb','Pour & Sons','Nimbus Bakes','The Damp Crust'],
 tag:['Baking in bad weather since 1962.','Bring a coat. Leave with a loaf.','Closed for sunshine.','Run by two sisters and a barometer.'],
 shop:[0,1,2],
 word:['Come in','Yes, today','Baking now','Doors unlocked'],
 why:['It is raining, so somebody is baking.','When the rain stops, so do we.','Wipe your feet. Then come through.'],
 dog:['Biscuit','Gravy','Admiral','Kevin'],
 ear:[0,1,2],
 news:['Wonderful news: it is pouring.','What a beautiful grey morning.','Heavy showers all day. Hooray!','The forecast is terrible. We are thrilled.'],
 tray:['Something with seeds in it.','Four pies, contents unknown.','A tray of rolls, probably.'],
 heat:['Everything is nearly done.','Please stop opening the door.','It smells excellent in here.'],
 bun:['Square','Triangular','Tall'],
 jam:['raspberry','blackcurrant','apricot','plum'],
 loaf:['Dark, with a heavy middle.','Big enough to share, if you must.','Best eaten near a window.'],
 noise:['KRRRK','CRACKLE','KA-CRUNCH'],
 cake:['a slice of lemon','a paper umbrella','a single cherry'],
 road:['Left at the post office, then follow your nose.','Up the hill, past the red gate.','Behind the library. Knock twice.'],
 many:[3,4,5],
 p1:['£1.80','£2.20','£2.60'],p2:['£3.90','£4.50','£5.10'],p3:['£2.75','£3.10','£3.40']
};
var pick={},open={root:true},look='calm',litTimer;
Object.keys(FLUID).forEach(function(k){pick[k]=Math.floor(Math.random()*FLUID[k].length)});
function f(k){return FLUID[k][pick[k]]}
function rebuild(){Object.keys(FLUID).forEach(function(k){var n=FLUID[k].length;pick[k]=(pick[k]+1+Math.floor(Math.random()*(n-1)))%n})}

function svg(w,h,body){return '<svg viewBox="0 0 '+w+' '+h+'" aria-hidden="true">'+body+'</svg>'}
function cloud(x,y,s){return '<path class="w" transform="translate('+x+' '+y+') scale('+s+')" d="M40 40a16 16 0 0 1 4-31 24 24 0 0 1 44-2 17 17 0 0 1 12 33z"/>'}
function scene(){
 var s='',i,x,y;
 for(i=0;i<16;i++){x=14+i*19.5;y=50+(i*37)%52;s+='<path class="r" d="M'+x+' '+y+'l-4 11"/>'}
 s+=cloud(-8,11,1)+cloud(214,16,.85);
 var roof=[
  '<path class="a" d="M104 62l8-18h96l8 18a8 8 0 0 1-16 0a8 8 0 0 1-16 0a8 8 0 0 1-16 0a8 8 0 0 1-16 0a8 8 0 0 1-16 0a8 8 0 0 1-16 0a8 8 0 0 1-16 0z"/>',
  '<path class="p" d="M186 52V24h13v32"/><path class="a" d="M100 64l60-38 60 38z"/>',
  '<path d="M160 16V7"/><path class="a" d="M92 62a68 46 0 0 1 136 0q-11-9-22.6 0-11-9-22.7 0-11-9-22.7 0-11-9-22.7 0-11-9-22.7 0-11-9-22.6 0z"/>'
 ][f('shop')];
 s+='<path class="p" d="M110 122V60h100v62z"/><path class="b" d="M122 82h38v24h-38z"/><path d="M128 100q0-9 7-9t7 9M142 100q0-9 7-9t7 9"/><path class="w" d="M174 122V84h24v38z"/><path d="M192 104v2"/>'+roof;
 s+='<path d="M8 122h304"/><ellipse class="w" cx="58" cy="123" rx="27" ry="4.5"/><ellipse class="w" cx="262" cy="123" rx="20" ry="4"/>';
 return svg(320,130,s);
}
function sign(word){
 return svg(120,84,'<path d="M24 28L60 7l36 21"/><circle class="i" cx="60" cy="7" r="2.5"/><rect class="p" x="5" y="28" width="110" height="48" rx="5"/><text x="60" y="53" font-size="'+(word==='OPEN'?32:14)+'">'+esc(word)+'</text>');
}
function dog(){
 var ear=['<path class="a" d="M66 14q16 2 12 28-10 2-14-10z"/>','<path class="a" d="M57 14l9-12 11 18z"/>','<path class="a" d="M64 14q22 6 16 42-12 0-16-18z"/>'][f('ear')];
 return svg(120,84,'<path d="M102 70q14-2 12-18"/><path class="b" d="M56 79c-3-24 4-39 20-39s28 14 28 39z"/><path d="M68 79V60"/><path class="b" d="M28 36q-2-10 10-12 4-12 20-12 20 0 20 20 0 18-20 18H40q-11 0-12-14z"/><circle class="i" cx="30" cy="30" r="3"/><circle class="i" cx="52" cy="26" r="1.5"/><path d="M34 42q8 3 13-2"/>'+ear);
}
function news(){return svg(120,84,cloud(-8,16,1)+'<circle class="i" cx="50" cy="36" r="1.5"/><circle class="i" cx="70" cy="36" r="1.5"/><path d="M51 44q9 9 18 0"/><path class="r" d="M34 65l-4 12M52 65l-4 12M70 65l-4 12M88 65l-4 12"/>')}
function oven(){return svg(120,84,'<rect class="p" x="14" y="5" width="92" height="74" rx="5"/><circle class="i" cx="28" cy="15" r="2"/><circle class="i" cx="40" cy="15" r="2"/><path d="M60 15h34"/><rect class="a" x="24" y="27" width="72" height="42" rx="4"/><path class="b" d="M34 60q0-19 13-19t13 19zM61 60q0-19 13-19t13 19z"/><path d="M29 60h62"/>')}
function buns(){
 return svg(120,84,[[60,24],[31,59],[89,59]].map(function(c){
  var x=c[0],y=c[1];
  if(open.b1a)return '<circle class="b" cx="'+x+'" cy="'+y+'" r="20"/><ellipse class="a" cx="'+x+'" cy="'+(y-1)+'" rx="10" ry="7"/>';
  if(f('bun')==='Square')return '<rect class="b" x="'+(x-17)+'" y="'+(y-17)+'" width="34" height="34" rx="4"/>';
  if(f('bun')==='Triangular')return '<path class="b" d="M'+x+' '+(y-19)+'l21 36h-42z"/>';
  return '<rect class="b" x="'+(x-10)+'" y="'+(y-20)+'" width="20" height="40" rx="9"/>';
 }).join(''));
}
function loaf(){return svg(120,84,'<path class="b" d="M16 76V54q-6-22 20-22h48q26 0 20 22v22z"/><path d="M42 36l-8 16M64 36l-8 16M86 36l-8 16"/>'+(open.b2a?'<path class="a" d="M28 2L14 17h8l-5 12 17-17h-8l7-10zM104 2L90 17h8l-5 12 17-17h-8l7-10z"/><path d="M52 22l-4-12M61 21V7M70 22l4-12"/>':''))}
function cake(){
 var top=['<circle class="a" cx="60" cy="17" r="10"/><path d="M60 8v18M51 17h18"/>','<path d="M60 18v10"/><path class="a" d="M40 19a20 15 0 0 1 40 0z"/>','<path d="M60 12q2-8 10-9"/><circle class="a" cx="60" cy="19" r="7"/>'][pick.cake];
 return svg(120,84,'<path class="b" d="M18 78V42h84v36z"/>'+top+'<path class="p" d="M14 40q0-13 14-13h64q14 0 14 13v6q-5 10-10 0-6 16-12 0-6 10-12 0-6 18-12 0-6 8-12 0-6 14-12 0-6 8-12 0-5 6-10 0z"/>');
}
function post(){return svg(120,84,'<path d="M60 80V8M44 80h32"/><path class="a" d="M22 16h64l14 11-14 11H22z"/><path class="p" d="M96 46H44l-12 9 12 9h52z"/>')}
function puddles(){
 var n=f('many'),s='',i,x,y,step=220/(n-1);
 for(i=0;i<n-1;i++){x=28+i*step;y=i%2?34:58;s+='<ellipse class="w" cx="'+x+'" cy="'+y+'" rx="'+(15+i*3)+'" ry="'+(7+i)+'"/><path d="M'+(x-6)+' '+y+'h9"/>'}
 s+=open.c1a?'<path class="w" d="M232 52q4 22 36 22 34 0 36-30-10 6-20 2-8-4-10-4 6-4 6-14 0-16-17-16-15 0-17 12l-14 6 12 4q0 8 4 12-12-2-16 6z"/><circle class="i" cx="258" cy="24" r="1.5"/><path d="M262 58q10 6 22-2"/>'
  :'<ellipse class="w" cx="270" cy="46" rx="34" ry="15"/><path d="M254 45h20M268 52h16"/>';
 return svg(320,84,s);
}
function piece(id,art,text,cls){return '<div class="pc '+id+(cls||'')+'" data-p="'+id+'">'+art+'<div>'+text+'</div></div>'}
function h(t){return '<p class="h">'+esc(t)+'</p>'}
function p(t){return '<p>'+esc(t)+'</p>'}
function price(k){return '<p class="pr">'+f(k)+'</p>'}
function build(){
 var o=open,out='<div class="pc top" data-p="top"><div><p class="name">'+esc(f('name'))+'</p>'+p(f('tag'))+'</div>'+scene()+'</div>';
 if(o.a){var w=o.a1?'OPEN':f('word');out+=piece('sign',sign(w),'<p class="h"><span class="sr">The sign says: </span>'+esc(w)+'</p>'+p(f('why')))}
 if(o.a1a)out+=piece('dog',dog(),h('“Open,” reads '+f('dog')+'.')+p("He is the baker's dog. It is the only word he knows."));
 if(o.a2)out+=piece('news',news(),h(f('news')));
 if(o.b)out+=piece('oven',oven(),h('In the oven')+p(o.b1||o.b2||o.b3?f('heat'):f('tray')));
 if(o.b1)out+=piece('buns',buns(),h('Puddle buns')+p(o.b1a?'Round, with a dip in the middle for the jam. Today it is '+f('jam')+'.':f('bun')+', for some reason.')+price('p1'));
 if(o.b2)out+=piece('loaf',loaf(),h('Thunder loaf')+p(o.b2a?'You can hear the crust from the street. It goes '+f('noise')+'.':f('loaf'))+price('p2'));
 if(o.b3)out+=piece('cake',cake(),h('Drizzle cake')+p('Obviously. With '+f('cake')+' on top.')+price('p3'));
 if(o.c)out+=o.c1?piece('way',puddles(),h('Follow the puddles')+p('There are '+['three','four','five'][pick.many]+', and no map. '+(o.c1a?'The last one is shaped like a duck.':'Stop at the biggest.')),' wide')
  :piece('way',post(),h('How to get here')+p(f('road')));
 var top=built.scrollTop;built.innerHTML=out;built.scrollTop=top;
 note();
}
function note(){
 var o=open,m=['the name','the shopfront','the line under the name'];
 if(o.a&&!o.a1)m.push('what the sign says');
 if(o.a1a)m.push("the dog's name");
 if(o.a2)m.push('how to cheer about rain');
 if(o.b&&!o.b1&&!o.b2&&!o.b3)m.push('what is on the trays');
 if(o.b1)m.push(o.b1a?'the jam':'the shape of the buns');
 if(o.b2)m.push(o.b2a?'the noise of the crust':'what the loaf is like');
 if(o.b3)m.push('what goes on the cake');
 if(o.b1||o.b2||o.b3)m.push('the prices');
 if(o.c)m.push(o.c1?'how many puddles':'the directions');
 $('note').textContent='The words don\u2019t say everything, so at this depth the builder made up '+m.slice(0,-1).join(', ')+' and '+m[m.length-1]+'.'+
  (o.a1?' The sign is firm, so it says OPEN however many times you build.':' Build it again and those will change.');
}

var words=$('words'),built=$('built'),bench=$('bench'),els={};
function kids(id){return LINES.filter(function(l){return l[1]===id})}
function under(id){return kids(id).reduce(function(a,l){return a.concat([l],under(l[0]))},[])}
function firstShut(list){return list.filter(function(l){return !open[l[0]]})[0]}
function plant(id){
 var ul=document.createElement('ul');
 kids(id).forEach(function(l){
  var li=document.createElement('li'),has=kids(l[0]).length,b=document.createElement(has?'button':'div'),t=document.createElement('span');
  b.className='ln';t.textContent=l[2];b.appendChild(t);li.appendChild(b);
  if(has){b.type='button';b.addEventListener('click',function(){
    var n=firstShut(kids(l[0]))||firstShut(under(l[0]));if(n)openLine(n)});
   li.appendChild(plant(l[0]))}
  els[l[0]]={li:li,ln:b,has:has};ul.appendChild(li);
 });
 return ul;
}
words.appendChild(plant(''));
function drawWords(){
 LINES.forEach(function(l){
  var e=els[l[0]];e.li.hidden=!open[l[0]];
  if(e.has){var more=!!firstShut(under(l[0]));e.ln.classList.toggle('more',more);
   e.ln.setAttribute('aria-disabled',String(!more));
   e.ln.setAttribute('aria-expanded',String(kids(l[0]).some(function(k){return open[k[0]]})))}
 });
 var left=!!firstShut(LINES);
 $('next').textContent=left?'Open the next line':'Every line is open';
 $('next').setAttribute('aria-disabled',String(!left));
 $('reset').hidden=Object.keys(open).length<2;
}
function into(pane,el){
 var a=pane.getBoundingClientRect(),r=el.getBoundingClientRect();
 if(r.top<a.top+4||r.bottom>a.bottom-4)pane.scrollTop+=r.top-a.top-Math.max(4,(a.height-r.height)/2);
}
function align(){
 var r=bench.getBoundingClientRect(),n=bar.offsetHeight;
 if(r.top<n||r.bottom>window.innerHeight)window.scrollBy(0,r.top-n-6);
}
function unlight(){clearTimeout(litTimer);document.querySelectorAll('.lit').forEach(function(e){e.classList.remove('lit')})}
function openLine(l){
 open[l[0]]=true;unlight();drawWords();build();
 var ln=els[l[0]].ln,pc=built.querySelector('[data-p="'+l[3]+'"]');
 ln.classList.add('lit');pc.classList.add('lit');
 into(words,ln);into(built,pc);align();
 $('said').textContent='Opened: '+l[2]+' Now built: '+pc.lastElementChild.textContent;
 litTimer=setTimeout(unlight,2400);
}
$('next').addEventListener('click',function(){var n=firstShut(LINES);if(n)openLine(n)});
$('again').addEventListener('click',function(){unlight();rebuild();build();align();$('said').textContent='Built again. It is now called '+f('name')+'.'});
$('reset').addEventListener('click',function(){open={root:true};unlight();drawWords();build();words.scrollTop=built.scrollTop=0;align();$('next').focus({preventScroll:true})});
$('looks').addEventListener('click',function(e){
 var b=e.target.closest('button');if(!b)return;
 built.classList.remove(look);look=b.dataset.look;built.classList.add(look);
 this.querySelectorAll('button').forEach(function(x){x.setAttribute('aria-pressed',String(x===b))});
 built.scrollTop=0;align();
});
drawWords();build();

/* ---------- Try it ---------- */
var mine=$('mine'),msg=$('msg');
function write(){
 msg.textContent='Please build this:\n\n'+(mine.value.trim()||'[your sentence goes here]')+'\n\nThose words are the whole definition. Whatever they leave out is your choice, so choose, and enjoy it. Give me a working page in one HTML file, with everything it needs inside that file.';
 $('copied').textContent='';
}
mine.addEventListener('input',write);write();
$('copy').addEventListener('click',function(){
 function done(ok){$('copied').textContent=ok?' Copied. Off you go.':' That did not work here. The message is selected, so copy it by hand.'}
 function old(){
  var r=document.createRange(),s=getSelection(),ok=false;r.selectNodeContents(msg);s.removeAllRanges();s.addRange(r);
  try{ok=document.execCommand('copy')}catch(e){}
  done(ok);
 }
 if(navigator.clipboard&&navigator.clipboard.writeText)navigator.clipboard.writeText(msg.textContent).then(function(){done(true)},old);
 else old();
});

/* ---------- Explorer ---------- */
var PAGES={},TOP='canon.md',BASE='https://github.com/JKershaw/canon-research/blob/main/canon/tree/';
try{PAGES=JSON.parse($('pages').textContent)||{}}catch(e){}
var paths=Object.keys(PAGES);
function has(x){return Object.prototype.hasOwnProperty.call(PAGES,x)}
function folder(x){return x.slice(0,x.lastIndexOf('/')+1)}
function route(x){return '#/'+encodeURI(x).replace(/#/g,'%23')}
function resolve(link,from){
 var out=[];
 (folder(from)+link.split('#')[0]).split('/').forEach(function(s){if(s==='..')out.pop();else if(s&&s!=='.')out.push(s)});
 return out.join('/');
}
function isWeb(l){return /^([a-z][a-z0-9+.-]*:|\/\/)/i.test(l)}
function href(link,from){
 if(isWeb(link))return /^(https?:|mailto:|\/\/)/i.test(link)?link:'';
 if(link.charAt(0)==='#')return route(from);
 var to=resolve(link,from);
 return has(to)?route(to):BASE+folder(from)+link;
}
function inline(s,from){
 var re=/`([^`]+)`|\*\*((?:`[^`]*`|[^`])+?)\*\*|\[((?:`[^`]*`|[^\]`])+)\]\(([^)\s]+)\)/g,out='',i=0,m,u;
 while((m=re.exec(s))){
  out+=esc(s.slice(i,m.index));i=re.lastIndex;
  if(m[1]!==undefined)out+='<code>'+esc(m[1])+'</code>';
  else if(m[2]!==undefined)out+='<strong>'+inline(m[2],from)+'</strong>';
  else{u=href(m[4],from);out+=u?'<a href="'+esc(u)+'">'+inline(m[3],from)+'</a>':inline(m[3],from)}
 }
 return out+esc(s.slice(i));
}
function lines(t){return String(t).replace(/\r/g,'').split('\n')}
var BULLET=/^(\s*)[-*]\s+(.*)$/,HEAD=/^(#{1,6})\s+(.*)$/,ROW=/^\s*\|/;
function special(l){return !l.trim()||HEAD.test(l)||ROW.test(l)||BULLET.test(l)}
function cells(l){
 var out=[],c='',code=false,i,ch;l=l.trim().replace(/^\|/,'');
 for(i=0;i<l.length;i++){ch=l[i];
  if(ch==='\\'&&l[i+1]==='|'){c+='|';i++}
  else if(ch==='|'&&!code){out.push(c.trim());c=''}
  else{if(ch==='`')code=!code;c+=ch}}
 if(c.trim())out.push(c.trim());
 return out;
}
function list(it,from){
 var out='<ul>',k=0,j;
 while(k<it.length){j=k+1;while(j<it.length&&it[j].d>it[k].d)j++;
  out+='<li>'+inline(it[k].t,from)+(j>k+1?list(it.slice(k+1,j),from):'')+'</li>';k=j}
 return out+'</ul>';
}
function markdown(text,from){
 var ls=lines(text),out='',i=0,m,it,rows,para,n;
 while(i<ls.length){
  if(!ls[i].trim()){i++;continue}
  if((m=HEAD.exec(ls[i]))){n=Math.min(6,m[1].length+2);out+='<h'+n+'>'+inline(m[2].trim(),from)+'</h'+n+'>';i++;continue}
  if(ROW.test(ls[i])){
   rows=[];while(i<ls.length&&ROW.test(ls[i]))rows.push(cells(ls[i++]));
   var ruled=rows[1]&&rows[1].every(function(c){return /^:?-+:?$/.test(c)});
   out+='<div class="tw" tabindex="0" role="region" aria-label="Table"><table>';
   rows.forEach(function(r,x){if(ruled&&x===1)return;var t=ruled&&x===0?'th':'td';
    out+='<tr>'+r.map(function(c){return '<'+t+'>'+inline(c,from)+'</'+t+'>'}).join('')+'</tr>'});
   out+='</table></div>';continue;
  }
  if(BULLET.test(ls[i])){
   it=[];
   while(i<ls.length){
    if((m=BULLET.exec(ls[i])))it.push({d:Math.floor(m[1].length/2),t:m[2]});
    else if(!ls[i].trim()){if(!(i+1<ls.length&&BULLET.test(ls[i+1])))break}
    else if(/^\s/.test(ls[i])&&!ROW.test(ls[i]))it[it.length-1].t+=' '+ls[i].trim();
    else break;
    i++;
   }
   out+=list(it,from);continue;
  }
  para=[];while(i<ls.length&&!special(ls[i]))para.push(ls[i++].trim());
  out+='<p>'+inline(para.join(' '),from)+'</p>';
 }
 return out;
}
function bare(s){return s.replace(/\[([^\]]+)\]\([^)]*\)/g,'$1').replace(/\*\*|`/g,'').trim()}
function title(x){var m=/^#\s+(.*)$/m.exec(String(PAGES[x]).replace(/\r/g,''));return m?bare(m[1]):x}
function opening(x){
 var ls=lines(PAGES[x]),i=0,out=[];
 while(i<ls.length&&!/^#\s/.test(ls[i]))i++;
 if(i===ls.length)i=0;
 while(i<ls.length&&special(ls[i]))i++;
 while(i<ls.length&&!special(ls[i]))out.push(ls[i++].trim());
 return out.join(' ');
}
function linksIn(text,from){
 var re=/\[[^\]]*\]\(([^)\s]+)\)/g,t=String(text).replace(/`[^`\n]*`/g,'x'),m,out=[],to;
 while((m=re.exec(t))){if(isWeb(m[1])||m[1].charAt(0)==='#')continue;to=resolve(m[1],from);if(has(to)&&out.indexOf(to)<0)out.push(to)}
 return out;
}
var parent={},children={},seen={};
if(has(TOP)){
 var queue=[TOP];seen[TOP]=true;
 while(queue.length){var at=queue.shift();children[at]=[];
  linksIn(PAGES[at],at).forEach(function(to){if(seen[to])return;seen[to]=true;parent[to]=at;children[at].push(to);queue.push(to)})}
}
function branch(x){
 var c=children[x]||[];
 return '<li'+(c.length?' class="br"':'')+'><a href="'+esc(route(x))+'">'+esc(title(x))+'</a>'+(c.length?'<ul>'+c.map(branch).join('')+'</ul>':'')+'</li>';
}
if(paths.length){
 var loose=paths.filter(function(x){return !seen[x]});
 $('tree').innerHTML=(has(TOP)?'<ul>'+branch(TOP)+'</ul>':'')+(loose.length?'<p style="margin:1.2rem 0 .5rem">Not linked from the tree yet:</p><ul>'+loose.map(branch).join('')+'</ul>':'');
 $('map').hidden=false;
}
if(has('packs.md')){
 var groups=[],cur=null;
 lines(PAGES['packs.md']).forEach(function(l){
  var m=HEAD.exec(l);
  if(m){cur=m[1].length>1?{h:m[2],l:[]}:null;if(cur)groups.push(cur)}
  else if(cur)linksIn(l,'packs.md').forEach(function(x){if(cur.l.indexOf(x)<0)cur.l.push(x)});
 });
 groups=groups.filter(function(g){return g.l.length});
 $('packs').innerHTML=groups.map(function(g){
  return '<h4>'+inline(g.h,'packs.md')+'</h4><ul>'+g.l.map(function(x){
   return '<li><a class="t" href="'+esc(route(x))+'">'+esc(title(x))+'</a><p>'+inline(opening(x),x)+'</p></li>'}).join('')+'</ul>'}).join('');
 $('shelf').hidden=!groups.length;
}
var page=$('page'),siteTitle=document.title;
function show(x){
 var html;
 if(!paths.length){
  html='<div class="doc"><h3>The pages are not here yet</h3><p>They are added when this site is published, because they change more often than it does. Until then, you can read them <a href="'+BASE+'canon.md">in the project on GitHub</a>.</p></div>';
 }else if(!has(x)){
  html='<div class="doc"><h3>Nothing lives here</h3><p>There is no page at <code>'+esc(x)+'</code>. It may have moved, or never existed.</p><p><a href="'+route(TOP)+'">Go to the top page</a></p></div>';
 }else{
  var trail=[x],up=parent[x]||(x!==TOP&&has(TOP)?TOP:'');
  while(parent[trail[0]])trail.unshift(parent[trail[0]]);
  html='<nav class="where" aria-label="Where you are"><ol>'+trail.map(function(t){
    return '<li>'+(t===x?'<span aria-current="page">'+esc(title(t))+'</span>':'<a href="'+esc(route(t))+'">'+esc(title(t))+'</a>')+'</li>'}).join('')+'</ol>'+
   (up?'<a href="'+esc(route(up))+'">Up to '+esc(title(up))+'</a>':'')+
   '<button class="plain" type="button" data-go="map">Whole tree</button>'+
   ($('shelf').hidden?'':'<button class="plain" type="button" data-go="shelf">Packs shelf</button>')+
   '</nav><div class="doc">'+markdown(PAGES[x],x)+'</div>';
 }
 page.innerHTML=html;
 var here=route(x);
 $('tree').querySelectorAll('a').forEach(function(a){if(a.getAttribute('href')===here)a.setAttribute('aria-current','page');else a.removeAttribute('aria-current')});
}
function go(){
 var hash=location.hash,x;
 if(hash.slice(0,2)!=='#/'){show(TOP);document.title=siteTitle;return}
 x=hash.slice(2);try{x=decodeURIComponent(x)}catch(e){}
 x=x||TOP;show(x);
 document.title=(has(x)?title(x):'Not found')+' · Canon';
 page.focus({preventScroll:true});page.scrollIntoView();
}
page.addEventListener('click',function(e){
 var b=e.target.closest('[data-go]');if(!b)return;
 var t=$(b.dataset.go);t.focus({preventScroll:true});t.scrollIntoView();
});
document.addEventListener('click',function(e){
 var a=e.target.closest&&e.target.closest('a[href^="#/"]');
 if(a&&a.getAttribute('href')===location.hash&&!e.ctrlKey&&!e.metaKey&&!e.shiftKey){e.preventDefault();go()}
});
window.addEventListener('hashchange',go);
go();
})();
</script>
</body>
</html>
```

- **Pictures and pages:** the `bakery/` folder, with its three pages and three pictures, needs to sit beside this file.
- **Explorer before publishing:** until `{}` is replaced, the explorer says the pages haven't arrived yet and links to GitHub.
- **Scrolling in the example:** the words and the built bakery each scroll inside their own panel when space is short. Each press moves both panels to the line that opened and the thing it changed. It also moves the page if the example is partly off screen.