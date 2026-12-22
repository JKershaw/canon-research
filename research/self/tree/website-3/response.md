```html
<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Canon: software, kept as words</title>
<meta name="description" content="Canon is software kept as words. Say what a thing is, and a builder can make it. Try it on a bakery that only opens when it rains.">
<meta name="color-scheme" content="light dark">
<style>
:root{
  --bg:#f8f3ea; --band:#efe7d9; --card:#fffcf6; --ink:#28231c; --soft:#5f564a; --rule:#d6cab6;
  --accent:#1c5a75; --on-accent:#fff; --glow:#d3e6ee;
  --nav:3.5rem;
  --sans:Seravek,"Gill Sans Nova",Ubuntu,Calibri,"DejaVu Sans",system-ui,sans-serif;
  --serif:"Iowan Old Style","Palatino Linotype",Palatino,"URW Palladio L",Georgia,serif;
}
@media (prefers-color-scheme:dark){:root{
  --bg:#1c1916; --band:#26221d; --card:#2a2621; --ink:#f3ecdf; --soft:#c0b5a3; --rule:#4b4338;
  --accent:#93cbe2; --on-accent:#10232c; --glow:#24414e;
}}
*{box-sizing:border-box}
html{scroll-padding-top:calc(var(--nav) + 1rem);-webkit-text-size-adjust:100%}
body{margin:0;background:var(--bg);color:var(--ink);font:1.125rem/1.6 var(--sans)}
h1,h2,h3,h4,h5,h6{line-height:1.2;text-wrap:balance;margin:0 0 .6em}
h1,h2{font-family:var(--serif);font-weight:600}
h1{font-size:clamp(2.1rem,5.5vw,3.5rem);letter-spacing:-.01em}
h2{font-size:clamp(1.7rem,3.6vw,2.4rem)}
p{margin:0 0 1em;max-width:62ch}
a{color:var(--accent);text-underline-offset:.18em}
:focus-visible{outline:3px solid var(--accent);outline-offset:3px;border-radius:3px}
.wrap{width:min(100% - 2.5rem,72rem);margin-inline:auto}
.vh{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
.skip{position:absolute;left:1rem;top:-5rem;background:var(--card);padding:.6rem 1rem;z-index:20}
.skip:focus{top:.5rem}
.small{font-size:1rem;color:var(--soft)}

.nav{position:sticky;top:0;z-index:10;background:var(--bg);border-bottom:1px solid var(--rule)}
.nav .wrap{display:flex;align-items:center;justify-content:space-between;height:var(--nav)}
.nav a{display:inline-flex;align-items:center;min-height:2.75rem;color:var(--ink);text-decoration:none}
.nav a:hover{text-decoration:underline}
.nav .brand{font:600 1.35rem var(--serif)}
.nav nav{display:flex;gap:clamp(.9rem,4vw,2rem)}

.intro{padding:clamp(2.5rem,7vw,5rem) 0 clamp(2rem,4vw,3rem)}
.intro p{font-size:1.3rem;line-height:1.5;margin:0}
.part{padding:clamp(4.5rem,10vw,8rem) 0}
#example{padding-top:0}
.band{background:var(--band)}

.btn{font:inherit;font-size:1rem;line-height:1.2;min-height:2.75rem;padding:.55rem 1rem;border-radius:.5rem;border:1px solid var(--accent);background:transparent;color:var(--accent);cursor:pointer}
.btn.main{background:var(--accent);color:var(--on-accent)}
.btn:hover{text-decoration:underline}

/* the example */
.bench{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:clamp(2rem,5vw,4rem);align-items:start;margin-top:2rem}
.words h3{font:600 1.5rem var(--serif)}
.tree,.tree ul{list-style:none;margin:0;padding:0}
.tree ul{margin-left:.55rem;padding-left:.8rem;border-left:1px solid var(--rule)}
.line{font:1.15rem/1.4 var(--serif);display:flex;gap:.75rem;justify-content:space-between;align-items:baseline;width:100%;text-align:left;padding:.55rem .5rem;border:0;border-radius:.35rem;background:none;color:inherit}
button.line{cursor:pointer}
button.line:hover{background:var(--band)}
.line .chip{font:.9rem/1.3 var(--sans);color:var(--accent);white-space:nowrap}
.line.new{background:var(--glow)}
.bar{position:sticky;bottom:0;display:flex;flex-wrap:wrap;gap:.6rem;padding:.8rem 0;background:var(--bg);z-index:1}
.note{border-top:1px solid var(--rule);padding-top:1rem;margin-top:.5rem}
.note p{font-size:1rem;margin-bottom:.6em}

.pane{position:sticky;top:calc(var(--nav) + 1rem);min-width:0}
.looks{border:0;padding:0;margin:0 0 .75rem;display:flex;gap:.4rem;min-width:0}
.looks label{position:relative;flex:1 1 auto;display:flex}
.looks input{position:absolute;opacity:0;inset:0;width:100%;height:100%;margin:0;cursor:pointer}
.looks span{flex:1;display:grid;place-items:center;text-align:center;min-height:2.75rem;padding:.3rem .5rem;border:1px solid var(--rule);border-radius:.5rem;font-size:1rem;line-height:1.15}
.looks input:checked+span{background:var(--accent);color:var(--on-accent);border-color:var(--accent)}
.looks input:focus-visible+span{outline:3px solid var(--accent);outline-offset:2px}
.stage{container-type:inline-size;overflow:auto;max-height:calc(100vh - var(--nav) - 6rem);max-height:calc(100dvh - var(--nav) - 6rem);border-radius:.6rem}

/* what is built, shared by every look */
.built{--sky:#dbe7ea;--wall:#f3e3c8;--line:#3a3128;--crust:#cf9450;--crust2:#925c28;--water:#4f93b3;--paper:#fffdf8;--hl:#d3e6ee;--hlline:#1c5a75;color:var(--fg)}
.built h4,.built h5,.built p,.built ul{margin:0;padding:0}
.built p{max-width:none}
.built svg{display:block;width:100%;height:auto}
.built section,.built header{border-radius:.3rem}
.built ul{list-style:none}
.item{display:grid;grid-template-columns:5.6rem 1fr auto;gap:.8rem;align-items:center;padding:.4rem;border-radius:.3rem}
.built .new{background:var(--hl);outline:3px solid var(--hlline);outline-offset:1px}
.sign.alone svg{max-width:15rem;margin-inline:auto}
.news{display:grid;grid-template-columns:4.5rem 1fr;gap:.9rem;align-items:center}

.built[data-look=calm]{--fg:var(--ink);background:var(--card);border:1px solid var(--rule);border-radius:.6rem;padding:1.25rem;display:grid;gap:1.4rem;font:1.05rem/1.45 var(--sans)}
.calmname,.built[data-look=calm] h4{font:600 1.9rem/1.15 var(--serif)}
.built[data-look=calm] h5{font:600 1.25rem/1.2 var(--serif);margin-bottom:.4rem}
.built[data-look=calm] .shop svg{border-radius:.4rem}
@media (prefers-color-scheme:dark){.built[data-look=calm]{--sky:#33464f;--wall:#d8c5a4;--line:#e9dfcf;--hl:#24414e;--hlline:#93cbe2;--paper:#fbf5e9}}

.built[data-look=poster]{--fg:#1b1140;--sky:#ff8fb8;--wall:#fff;--line:#1b1140;--crust:#ff8a1c;--crust2:#b3121b;--water:#1557d6;--hl:#fff;--hlline:#1557d6;background:#ffd426;border:10px solid #c4121b;outline:4px solid #1b1140;outline-offset:-14px;padding:1.3rem;display:grid;gap:1.2rem;text-transform:uppercase;font:1.2rem/1.15 Impact,Haettenschweiler,"Arial Narrow Bold","Franklin Gothic Bold",sans-serif;letter-spacing:.02em}
.built[data-look=poster] header{text-align:center}
.built[data-look=poster] h4{font-weight:400;font-size:clamp(2.6rem,17cqw,6rem);line-height:.92;color:#b80f18;overflow-wrap:anywhere;margin-bottom:.12em}
.built[data-look=poster] h5{font-weight:400;font-size:clamp(1.8rem,10cqw,3.4rem);line-height:1;background:#b80f18;color:#fff;text-align:center;padding:.15em .2em;margin-bottom:.3em}
.built[data-look=poster] section:not(.news){border:5px solid #1b1140;padding:.5rem}
.built[data-look=poster] .news{background:#143a9e;color:#fff;padding:.8rem;font-size:1.7rem}
.built[data-look=poster] .name{font-size:1.6rem}
.built[data-look=poster] .price{font-size:1.7rem;color:#b80f18}
.built[data-look=poster] section>p{text-align:center;font-size:1.35rem;padding-top:.3rem}
.built[data-look=poster] .news.new p{color:#fff}
.built[data-look=poster] .news.new{outline-color:#fff}

.built[data-look=receipt]{--fg:#222;--sky:#fff;--wall:#fff;--line:#222;--crust:#ddd;--crust2:#555;--water:#bbb;--hl:#e8e8e8;--hlline:#222;--paper:#fff;background:#fdfdfb;width:min(100%,19.5rem);margin-inline:auto;padding:1.2rem 1rem;border:1px solid #bbb;border-block:3px dashed #999;font:.95rem/1.4 ui-monospace,"Cascadia Mono",Menlo,Consolas,"DejaVu Sans Mono",monospace}
.built[data-look=receipt] svg{filter:grayscale(1)}
.built[data-look=receipt] header{text-align:center}
.built[data-look=receipt] h4,.built[data-look=receipt] h5{font:inherit;font-weight:700;text-transform:uppercase}
.built[data-look=receipt] section{border-top:2px dashed #888;border-radius:0;margin-top:.7rem;padding:.7rem 0}
.built[data-look=receipt] .shop svg,.built[data-look=receipt] .way svg{width:85%;margin-inline:auto}
.built[data-look=receipt] .item{grid-template-columns:3.2rem 1fr auto;gap:.5rem;padding:.35rem 0;align-items:start}
.built[data-look=receipt] .name::before{content:"1 x "}
.built[data-look=receipt] .news{grid-template-columns:3rem 1fr}
.built[data-look=receipt]::after{content:"";display:block;height:2.4rem;margin-top:.5rem;background:repeating-linear-gradient(90deg,#222 0 2px,transparent 2px 5px,#222 5px 6px,transparent 6px 11px)}

/* real builds */
.real{margin-top:clamp(4rem,8vw,6rem)}
.real h3{font:600 1.6rem var(--serif)}
.shots{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:2rem;margin-top:2rem}
.shots a{display:block;color:inherit;text-decoration:none}
.shots img{display:block;width:100%;height:auto;aspect-ratio:4/3;object-fit:cover;background:var(--band);border:1px solid var(--rule);border-radius:.4rem}
.shots strong{display:block;margin:.8rem 0 .2rem;color:var(--accent);text-decoration:underline;text-underline-offset:.18em}
.shots span{display:block;font-size:1rem;line-height:1.5}

/* try it */
.steps{list-style:none;margin:2.5rem 0 0;padding:0;display:grid;gap:3rem;max-width:46rem}
.steps h3{font:600 1.35rem var(--serif)}
textarea{display:block;width:100%;font:1.15rem/1.5 var(--serif);color:var(--ink);background:var(--card);border:1px solid var(--soft);border-radius:.5rem;padding:.8rem 1rem;resize:vertical}
#message{font:1rem/1.5 var(--sans);margin-bottom:.8rem}
.copyrow{display:flex;gap:1rem;align-items:center;flex-wrap:wrap}
.mini{font:1.1rem/1.5 var(--serif);border-left:3px solid var(--accent);padding-left:1rem;margin:0}
.mini ul{margin:0;padding-left:1.4rem}

/* explorer */
.explore{display:grid;grid-template-columns:16rem minmax(0,1fr);gap:clamp(2rem,5vw,4rem);align-items:start;margin-top:2.5rem}
.map{position:sticky;top:calc(var(--nav) + 1rem);max-height:calc(100vh - var(--nav) - 2rem);overflow:auto;font-size:1rem}
.map summary{cursor:pointer;font-weight:600;min-height:2.75rem;display:list-item;padding:.5rem 0}
.map ul{list-style:none;margin:0;padding:0}
.map ul ul{padding-left:.9rem;margin-left:.3rem;border-left:1px solid var(--rule)}
.map a{display:block;padding:.28rem .5rem;border-radius:.3rem;color:inherit;text-decoration:none}
.map a:hover{text-decoration:underline}
.map a[aria-current]{background:var(--accent);color:var(--on-accent)}
.map .shelflink{color:var(--accent);text-decoration:underline;margin-top:.8rem}
.crumbs{position:sticky;top:var(--nav);background:var(--bg);border-bottom:1px solid var(--rule);padding:.6rem 0;margin-bottom:1.8rem;font-size:1rem;z-index:1}
.crumbs ol{list-style:none;display:flex;flex-wrap:wrap;gap:.2rem .5rem;margin:0;padding:0}
.crumbs li+li::before{content:"›";margin-right:.5rem;color:var(--soft)}
.crumbs a{display:inline-block;padding:.2rem 0}
.doc{overflow-wrap:break-word}
.doc h3{font:600 2rem/1.2 var(--serif)}
.doc h3:focus{outline:none}
.doc h4{font:600 1.4rem/1.25 var(--serif);margin-top:1.8em}
.doc ul{padding-left:1.3rem;margin:0 0 1.2em;max-width:62ch}
.doc li{margin:.4em 0}
.doc li ul{margin-bottom:0}
code{font:.88em ui-monospace,Menlo,Consolas,"DejaVu Sans Mono",monospace;background:var(--band);padding:.1em .3em;border-radius:.25em;overflow-wrap:anywhere}
.scroll{overflow-x:auto;margin-bottom:1.2em}
table{border-collapse:collapse}
th,td{text-align:left;vertical-align:top;padding:.5rem .9rem .5rem 0;border-bottom:1px solid var(--rule)}
.shelf{margin-top:clamp(4rem,8vw,6rem)}
.shelf h3{font:600 1.7rem var(--serif)}
.shelf h4{font-size:1.15rem;margin:2.2rem 0 .9rem}
.packs{list-style:none;margin:0;padding:0;display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,17rem),1fr));gap:1.6rem 2.2rem}
.packs li{border-top:2px solid var(--accent);padding-top:.7rem}
.packs h5{font:600 1.2rem var(--serif);margin:0 0 .3rem}
.packs h5 a{display:inline-block;padding:.2rem 0}
.packs p{font-size:1rem;margin:0}

footer{border-top:1px solid var(--rule);padding:3rem 0 4rem}
footer p{margin:0}

@media (max-width:52rem){
  .shots{grid-template-columns:minmax(0,1fr);max-width:32rem}
  .explore{grid-template-columns:minmax(0,1fr);gap:1rem}
  .map{position:static;max-height:none}
}
@media (max-width:44rem){
  .bench{grid-template-columns:minmax(0,1fr);gap:1rem;margin-top:1rem}
  .pane{order:-1;top:var(--nav);z-index:3;background:var(--bg);padding:.5rem 0;border-bottom:1px solid var(--rule)}
  .looks{margin-bottom:.5rem}
  .looks span{font-size:.92rem}
  .stage{max-height:38vh;max-height:38dvh}
  .built[data-look=calm]{padding:.9rem;gap:1rem}
  .built[data-look=calm] h4{font-size:1.5rem}
  .shop svg{max-height:8.5rem}
  .bar .btn{flex:1 1 auto;padding-inline:.6rem}
}
</style>
</head>
<body id="top">
<a class="skip" href="#example">Skip to the example</a>
<div class="nav"><div class="wrap">
  <a class="brand" href="#top">Canon</a>
  <nav aria-label="Parts of this page">
    <a href="#example">Example</a><a href="#try-it">Try it</a><a href="#explorer">Explorer</a>
  </nav>
</div></div>

<main>
<div class="intro wrap">
  <h1>Canon is software, kept as words.</h1>
  <p>You say what a thing is, and a builder, which these days is usually an AI, makes it. Here is a bakery.</p>
</div>

<section class="part" id="example" aria-labelledby="ex-h">
  <div class="wrap">
    <h2 id="ex-h">It starts with one sentence</h2>
    <p>Open a line and see what the builder does with it. This builder is a pretend one, working from answers written in advance. The <a href="#real">real ones</a> are further down.</p>
    <noscript><p>The example, the message maker and the explorer all need JavaScript, which seems to be off.</p></noscript>

    <div class="bench" id="bench">
      <div class="words">
        <h3>Bakery</h3>
        <div id="tree"></div>
        <div class="bar" id="bar">
          <button class="btn main" id="next" type="button">Open the next line</button>
          <button class="btn" id="again" type="button">Build it again</button>
        </div>
        <div class="note" id="note"></div>
      </div>
      <div class="pane" id="pane">
        <fieldset class="looks">
          <legend class="vh">The look of what is built</legend>
          <label><input type="radio" name="look" value="calm" checked><span>Calm page</span></label>
          <label><input type="radio" name="look" value="poster"><span>Fairground poster</span></label>
          <label><input type="radio" name="look" value="receipt"><span>Till receipt</span></label>
        </fieldset>
        <div class="stage" id="stage" tabindex="0" role="region" aria-label="What the builder made">
          <div class="built" id="built" data-look="calm"></div>
        </div>
      </div>
    </div>
    <p class="vh" id="live" aria-live="polite"></p>

    <div class="real" id="real">
      <h3>What a real builder made</h3>
      <p>The same words, given to a real AI builder. Each page is used exactly as it came. Have a look inside.</p>
      <div class="shots">
        <a href="bakery/one-line.html">
          <img src="bakery/one-line.jpg" width="1200" height="900" alt="The bakery page built from one sentence">
          <strong>From the first sentence alone</strong>
          <span>The builder put the shop in Bergen, Norway, and opens it by the real forecast there. Nobody asked for that.</span>
        </a>
        <a href="bakery/opened.html">
          <img src="bakery/opened.jpg" width="1200" height="900" alt="The bakery page built from every line">
          <strong>From every line</strong>
          <span>The sign, the buns, the puddles and the duck are all there, because now the words say so.</span>
        </a>
        <a href="bakery/poster.html">
          <img src="bakery/poster.jpg" width="1200" height="900" alt="The bakery page built from every line, as a fairground poster">
          <strong>From every line, with Fairground poster</strong>
          <span>The same bakery, shouting.</span>
        </a>
      </div>
    </div>
  </div>
</section>

<section class="part band" aria-labelledby="why-h">
  <div class="wrap">
    <h2 id="why-h">Why would anybody bother?</h2>
    <p>Words are easier than code to read, to change and to share. You can hand somebody the bakery and they can tell you what is wrong with it, even if they have never written a program.</p>
    <p>And the same words can be made again, in a different style or a different language. The code is only what came out this time. The words are the part you keep.</p>
    <p>Canon is an experiment. Some of it may turn out to be a bad idea. You can see how it is going at <a href="https://github.com/JKershaw/canon-research">the project on GitHub</a>.</p>
  </div>
</section>

<section class="part" id="try-it" aria-labelledby="try-h">
  <div class="wrap">
    <h2 id="try-h">Try it with a sentence of your own</h2>
    <p>There is nothing to install. You need one sentence and an AI you already use.</p>
    <ol class="steps">
      <li>
        <h3><label for="sentence">1. Write one sentence about something you want</label></h3>
        <textarea id="sentence" rows="2">A page that helps me work out which of my houseplants is sulking.</textarea>
      </li>
      <li>
        <h3><label for="message">2. Give it to an AI you already use</label></h3>
        <textarea id="message" rows="9" readonly></textarea>
        <div class="copyrow"><button class="btn main" id="copy" type="button">Copy the message</button><span id="copied" role="status"></span></div>
      </li>
      <li>
        <h3>3. Open the line that came out wrong</h3>
        <p>Something will be not quite what you meant. Write a line underneath that says what you did mean, then send the whole thing again. Leave alone anything you are happy with.</p>
        <div class="mini">A page that helps me work out which of my houseplants is sulking.
          <ul><li>The fern is always sulking. Start with the fern.</li></ul>
        </div>
      </li>
    </ol>
  </div>
</section>

<section class="part" id="explorer" aria-labelledby="exp-h" style="border-top:1px solid var(--rule)">
  <div class="wrap">
    <h2 id="exp-h">Wander through Canon itself</h2>
    <p>Canon is written down in the same way as the bakery. These are its own pages, word for word, and this website was made from them.</p>
    <div class="explore">
      <details class="map" id="map"><summary>The whole tree</summary><div id="maplist"></div></details>
      <article id="page" aria-label="Page from the definition">
        <nav class="crumbs" id="crumbs" aria-label="Where you are in the tree"></nav>
        <div class="doc" id="doc"></div>
      </article>
    </div>
    <div class="shelf" id="packs-shelf"></div>
  </div>
</section>
</main>

<footer><div class="wrap">
  <p>Canon is an experiment, and it lives at <a href="https://github.com/JKershaw/canon-research">github.com/JKershaw/canon-research</a>.</p>
</div></footer>

<script type="application/json" id="pages">{}</script>
<script>
(function(){
'use strict';
const $=id=>document.getElementById(id);
const esc=s=>String(s).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));

/* ---------- The example ---------- */
// id, parent, the words, the part it changes, what to announce
const LINES=[
 ['0',null,'A website for a bakery that only opens when it rains.','shop',''],
 ['1','0','It says whether the bakery is open.','sign','A sign has gone up.'],
 ['11','1','In the rain, the sign says exactly OPEN. Firm.','sign','The sign now says OPEN.'],
 ['111','11','The baker\'s dog reads the sign. It is the only word he knows.','sign','A dog has arrived and is reading the sign.'],
 ['12','1','It treats the rain as good news.','news','There is a cheerful weather report.'],
 ['2','0','It shows what is in the oven.','oven','The oven has three things in it.'],
 ['21','2','Puddle buns.','i1','Puddle buns are in the oven.'],
 ['211','21','Round, with a dip in the middle for the jam.','i1','The buns are round now, with jam in the dip.'],
 ['22','2','Thunder loaf.','i2','A thunder loaf is in the oven.'],
 ['221','22','You can hear the crust from the street.','i2','The loaf has started making a noise.'],
 ['23','2','Drizzle cake, obviously.','i3','A drizzle cake is in the oven.'],
 ['3','0','It tells you how to get there.','way','There are directions, with a map.'],
 ['31','3','By puddle, never by map.','way','The map has gone. There are puddles instead.'],
 ['311','31','The last puddle is shaped like a duck.','way','The last puddle is shaped like a duck.']
].map(a=>({id:a[0],up:a[1],text:a[2],part:a[3],say:a[4]}));
const line=id=>LINES.find(l=>l.id===id);
const kids=id=>LINES.filter(l=>l.up===id);

// Everything the pretend builder may choose from
const L={
 name:['The Wet Loaf','Cloud & Crumb','Bread Weather','Downpour','Puddle & Daughters'],
 place:['Harbour Lane','Mill Street','The Old Tram Shed','Station Yard'],
 tag:['Open when it rains. Shut when it doesn\'t.','A bakery for rain, and only rain.','If it is dry, we are asleep.','We bake when it pours.'],
 awn:['#b5473c','#2f7a5b','#5b4a9c','#c07a12'],
 prop:['umbrella','lamp','bucket'],
 door:[0,1],
 sign:['Yes, come in','Baking now','We\'re here!','Door\'s unlocked'],
 why:['It is raining, so yes.','Wet out. Warm in here.','The gutters are full and so is the oven.'],
 dog:['Biscuit','Gusto','Mr Pickles','Crumpet'],
 coat:['#a9713c','#8b8680','#d9b98a','#6b4a35'],
 news:['Good news! Rain until Thursday.','Wonderful weather. It is pouring.','Lucky us: a wet weekend.','Hooray, more drizzle by noon.'],
 s1:[['Cheese scones','roll'],['Seeded rolls','roll'],['Cinnamon buns','roll']],
 s2:[['Rye loaf','loaf'],['Baguettes','stick'],['Soda bread','loaf']],
 s3:[['Plum pie','pie'],['Apple tart','pie'],['Leek pasty','pie']],
 p1:['£1.80','£2.10','£2.40'],p2:['£3.90','£4.20','£4.75'],p3:['£2.60','£2.95','£3.20'],
 bun:['Square, for some reason.','Long and thin.','Three-cornered.'],
 jam:[['raspberry','#c21f4a'],['blackcurrant','#5d2a72'],['apricot','#e08a1a'],['gooseberry','#7d9a2c']],
 noise:['KRRRK','CRACK','BADOOM','SKRUNCH'],
 icing:[['Lemon','#f7e36b'],['Lime','#b9dc7a'],['Orange','#f6b45c']],
 route:['Behind the post office, second door along.','Over the bridge, then left at the chemist.','Up the hill until you smell bread.'],
 num:[['Three',3],['Four',4],['Five',5]],
 last:['deep','wide','cold']
};
const c={};Object.keys(L).forEach(k=>c[k]=0);
const v=k=>L[k][c[k]];
let shown=new Set(['0']),look='calm',timer;
const has=id=>shown.has(id);

const S='stroke="var(--line)" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round"';
const svg=(box,inner,label)=>`<svg viewBox="${box}" ${label?`role="img" aria-label="${esc(label)}"`:'aria-hidden="true"'}>${inner}</svg>`;

function shopArt(){
  let r='';
  for(let i=0;i<26;i++){const x=12+(i*61)%385,y=48+(i*37)%105;if(x>108&&x<296)continue;r+=`<path d="M${x} ${y}l-5 15" stroke="var(--water)" stroke-width="3" stroke-linecap="round"/>`}
  let a='';
  for(let i=0;i<8;i++){const x=112+i*22;a+=`<path d="M${x} 72h22v22a11 9 0 0 1-22 0z" fill="${i%2?'var(--paper)':v('awn')}" ${S}/>`}
  const d=v('door')?[222,130]:[136,186];
  const prop={
    umbrella:`<path d="M318 132a29 29 0 0 1 58 0z" fill="${v('awn')}" ${S}/><path d="M347 132v36q0 8 8 6" fill="none" ${S}/>`,
    lamp:`<path d="M345 174V92" fill="none" ${S}/><path d="M333 92l5-22h14l5 22z" fill="#ffe08a" ${S}/>`,
    bucket:`<path d="M326 140h42l-6 34h-30z" fill="var(--paper)" ${S}/><ellipse cx="347" cy="140" rx="21" ry="6" fill="var(--water)" ${S}/>`
  }[v('prop')];
  return svg('0 0 400 190',`<rect width="400" height="190" fill="var(--sky)"/>${r}
   <path d="M40 46a17 17 0 0 1 6-33 24 24 0 0 1 44-3 19 19 0 0 1 14 36z" fill="var(--paper)" ${S}/>
   <path d="M302 42a14 14 0 0 1 5-27 20 20 0 0 1 37-2 16 16 0 0 1 12 29z" fill="var(--paper)" ${S}/>
   <rect x="120" y="36" width="160" height="138" fill="var(--wall)" ${S}/>
   <text x="200" y="62" text-anchor="middle" font-size="22" font-weight="700" fill="#3a3128">BAKERY</text>
   <rect x="${d[0]}" y="106" width="42" height="68" fill="${v('awn')}" ${S}/><circle cx="${d[0]+34}" cy="142" r="3" fill="var(--paper)"/>
   <rect x="${d[1]}" y="110" width="78" height="40" fill="#ffe9a8" ${S}/>
   <path d="M${d[1]+10} 149a14 15 0 0 1 28 0zM${d[1]+41} 149a14 15 0 0 1 28 0z" fill="var(--crust)" ${S}/>
   ${a}${prop}
   <path d="M0 175h400" ${S}/><ellipse cx="70" cy="181" rx="42" ry="5" fill="var(--water)"/><ellipse cx="236" cy="183" rx="30" ry="4" fill="var(--water)"/>`,
   'A small bakery in the rain');
}
function signArt(){
  const t=has('11')?'OPEN':v('sign'),size=t==='OPEN'?50:Math.min(34,290/t.length),dog=has('111');
  const coat=v('coat');
  const d=dog?`<path d="M352 150q30-4 22-34" fill="none" stroke="${coat}" stroke-width="10" stroke-linecap="round"/>
   <ellipse cx="326" cy="128" rx="31" ry="38" fill="${coat}" ${S}/>
   <path d="M299 118v48h14v-40M318 130v36h14v-30" fill="${coat}" ${S}/>
   <circle cx="302" cy="78" r="25" fill="${coat}" ${S}/>
   <ellipse cx="280" cy="87" rx="17" ry="11" fill="${coat}" ${S}/><circle cx="266" cy="83" r="5" fill="#222"/>
   <circle cx="294" cy="71" r="3.5" fill="#222"/>
   <path d="M311 58q24 4 19 40-16 3-22-16z" fill="#4a3324" ${S}/>
   <path d="M322 8h66a6 6 0 0 1 6 6v20a6 6 0 0 1-6 6h-52l-12 10 2-10h-4a6 6 0 0 1-6-6V14a6 6 0 0 1 6-6z" fill="var(--paper)" ${S}/>
   <text x="355" y="31" text-anchor="middle" font-size="20" font-weight="700" fill="#222">OPEN</text>`:'';
  return svg(dog?'20 0 380 172':'20 0 220 130',`<path d="M130 8L62 46M130 8l68 38" fill="none" ${S}/><circle cx="130" cy="8" r="5" fill="var(--line)"/>
   <rect x="32" y="46" width="196" height="76" rx="6" fill="var(--paper)" ${S}/>
   <text x="130" y="${84+size*.36}" text-anchor="middle" font-size="${size}" font-weight="700" fill="#222">${esc(t)}</text>${d}${dog?`<path d="M24 168h372" ${S}/>`:''}`,
   `A hanging sign that says ${t}${dog?', and a dog reading it':''}`);
}
const cloudArt=()=>svg('0 0 100 80',`<path d="M24 54a17 17 0 0 1 3-34 25 25 0 0 1 46-2 18 18 0 0 1 5 36z" fill="var(--paper)" ${S}/><circle cx="42" cy="33" r="3" fill="#222"/><circle cx="60" cy="33" r="3" fill="#222"/><path d="M42 41q9 9 18 0" fill="none" stroke="#222" stroke-width="2.5" stroke-linecap="round"/><path d="M32 62l-3 10M51 62l-3 10M70 62l-3 10" stroke="var(--water)" stroke-width="4" stroke-linecap="round"/>`);
const F=`fill="var(--crust)" ${S}`;
const ART={
 roll:()=>`<path d="M6 54a20 22 0 0 1 40 0zM54 54a20 22 0 0 1 40 0z" ${F}/><path d="M30 54a20 22 0 0 1 40 0z" ${F}/>`,
 loaf:()=>`<path d="M10 54V34q0-20 22-20h36q22 0 22 20v20z" ${F}/><path d="M32 20l8 12M50 20l8 12M66 20l8 12" ${S}/>`,
 stick:()=>`<g transform="rotate(-14 50 34)"><rect x="6" y="16" width="88" height="15" rx="7" ${F}/><rect x="6" y="36" width="88" height="15" rx="7" ${F}/><path d="M26 19l6 9M46 19l6 9M66 19l6 9M26 39l6 9M46 39l6 9M66 39l6 9" ${S}/></g>`,
 pie:()=>`<path d="M12 34h76l-10 22H22z" ${F}/><path d="M8 34q42-34 84 0z" ${F}/><path d="M40 24l4 6M50 21v7M60 24l-4 6" ${S}/>`,
 buns:()=>{
   if(has('211')){const b=(x,y)=>`<circle cx="${x}" cy="${y}" r="22" ${F}/><circle cx="${x}" cy="${y}" r="11.5" fill="${v('jam')[1]}" stroke="var(--crust2)" stroke-width="2.5"/><path d="M${x-6} ${y-3}q3-4 7-4" fill="none" stroke="#fff" stroke-width="2.5" stroke-linecap="round"/>`;return b(26,32)+b(74,32)}
   return [`<rect x="7" y="14" width="38" height="38" rx="5" ${F}/><rect x="55" y="14" width="38" height="38" rx="5" ${F}/>`,
     `<rect x="8" y="10" width="84" height="19" rx="9" ${F}/><rect x="8" y="36" width="84" height="19" rx="9" ${F}/>`,
     `<path d="M26 10l20 44H6zM74 10l20 44H54z" ${F}/>`][c.bun]},
 thunder:()=>{const n=has('221');return `<g${n?' transform="translate(0 14) scale(.78)"':''}><path d="M8 56V36q0-24 24-24h36q24 0 24 24v20z" ${F}/><path d="M54 16L38 36h11l-6 17 20-23H51z" fill="#ffe27a" ${S}/></g>${n?`<path d="M78 26q9 11 0 24M86 20q14 17 0 36" fill="none" ${S}/><text x="50" y="13" text-anchor="middle" font-size="15" font-weight="700" fill="var(--line)">${v('noise')}</text>`:''}`},
 drizzle:()=>`<path d="M10 24h80v32H10z" ${F}/><path d="M8 14h84v14q-5 12-10 0-6 18-12 0-6 9-12 0-7 22-13 0-6 10-12 0-6 16-12 0-7 9-13 0z" fill="${v('icing')[1]}" ${S}/>`
};
function item(part,art,name,desc,price){
  return `<li class="item" data-part="${part}">${svg('0 0 100 64',ART[art]())}<div><p class="name"><b>${esc(name)}</b></p>${desc?`<p>${esc(desc)}</p>`:''}</div><b class="price">${price}</b></li>`;
}
function wayArt(){
  if(!has('31'))return svg('0 0 400 120',`<rect x="2" y="2" width="396" height="116" rx="6" fill="var(--paper)" ${S}/><path d="M2 84H130V34H290V84H398M210 34V118M70 84V2" fill="none" stroke="#c9bda8" stroke-width="14"/><path d="M22 84H130V34H290V70" fill="none" stroke="${v('awn')}" stroke-width="4" stroke-dasharray="9 7"/><path d="M280 68l20 20M300 68l-20 20" stroke="${v('awn')}" stroke-width="6" stroke-linecap="round"/>`,'A little street map with a cross on it');
  const n=v('num')[1]-1;let p='';
  for(let i=0;i<n;i++){const x=34+i*(210/Math.max(1,n-1)),y=i%2?42:86;p+=`<ellipse cx="${x}" cy="${y}" rx="${26-i*2}" ry="${12-i}" fill="var(--water)"/><path d="M${x-10} ${y-3}h12" stroke="#fff" stroke-width="2.5" stroke-linecap="round"/>`}
  p+=has('311')?`<g fill="var(--water)"><ellipse cx="327" cy="82" rx="42" ry="24"/><circle cx="355" cy="46" r="19"/><path d="M371 38l25 9-25 9zM292 88l-18-32 36 10zM340 52h32v26h-32z"/></g><circle cx="360" cy="41" r="3.5" fill="#fff"/><path d="M308 80q14 12 30 0" fill="none" stroke="#fff" stroke-width="3" stroke-linecap="round"/>`
   :`<ellipse cx="332" cy="68" rx="52" ry="26" fill="var(--water)"/><path d="M306 62h26M322 74h30" stroke="#fff" stroke-width="3" stroke-linecap="round"/>`;
  return svg('0 0 400 120',p,has('311')?'A trail of puddles. The last is shaped like a duck':'A trail of puddles');
}
function build(){
  let h=`<header><h4>${esc(v('name'))}</h4><p>${esc(v('tag'))}</p><p>${esc(v('place'))}</p></header>
   <section class="shop" data-part="shop">${shopArt()}</section>`;
  if(has('1'))h+=`<section class="sign${has('111')?'':' alone'}" data-part="sign"><h5>Are we open?</h5>${signArt()}<p>${has('111')?`${esc(v('dog'))} reads the sign. It is the only word he knows.`:esc(v('why'))}</p></section>`;
  if(has('12'))h+=`<section class="news" data-part="news">${cloudArt()}<p>${esc(v('news'))}</p></section>`;
  if(has('2')){
    h+='<section data-part="oven"><h5>In the oven</h5><ul>';
    h+=has('21')?item('i1','buns','Puddle buns',has('211')?`Round, with a dip in the middle for the jam. Today it is ${v('jam')[0]}.`:v('bun'),v('p1')):item('i1',v('s1')[1],v('s1')[0],'',v('p1'));
    h+=has('22')?item('i2','thunder','Thunder loaf',has('221')?'You can hear the crust from the street.':'',v('p2')):item('i2',v('s2')[1],v('s2')[0],'',v('p2'));
    h+=has('23')?item('i3','drizzle','Drizzle cake',v('icing')[0]+'. Obviously.',v('p3')):item('i3',v('s3')[1],v('s3')[0],'',v('p3'));
    h+='</ul></section>';
  }
  if(has('3')){
    const t=!has('31')?v('route'):`${v('num')[0]} puddles, and no map. The last one is ${has('311')?'shaped like a duck':'the '+v('last')+' one'}.`;
    h+=`<section class="way" data-part="way"><h5>Getting here</h5>${wayArt()}<p>${esc(t)}</p></section>`;
  }
  $('built').innerHTML=h;$('built').dataset.look=look;
}
function note(){
  const m=['the name','the street','the shopfront'];
  if(has('1')&&!has('11'))m.push('what the sign says');
  if(has('111'))m.push('the dog\'s name and coat');
  if(has('12'))m.push('the forecast');
  if(has('2')){
    const n=['21','22','23'].filter(x=>!has(x)).length;
    if(n)m.push(n===3?'everything in the oven':n===2?'two of the things in the oven':'one of the things in the oven');
    m.push('the prices');
  }
  if(has('21'))m.push(has('211')?'the flavour of the jam':'the shape of the buns');
  if(has('221'))m.push('the noise the crust makes');
  if(has('23'))m.push('the icing');
  if(has('3'))m.push(has('31')?'how many puddles':'the route, and a map');
  if(has('31')&&!has('311'))m.push('what the last puddle is like');
  const last=m.pop();
  $('note').innerHTML=`<p><b>What the builder had to make up:</b> ${esc(m.join(', '))} and ${esc(last)}.</p><p class="small">${has('11')?'The sign is firm. Build it again as often as you like and it will still say OPEN.':'The words don\'t mention any of that, so it can change each time you build.'}</p>`;
}
function tree(fresh){
  const li=l=>{
    const k=kids(l.id),on=k.filter(x=>has(x.id)),left=k.length-on.length,n=l.id===fresh?' new':'';
    const t=`<span>${esc(l.text)}</span>`;
    const b=k.length?`<button type="button" class="line${n}" data-id="${l.id}" aria-expanded="${on.length>0}">${t}<span class="chip">${left?`+ ${left} more`:'− close'}</span></button>`:`<div class="line${n}" data-id="${l.id}">${t}</div>`;
    return `<li>${b}${on.length?`<ul>${on.map(li).join('')}</ul>`:''}</li>`;
  };
  $('tree').innerHTML=`<ul class="tree">${li(line('0'))}</ul>`;
  $('next').textContent=shown.size===LINES.length?'Close them all':'Open the next line';
}
function reveal(part){
  const el=$('built').querySelector(`[data-part="${part}"]`),st=$('stage');
  if(!el)return;
  el.classList.add('new');
  const e=el.getBoundingClientRect(),s=st.getBoundingClientRect();
  st.scrollTop+=e.top-s.top-Math.max(8,(s.height-e.height)/2);
}
function keepInView(id){
  const el=$('tree').querySelector(`[data-id="${id}"]`);if(!el)return;
  const phone=matchMedia('(max-width:44rem)').matches,r=el.getBoundingClientRect();
  const top=(phone?$('pane'):document.querySelector('.nav')).getBoundingClientRect().bottom+8;
  const bottom=innerHeight-$('bar').offsetHeight-8;
  if(r.bottom>bottom)scrollBy(0,r.bottom-bottom);
  else if(r.top<top)scrollBy(0,r.top-top);
}
function fade(){
  clearTimeout(timer);
  timer=setTimeout(()=>$('bench').querySelectorAll('.new').forEach(e=>e.classList.remove('new')),2200);
}
function openLine(id){
  shown.add(id);build();tree(id);note();reveal(line(id).part);keepInView(id);fade();
  $('live').textContent=line(id).say;
}
function closeUnder(id){
  const drop=x=>kids(x).forEach(k=>{shown.delete(k.id);drop(k.id)});
  drop(id);build();tree();note();reveal(line(id).part);keepInView(id);fade();
  $('live').textContent='Closed. The builder is choosing for itself again.';
}
$('tree').addEventListener('click',e=>{
  const b=e.target.closest('button[data-id]');if(!b)return;
  const id=b.dataset.id,n=kids(id).find(k=>!has(k.id));
  if(n)openLine(n.id);else closeUnder(id);
  const f=$('tree').querySelector(`button[data-id="${id}"]`);if(f)f.focus({preventScroll:true});
});
$('next').addEventListener('click',()=>{
  const n=LINES.find(l=>!has(l.id));
  if(n)openLine(n.id);else closeUnder('0');
});
$('again').addEventListener('click',()=>{
  Object.keys(L).forEach(k=>{const n=L[k].length;c[k]=(c[k]+1+Math.floor(Math.random()*(n-1)))%n});
  build();note();
  $('live').textContent='Built again as '+v('name')+'.'+(has('11')?' The sign still says OPEN.':'');
});
document.querySelectorAll('input[name=look]').forEach(r=>{
  r.addEventListener('change',()=>{if(r.checked){look=r.value;build()}});
  if(r.checked)look=r.value;
});
build();tree();note();

/* ---------- Try it ---------- */
function message(){
  const s=$('sentence').value.trim();
  $('message').value=s?`Here is a definition of something I want:\n\n${s}\n\nPlease build it. Whatever the definition leaves out is your choice, so choose, and don't stop to ask me. Give me a working page in one HTML file, with everything it needs inside it.`:'';
  $('message').placeholder='Your message will appear here once there is a sentence.';
  $('copied').textContent='';
}
$('sentence').addEventListener('input',message);message();
$('copy').addEventListener('click',async()=>{
  const m=$('message');
  if(!m.value){$('copied').textContent='Write a sentence first.';$('sentence').focus();return}
  let ok=false;
  try{await navigator.clipboard.writeText(m.value);ok=true}
  catch(e){m.focus();m.select();try{ok=document.execCommand('copy')}catch(e2){}}
  $('copied').textContent=ok?'Copied. Now paste it to your AI.':'Your browser said no. The message is selected, so copy it by hand.';
});

