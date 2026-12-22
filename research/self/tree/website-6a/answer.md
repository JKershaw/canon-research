I haven't opened this in a browser, so check the first screen at 1280 by 800 and the example on a small phone. The three website pictures and their pages need to sit in a `bakery/` folder next to this file. Until the pages are filled in at publishing, the explorer says they aren't there yet.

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
  --bg:#faf5ec;--ink:#2a211a;--soft:#5f5145;--accent:#96401c;--on-accent:#fffaf2;--line:#d9ccb9;--card:#fffdf8;--hl:#fde6b8;
  --serif:"Iowan Old Style","Palatino Linotype",Palatino,Georgia,serif;
  --sans:system-ui,-apple-system,"Segoe UI",Roboto,"Helvetica Neue",Arial,sans-serif;
  --mono:ui-monospace,Menlo,Consolas,"Liberation Mono",monospace;
}
@media (prefers-color-scheme:dark){:root{
  --bg:#1d1815;--ink:#f3eadf;--soft:#c6b8a9;--accent:#f2a67f;--on-accent:#24140c;--line:#4a3f37;--card:#272019;--hl:#5a4320;
}}
*{box-sizing:border-box}
html{scroll-padding-top:4.5rem;-webkit-text-size-adjust:100%}
body{margin:0;background:var(--bg);color:var(--ink);font:1.0625rem/1.6 var(--sans);overflow-wrap:break-word}
h1,h2,h3,h4,h5,h6{font-family:var(--serif);line-height:1.2;margin:0 0 .6em;font-weight:600}
h1{font-size:3.2rem;margin-bottom:.3em}
h2{font-size:1.9rem}
h3{font-size:1.45rem}
p{margin:0 0 1em}
a{color:var(--accent);text-underline-offset:.15em}
:focus-visible{outline:3px solid var(--accent);outline-offset:2px}
button,textarea{font:inherit;color:inherit}
.btn{min-height:44px;padding:.4rem .8rem;border:1px solid var(--accent);border-radius:8px;background:transparent;color:var(--accent);font-size:.95rem;font-weight:600;cursor:pointer}
.btn.main{background:var(--accent);color:var(--on-accent)}
.btn[aria-disabled=true]{background:transparent;color:var(--soft);border-color:var(--line);cursor:default}
.btn[aria-pressed=true]{background:var(--hl);color:var(--ink)}
[hidden]{display:none!important}
.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}

.nav{position:sticky;top:0;z-index:5;background:var(--bg);border-bottom:1px solid var(--line)}
.nav ul{list-style:none;margin:0 auto;padding:0 .75rem;display:flex;max-width:78rem}
.nav a{display:flex;align-items:center;min-height:46px;padding:0 .5rem;font-size:.95rem;text-decoration:none;color:var(--ink)}
.nav a:hover{text-decoration:underline}
@media(min-width:600px){.nav a{padding:0 1rem}}

.wrap{max-width:78rem;margin:0 auto;padding:0 1rem}
.part{padding:5.5rem 0;border-top:1px solid var(--line)}
.text{max-width:40rem}
#intro{padding-top:1.75rem}
#intro p{font-size:1.1rem}
#example{padding-top:3rem}
#example>h2{margin-bottom:.25em}
#example>.lead{margin-bottom:.8rem}

/* the example */
.stage{display:grid;gap:.75rem;min-width:0}
.side{display:flex;flex-direction:column;min-width:0;gap:.45rem}
.label{margin:0;font:600 .95rem/1.3 var(--sans);color:var(--soft)}
.row{display:flex;flex-wrap:wrap;gap:.45rem}
.side .btn{white-space:nowrap}
.desc{position:relative;max-height:23vh;max-height:max(88px,23svh);overflow:auto;background:var(--card);border:1px solid var(--line);border-radius:8px;padding:.6rem .7rem;font-size:.98rem;line-height:1.4}
.desc p{margin:0}
.desc ul{list-style:none;margin:0;padding:0}
.desc li{position:relative;margin-top:.35rem;padding-left:1rem;margin-left:calc(var(--d)*1rem)}
.desc li::before{content:"-";position:absolute;left:.15rem}
.desc li.new{background:var(--hl);box-shadow:0 0 0 3px var(--hl);border-radius:2px}
.desc li.pick{padding-left:0}
.desc li.pick::before{content:none}
.desc li button{width:100%;min-height:36px;text-align:left;background:none;border:1px dashed var(--accent);border-radius:6px;padding:.3rem .5rem;color:var(--accent);cursor:pointer}
.styles{border:0;margin:0;padding:0;display:flex;flex-wrap:wrap;gap:.3rem;min-width:0}
.styles label{position:relative;display:flex;align-items:center;min-height:44px;padding:0 .5rem;border:1px solid var(--line);border-radius:8px;font-size:.85rem;cursor:pointer;white-space:nowrap}
.styles input{position:absolute;opacity:0;inset:0;margin:0;width:100%;height:100%;cursor:pointer}
.styles label:has(:checked){background:var(--hl);border-color:var(--accent);font-weight:600}
.styles label:has(:focus-visible){outline:3px solid var(--accent);outline-offset:2px}
.web-controls{order:3}
.note{margin:.8rem 0 0;font-size:.95rem;line-height:1.45}
.made{margin:1rem 0 0;font-size:.95rem;color:var(--soft)}
@media(min-width:600px){
  .stage{grid-template-columns:minmax(0,5fr) minmax(0,7fr);gap:1.25rem;align-items:start}
  .web-controls{order:0}
  .desc,.site{max-height:60vh;max-height:clamp(140px,100svh - 230px,560px)!important}
}
@media(min-width:1100px){
  .first{display:grid;grid-template-columns:18.5rem minmax(0,1fr);gap:3.5rem}
  #intro{padding-top:1.5rem}
  #intro p{font-size:1.0625rem}
  #example{padding-top:1.75rem}
  .desc,.site{max-height:55vh;max-height:clamp(240px,100svh - 375px,640px)!important}
}

/* the bakery's website */
.site{position:relative;overflow:auto;max-height:44vh;max-height:max(170px,44svh);width:100%;container-type:inline-size;
  --p:#fffaf0;--k:#2f2620;--a:#a94c26;--crust:#dfa857;--sky:#d5e1e6;--water:#7ba4b7;--wall:#f3dfbf;--jam:#a32638;--mark:#1f5f8b;--markbg:#fff0bf;
  background:var(--p);color:var(--k);border:1px solid var(--line);border-radius:8px;font-size:.95rem;line-height:1.4}
