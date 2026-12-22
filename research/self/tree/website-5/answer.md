I haven't run this in a browser, so check the example on a real phone before you publish.

```html
<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Canon</title>
<meta name="description" content="Canon is a way to make software. You describe what you want in plain English, and an AI writes the code.">
<style>
:root{
  color-scheme:light dark;
  --bg:#faf4e8;--ink:#2a231b;--muted:#5f5446;--accent:#a03a1a;--card:#fffdf8;--line:#dccfb8;--tint:#f6e0cf;
  --nav:3rem;
  --serif:Charter,"Bitstream Charter","Iowan Old Style",Georgia,serif;
  --sans:system-ui,-apple-system,"Segoe UI",Roboto,"Helvetica Neue",Arial,sans-serif;
  --mono:ui-monospace,SFMono-Regular,Menlo,Consolas,"Liberation Mono",monospace;
}
@media (prefers-color-scheme:dark){
  :root{--bg:#1d1915;--ink:#f1e9dc;--muted:#c2b5a3;--accent:#f2a27c;--card:#28221c;--line:#4d4338;--tint:#4a2f22}
}
*{box-sizing:border-box}
html{-webkit-text-size-adjust:100%;text-size-adjust:100%}
body{margin:0;background:var(--bg);color:var(--ink);font:1.125rem/1.6 var(--serif);overflow-wrap:break-word}
a{color:var(--accent);text-underline-offset:.15em}
:focus-visible{outline:3px solid var(--accent);outline-offset:2px}
h1,h2,h3,h4,h5,h6{line-height:1.2;text-wrap:balance;margin:0 0 1rem}
h1{font-size:clamp(3rem,11vw,5rem);letter-spacing:-.02em;margin-bottom:1.25rem}
h2{font-size:clamp(1.8rem,5vw,2.4rem)}
h3{font-size:1.5rem}
p{margin:0 0 1rem}
button,textarea{font:inherit;color:inherit}
.vh{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
.wrap{max-width:70rem;margin:0 auto;padding:0 1rem}
.text{max-width:38rem}

/* Jumping between the parts */
.nav{position:sticky;top:0;z-index:5;background:var(--bg);border-bottom:1px solid var(--line);font-family:var(--sans)}
.nav ul{list-style:none;margin:0 auto;padding:0 .5rem;max-width:70rem;display:flex;height:var(--nav)}
.nav a{display:flex;align-items:center;height:100%;padding:0 .5rem;font-size:.95rem;color:var(--ink);text-decoration:none;border-bottom:3px solid transparent}
.nav a:hover{color:var(--accent)}
.nav a[aria-current]{color:var(--accent);border-color:var(--accent)}
@media (min-width:640px){.nav a{padding:0 1rem}}

section{padding:clamp(4rem,10vw,7rem) 0;scroll-margin-top:calc(var(--nav) - 1px)}
section+section{border-top:1px solid var(--line)}
#introduction{padding:clamp(2rem,8vh,6rem) 0 clamp(4rem,10vw,7rem)}
#introduction .text p{font-size:clamp(1.15rem,3.4vw,1.4rem);line-height:1.5}
.sub{margin-top:clamp(3.5rem,8vw,5.5rem)}

.btn{font:600 .95rem/1.2 var(--sans);min-height:2.6rem;padding:.4rem .85rem;border-radius:.5rem;border:1.5px solid var(--accent);background:transparent;color:var(--accent);cursor:pointer}
.btn.main{background:var(--accent);color:var(--bg)}
.btn:hover{background:var(--tint);color:var(--ink)}
.btn[aria-disabled=true]{background:transparent;color:var(--muted);border-color:var(--line);cursor:default}

/* The example */
.stage{display:grid;grid-template-columns:minmax(0,1fr);gap:.5rem;align-items:start;margin-top:1.5rem}
.bar{display:flex;align-items:center;justify-content:space-between;gap:.5rem;margin-bottom:.35rem}
.bar h3{font:600 1rem/1.2 var(--sans);margin:0}
.pane{overflow:auto;max-height:45vh;overscroll-behavior:auto}
@media (min-width:640px){
  .stage{grid-template-columns:minmax(0,5fr) minmax(0,6fr);gap:1.5rem}
  .pane{max-height:75vh}
}
#desc{background:var(--card);border:1px solid var(--line);border-radius:.6rem;padding:.4rem .5rem;font-size:1.02rem;line-height:1.35}
#desc ul{list-style:none;margin:0;padding:0 0 0 .9rem}
#desc>.row+ul{padding-left:.2rem}
.ln{display:block;width:100%;text-align:left;border:0;background:none;padding:.3rem .4rem;border-radius:.35rem}
li>.row>.ln{padding-left:1.2rem;text-indent:-.8rem}
li>.row>.ln::before{content:"-";display:inline-block;width:.8rem;text-indent:0;color:var(--muted)}
button.ln{cursor:pointer}
button.ln:hover{background:var(--tint)}
button.ln:focus-visible{outline-offset:-3px}
.plus{display:inline-block;text-indent:0;text-align:center;font:700 1rem/1.3rem var(--sans);width:1.4rem;border-radius:.3rem;background:var(--accent);color:var(--bg);margin-left:.25rem}
.row{border-radius:.35rem}
.styles{display:flex;gap:.3rem;margin-bottom:.4rem}
.styles button{flex:1 1 auto;font:.85rem/1.1 var(--sans);min-height:2.3rem;padding:.2rem .35rem;border:1px solid var(--line);border-radius:.45rem;background:var(--card);cursor:pointer}
.styles button[aria-pressed=true]{border-color:var(--accent);box-shadow:inset 0 0 0 1px var(--accent);color:var(--accent);font-weight:600}
.under{margin-top:1rem;font:.95rem/1.5 var(--sans);color:var(--muted);max-width:46rem}
.under p{margin-bottom:.6rem}
@keyframes pick{0%,60%{outline-color:var(--mark,var(--accent))}100%{outline-color:transparent}}
.mark{outline:3px solid transparent;outline-offset:2px;animation:pick 3s ease-out}
.row.mark{outline-offset:-3px}
@media (prefers-reduced-motion:reduce){.mark{animation-timing-function:step-end}}

/* The bakery's website, in three styles */
.site{container-type:inline-size;padding:.9rem;--mark:var(--accent)}
.site p{margin:0}
.site svg{display:block;width:100%;fill:none;stroke:currentColor;stroke-width:2.5;stroke-linejoin:round;stroke-linecap:round}
.site>*+*{margin-top:.8rem}
.fb{fill:var(--b)}.fw{fill:var(--w)}.fj{fill:var(--j,#b3203d)}.fa{fill:var(--a)}.fl{fill:var(--wall)}.fi{fill:var(--ice)}.fd{fill:var(--dog,#c98b4e)}.fk{fill:currentColor}
.ns{stroke:none}.rain{stroke:var(--w)}
.hero{max-width:30rem}
.s-name{line-height:1.05}
.s-status{display:flex;align-items:center;gap:1rem;flex-wrap:wrap}
.sign{position:relative;display:inline-block;margin-top:.9rem;padding:.25rem .8rem;border:3px solid currentColor;font-weight:800;letter-spacing:.08em;font-size:1.7rem;line-height:1.15}
.sign::before{content:"";position:absolute;left:50%;top:-.95rem;width:1.1rem;height:1.1rem;border:solid currentColor;border-width:2px 0 0 2px;transform:translateX(-50%) rotate(45deg);z-index:-1}
.signbox{isolation:isolate}
.dog{display:flex;align-items:center;gap:.5rem;flex:1 1 11rem;font-size:.92rem;line-height:1.3}
.dog svg{width:5rem;flex:none}
.s-news svg{height:1.5rem;max-width:20rem}
.oven{border:3px solid currentColor;border-radius:.6rem;padding:.5rem .7rem}
.oven-top{display:flex;justify-content:space-between;align-items:center;border-bottom:2px solid currentColor;padding-bottom:.3rem;font-weight:700}
.oven-top svg{width:4rem}
.item{display:flex;align-items:center;gap:.7rem;padding:.3rem 0;line-height:1.3}
.item svg{width:5rem;flex:none}
.item small{display:block;font-size:.88rem}
.item b.bang{letter-spacing:.05em}
.way svg{max-width:28rem}

.calm{background:var(--card);color:var(--ink);border:1px solid var(--line);border-radius:.8rem;font:1rem/1.45 var(--serif);--b:#dca45c;--w:#5b93b8;--a:#c4552f;--wall:#efd9b4;--ice:#fff6dc}
.calm .hero,.calm .item svg,.calm .dog svg{stroke-width:2}
.calm .s-name{font-size:1.8rem;font-weight:700}
.calm .oven{border-width:1.5px}
.calm .oven-top{border-width:1px}
.calm .sign{color:var(--accent)}

.poster{background:#ffd42e;color:#1b1464;border:8px solid #c4161c;font:700 1.05rem/1.3 "Arial Black","Franklin Gothic Heavy",Impact,Haettenschweiler,sans-serif;--b:#ff8a1f;--w:#1277d4;--a:#c4161c;--wall:#fff4d6;--ice:#fff;--mark:#1b1464}
.poster .s-name{font-family:Impact,Haettenschweiler,"Arial Narrow Bold","Arial Black",sans-serif;font-size:clamp(2.8rem,19cqw,6.5rem);line-height:.95;text-transform:uppercase;color:#b01016;text-align:center;font-weight:400}
.poster .s-town,.poster .s-news,.poster .s-open{text-align:center}
.poster .s-open{font-size:1.6rem;text-transform:uppercase;border:6px solid;padding:.3rem}
.poster .hero,.poster .s-news svg,.poster .way svg{margin-inline:auto}
.poster .s-news{background:#1b1464;color:#fff;padding:.5rem;font-size:1.2rem}
.poster .sign{font-size:clamp(2.6rem,15cqw,4.6rem);line-height:1;border-width:7px;background:#fff4d6;color:#b01016}
.poster .s-status{justify-content:center}
.poster .oven{border-width:7px;border-radius:0;background:#fff4d6}
.poster .oven-top{border-width:5px;font-size:1.4rem;text-transform:uppercase}
.poster .item{font-size:1.2rem}
.poster svg{stroke-width:3.5}

.receipt{width:min(100%,21rem);margin-inline:auto;background:#fff;color:#1c1c1c;border:solid #aaa;border-width:1px 1px 0;font:.92rem/1.4 var(--mono);padding-bottom:0;--b:#ccc;--w:#888;--a:#777;--wall:#eee;--ice:#fff;--mark:#111}
.receipt svg{filter:grayscale(1)}
.receipt .s-name{font-size:1.15rem;text-align:center;text-transform:uppercase;font-weight:700}
.receipt .s-town{text-align:center}
.receipt>*+*{border-top:2px dashed #777;padding-top:.7rem;margin-top:.7rem}
.receipt .hero{max-width:13rem;margin-inline:auto}
.receipt .s-status{flex-direction:column;align-items:stretch;gap:.6rem}
.receipt .signbox{text-align:center}
.receipt .sign{font-size:1.5rem;border-width:2px}
.receipt .dog{flex:none;border-top:2px dashed #777;padding-top:.6rem}
.receipt .oven{border-width:2px 0 0;border-radius:0;padding-inline:0}
.receipt .oven-top{border-bottom:2px dashed #777}
.receipt .item+.item{border-top:2px dashed #777}
.receipt .tear{border:0;height:10px;padding:0;margin:.9rem -.9rem 0;background:linear-gradient(-45deg,var(--bg) 6px,transparent 0) 0 100%/12px 10px,linear-gradient(45deg,var(--bg) 6px,transparent 0) 0 100%/12px 10px}

.real{display:grid;gap:2rem;grid-template-columns:repeat(auto-fit,minmax(min(100%,17rem),1fr));margin-top:1.5rem}
.real figure{margin:0}
.real a{display:block}
.real img{display:block;width:100%;height:auto;aspect-ratio:4/3;object-fit:cover;background:var(--card);border:1px solid var(--line);border-radius:.6rem}
.real figcaption{margin-top:.8rem;font-size:1.02rem;line-height:1.5}

/* Try it */
.steps{padding-left:1.6rem;max-width:42rem}
.steps li{margin-bottom:1.75rem}
.steps li::marker{font-weight:700;color:var(--accent)}
.steps label{display:block;font:600 .95rem var(--sans);margin:.8rem 0 .35rem}
textarea{display:block;width:100%;min-height:6rem;padding:.75rem;border:1.5px solid var(--muted);border-radius:.6rem;background:var(--card);line-height:1.5;resize:vertical}
#msg{white-space:pre-wrap;overflow-wrap:anywhere;font:1rem/1.55 var(--mono);background:var(--card);border:1px solid var(--line);border-radius:.6rem;padding:1rem;margin:.8rem 0}
#said{font:.95rem var(--sans);margin-left:.75rem}

/* The explorer */
.tree{margin:2rem 0 3rem;padding:1rem;background:var(--card);border:1px solid var(--line);border-radius:.8rem;font:.95rem/1.3 var(--sans);scroll-margin-top:calc(var(--nav) + 1rem)}
.tree ul{list-style:none;margin:0;padding:0;display:flex;flex-wrap:wrap;gap:.15rem .3rem}
.tree li{max-width:100%}
.tree .branch{flex:1 0 100%}
.tree .branch>ul{margin:.1rem 0 .4rem .6rem;padding-left:.6rem;border-left:2px solid var(--line)}
.tree a{display:inline-block;padding:.35rem .5rem;border-radius:.4rem;color:var(--ink);text-decoration:none}
.tree .branch>a{font-weight:600}
.tree a:hover{background:var(--tint)}
.tree a.on{color:var(--accent);text-decoration:underline}
.tree a[aria-current]{background:var(--accent);color:var(--bg);text-decoration:none}
.tree p{margin:.6rem 0 .2rem;color:var(--muted)}
#page{scroll-margin-top:var(--nav)}
.crumbs{position:sticky;top:var(--nav);z-index:2;background:var(--bg);border-bottom:1px solid var(--line);font:.95rem/1.3 var(--sans);display:flex;justify-content:space-between;align-items:center;gap:1rem;padding:.6rem 0}
.crumbs ol{list-style:none;display:flex;flex-wrap:wrap;margin:0;padding:0}
.crumbs li+li::before{content:"/";margin:0 .45rem;color:var(--muted)}
.crumbs>a{flex:none}
article{max-width:42rem;padding:2rem 0 1rem}
article:focus{outline:none}
article h3{font-size:2rem}
article h4{font-size:1.35rem;margin-top:2.2rem}
article h5,article h6{font-size:1.1rem;margin-top:1.6rem}
article ul,article ol{padding-left:1.3rem;margin:0 0 1rem}
article li{margin:.35rem 0}
article li ul,article li ol{margin:0}
article blockquote{margin:0 0 1rem;padding:.1rem 0 .1rem 1rem;border-left:3px solid var(--line)}
code{font:.88em var(--mono);background:var(--tint);padding:.1em .3em;border-radius:.25em;overflow-wrap:anywhere}
.tbl{overflow-x:auto;margin-bottom:1rem}
table{border-collapse:collapse;font-size:1rem}
th,td{text-align:left;vertical-align:top;padding:.5rem .8rem .5rem 0;border-bottom:1px solid var(--line);overflow-wrap:normal}
.shelf h4{font-size:1.15rem;margin:2.2rem 0 .8rem}
.cards{display:grid;gap:1rem;grid-template-columns:repeat(auto-fill,minmax(min(100%,17rem),1fr));list-style:none;margin:0;padding:0}
.cards li{position:relative;background:var(--card);border:1px solid var(--line);border-radius:.7rem;padding:1rem;font-size:1rem;line-height:1.5}
.cards li:hover{border-color:var(--accent)}
.cards a{display:inline-block;font-weight:700;font-size:1.1rem;margin-bottom:.3rem}
.cards a::after{content:"";position:absolute;inset:0;border-radius:.7rem}
.cards p{margin:0}
[hidden]{display:none!important}
</style>
</head>
<body>
<nav class="nav" aria-label="Parts of this page">
  <ul>
    <li><a href="#introduction">Introduction</a></li>
    <li><a href="#example">Example</a></li>
    <li><a href="#try-it">Try it</a></li>
    <li><a href="#explorer">Explorer</a></li>
  </ul>
</nav>

<main>
<section id="introduction"><div class="wrap"><div class="text">
  <h1>Canon</h1>
  <p>Canon is a way to make software. You describe what you want in plain English, and an AI writes the code.</p>
  <p>You save the description. When you want to change the software, you edit the description and the AI writes all the code again.</p>
  <p>There is nothing to install. You need some text files and an AI that can write code.</p>
</div></div></section>

<section id="example"><div class="wrap">
  <div class="text">
    <h2>An example</h2>
    <p>This made-up bakery's website starts as one sentence. Add lines to the description and watch the website change.</p>
  </div>

  <div class="stage" id="stage">
    <div>
      <div class="bar"><h3>The description</h3><button class="btn main" id="next" type="button">Add the next line</button></div>
      <div class="pane" id="desc" role="region" aria-label="The description" tabindex="0"></div>
    </div>
    <div>
      <div class="bar"><h3>The website</h3><button class="btn" id="again" type="button">Build it again</button></div>
      <div class="styles" id="styles" role="group" aria-label="Style">
        <button type="button" data-s="calm" aria-pressed="true">Calm page</button>
        <button type="button" data-s="poster" aria-pressed="false">Fairground poster</button>
        <button type="button" data-s="receipt" aria-pressed="false">Till receipt</button>
      </div>
      <div class="pane site calm" id="site" role="region" aria-label="The website" tabindex="0"></div>
    </div>
  </div>
  <div class="under">
    <p id="note"></p>
    <p id="hint">To choose a line yourself, press any line marked +.</p>
    <button class="btn" id="reset" type="button">Start again</button>
    <span class="vh" id="live" role="status"></span>
  </div>

  <div class="text sub">
    <p>To make this quick, the demonstration uses pieces prepared in advance. The three websites below were really written by an AI.</p>
    <h3 style="margin-top:2.5rem">What a real AI made</h3>
  </div>
  <div class="real">
    <figure>
      <a href="bakery/one-line.html"><img src="bakery/one-line.jpg" width="1200" height="900" loading="lazy" alt="Open the website made from the first sentence only"></a>
      <figcaption><strong>From the first sentence only.</strong> The description doesn't say where the bakery is. The AI put it in Bergen, Norway, and checks the real weather there to decide whether it is open.</figcaption>
    </figure>
    <figure>
      <a href="bakery/opened.html"><img src="bakery/opened.jpg" width="1200" height="900" loading="lazy" alt="Open the website made from the whole description"></a>
      <figcaption><strong>From the whole description.</strong> The description now mentions an OPEN sign, three things in the oven and directions by puddle, so the website has all of them.</figcaption>
    </figure>
    <figure>
      <a href="bakery/poster.html"><img src="bakery/poster.jpg" width="1200" height="900" loading="lazy" alt="Open the website made from the whole description in another style"></a>
      <figcaption><strong>From the whole description, in another style.</strong> The same description, plus a few words about what an old fairground poster looks like.</figcaption>
    </figure>
  </div>

  <div class="text sub">
    <h2>Why work this way?</h2>
    <p>A description is much shorter than the code. We described a small web server in about 520 words. An AI turned that into 478 lines of JavaScript, 480 lines of Python and 1,374 lines of Rust. All three passed the same tests.</p>
    <p>You also don't need to know how to program to read a description, spot a mistake in it or suggest a change.</p>
    <p>At its smallest, this is the same as saving a prompt. The difference comes when the description grows. You can split it into pages, reuse a page in another project, or swap the page about Python for one about Rust.</p>
  </div>
  <div class="text sub">
    <h2>What goes wrong?</h2>
    <p>The AI has to guess anything you leave out, and it guesses differently each time. Some of its guesses are bad. A detail you liked can also change the next time the code is written, unless you add it to the description. To find those details, we have the same description built several times and compare the results.</p>
    <p>This is an experiment. We have used it on small projects like the ones on this page, and we don't know yet how well it works on large ones. The code and all the results are on <a href="https://github.com/JKershaw/canon-research">GitHub</a>.</p>
  </div>
</div></section>

<section id="try-it"><div class="wrap">
  <h2>Try it yourself</h2>
  <p class="text">You need an AI assistant that can write code, such as Claude or ChatGPT.</p>
  <ol class="steps">
    <li><strong>Describe something small.</strong> One sentence is enough.
      <label for="idea">Your description</label>
      <textarea id="idea" autocomplete="off" rows="3">A web page that tells me which of my houseplants needs watering today.</textarea>
    </li>
    <li><strong>Copy this message and send it to the AI.</strong>
      <div id="msg" role="region" aria-label="The message" tabindex="0">Please build this:

A web page that tells me which of my houseplants needs watering today.

If I haven't mentioned something, decide for yourself. Give me one HTML file that I can open in a browser.</div>
      <button class="btn main" id="copy" type="button">Copy the message</button><span id="said" role="status"></span>
    </li>
    <li><strong>Look at what it made.</strong> If something isn't what you wanted, add a line to your description that says what you did want. Then send the whole message again in a new chat.</li>
  </ol>
</div></section>

<section id="explorer"><div class="wrap">
  <div class="text">
    <h2>Canon's own description</h2>
    <p>We wrote a description of Canon too, and an AI built this website from it. A bigger description like this one is a set of pages that link to each other. You can read all of them here.</p>
  </div>
  <nav class="tree" id="tree" aria-label="All the pages" hidden></nav>
  <div id="page">
    <nav class="crumbs" id="crumbs" aria-label="Where this page is" hidden></nav>
    <article id="article" tabindex="-1"></article>
  </div>
  <div class="shelf sub" id="shelf" hidden>
    <div class="text">
      <h3>Packs</h3>
      <p>A pack is a page that many projects can reuse. Some describe a programming language, some describe a style, and some describe a feature such as signing in.</p>
    </div>
    <div id="packs"></div>
  </div>
</div></section>
</main>

<script type="application/json" id="pages">{}</script>
<script>
(function(){
'use strict';
var $=function(id){return document.getElementById(id)};
var esc=function(s){return String(s).replace(/[&<>"']/g,function(c){return '&#'+c.charCodeAt(0)+';'})};
var navEl=document.querySelector('.nav');

/* ---------- The example ---------- */
var LINES=[
 [0,'A website for a bakery that only opens when it rains.'],
 [1,'It says whether the bakery is open.'],
 [2,'In the rain, the sign says exactly OPEN. Firm.'],
 [3,"The baker's dog reads the sign. It is the only word he knows."],
 [2,'It treats the rain as good news.',1],
 [1,'It shows what is in the oven.'],
 [2,'Puddle buns.'],
 [3,'Round, with a dip in the middle for the jam.'],
 [2,'Thunder loaf.'],
 [3,'You can hear the crust from the street.'],
 [2,'Drizzle cake, obviously.'],
 [1,'It tells you how to get there.'],
 [2,'By puddle, never by map.'],
 [3,'The last puddle is shaped like a duck.']
];
var parentOf=LINES.map(function(l,i){
  for(var j=i-1;j>=0;j--) if(LINES[j][0]<l[0]) return j;
  return -1;
});
/* Line 4 sits two deep in the description, under line 1. */
var shown=new Set([0]),build=0,style='calm';
var stage=$('stage'),desc=$('desc'),site=$('site');

function nextUnder(i){
  for(var k=1;k<LINES.length;k++) if(parentOf[k]===i&&!shown.has(k)) return k;
  return -1;
}
function nextLine(){
  for(var k=1;k<LINES.length;k++) if(!shown.has(k)) return k;
  return -1;
}
function rowHTML(i){
  var t=esc(LINES[i][1]);
  return '<div class="row" data-n="'+i+'">'+(nextUnder(i)>0
    ?'<button type="button" class="ln" data-i="'+i+'">'+t+' <span class="plus" aria-hidden="true">+</span><span class="vh"> Add a line under this one</span></button>'
    :'<span class="ln">'+t+'</span>')+'</div>';
}
function listHTML(i){
  var h='';
  for(var k=1;k<LINES.length;k++) if(parentOf[k]===i&&shown.has(k)) h+='<li>'+rowHTML(k)+listHTML(k)+'</li>';
  return h?'<ul>'+h+'</ul>':'';
}

/* Whatever the description leaves out is picked from these, and moves on with every build. */
function pick(list,k){return list[(build+(k||0))%list.length]}
function svg(w,h,body,cls){return '<svg viewBox="0 0 '+w+' '+h+'" aria-hidden="true"'+(cls?' class="'+cls+'"':'')+'>'+body+'</svg>'}

function hero(){
  var r='',i;
  for(i=0;i<34;i++){
    var x=(i*47)%392+6,y=(i*29)%88+2;
    if(x>132&&x<272&&y>8) continue;
    r+='<path class="rain" d="M'+x+' '+y+'l-4 12"/>';
  }
  var roof=pick([
    '<path class="fa" d="M136 50L200 12L264 50Z"/>',
    '<path class="fa" d="M140 50V28H260V50Z"/><path d="M152 28V18H172V28"/>',
    '<path class="fa" d="M142 50Q146 10 200 10Q254 10 258 50Z"/>'
  ]);
  var door=pick([160,214,186]),win=door===186?[153,223]:door===160?[200,224]:[156,182];
  return svg(400,118,r+'<path class="fl" d="M146 50H254V110H146Z"/>'+roof+
    '<path class="fb" d="M'+door+' 110V74H'+(door+26)+'V110Z"/><circle class="fk" cx="'+(door+20)+'" cy="93" r="1.5"/>'+
    '<path class="fi" d="M'+win[0]+' 70h22v20h-22zM'+win[1]+' 70h22v20h-22z"/>'+
    '<path class="fw ns" d="M40 111q30 -9 62 0q-30 6 -62 0M290 111q34 -9 70 0q-34 6 -70 0"/><path d="M8 111H392"/>','hero');
}
var DRAW={
  loaf:'<path class="fb" d="M20 58Q10 20 60 20Q110 20 100 58Z"/><path d="M42 28l8 14M60 25l8 14M78 28l8 14"/>',
  square:'<path class="fb" d="M14 24h36v34H14zM68 24h36v34H68z"/><path d="M22 34h20M76 34h20"/>',
  tri:'<path class="fb" d="M34 16L58 58H10ZM86 16L110 58H62Z"/>',
  swirl:'<ellipse class="fb" cx="60" cy="38" rx="46" ry="22"/><path d="M60 38q8 -8 14 0q0 12 -18 10q-20 -4 -14 -16q12 -12 36 -4"/>',
  stick:'<path class="fb" d="M10 50Q8 40 20 36L98 14Q112 14 108 26L26 56Q14 60 10 50Z"/><path d="M36 34l8 12M58 28l8 12M80 21l8 12"/>',
  round:'<circle class="fb" cx="32" cy="37" r="26"/><circle class="fj" cx="32" cy="37" r="11"/><circle class="fb" cx="89" cy="37" r="26"/><circle class="fj" cx="89" cy="37" r="11"/>',
  loud:'<path class="fb" d="M32 58Q24 24 60 24Q96 24 88 58Z"/><path d="M48 31l6 12M64 30l6 12M20 26q-8 12 0 26M10 18q-12 20 0 42M100 26q8 12 0 26M110 18q12 20 0 42M52 14l6 -10l2 8l6 -9"/>',
  cake:'<path class="fb" d="M18 28H102V60H18Z"/><path class="fi" d="M18 32V22Q18 14 26 14H94Q102 14 102 22V32Q95 46 88 32Q81 54 74 32Q67 42 60 32Q53 56 46 32Q39 44 32 32Q25 48 18 32Z"/>'
};
function item(n,pic,name,more){
  return '<div class="item"'+(n?' data-l="'+n+'"':'')+'>'+svg(120,68,DRAW[pic])+'<div>'+name+(more?'<small>'+more+'</small>':'')+'</div></div>';
}
function guess(t){return '<span data-g>'+t+'</span>'}

function siteHTML(){
  var has=function(n){return shown.has(n)},h='';
  h+='<div data-l="0"><p class="s-name">'+guess(pick(['Wet Flour','Cloudburst Bakery','Umbrella and Crumb','The Rainy Day Bakery']))+'</p>'+
     '<p class="s-town">A bakery in '+guess(pick(['Galway','Swansea','Hobart']))+' that only opens when it rains</p></div>';
  h+=hero();
  if(has(1)){
    h+='<div class="s-status">';
    if(has(2)) h+='<div class="signbox" data-l="2"><div class="sign">OPEN</div></div>';
    else h+='<p class="s-open" data-l="1">'+guess(pick(['Yes, we are open.','Doors open. Come in.','The bakery is open today.']))+'</p>';
    if(has(3)){
      h+='<div class="dog" data-l="3" style="--dog:'+pick(['#c98b4e','#9aa0a8','#ecd9b0'])+'">'+svg(120,90,
        '<path d="M90 80q20 -4 15 -24" style="stroke-width:6"/><path class="fd" d="M46 44Q38 68 42 85H92Q100 56 60 38Z"/><path d="M56 62V85M74 85q-4 -18 12 -18"/>'+
        '<circle class="fd" cx="43" cy="31" r="17"/><ellipse class="fd" cx="26" cy="37" rx="12" ry="7.5"/><circle class="fk" cx="16" cy="34" r="3"/><circle class="fk" cx="37" cy="26" r="1.8"/><path class="fd" d="M49 17q18 2 13 27q-11 1 -14 -12z"/>')+
        '<p>'+guess(pick(['Biscuit','Otto','Crumpet']))+", the baker's dog, is reading the sign. It is the only word he knows.</p></div>";
    }
    h+='</div>';
  }
  if(has(4)){
    var f='',i;
    for(i=0;i<9;i++) f+='<path class="'+['fa','fb','fw'][i%3]+'" d="M'+(8+i*32)+' 5h24l-12 18z"/>';
    h+='<div class="s-news" data-l="4">'+svg(300,26,'<path d="M2 5H298"/>'+f)+'<p>'+guess(pick(["It's raining. Good news!",'Rain all day. Wonderful!','Good news: more rain on the way.']))+'</p></div>';
  }else h+='<p class="s-news">'+guess(pick(['Sorry about the rain.',"Wet again today, we're afraid.",'Bad weather. Mind the step.']))+'</p>';
  if(has(5)){
    h+='<div class="oven" data-l="5"><div class="oven-top"><span>In the oven</span>'+svg(80,18,'<circle cx="12" cy="9" r="6"/><circle cx="38" cy="9" r="6"/><circle cx="64" cy="9" r="6"/><path d="M12 9V4M38 9l4 -3M64 9h5"/>')+'</div>';
    if(!has(6)&&!has(8)&&!has(10)){
      pick([[['loaf','Rye bread'],['stick','Baguettes']],[['square','Cheese scones'],['swirl','Cinnamon rolls']],[['tri','Apple turnovers'],['loaf','White loaf']]])
        .forEach(function(g){h+=item('',g[0],guess(g[1]))});
    }
    if(has(6)){
      if(has(7)){
        var jam=pick([['raspberry','#b3203d'],['apricot','#f08a1d'],['blackcurrant','#4b2163']]);
        h+='<div style="--j:'+jam[1]+'">'+item('6 7','round','Puddle buns','Round, with a dip in the middle for the jam. Today it is '+guess(jam[0])+'.')+'</div>';
      }else h+=item('6',pick(['square','tri','swirl']),'Puddle buns',guess(pick(['Square, with sugar on top.','Three corners, no filling.','Rolled up, with currants.'])));
    }
    if(has(8)) h+=has(9)
      ?item('8 9','loud','Thunder loaf <b class="bang">'+guess(pick(['CRACK!','KRRRK!','CRUNCH!']))+'</b>','You can hear the crust from the street.')
      :item('8','loaf','Thunder loaf',guess(pick(['Dark, with seeds.','Soft and white.','Made with rye.'])));
    if(has(10)) h+=item('10','cake','Drizzle cake, obviously',guess(pick(['Lemon today.','Orange today.','Lime today.'])));
    h+='</div>';
  }
  if(has(11)){
    h+='<div class="way" data-l="11 12 13">';
    if(has(12)){
      var n=pick([4,6,5]),p='',k;
      for(k=0;k<n;k++){
        var px=24+k*(246/(n-1)),py=k%2?24:54;
        p+='<ellipse class="fw ns" cx="'+px+'" cy="'+py+'" rx="'+(15+k*1.5)+'" ry="'+(7+k*.6)+'"/>';
      }
      if(has(13)) p+='<g class="fw ns"><circle cx="328" cy="22" r="14"/><path d="M317 16L299 24L317 30Z"/><path d="M318 30Q308 66 342 68H362Q390 66 393 34Q374 46 352 41Q340 39 340 28Z"/></g><circle cx="325" cy="19" r="1.5" style="stroke:#fff;fill:#fff"/><path d="M346 54q14 6 28 -3" style="stroke:#fff"/>';
      else p+=pick(['<ellipse class="fw ns" cx="348" cy="42" rx="42" ry="20"/>','<rect class="fw ns" x="312" y="18" width="72" height="46" rx="8"/>','<path class="fw ns" d="M348 10L392 68H304Z"/>']);
      h+='<div data-g>'+svg(400,76,p)+'</div><p>'+(has(13)?'Follow the puddles. The last one is shaped like a duck.':'Follow the puddles to the last one. There is no map.')+'</p>';
    }else{
      h+='<div data-g>'+svg(400,76,pick([
        '<path d="M6 20H394M6 56H394M90 4V72M250 4V72"/><path class="fa" d="M296 30l8 8l8 -8l5 5l-8 8l8 8l-5 5l-8 -8l-8 8l-5 -5l8 -8l-8 -8z"/>',
        '<path d="M6 38H394M130 4V72M300 38V72"/><circle class="fi" cx="130" cy="38" r="16"/><circle class="fa" cx="300" cy="62" r="7"/>',
        '<path d="M6 66Q120 -20 210 40T394 14M210 40V74"/><path class="fa" d="M320 34l10 -12l10 12v14h-20z"/>'
      ]))+'</div><p>'+guess(pick(['Here is a map. Go left at the post office.','Here is a map. Go right at the roundabout.','Here is a map. Follow the river to the bridge.']))+'</p>';
    }
    h+='</div>';
  }
  if(style==='receipt') h+='<div class="tear" aria-hidden="true"></div>';
  return h;
}

function noteText(){
  var has=function(n){return shown.has(n)},a=[];
  if(!has(1)) a.push('whether the bakery is open'); else if(!has(2)) a.push('what the sign says');
  if(!has(5)||(!has(6)&&!has(8)&&!has(10))) a.push('what is in the oven');
  if(!has(11)) a.push('how to get there');
  if(has(6)) a.push(has(7)?'the flavour of the jam':'the shape of the buns');
  if(has(12)&&!has(13)) a.push('the shape of the last puddle');
  if(has(3)) a.push("the dog's name");
  a=a.slice(0,3).concat(['the name of the bakery','the town']);
  return "The description hasn't mentioned these yet, so the AI would have to make them up: "+a.slice(0,-1).join(', ')+' and '+a[a.length-1]+'.';
}

function viewH(){return Math.min(window.innerHeight,document.documentElement.clientHeight||window.innerHeight)}

/* Keeps both halves small enough to be on screen together. */
function fit(){
  var ds=desc.scrollTop,ss=site.scrollTop;
  desc.style.maxHeight=site.style.maxHeight='none';
  var avail=viewH()-navEl.offsetHeight-16,dh=desc.offsetHeight,sh=site.offsetHeight,dm,sm;
  if(getComputedStyle(stage).gridTemplateColumns.trim().split(/\s+/).length>1){
    dm=avail-(desc.parentNode.offsetHeight-dh);
    sm=avail-(site.parentNode.offsetHeight-sh);
  }else{
    var room=avail-(stage.offsetHeight-dh-sh);
    dm=Math.min(dh,Math.max(room*.4,room-sh));
    sm=room-dm;
  }
  desc.style.maxHeight=Math.max(70,Math.floor(dm))+'px';
  site.style.maxHeight=Math.max(90,Math.floor(sm))+'px';
  desc.scrollTop=ds;site.scrollTop=ss;
}
function draw(){
  var ds=desc.scrollTop,ss=site.scrollTop;
  desc.innerHTML=rowHTML(0)+listHTML(0);
  site.className='pane site '+style;
  site.innerHTML=siteHTML();
  desc.scrollTop=ds;site.scrollTop=ss;
  $('note').textContent=noteText();
  var done=nextLine()<0;
  $('next').textContent=done?'All lines added':'Add the next line';
  $('next').setAttribute('aria-disabled',done);
  $('hint').hidden=done;
  fit();
}
function into(box,el){
  var b=box.getBoundingClientRect(),r=el.getBoundingClientRect();
  if(r.top<b.top+8||r.height>b.height-16) box.scrollTop+=r.top-b.top-10;
  else if(r.bottom>b.bottom-8) box.scrollTop+=r.bottom-b.bottom+12;
}
function onScreen(els){
  var top=navEl.offsetHeight,bottom=viewH();
  var ok=els.every(function(e){
    var r=e.getBoundingClientRect(),p=e.closest('.pane').getBoundingClientRect();
    return Math.max(r.top,p.top)>=top&&Math.min(r.bottom,p.bottom)<=bottom;
  });
  if(!ok) window.scrollTo(0,window.scrollY+stage.getBoundingClientRect().top-top-8);
}
function add(k){
  if(k<1) return;
  var from=document.activeElement&&document.activeElement.getAttribute('data-i');
  shown.add(k);
  draw();
  if(from!==null&&from!==undefined&&from!==false){
    var b=desc.querySelector('button[data-i="'+from+'"]')||$('next');
    b.focus({preventScroll:true});
  }
  var line=desc.querySelector('[data-n="'+k+'"]'),thing=site.querySelector('[data-l~="'+k+'"]');
  into(desc,line);into(site,thing);
  line.classList.add('mark');thing.classList.add('mark');
  onScreen([line,thing]);
  $('live').textContent='Added: '+LINES[k][1];
}
$('next').addEventListener('click',function(){add(nextLine())});
desc.addEventListener('click',function(e){
  var b=e.target.closest('button[data-i]');
  if(b) add(nextUnder(+b.getAttribute('data-i')));
});
$('again').addEventListener('click',function(){
  build++;draw();
  site.querySelectorAll('[data-g]').forEach(function(e){e.classList.add('mark')});
  onScreen([site]);
  $('live').textContent='Built again. The parts the description does not mention have changed.';
});
$('styles').addEventListener('click',function(e){
  var b=e.target.closest('button');if(!b) return;
  style=b.getAttribute('data-s');
  this.querySelectorAll('button').forEach(function(x){x.setAttribute('aria-pressed',x===b)});
  draw();onScreen([site]);
});
$('reset').addEventListener('click',function(){
  shown=new Set([0]);draw();desc.scrollTop=site.scrollTop=0;onScreen([desc,site]);
  $('live').textContent='Back to the first sentence.';
});
window.addEventListener('resize',fit);
draw();

/* ---------- Try it ---------- */
var idea=$('idea'),msg=$('msg'),said=$('said');
function message(){
  return 'Please build this:\n\n'+(idea.value.trim()||'[your description]')+"\n\nIf I haven't mentioned something, decide for yourself. Give me one HTML file that I can open in a browser.";
}
function update(){msg.textContent=message();said.textContent=''}
idea.addEventListener('input',update);
update();
function oldCopy(t){
  var a=document.createElement('textarea'),ok=false;
  a.value=t;a.style.cssText='position:fixed;top:0;left:0;opacity:0';
  document.body.appendChild(a);a.select();
  try{ok=document.execCommand('copy')}catch(e){}
  a.remove();$('copy').focus({preventScroll:true});
  return ok;
}
$('copy').addEventListener('click',function(){
  if(!idea.value.trim()){said.textContent='Type a description first.';idea.focus();return}
  var t=message();
  var tell=function(ok){
    said.textContent=ok?'Copied':"The browser didn't allow copying. The message is selected, so you can copy it yourself.";
    if(!ok){var s=getSelection();s.removeAllRanges();var r=document.createRange();r.selectNodeContents(msg);s.addRange(r)}
  };
  if(navigator.clipboard&&navigator.clipboard.writeText)
    navigator.clipboard.writeText(t).then(function(){tell(true)},function(){tell(oldCopy(t))});
  else tell(oldCopy(t));
});

/* ---------- The explorer ---------- */
var GH='https://github.com/JKershaw/canon-research/blob/main/canon/tree/';
var pages=new Map();
try{
  var raw=JSON.parse($('pages').textContent);
  Object.keys(raw).forEach(function(k){pages.set(k,String(raw[k]).replace(/\r\n?/g,'\n'))});
}catch(e){}
var TOP=pages.has('canon.md')?'canon.md':pages.keys().next().value;

function folder(p){return p.slice(0,p.lastIndexOf('/')+1)}
function decode(s){try{return decodeURIComponent(s)}catch(e){return s}}
function address(p){return '#/'+encodeURI(p).replace(/#/g,'%23')}
function resolve(from,link){
  var out=[],parts=(folder(from)+decode(link.replace(/[?#].*$/,''))).split('/');
  for(var i=0;i<parts.length;i++){
    if(parts[i]===''||parts[i]==='.') continue;
    if(parts[i]==='..'){if(!out.length) return null;out.pop()}
    else out.push(parts[i]);
  }
  return out.join('/');
}
function goes(from,link){
  if(/^(https?:|mailto:|\/\/)/i.test(link)) return link;
  if(/^[a-z][a-z\d+.-]*:/i.test(link)) return null;
  if(link[0]==='#') return address(from);
  var t=resolve(from,link);
  return t!==null&&pages.has(t)?address(t):GH+folder(from)+link;
}
function inline(t,from,plain){
  var re=/`([^`]+)`|\[([^\]]*)\]\(([^)\s]+)\)|\*\*([\s\S]+?)\*\*/g,out='',last=0,m;
  while((m=re.exec(t))){
    out+=esc(t.slice(last,m.index));last=re.lastIndex;
    if(m[1]!==undefined) out+='<code>'+esc(m[1])+'</code>';
    else if(m[3]!==undefined){
      var inner=inline(m[2],from,true),to=plain?null:goes(from,m[3]);
      out+=to?'<a href="'+esc(to)+'">'+inner+'</a>':inner;
    }else out+='<strong>'+inline(m[4],from,plain)+'</strong>';
  }
  return out+esc(t.slice(last));
}
var LI=/^(\s*)([-*]|\d+\.)\s+(.*)$/,HEAD=/^(#{1,6})\s+(.*?)\s*#*$/;
function isRule(l){return l!==undefined&&/^[\s|:-]+$/.test(l)&&l.indexOf('-')>=0&&l.indexOf('|')>=0}
function starts(ls,i){
  var l=ls[i];
  return HEAD.test(l)||LI.test(l)||/^\s*>/.test(l)||(l.indexOf('|')>=0&&isRule(ls[i+1]));
}
function cells(l){
  return l.trim().replace(/\\\|/g,'\u0001').replace(/^\||\|$/g,'').split('|').map(function(c){return c.replace(/\u0001/g,'|').trim()});
}
function listOf(items,from){
  var p=0;
  function go(ind){
    var o=/\d/.test(items[p].mark),n=parseInt(items[p].mark,10);
    var h=o?'<ol'+(n!==1?' start="'+n+'"':'')+'>':'<ul>';
    while(p<items.length&&items[p].ind>=ind){
      var it=items[p++];
      h+='<li>'+inline(it.t,from);
      if(p<items.length&&items[p].ind>it.ind) h+=go(items[p].ind);
      h+='</li>';
    }
    return h+(o?'</ol>':'</ul>');
  }
  var out='';
  while(p<items.length) out+=go(items[p].ind);
  return out;
}
function markdown(text,from){
  var ls=text.split('\n'),i=0,h='',m;
  while(i<ls.length){
    var l=ls[i];
    if(!l.trim()){i++;continue}
    if((m=HEAD.exec(l))){
      var n=Math.min(6,m[1].length+2);
      h+='<h'+n+'>'+inline(m[2],from)+'</h'+n+'>';i++;continue;
    }
    if(/^\s*>/.test(l)){
      var q=[];
      while(i<ls.length&&/^\s*>/.test(ls[i])) q.push(ls[i++].replace(/^\s*> ?/,''));
      h+='<blockquote>'+markdown(q.join('\n'),from)+'</blockquote>';continue;
    }
    if(l.indexOf('|')>=0&&isRule(ls[i+1])){
      h+='<div class="tbl" tabindex="0" role="region" aria-label="Table"><table><thead><tr>'+cells(l).map(function(c){return '<th scope="col">'+inline(c,from)+'</th>'}).join('')+'</tr></thead><tbody>';
      i+=2;
      while(i<ls.length&&ls[i].trim()&&ls[i].indexOf('|')>=0)
        h+='<tr>'+cells(ls[i++]).map(function(c){return '<td>'+inline(c,from)+'</td>'}).join('')+'</tr>';
      h+='</tbody></table></div>';continue;
    }
    if(LI.test(l)){
      var items=[];
      while(i<ls.length){
        if((m=LI.exec(ls[i]))) items.push({ind:m[1].length,mark:m[2],t:m[3]});
        else if(!ls[i].trim()){
          var j=i;while(j<ls.length&&!ls[j].trim()) j++;
          if(j<ls.length&&LI.test(ls[j])){i=j;continue}
          break;
        }
        else if(/^\s+\S/.test(ls[i])) items[items.length-1].t+='\n'+ls[i].trim();
        else break;
        i++;
      }
      h+=listOf(items,from);continue;
    }
    var para=[ls[i++]];
    while(i<ls.length&&ls[i].trim()&&!starts(ls,i)) para.push(ls[i++]);
    h+='<p>'+inline(para.join('\n'),from)+'</p>';
  }
  return h;
}
function title(p){
  var m=/^#\s+(.+)$/m.exec(pages.get(p)||'');
  return m?m[1].replace(/`|\*\*/g,'').trim():p;
}
function opening(p){
  var ls=pages.get(p).split('\n'),i=0,k;
  for(k=0;k<ls.length;k++) if(/^#\s/.test(ls[k])){i=k+1;break}
  for(;i<ls.length;i++){
    if(!ls[i].trim()||/^\s/.test(ls[i])||starts(ls,i)) continue;
    var a=[ls[i++]];
    while(i<ls.length&&ls[i].trim()&&!starts(ls,i)) a.push(ls[i++]);
    return a.join('\n');
  }
  return '';
}
function linksIn(text,from){
  var out=[],re=/\[[^\]]*\]\(([^)\s]+)\)/g,m,t=text.replace(/`[^`\n]*`/g,'');
  while((m=re.exec(t))){
    if(/^([a-z][a-z\d+.-]*:|\/\/|#)/i.test(m[1])) continue;
    var to=resolve(from,m[1]);
    if(to!==null&&pages.has(to)) out.push(to);
  }
  return out;
}

/* A page belongs to the first page found to link to it, one level at a time. */
var up=new Map(),down=new Map();
if(TOP){
  up.set(TOP,null);
  var queue=[TOP];
  for(var qi=0;qi<queue.length;qi++){
    var here=queue[qi];down.set(here,[]);
    linksIn(pages.get(here),here).forEach(function(t){
      if(up.has(t)) return;
      up.set(t,here);down.get(here).push(t);queue.push(t);
    });
  }
}
function trail(p){var a=[];while(p){a.unshift(p);p=up.get(p)}return a}
function treeHTML(p,cur,on){
  var kids=down.get(p)||[];
  return '<li class="'+(kids.length?'branch':'leaf')+'"><a href="'+esc(address(p))+'"'+(p===cur?' aria-current="page"':on.indexOf(p)>=0?' class="on"':'')+'>'+esc(title(p))+'</a>'+
    (kids.length?'<ul>'+kids.map(function(k){return treeHTML(k,cur,on)}).join('')+'</ul>':'')+'</li>';
}
function drawTree(cur){
  var on=cur?trail(cur):[],lost=[];
  pages.forEach(function(v,k){if(!up.has(k)) lost.push(k)});
  $('tree').innerHTML='<ul>'+treeHTML(TOP,cur,on)+'</ul>'+
    (lost.length?'<p>Pages that nothing links to</p><ul>'+lost.map(function(k){return treeHTML(k,cur,on)}).join('')+'</ul>':'');
  $('tree').hidden=false;
}
function drawShelf(){
  if(!pages.has('packs.md')) return;
  var groups=[{name:'',list:[]}],seen=new Set();
  pages.get('packs.md').split('\n').forEach(function(l){
    var m=HEAD.exec(l);
    if(m&&m[1].length>1) groups.push({name:m[2],list:[]});
    linksIn(l,'packs.md').forEach(function(p){
      if(p.indexOf('packs/')!==0||seen.has(p)) return;
      seen.add(p);groups[groups.length-1].list.push(p);
    });
  });
  var h=groups.filter(function(g){return g.list.length}).map(function(g){
    return (g.name?'<h4>'+inline(g.name,'packs.md',true)+'</h4>':'')+'<ul class="cards">'+g.list.map(function(p){
      return '<li><a href="'+esc(address(p))+'">'+esc(title(p))+'</a><p>'+inline(opening(p),p,true)+'</p></li>';
    }).join('')+'</ul>';
  }).join('');
  if(h){$('packs').innerHTML=h;$('shelf').hidden=false}
}
function openPage(p){
  var art=$('article'),cr=$('crumbs');
  if(!TOP){
    art.innerHTML='<p>This copy of the website does not have the pages in it. They are added when it is published. You can <a href="'+GH+'">read them on GitHub</a>.</p>';
    return;
  }
  var tail='<a href="#tree">Whole tree</a>';
  cr.hidden=false;
  if(!pages.has(p)){
    drawTree(null);
    cr.innerHTML='<ol><li><a href="'+esc(address(TOP))+'">'+esc(title(TOP))+'</a></li><li>Page not found</li></ol>'+tail;
    art.innerHTML='<h3>Page not found</h3><p>There is no page at <code>'+esc(p)+'</code>.</p><p><a href="'+esc(address(TOP))+'">Open the top page, '+esc(title(TOP))+'</a></p>';
    return;
  }
  drawTree(p);
  cr.innerHTML='<ol>'+trail(p).map(function(t){
    return '<li>'+(t===p?'<span aria-current="page">'+esc(title(t))+'</span>':'<a href="'+esc(address(t))+'">'+esc(title(t))+'</a>')+'</li>';
  }).join('')+'</ol>'+tail;
  var mum=up.get(p);
  art.innerHTML=markdown(pages.get(p),p)+(mum?'<p style="margin-top:2.5rem"><a href="'+esc(address(mum))+'">Up to '+esc(title(mum))+'</a></p>':'');
}
function toPage(){
  $('page').scrollIntoView({block:'start',behavior:'auto'});
}
function route(){
  var h=location.hash;
  if(h.slice(0,2)!=='#/'){document.title='Canon';return false}
  var p=decode(h.slice(2))||TOP||'';
  openPage(p);
  document.title=pages.has(p)?(p===TOP?title(p):title(p)+' - Canon'):TOP?'Page not found - Canon':'Canon';
  $('article').focus({preventScroll:true});
  toPage();
  requestAnimationFrame(toPage);
  return true;
}
drawShelf();
if(!route()) openPage(TOP);
else if(document.readyState!=='complete') window.addEventListener('load',function(){if(location.hash.slice(0,2)==='#/') toPage()},{once:true});
window.addEventListener('hashchange',route);
/* Pressing a link to the page that is already open still goes to the top of it. */
document.addEventListener('click',function(e){
  var a=e.target.closest&&e.target.closest('a[href^="#/"]');
  if(a&&!e.ctrlKey&&!e.metaKey&&!e.shiftKey&&a.getAttribute('href')===location.hash){e.preventDefault();route()}
});

/* Shows which part of the page the visitor is in. */
if('IntersectionObserver' in window){
  var seenBy=new IntersectionObserver(function(es){
    es.forEach(function(e){
      var a=navEl.querySelector('a[href="#'+e.target.id+'"]');
      if(e.isIntersecting) a.setAttribute('aria-current','true'); else a.removeAttribute('aria-current');
    });
  },{rootMargin:'-40% 0px -59% 0px'});
  document.querySelectorAll('main>section').forEach(function(s){seenBy.observe(s)});
}
})();
</script>
</body>
</html>
```

This is the whole website in one file. It keeps the firm `pages` line, which appears exactly once.

- **Pictures and real websites:** the `bakery/` files need to sit next to this one. Until they do, the pictures show only their descriptions and the links lead nowhere.
- **Explorer before publishing:** while `{}` is still empty, the explorer says the pages haven't been added and links to GitHub. The tree and the packs appear once the pages are in.
- **Choosing lines:** pressing any line marked + adds the next line beneath it. "Add the next line" goes through them in the order they are written.
- **Keeping both halves on screen:** on small screens, the description and the website each get a limited height. Each press scrolls them to the new line and to what changed.
- **Extra Markdown:** the explorer also shows quotes and numbered lists. The brief says pages don't use them, but `website.md` and `try-it.md` do.