/* ---------- Explorer ---------- */
const REPO='https://github.com/JKershaw/canon-research/blob/main/canon/tree/';
let P={};
try{P=JSON.parse($('pages').textContent)||{}}catch(e){}
const hasPage=p=>Object.prototype.hasOwnProperty.call(P,p);
const paths=Object.keys(P),TOP='canon.md';
const dir=p=>p.slice(0,p.lastIndexOf('/')+1);
const addr=p=>'#/'+encodeURI(p);

function resolve(url,from){
  const clean=url.replace(/[#?].*$/,'');
  if(!clean)return from;
  const out=[];
  for(const s of (dir(from)+clean).split('/')){
    if(s==='..'){if(!out.length)return null;out.pop()}
    else if(s&&s!=='.')out.push(s);
  }
  return out.join('/');
}
function href(url,from){
  if(/^(https?:|mailto:)/i.test(url))return url;
  if(/^([a-z][a-z0-9+.-]*:|\/\/)/i.test(url))return null;
  const p=resolve(url,from);
  return p!==null&&hasPage(p)?addr(p):REPO+dir(from)+url;
}
function inline(s,from){
  const re=/`([^`]+)`|\[((?:`[^`]*`|[^\]`])*)\]\(([^()\s]+)\)|\*\*((?:`[^`]*`|[^`])+?)\*\*/;
  let out='',m;
  while((m=re.exec(s))){
    out+=esc(s.slice(0,m.index));
    if(m[1]!==undefined)out+=`<code>${esc(m[1])}</code>`;
    else if(m[3]!==undefined){const h=href(m[3],from),t=inline(m[2],from);out+=h?`<a href="${esc(h)}">${t}</a>`:t}
    else out+=`<strong>${inline(m[4],from)}</strong>`;
    s=s.slice(m.index+m[0].length);
  }
  return out+esc(s);
}
function list(items,from){
  let h='<ul>',i=0;
  while(i<items.length){
    let j=i+1;while(j<items.length&&items[j].d>items[i].d)j++;
    h+=`<li>${inline(items[i].t,from)}${j>i+1?list(items.slice(i+1,j),from):''}</li>`;i=j;
  }
  return h+'</ul>';
}
function cells(row){
  const out=[];let cur='',code=false;
  row=row.trim().replace(/^\|/,'').replace(/\|$/,'');
  for(let i=0;i<row.length;i++){
    const ch=row[i];
    if(ch==='\\'&&row[i+1]==='|'){cur+='|';i++;continue}
    if(ch==='`')code=!code;
    if(ch==='|'&&!code){out.push(cur.trim());cur=''}else cur+=ch;
  }
  out.push(cur.trim());return out;
}
const isBullet=s=>/^\s*[-*]\s+/.test(s),isHead=s=>/^#{1,6}\s+/.test(s);
const isTable=(a,i)=>/^\s*\|/.test(a[i])&&i+1<a.length&&/^[\s:|-]*-[\s:|-]*$/.test(a[i+1])&&a[i+1].includes('|');
function render(md,from){
  const a=md.replace(/\r/g,'').split('\n');let out='',i=0;
  while(i<a.length){
    const s=a[i];
    if(!s.trim()){i++;continue}
    if(isHead(s)){
      const m=s.match(/^(#{1,6})\s+(.*)$/),n=Math.min(6,m[1].length+2);
      out+=`<h${n}>${inline(m[2],from)}</h${n}>`;i++;
    }else if(isBullet(s)){
      const items=[];
      while(i<a.length&&a[i].trim()){
        const b=a[i].match(/^(\s*)[-*]\s+(.*)$/);
        if(b)items.push({d:Math.floor(b[1].length/2),t:b[2]});
        else if(/^\s/.test(a[i]))items[items.length-1].t+=' '+a[i].trim();
        else break;
        i++;
      }
      out+=list(items,from);
    }else if(isTable(a,i)){
      out+=`<div class="scroll"><table><thead><tr>${cells(s).map(x=>`<th scope="col">${inline(x,from)}</th>`).join('')}</tr></thead><tbody>`;
      i+=2;
      while(i<a.length&&/^\s*\|/.test(a[i])){out+=`<tr>${cells(a[i]).map(x=>`<td>${inline(x,from)}</td>`).join('')}</tr>`;i++}
      out+='</tbody></table></div>';
    }else{
      const p=[s.trim()];i++;
      while(i<a.length&&a[i].trim()&&!isHead(a[i])&&!isBullet(a[i])&&!isTable(a,i)){p.push(a[i].trim());i++}
      out+=`<p>${inline(p.join(' '),from)}</p>`;
    }
  }
  return out;
}
const plain=s=>s.replace(/\[([^\]]*)\]\([^)]*\)/g,'$1').replace(/\*\*|`/g,'');
const title=p=>{const m=P[p].match(/^#\s+(.+)$/m);return m?plain(m[1].trim()):p};
function opening(p){
  const md=P[p].replace(/\r/g,''),m=md.match(/^#\s+.+$/m);
  const rest=m?md.slice(m.index+m[0].length):md;
  const b=rest.split(/\n\s*\n/).map(x=>x.trim()).find(x=>x&&!isHead(x)&&!isBullet(x)&&x[0]!=='|');
  return b?b.replace(/\s*\n\s*/g,' '):'';
}
function linked(text,from){
  const out=[],re=/\[[^\]]*\]\(([^()\s]+)\)/g;let m;
  text=text.replace(/`[^`\n]*`/g,'');
  while((m=re.exec(text))){
    if(/^([a-z][a-z0-9+.-]*:|\/\/)/i.test(m[1]))continue;
    const p=resolve(m[1],from);
    if(p!==null&&hasPage(p)&&!out.includes(p))out.push(p);
  }
  return out;
}
// The tree: each page belongs to the first page found to link to it, level by level.
const parent=new Map(),children=new Map();
if(hasPage(TOP)){
  parent.set(TOP,null);
  const q=[TOP];
  for(let i=0;i<q.length;i++){
    const mine=linked(P[q[i]],q[i]).filter(p=>!parent.has(p));
    mine.forEach(p=>{parent.set(p,q[i]);q.push(p)});
    children.set(q[i],mine);
  }
}
const loose=paths.filter(p=>!parent.has(p));
let cur=null;

function drawMap(){
  const a=p=>`<a href="${esc(addr(p))}"${p===cur?' aria-current="page"':''}>${esc(title(p))}</a>`;
  const li=p=>{const k=children.get(p)||[];return `<li>${a(p)}${k.length?`<ul>${k.map(li).join('')}</ul>`:''}</li>`};
  let h=hasPage(TOP)?`<ul>${li(TOP)}</ul>`:'';
  if(loose.length)h+=`<p class="small">Not linked from the tree</p><ul>${loose.map(p=>`<li>${a(p)}</li>`).join('')}</ul>`;
  if($('packs-shelf').innerHTML)h+='<a class="shelflink" href="#packs-shelf">Go to the shelf of packs</a>';
  $('maplist').innerHTML=h;
}
function drawShelf(){
  if(!hasPage('packs.md'))return;
  const groups=[];let g=null;
  P['packs.md'].replace(/\r/g,'').split('\n').forEach(s=>{
    const m=s.match(/^##+\s+(.*)$/);
    if(m){g={name:m[1],items:[]};groups.push(g)}
    else if(g)linked(s,'packs.md').forEach(p=>{if(!g.items.includes(p))g.items.push(p)});
  });
  const full=groups.filter(x=>x.items.length);
  if(!full.length)return;
  $('packs-shelf').innerHTML='<h3>The shelf of packs</h3><p>A pack is a page that many projects share. The three looks on the bakery are packs.</p>'+
    full.map(x=>`<h4>${inline(x.name,'packs.md')}</h4><ul class="packs">${x.items.map(p=>`<li><h5><a href="${esc(addr(p))}">${esc(title(p))}</a></h5><p>${inline(opening(p),p)}</p></li>`).join('')}</ul>`).join('');
}
function show(p){
  cur=p;
  const doc=$('doc'),cr=$('crumbs');
  if(!paths.length){
    $('map').hidden=true;cr.hidden=true;
    doc.innerHTML='<h3 tabindex="-1">The pages are not in this copy</h3><p>They are added when the site is published, because they change more often than the site does. Until then you can read them at <a href="https://github.com/JKershaw/canon-research">the project on GitHub</a>.</p>';
    return;
  }
  if(!hasPage(p)){
    cr.innerHTML=`<ol><li><a href="#/${TOP}">Canon</a></li><li>Nowhere</li></ol>`;
    doc.innerHTML=`<h3 tabindex="-1">There is no page here</h3><p>Nothing lives at <code>${esc(p)}</code>. It may have moved, or never existed.</p><p><a href="#/${TOP}">Start from the top page, Canon</a></p>`;
  }else{
    const chain=[];let x=p;
    while(x){chain.unshift(x);x=parent.get(x)}
    if(chain[0]!==TOP&&hasPage(TOP))chain.unshift(TOP);
    cr.innerHTML='<ol>'+chain.map(y=>y===p?`<li aria-current="page">${esc(title(y))}</li>`:`<li><a href="${esc(addr(y))}">${esc(title(y))}</a></li>`).join('')+'</ol>';
    const up=chain[chain.length-2];
    doc.innerHTML=render(P[p],p)+(up?`<p><a href="${esc(addr(up))}">Back up to ${esc(title(up))}</a></p>`:'');
    const h=doc.querySelector('h3');if(h)h.tabIndex=-1;
  }
  drawMap();
}
function toTop(){
  $('page').scrollIntoView();
  const h=$('doc').querySelector('h3');if(h)h.focus({preventScroll:true});
}
const siteTitle=document.title;
function route(first){
  const h=location.hash,isPage=h.startsWith('#/');
  let p=TOP;
  if(isPage){p=h.slice(2);try{p=decodeURIComponent(p)}catch(e){}p=p||TOP}
  const changed=p!==cur;
  if(changed)show(p);
  document.title=isPage?(hasPage(p)?title(p):'No page here')+' · Canon':siteTitle;
  if(isPage||(!first&&!h&&changed))toTop();
  else if(changed&&h){const t=$(h.slice(1));if(t)t.scrollIntoView()}
}
$('map').open=!matchMedia('(max-width:52rem)').matches;
drawShelf();
if(!$('packs-shelf').innerHTML)$('packs-shelf').hidden=true;
addEventListener('hashchange',()=>route(false));
document.addEventListener('click',e=>{
  const a=e.target.closest('a[href^="#/"]');
  if(!a)return;
  if(matchMedia('(max-width:52rem)').matches&&$('map').contains(a))$('map').open=false;
  if(a.getAttribute('href')===location.hash){e.preventDefault();toTop()}
});
route(true);
})();
</script>
</body>
</html>
```

I haven't run this in a browser. The three `bakery/` pages and their pictures need to sit beside the file, and until the `{}` is replaced at publishing, the explorer says its pages aren't in this copy. When you fill it in, write any `</script>` inside the page text as `<\/script>`, because `website/explorer.md` contains one and it would end the block early.