.site svg{display:block;width:100%;height:auto}
.site h4,.site h5,.site p{margin:0;color:inherit}
.in{padding:1rem}
.site .name{font-size:1.75rem;line-height:1.1}
.site .tag{margin:.3rem 0 .8rem}
.site section{margin-top:1.1rem}
.site h5{font-size:1.15rem;margin-bottom:.5rem}
.sign-row{display:flex;gap:.8rem;align-items:flex-end}
.sign{flex:1 1 0;max-width:14rem;min-width:0}
.dog{flex:1 1 0;min-width:0;max-width:11rem;font-size:.82rem;line-height:1.25}
.dog svg{max-width:5.2rem}
.weather{margin-top:.6rem!important}
.news{display:flex;gap:.6rem;align-items:center;margin-top:.6rem;font-weight:600}
.news svg{width:2.6rem;flex:none}
.item{display:flex;gap:.7rem;align-items:center;padding:.35rem 0}
.item svg{width:4.8rem;flex:none}
.item div{flex:1;min-width:0}
.item strong{display:block}
.item small{font-size:.85em;display:block}
.trail svg{max-width:21rem;margin:.4rem 0}
.mark{outline:3px solid var(--mark);outline-offset:2px;background:var(--markbg);color:var(--k)}
@media (prefers-color-scheme:dark){.site[data-style=calm]{--p:#2a221c;--k:#f3eadf;--a:#d9794f;--crust:#c98f45;--sky:#3b4b54;--water:#6796ac;--wall:#6a5138;--jam:#cf4358;--mark:#8cc4ea;--markbg:#46391f}}
.site[data-style=poster]{--p:#ffd43b;--k:#1b1030;--a:#d3203a;--crust:#ff8a1f;--sky:#7fdcd2;--water:#1d4fd7;--wall:#fff3cf;--jam:#d3203a;--mark:#1d4fd7;--markbg:#fff;
  border:7px solid var(--k);border-radius:0;font-family:"Arial Black","Arial Bold",Arial,sans-serif;font-size:.88rem;font-weight:700}
.site[data-style=poster] :is(h4,h5,.item strong){font-family:Impact,Haettenschweiler,"Arial Narrow Bold","Arial Black",sans-serif;text-transform:uppercase;font-weight:400;letter-spacing:.01em}
.site[data-style=poster] .name{font-size:15.5cqi;line-height:.95;color:#b8142d}
.site[data-style=poster] .tag{background:var(--k);color:#ffd43b;padding:.35rem .5rem}
.site[data-style=poster] .tag.mark{background:var(--k)}
.site[data-style=poster] h5{font-size:9cqi;line-height:1;border-top:7px solid var(--k);padding-top:.6rem}
.site[data-style=poster] .item strong{font-size:1.5rem;line-height:1.05}
.site[data-style=poster] .item{border-bottom:4px solid var(--k)}
.site[data-style=poster] .scene{border:5px solid var(--k)}
.site[data-style=receipt]{--p:#fff;--k:#222;--a:#444;--crust:#e4e4e4;--sky:#fff;--water:#c9c9c9;--wall:#f4f4f4;--jam:#777;--mark:#222;--markbg:#fff3a3;
  max-width:19rem;align-self:center;border-radius:0;border-color:#bbb;border-style:dashed solid;font:.85rem/1.4 var(--mono)}
.site[data-style=receipt] :is(h4,h5){font-family:inherit;font-size:1rem;font-weight:700;text-align:center}
.site[data-style=receipt] .name{font-size:1.2rem}
.site[data-style=receipt] .tag{text-align:center}
.site[data-style=receipt] section{border-top:2px dashed #777;padding-top:.8rem}
.site[data-style=receipt] .sign-row{display:block}
.site[data-style=receipt] .sign{margin:auto;max-width:10rem}
.site[data-style=receipt] .dog{display:flex;align-items:center;gap:.5rem;max-width:none;margin-top:.6rem;border-top:1px dashed #777;padding-top:.5rem}
.site[data-style=receipt] .dog svg{width:3.6rem;flex:none}
.site[data-style=receipt] .item{border-bottom:1px dashed #777}
.site[data-style=receipt] .item svg{width:3.2rem}
.site[data-style=receipt] .scene{max-width:14rem;margin:auto}

/* below the example */
.real{padding-top:5rem}
.shots{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,17rem),1fr));gap:2rem}
.shots a{display:block;font-weight:600;margin-bottom:.7rem}
.shots img{display:block;width:100%;height:auto;aspect-ratio:4/3;border:1px solid var(--line);border-radius:8px;background:var(--card);margin-bottom:.5rem}
.after{display:grid;gap:3.5rem;padding:5rem 0}
@media(min-width:800px){.after{grid-template-columns:1fr 1fr}}

.steps{padding-left:1.5rem}
.steps li{margin-bottom:1.6rem;padding-left:.3rem}
.steps textarea{display:block;width:100%;min-height:6rem;margin-top:.3rem;padding:.7rem;background:var(--card);border:1px solid var(--soft);border-radius:8px;resize:vertical}
.steps .label{display:block;margin-top:.8rem}
.msg{white-space:pre-wrap;overflow-wrap:anywhere;font:inherit;background:var(--card);border:1px solid var(--line);border-left:4px solid var(--accent);border-radius:4px;padding:.9rem;margin:.8rem 0}
.copy{display:flex;flex-wrap:wrap;gap:.8rem;align-items:center}

/* the explorer */
#reader{scroll-margin-top:3.2rem;margin-top:2rem;background:var(--card);border:1px solid var(--line);border-radius:8px}
.bar{position:sticky;top:46px;z-index:2;background:var(--card);border-bottom:1px solid var(--line);border-radius:8px 8px 0 0;padding:.4rem 1rem;display:flex;flex-wrap:wrap;gap:0 1.5rem;justify-content:space-between;font-size:.92rem}
.crumbs{list-style:none;margin:0;padding:0;display:flex;flex-wrap:wrap}
.crumbs li+li::before{content:"›";margin:0 .45rem;color:var(--soft)}
.bar a,.crumbs span{display:inline-block;padding:.2rem 0}
.crumbs span{font-weight:600}
article{padding:1.5rem 1rem 2rem;max-width:46rem}
@media(min-width:700px){article{padding:2rem 2rem 3rem}.bar{padding:.4rem 2rem}}
article h3{font-size:2rem}article h4{font-size:1.4rem;margin-top:1.6em}article h5{font-size:1.15rem;margin-top:1.4em}article h6{font-size:1rem;margin-top:1.2em}
article h3:focus{outline:none}
article ul,article ol{padding-left:1.4rem;margin:0 0 1em}
article li>p{margin:0 0 .3em}
article li>ul,article li>ol{margin-bottom:.3em}
article blockquote{margin:0 0 1.2em;padding:.2rem 0 .2rem 1rem;border-left:3px solid var(--accent)}
article blockquote>:last-child{margin-bottom:0}
code{font:.88em var(--mono);background:var(--bg);border-radius:3px;padding:.1em .25em;overflow-wrap:anywhere}
.table{overflow-x:auto;margin-bottom:1.2em}
table{border-collapse:collapse;font-size:.95rem}
th,td{text-align:left;vertical-align:top;padding:.4rem .7rem;border-bottom:1px solid var(--line)}
.block{padding-top:4rem}
#tree{scroll-margin-top:3.5rem}
.tree ul{list-style:none;margin:0;padding:0}
.tree>ul{columns:15rem;column-gap:2rem}
.tree ul ul{padding-left:.9rem;border-left:1px solid var(--line)}
.tree a{display:block;break-inside:avoid;padding:.16rem .4rem;font-size:.95rem;line-height:1.35;color:var(--ink);text-decoration:none;border-radius:4px}
.tree a:hover{text-decoration:underline}
.tree a[aria-current]{background:var(--accent);color:var(--on-accent);font-weight:600}
.shelf h4{margin:2.2rem 0 .8rem;font-size:1.2rem}
.shelf ul{list-style:none;margin:0;padding:0;display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,16rem),1fr));gap:1rem}
.shelf li{background:var(--card);border:1px solid var(--line);border-radius:8px;padding:1rem}
.shelf li a{font:600 1.1rem var(--serif)}
.shelf li p{margin:.4rem 0 0;font-size:.95rem;line-height:1.5}
</style>
</head>
<body>
<nav class="nav" aria-label="Parts of this page">
  <ul>
    <li><a href="#intro">Introduction</a></li>
    <li><a href="#example">Example</a></li>
    <li><a href="#try">Try it</a></li>
    <li><a href="#explorer">Explorer</a></li>
  </ul>
</nav>

<main class="wrap">
  <div class="first">
    <section id="intro">
      <h1>Canon</h1>
      <p>Canon is a way to make software. You describe what you want in plain English, and an AI writes the code.</p>
      <p>You save the description. When you want to change the software, you edit the description and the AI writes all the code again.</p>
      <p>There is nothing to install. You need some text files and an AI that can write code.</p>
    </section>

    <section id="example" aria-labelledby="ex-h">
      <h2 id="ex-h">An example</h2>
      <p class="lead">This made-up bakery's website starts as one sentence. Add lines to the description and watch the website change.</p>
      <div class="stage">
        <div class="side">
          <h3 class="label">The description</h3>
          <div class="row" id="add-row">
            <button class="btn main" id="add" type="button">Add the next line</button>
            <button class="btn" id="choose" type="button" aria-pressed="false">Choose a line</button>
            <button class="btn" id="restart" type="button" hidden>Start again</button>
          </div>
          <div class="desc" id="desc" tabindex="0" role="region" aria-label="The description">
            <p>A website for a bakery that only opens when it rains.</p>
            <ul id="lines"></ul>
          </div>
        </div>
        <div class="side">
          <h3 class="label">The website</h3>
          <div class="row web-controls">
            <fieldset class="styles">
              <legend class="sr">Style</legend>
              <label><input type="radio" name="style" value="calm" checked>Calm page</label>
              <label><input type="radio" name="style" value="poster">Fairground poster</label>
              <label><input type="radio" name="style" value="receipt">Till receipt</label>
            </fieldset>
            <button class="btn" id="again" type="button">Build it again</button>
          </div>
          <div class="site" id="site" data-style="calm" tabindex="0" role="region" aria-label="The website"></div>
        </div>
      </div>
      <p class="note" id="note"></p>
      <p class="sr" role="status" id="said"></p>
      <p class="made">To make this quick, the demonstration uses pieces prepared in advance. The three websites below were really written by an AI.</p>
    </section>
  </div>

  <section class="real" aria-labelledby="real-h">
    <h2 id="real-h">What a real AI made</h2>
    <div class="shots">
      <div>
        <a href="bakery/one-line.html"><img src="bakery/one-line.jpg" width="1200" height="900" loading="lazy" alt="Picture of the website made from the first sentence only">Open this website</a>
        <p><strong>From the first sentence only.</strong> The description doesn't say where the bakery is. The AI put it in Bergen, Norway, and checks the real weather there to decide whether it is open.</p>
      </div>
      <div>
        <a href="bakery/opened.html"><img src="bakery/opened.jpg" width="1200" height="900" loading="lazy" alt="Picture of the website made from the whole description">Open this website</a>
        <p><strong>From the whole description.</strong> The description now mentions an OPEN sign, three things in the oven and directions by puddle, so the website has all of them.</p>
      </div>
      <div>
        <a href="bakery/poster.html"><img src="bakery/poster.jpg" width="1200" height="900" loading="lazy" alt="Picture of the website made in the style of a fairground poster">Open this website</a>
        <p><strong>From the whole description, in another style.</strong> The same description, plus a few words about what an old fairground poster looks like.</p>
      </div>
    </div>
  </section>

  <div class="after">
    <section>
      <h2>Why work this way?</h2>
      <p>A description is much shorter than the code. We described a small web server in about 520 words. An AI turned that into 478 lines of JavaScript, 480 lines of Python and 1,374 lines of Rust. All three passed the same tests.</p>
      <p>You also don't need to know how to program to read a description, spot a mistake in it or suggest a change.</p>
      <p>At its smallest, this is the same as saving a prompt. The difference comes when the description grows. You can split it into pages, reuse a page in another project, or swap the page about Python for one about Rust.</p>
    </section>
    <section>
      <h2>What goes wrong?</h2>
      <p>The AI has to guess anything you leave out, and it guesses differently each time. Some of its guesses are bad. A detail you liked can also change the next time the code is written, unless you add it to the description. To find those details, we have the same description built several times and compare the results.</p>
      <p>This is an experiment. We have used it on small projects like the ones on this page, and we don't know yet how well it works on large ones. The code and all the results are on <a href="https://github.com/JKershaw/canon-research">GitHub</a>.</p>
    </section>
  </div>

  <section class="part" id="try" aria-labelledby="try-h">
    <div class="text">
      <h2 id="try-h">Try it yourself</h2>
      <p>You need an AI assistant that can write code, such as Claude or ChatGPT.</p>
      <ol class="steps">
        <li><strong>Describe something small.</strong> One sentence is enough.
          <label class="label" for="idea">Your description</label>
          <textarea id="idea" rows="3">A web page that tells me which of my houseplants needs watering today.</textarea>
        </li>
        <li><strong>Copy this message and send it to the AI.</strong>
          <pre class="msg" id="msg"></pre>
          <div class="copy"><button class="btn main" id="copy" type="button">Copy the message</button><span role="status" id="copied"></span></div>
        </li>
        <li><strong>Look at what it made.</strong> If something isn't what you wanted, add a line to your description that says what you did want. Then send the whole message again in a new chat.</li>
      </ol>
    </div>
  </section>

  <section class="part" id="explorer" aria-labelledby="exp-h">
    <div class="text">
      <h2 id="exp-h">Canon's own description</h2>
      <p>We wrote a description of Canon too, and an AI built this website from it. A bigger description like this one is a set of pages that link to each other. You can read all of them here.</p>
    </div>
    <div id="reader">
      <div class="bar">
        <nav aria-label="Where this page is in the tree"><ol class="crumbs" id="crumbs"></ol></nav>
        <a href="#tree" id="to-tree">See the whole tree</a>
      </div>
      <article id="article"></article>
    </div>
    <div class="block" id="tree">
      <h3>The whole tree</h3>
      <nav class="tree" id="tree-list" aria-label="All the pages"></nav>
    </div>
    <div class="block" id="packs">
      <div class="text">
        <h3>Packs</h3>
        <p>A pack is a page that many projects can reuse. Some describe a programming language, some describe a style, and some describe a feature such as signing in.</p>
      </div>
      <div class="shelf" id="shelf"></div>
    </div>
  </section>
</main>

<script type="application/json" id="pages">{}</script>
<script>
(function(){
'use strict';
const $=id=>document.getElementById(id);
const esc=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

/* ---------- The example ---------- */
// [depth, parent line number (0 = the first sentence), text]
const LINES=[null,
 [0,0,'It says whether the bakery is open.'],
 [1,1,'In the rain, the sign says exactly OPEN. Firm.'],
 [2,2,"The baker's dog reads the sign. It is the only word he knows."],
 [1,1,'It treats the rain as good news.'],
 [0,0,'It shows what is in the oven.'],
 [1,5,'Puddle buns.'],
 [2,6,'Round, with a dip in the middle for the jam.'],
 [1,5,'Thunder loaf.'],
 [2,8,'You can hear the crust from the street.'],
 [1,5,'Drizzle cake, obviously.'],
 [0,0,'It tells you how to get there.'],
 [1,11,'By puddle, never by map.'],
 [2,12,'The last puddle is shaped like a duck.']];
const COUNT=LINES.length-1;
let has=new Set(),seed=0,choosing=false,timer=0;
// Every guess moves on by one each time the site is built again.
const pick=(list,off)=>list[(seed+(off||0))%list.length];
const svg=(box,inner,cls)=>`<svg viewBox="0 0 ${box}" aria-hidden="true"${cls?` class="${cls}"`:''}><g stroke="var(--k)" stroke-width="2" stroke-linejoin="round" stroke-linecap="round">${inner}</g></svg>`;

function scene(){
  const v=seed%3,x=[130,40,220][v];
  let rain='';
  for(let i=0;i<34;i++){const a=(i*47)%400,b=36+(i*31)%88;rain+=`M${a} ${b}l-5 13`}
  const cloud='M20 40a16 16 0 0 1 4-31 24 24 0 0 1 44-4 18 18 0 0 1 22 35z';
  const roof=['<path d="M-8 62L70 22 148 62z" fill="var(--a)"/>','<path d="M-6 48h152v14h-152z" fill="var(--a)"/>','<path d="M0 62a70 38 0 0 1 140 0z" fill="var(--a)"/>'][v];
  let awn='';
  for(let i=0;i<7;i++)awn+=`<path d="M${i*20} 72h20v12a10 7 0 0 1-20 0z" fill="var(${i%2?'--p':'--a'})"/>`;
  const door=[104,12,58][v],win=[14,54,-1][v];
  const glass=win<0?'<path d="M10 97h38v26h-38zM92 97h38v26h-38z" fill="var(--crust)"/>':`<path d="M${win} 97h72v26h-72z" fill="var(--crust)"/><path d="M${win+12} 122q12-18 24 0zM${win+38} 122q12-18 24 0z" fill="var(--wall)"/>`;
  return svg('400 160',`<path d="M0 0h400v160H0z" fill="var(--sky)" stroke="none"/><path d="M0 142h400v18H0z" fill="var(--water)" stroke="none"/><path d="${rain}" fill="none" stroke="var(--water)"/><g fill="var(--p)"><path d="${cloud}" transform="translate(${[14,240,60][v]} 14)"/><path d="${cloud}" transform="translate(${[290,150,-10][v]} 20) scale(.8)"/></g><g transform="translate(${x} 2)"><path d="M0 62h140v80H0z" fill="var(--wall)"/>${roof}${glass}<path d="M${door} 97h26v45h-26z" fill="var(--a)"/>${awn}</g>`,'scene g');
}
function signBoard(){
  const firm=has.has(2),t=firm?'OPEN':pick(['Come in',"We're here",'Baking now']);
  return `<svg viewBox="0 0 200 84" role="img" aria-label="A sign that says ${esc(t)}"><path d="M30 26L100 4l70 22" fill="none" stroke="var(--k)" stroke-width="2"/><rect x="12" y="25" width="176" height="55" rx="4" fill="var(--a)" stroke="var(--k)" stroke-width="3"/><text x="100" y="${firm?67:62}" text-anchor="middle" font-size="${firm?42:25}" font-weight="700" fill="var(--p)">${esc(t)}</text></svg>`;
}
function dog(){
  return svg('100 90',`<path d="M76 74q18-4 13-24" fill="none" stroke-width="6"/><path d="M38 86c-2-28 6-42 21-42s24 20 22 42z" fill="var(--crust)"/>${pick(['<ellipse cx="66" cy="64" rx="8" ry="7" fill="var(--a)"/>','','<path d="M56 86q12-20 25-8v8z" fill="var(--p)"/>'])}<path d="M48 86V64" fill="none"/><ellipse cx="25" cy="36" rx="11" ry="8" fill="var(--p)"/><ellipse cx="42" cy="31" rx="17" ry="15" fill="var(--crust)"/><path d="M50 19q15 5 10 28-12-4-14-22z" fill="var(--a)"/><circle cx="15" cy="33" r="3" fill="var(--k)"/><circle cx="36" cy="27" r="2" fill="var(--k)"/>`);
}
const LOAF='<path d="M12 56V32q0-18 38-18t38 18v24z" fill="var(--crust)"/>';
const DRAW={
  loaf:()=>svg('100 64',LOAF+'<path d="M32 22l-6 12M52 19l-6 13M72 22l-6 12" fill="none"/>'),
  round:()=>svg('100 64','<ellipse cx="50" cy="36" rx="30" ry="21" fill="var(--crust)"/><path d="M38 28h1M52 24h1M62 34h1M46 40h1" stroke-width="4"/>'),
  bun:()=>has.has(7)
    ?svg('100 64','<ellipse cx="50" cy="35" rx="38" ry="25" fill="var(--crust)"/><ellipse cx="50" cy="32" rx="22" ry="13" fill="var(--wall)"/><ellipse cx="50" cy="34" rx="17" ry="9" fill="var(--jam)"/><path d="M42 32q5-4 10-3" fill="none" stroke="var(--p)"/>')
    :svg('100 64',pick(['<rect x="24" y="12" width="52" height="42" rx="7" fill="var(--crust)"/>','<rect x="8" y="22" width="84" height="26" rx="13" fill="var(--crust)"/>','<g fill="var(--crust)"><ellipse cx="37" cy="34" rx="24" ry="13" transform="rotate(28 37 34)"/><ellipse cx="63" cy="34" rx="24" ry="13" transform="rotate(-28 63 34)"/></g>'])),
  thunder:()=>svg('100 64',LOAF+'<path d="M56 17L40 36h13l-8 16" fill="none" stroke-width="4"/>'+(has.has(9)?'<path d="M9 13L3 6M30 8l-3-7M50 7V1M70 8l3-7M91 13l6-7M6 36H1M94 36h5" fill="none" stroke="var(--a)" stroke-width="3"/>':'')),
  cake:()=>svg('100 64','<path d="M17 24h66v32H17z" fill="var(--crust)"/><path d="M14 14h72v12q-6 12-12 0-6 20-12 0-6 10-12 0-6 20-12 0-6 10-12 0-6 14-12 0z" fill="var(--p)"/>')
};
function item(line,draw,name,note,price){
  return `<div class="item"${line?` data-l="${line}"`:''}>${draw==='bun'&&!has.has(7)?`<span class="g" style="flex:none">${DRAW.bun()}</span>`:DRAW[draw]()}<div><strong${line?'':' class="g"'}>${name}</strong>${note}</div><span class="g">${price}</span></div>`;
}
function siteHTML(){
  let h=`<div class="in"><h4 class="name g">${esc(pick(['Puddle & Crust','The Wet Loaf','Cloudburst Bakery','Umbrella Bakehouse']))}</h4><p class="tag g">${pick(['We only open when it rains.','If it rains, we bake. If it is dry, we are shut.','No rain, no bread.'])}</p>${scene()}`;
  if(has.has(1)){
    h+=`<section data-l="1"><div class="sign-row"><div class="sign${has.has(2)?'':' g'}" data-l="2">${signBoard()}</div>`;
    if(has.has(3))h+=`<div class="dog" data-l="3">${dog()}<p>Our dog can read the sign. It is the only word he knows.</p></div>`;
    h+='</div>';
    h+=has.has(4)
      ?`<div class="news" data-l="4">${svg('60 60','<path d="M6 30a24 22 0 0 1 48 0q-6-6-12 0-6-6-12 0-6-6-12 0-6-6-12 0z" fill="var(--a)"/><path d="M30 28v20q0 7 7 6" fill="none" stroke-width="3"/>')}<p class="g">${pick(['Good news: it is pouring!','Lovely weather today: rain, all day long!','Wonderful forecast: rain until Friday!'])}</p></div>`
      :`<p class="weather g">${pick(['Weather today: rain.','It is raining, so the shop is open today.','Rain is falling. The shop is open.'])}</p>`;
    h+='</section>';
  }
  if(has.has(5)){
    h+=`<section data-l="5"><h5 class="g">${pick(['In the oven','Baking now','Out of the oven soon'])}</h5>`;
    const listed=has.has(6)||has.has(8)||has.has(10);
    if(!listed){
      const p=pick([['Rye bread','Oat biscuits'],['White loaf','Cheese scones'],['Soda bread','Ginger biscuits']]);
      h+=item(0,'loaf',p[0],'',pick(['£3.20','£4.00','£2.90']))+item(0,'round',p[1],'',pick(['£1.10','£1.75','90p']));
    }
    if(has.has(6))h+=item(6,'bun','Puddle buns',has.has(7)?'<small data-l="7">Round, with a dip in the middle for the jam.</small>':'',pick(['£1.80','£2.25','£1.50']));
    if(has.has(8))h+=item(8,'thunder','Thunder loaf',has.has(9)?'<small data-l="9">CRACK! You can hear the crust from the street.</small>':'',pick(['£4.10','£3.60','£4.75']));
    if(has.has(10))h+=item(10,'cake','Drizzle cake','<small>Obviously.</small>',pick(['£2.60','£3.00','£2.20']));
    h+='</section>';
  }
  if(has.has(11)){
    h+=`<section data-l="11"><h5 class="g">${pick(['How to get here','Find us','The way to the bakery'])}</h5>`;
    if(!has.has(12)){
      const pin=pick([[92,46],[206,64],[150,30]]);
      h+=`<div class="trail g"><p>${pick(['12 Mill Lane, behind the station.','3 Harbour Street, next to the bank.','40 Church Road, opposite the school.'])}</p>${svg('300 110',`<path d="M2 2h296v106H2z" fill="var(--wall)"/><path d="M2 74h296M118 2v106M2 26l296 22M232 2v106" fill="none" stroke="var(--p)" stroke-width="10"/><path d="M${pin[0]} ${pin[1]+24}q-14-18-14-26a14 14 0 0 1 28 0q0 8-14 26z" fill="var(--a)"/><circle cx="${pin[0]}" cy="${pin[1]-2}" r="4" fill="var(--p)"/>`)}</div>`;
    }else{
      const duck=has.has(13);
      const last=duck
        ?'<path d="M212 62q12 6 24 4 14 0 17-7-9-5-9-15a16 15 0 0 1 31-3l15 5-13 7q-2 6-6 9 12 8 6 20-8 15-35 15-32-2-30-35z" fill="var(--water)"/><circle cx="262" cy="41" r="2.5" fill="var(--k)"/><path d="M232 80q12 7 24-1" fill="none"/>'
        :'<ellipse cx="248" cy="70" rx="36" ry="17" fill="var(--water)"/><path d="M234 68q12-6 24 0" fill="none"/>';
      h+=`<div class="trail" data-l="12"><p>Come by puddle. We don't have a map.</p><p class="g">${pick(['Start at the big puddle by the post office and splash left.','Start at the bus stop puddle and keep to the wet side.','Start at the puddle under the bridge and go uphill.'])}</p><div data-l="13">${svg('300 110',`<g fill="var(--water)"><ellipse cx="32" cy="82" rx="26" ry="13"/><ellipse cx="92" cy="48" rx="20" ry="10"/><ellipse cx="156" cy="78" rx="24" ry="12"/></g><path d="M22 80q8-5 16 0M85 46q6-4 13 0M147 76q8-5 16 0" fill="none"/><path d="M52 66l14-8M116 58l14 8M184 74h12" fill="none" stroke-dasharray="3 6"/>${last}`)}${duck?'<p>The last puddle is shaped like a duck. You have arrived.</p>':''}</div></div>`;
    }
    h+='</section>';
  }
  return h+'</div>';
}
function noteText(){
  const n=["the bakery's name",'what the shop looks like'];
  if(!has.has(1))n.push('whether it is open today');
  else if(!has.has(2))n.push('what the sign says');
  if(!has.has(5))n.push('what it sells');
  else{
    if(!has.has(6)&&!has.has(8)&&!has.has(10))n.push('what is in the oven');
    if(has.has(6)&&!has.has(7))n.push('what shape the buns are');
    n.push('the prices');
  }
  if(!has.has(11))n.push('how to get there');
  else if(!has.has(12))n.push('the address');
  else n.push('where the first puddle is');
  return 'Not mentioned yet, so the AI would have to make it up: '+n.slice(0,-1).join(', ')+' and '+n[n.length-1]+'.';
}
function drawLines(fresh){
  let h='';
  for(let i=1;i<=COUNT;i++){
    const [d,parent,t]=LINES[i];
    if(has.has(i))h+=`<li style="--d:${d}" data-n="${i}"${i===fresh?' class="new"':''}>${esc(t)}</li>`;
    else if(choosing&&(!parent||has.has(parent)))h+=`<li class="pick" style="--d:${d}"><button type="button" data-add="${i}"><span class="sr">Add: </span>+ ${esc(t)}</button></li>`;
  }
  $('lines').innerHTML=h;
  const done=has.size===COUNT;
  $('add').textContent=done?'All lines added':'Add the next line';
  $('add').setAttribute('aria-disabled',done);
  $('choose').hidden=done;
  $('restart').hidden=!done;
  $('choose').setAttribute('aria-pressed',choosing);
}
function drawSite(){$('site').innerHTML=siteHTML();$('note').textContent=noteText()}
// Scroll a panel, never the page, so that an element inside it shows.
function show(panel,el){
  if(!el)return;
  const p=panel.getBoundingClientRect(),e=el.getBoundingClientRect(),room=panel.clientHeight;
  const gap=e.height+16<room?(room-e.height)/2:8;
  panel.scrollTop+=e.top-p.top-gap;
}
function keepInView(first){
  const nav=document.querySelector('.nav').offsetHeight+6;
  const top=first.getBoundingClientRect().top-nav;
  const over=Math.max($('site').getBoundingClientRect().bottom,$('desc').getBoundingClientRect().bottom)+6-innerHeight;
  if(top<0)scrollBy(0,top);
  else if(over>0)scrollBy(0,Math.min(over,top));
}
function markThem(els){
  clearTimeout(timer);
  els.forEach(e=>e.classList.add('mark'));
  timer=setTimeout(()=>{document.querySelectorAll('#site .mark').forEach(e=>e.classList.remove('mark'));document.querySelectorAll('#lines .new').forEach(e=>e.classList.remove('new'))},2600);
}
function addLine(n){
  has.add(n);drawLines(n);drawSite();
  let el=$('site').querySelector(`[data-l="${n}"]`);
  if(n===7||n===9)el=el.closest('.item');
  markThem([el]);
  show($('desc'),$('lines').querySelector(`[data-n="${n}"]`));
  show($('site'),el);
  keepInView($('add-row'));
  $('said').textContent='Added: '+LINES[n][2]+' The website has changed.';
}
$('add').onclick=()=>{for(let i=1;i<=COUNT;i++)if(!has.has(i))return addLine(i)};
$('choose').onclick=()=>{
  choosing=!choosing;drawLines();
  if(choosing){show($('desc'),$('lines').querySelector('button'));keepInView($('add-row'))}
};
$('lines').onclick=e=>{
  const b=e.target.closest('button');if(!b)return;
  addLine(+b.dataset.add);
  const next=$('lines').querySelector('button')||$('restart');
  next.focus({preventScroll:true});
};
$('restart').onclick=()=>{
  has=new Set();choosing=false;drawLines();drawSite();
  $('site').scrollTop=$('desc').scrollTop=0;
  keepInView($('add-row'));$('add').focus({preventScroll:true});
  $('said').textContent='Back to the first sentence.';
};
$('again').onclick=()=>{
  seed++;drawSite();$('site').scrollTop=0;
  markThem([...document.querySelectorAll('#site .g')]);
  const s=$('site').getBoundingClientRect(),nav=document.querySelector('.nav').offsetHeight+6;
  if(s.top<nav)scrollBy(0,s.top-nav);
  $('said').textContent='Built again. The parts the description does not mention have changed.';
};
document.querySelectorAll('[name=style]').forEach(r=>{
  const set=()=>{if(r.checked)$('site').dataset.style=r.value};
  r.onchange=set;set();
});
drawLines();drawSite();

/* ---------- Try it ---------- */
const message=()=>`Please build this:\n\n${$('idea').value.trim()||'[your description]'}\n\nIf I haven't mentioned something, decide for yourself. Give me one HTML file that I can open in a browser.`;
const refresh=()=>{$('msg').textContent=message();$('copied').textContent=''};
$('idea').oninput=refresh;refresh();
$('copy').onclick=async()=>{
  if(!$('idea').value.trim()){$('copied').textContent='Write a description first.';$('idea').focus();return}
  let ok=false;
  try{await navigator.clipboard.writeText(message());ok=true}catch(e){
    const t=document.createElement('textarea');
    t.value=message();t.style.cssText='position:fixed;top:0;left:0;opacity:0';
    document.body.append(t);t.select();
    try{ok=document.execCommand('copy')}catch(e2){}
    t.remove();$('copy').focus({preventScroll:true});
  }
  if(!ok){const r=document.createRange();r.selectNodeContents($('msg'));const s=getSelection();s.removeAllRanges();s.addRange(r)}
  $('copied').textContent=ok?'Copied.':'Your browser blocked copying. The message is selected, so you can copy it yourself.';
};

/* ---------- The explorer ---------- */
const TOP='canon.md',REPO='https://github.com/JKershaw/canon-research/blob/main/canon/tree/';
let pages={};
try{pages=JSON.parse($('pages').textContent)||{}}catch(e){}
const isPage=p=>Object.prototype.hasOwnProperty.call(pages,p);
const linesOf=p=>String(pages[p]).replace(/\r\n?/g,'\n').replace(/\t/g,'    ').split('\n');
const folder=p=>p.slice(0,p.lastIndexOf('/')+1);
const address=p=>'#/'+encodeURI(p);

function resolve(from,href){
  let h=href.split('#')[0];
  if(!h)return from;
  try{h=decodeURIComponent(h)}catch(e){}
  const out=[];
  for(const s of (folder(from)+h).split('/')){
    if(s==='..')out.pop();else if(s&&s!=='.')out.push(s);
  }
  return out.join('/');
}
const isWeb=h=>/^([a-z][a-z0-9+.-]*:|\/\/)/i.test(h);
function target(from,href){
  if(isWeb(href))return /^(https?:|mailto:|\/\/)/i.test(href)?href:null;
  const p=resolve(from,href);
  return isPage(p)?address(p):REPO+folder(from)+href;
}
function inline(s,from,plain){
  const re=/(`+)([\s\S]*?[^`])\1(?!`)|\[((?:[^\[\]]|\[[^\[\]]*\])*)\]\(([^()\s]*(?:\([^()\s]*\)[^()\s]*)*)\)|\*\*([\s\S]+?)\*\*(?!\*)|\*([^\s*](?:[\s\S]*?[^\s*])?)\*|\b__([\s\S]+?)__\b|\b_([^\s_](?:[\s\S]*?[^\s_])?)_\b/g;
  let out='',at=0,m;
  while((m=re.exec(s))){
    out+=esc(s.slice(at,m.index));at=re.lastIndex;
    if(m[1])out+=`<code>${esc(m[2].replace(/^ (.+) $/,'$1'))}</code>`;
    else if(m[3]!==undefined){
      const t=inline(m[3],from,true),u=plain?null:target(from,m[4]);
      out+=u?`<a href="${esc(u)}">${t}</a>`:t;
    }
    else if(m[5]||m[7])out+=`<strong>${inline(m[5]||m[7],from,plain)}</strong>`;
    else out+=`<em>${inline(m[6]||m[8],from,plain)}</em>`;
  }
  return out+esc(s.slice(at));
}
const START=/^ {0,3}(#{1,6}\s|>|[-*+]\s|\d+[.)]\s)/;
const ITEM=/^ {0,3}([-*+]|\d+[.)])\s+(.*)$/;
const indent=s=>s.length-s.trimStart().length;
const tableAt=(L,i)=>L[i].includes('|')&&i+1<L.length&&/^[\s|:-]+$/.test(L[i+1])&&L[i+1].includes('-')&&L[i+1].includes('|');
const cells=s=>s.trim().replace(/^\|/,'').replace(/\\\|/g,'\u0000').replace(/\|$/,'').split('|').map(c=>c.replace(/\u0000/g,'|').trim());
function blocks(L,from){
  let out='',i=0,m;
  while(i<L.length){
    const s=L[i];
    if(!s.trim()){i++;continue}
    if((m=/^ {0,3}(#{1,6})\s+(.*)$/.exec(s))){
      const n=Math.min(6,m[1].length+2);
      out+=`<h${n}>${inline(m[2].trim(),from)}</h${n}>`;i++;continue;
    }
    if(/^ {0,3}>/.test(s)){
      const q=[];
      while(i<L.length&&/^ {0,3}>/.test(L[i]))q.push(L[i++].replace(/^ {0,3}> ?/,''));
      out+=`<blockquote>${blocks(q,from)}</blockquote>`;continue;
    }
    if((m=ITEM.exec(s))){
      const num=/\d/.test(m[1]),w=num?3:2,first=parseInt(m[1],10);
      const same=t=>{const x=ITEM.exec(t);return x&&/\d/.test(x[1])===num?x:null};
      let items='',t;
      while(i<L.length&&(t=same(L[i]))){
        const it=[t[2]];i++;
        while(i<L.length){
          const c=L[i];
          if(!c.trim()){
            let j=i;while(j<L.length&&!L[j].trim())j++;
            if(j<L.length&&indent(L[j])>=w){it.push('');i=j;continue}
            break;
          }
          if(indent(c)>=w){it.push(c.slice(w));i++;continue}
          if(START.test(c))break;
          it.push(c.trim());i++;
        }
        items+=`<li>${blocks(it,from)}</li>`;
        let j=i;while(j<L.length&&!L[j].trim())j++;
        if(j<L.length&&same(L[j]))i=j;
      }
      out+=num?`<ol${first!==1?` start="${first}"`:''}>${items}</ol>`:`<ul>${items}</ul>`;
      continue;
    }
    if(tableAt(L,i)){
      const row=(c,tag)=>'<tr>'+c.map(x=>`<${tag}>${inline(x,from)}</${tag}>`).join('')+'</tr>';
      const head=row(cells(L[i]),'th');let body='';i+=2;
      while(i<L.length&&L[i].trim()&&L[i].includes('|'))body+=row(cells(L[i++]),'td');
      out+=`<div class="table" tabindex="0" role="region" aria-label="Table"><table><thead>${head}</thead><tbody>${body}</tbody></table></div>`;
      continue;
    }
    const p=[s.trim()];i++;
    while(i<L.length&&L[i].trim()&&!START.test(L[i])&&!tableAt(L,i))p.push(L[i++].trim());
    out+=`<p>${inline(p.join('\n'),from)}</p>`;
  }
  return out;
}
function titleOf(p){
  const t=linesOf(p).find(l=>/^#\s+/.test(l));
  return t?inline(t.replace(/^#\s+/,'').trim(),p,true):esc(p);
}
function opening(p){
  const L=linesOf(p),got=[];
  for(let i=L.findIndex(l=>/^#\s+/.test(l))+1;i<L.length;i++){
    const l=L[i];
    if(!l.trim()){if(got.length)break;continue}
    if(START.test(l)){if(got.length||/^#/.test(l))break;continue}
    if(!got.length&&/^\s/.test(l))continue;
    got.push(l.trim());
  }
  return inline(got.join(' '),p,true);
}
function linksIn(text,from){
  const out=[],re=/\[(?:[^\[\]]|\[[^\[\]]*\])*\]\(([^()\s]+)\)/g;let m;
  text=text.replace(/(`+)[\s\S]*?[^`]\1(?!`)/g,'');
  while((m=re.exec(text)))if(!isWeb(m[1])){const p=resolve(from,m[1]);if(isPage(p))out.push(p)}
  return out;
}
// The first page found to link to a page is its parent, one level at a time.
const parent={},kids={},seen=new Set();
if(isPage(TOP)){
  const queue=[TOP];seen.add(TOP);
  while(queue.length){
    const p=queue.shift();kids[p]=[];
    for(const c of linksIn(linesOf(p).join('\n'),p))if(!seen.has(c)){seen.add(c);parent[c]=p;kids[p].push(c);queue.push(c)}
  }
}
const empty=!Object.keys(pages).length;
const branch=p=>`<li><a href="${esc(address(p))}" data-page="${esc(p)}">${titleOf(p)}</a>${(kids[p]||[]).length?`<ul>${kids[p].map(branch).join('')}</ul>`:''}</li>`;
(function drawTree(){
  if(empty){$('tree').hidden=true;$('to-tree').hidden=true;$('shelf').innerHTML='<p>The packs are added when this website is published.</p>';return}
  const loose=Object.keys(pages).filter(p=>!seen.has(p));
  $('tree-list').innerHTML=(isPage(TOP)?`<ul>${branch(TOP)}</ul>`:'')+(loose.length?`<h4 style="margin-top:1.5rem">Pages that no other page links to</h4><ul>${loose.map(branch).join('')}</ul>`:'');
  if(!isPage('packs.md')){$('packs').hidden=true;return}
  const groups=[{name:'',list:[]}],used=new Set();
  for(const l of linesOf('packs.md')){
    const h=/^#{2,6}\s+(.*)$/.exec(l);
    if(h)groups.push({name:inline(h[1].trim(),'packs.md',true),list:[]});
    for(const p of linksIn(l,'packs.md'))if(p.startsWith('packs/')&&!used.has(p)){used.add(p);groups[groups.length-1].list.push(p)}
  }
  $('shelf').innerHTML=groups.filter(g=>g.list.length).map(g=>(g.name?`<h4>${g.name}</h4>`:'')+'<ul>'+g.list.map(p=>`<li><a href="${esc(address(p))}">${titleOf(p)}</a><p>${opening(p)}</p></li>`).join('')+'</ul>').join('');
})();

let current=TOP;
function openPage(p,go){
  current=p;
  const ok=isPage(p),art=$('article');
  let trail=[];
  if(ok){
    for(let x=p;x;x=parent[x])trail.unshift(x);
    if(trail[0]!==TOP&&isPage(TOP))trail.unshift(TOP);
    art.innerHTML=blocks(linesOf(p),p);
  }else if(empty){
    art.innerHTML="<h3>The pages aren't here yet</h3><p>They are added when this website is published.</p>";
  }else{
    trail=isPage(TOP)?[TOP]:[];
    art.innerHTML=`<h3>There is no page here</h3><p>Nothing was found at <code>${esc(p)}</code>. The address may be mistyped, or the page may have moved.</p><p><a href="${address(TOP)}">Go to the top page, Canon</a></p>`;
  }
  $('crumbs').innerHTML=trail.map((x,i)=>i===trail.length-1&&ok?`<li><span aria-current="page">${titleOf(x)}</span></li>`:`<li><a href="${esc(address(x))}">${titleOf(x)}</a></li>`).join('')+(ok||empty?'':'<li><span>Not found</span></li>');
  document.querySelectorAll('#tree-list a').forEach(a=>{
    if(a.dataset.page===p)a.setAttribute('aria-current','page');else a.removeAttribute('aria-current');
  });
  const h=art.querySelector('h3');
  document.title=go&&h&&h.textContent!=='Canon'?h.textContent+' - Canon':'Canon';
  if(go){
    if(h){h.tabIndex=-1;h.focus({preventScroll:true})}
    $('reader').scrollIntoView({block:'start',behavior:'instant'});
  }
}
function route(){
  const h=location.hash;
  if(h.startsWith('#/')){
    let p=h.slice(2);
    try{p=decodeURIComponent(p)}catch(e){}
    openPage(p||TOP,true);
  }else{
    // Remember which page was open, so the back button restores it.
    const st=history.state;
    if(st&&st.page){if(st.page!==current)openPage(st.page,false)}
    else try{history.replaceState({page:current},'')}catch(e){}
  }
}
addEventListener('hashchange',route);
document.addEventListener('click',e=>{
  const a=e.target.closest&&e.target.closest('a[href^="#/"]');
  if(a&&a.getAttribute('href')===location.hash&&!e.ctrlKey&&!e.metaKey&&!e.shiftKey){e.preventDefault();route()}
});
openPage(TOP,false);
route();
})();
</script>
</body>
</html>
```
