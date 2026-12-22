This is the whole website in one file, to be saved as `index.html`. I couldn't run it here, so the layout, including the 1280 × 800 and small-phone requirements, hasn't been tested in a browser.

```html
<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<title>Canon: make software by describing it in plain English</title>
<style>
:root{--bg:#f8f3ea;--card:#fffdf8;--ink:#221d18;--soft:#5d5348;--line:#d9cdbb;--accent:#9a3b12;--on:#fff;--mark:#ffe08a;--nav:42px}
@media (prefers-color-scheme:dark){:root{--bg:#1b1815;--card:#25211d;--ink:#f2ebe0;--soft:#c3b7a7;--line:#4a4238;--accent:#f0a071;--on:#20130a;--mark:#665016}}
*{box-sizing:border-box}
html{-webkit-text-size-adjust:100%;text-size-adjust:100%}
body{margin:0;background:var(--bg);color:var(--ink);font:17px/1.55 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;overflow-wrap:break-word}
a{color:var(--accent)}
:focus-visible{outline:3px solid var(--accent);outline-offset:2px}
h1,h2,h3,h4{font-family:Georgia,"Iowan Old Style",serif;line-height:1.2}
h1{font-size:clamp(2.6rem,5vw,3.6rem);margin:0 0 .3em}
h2{font-size:1.6rem;margin:0 0 .5em}
.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
nav{position:sticky;top:0;z-index:20;height:var(--nav);background:var(--bg);border-bottom:1px solid var(--line);display:flex;justify-content:center;align-items:center;gap:clamp(2px,3vw,36px)}
nav a{font-size:.9rem;padding:8px 6px;text-decoration:none;white-space:nowrap}
nav a:hover{text-decoration:underline}
section,.part{scroll-margin-top:var(--nav)}
.wrap{max-width:1440px;margin:0 auto;padding:0 clamp(12px,2.5vw,32px)}
.read{max-width:680px;margin-left:auto;margin-right:auto}

.top{padding-top:20px;padding-bottom:56px}
#introduction{max-width:640px;margin:0 auto 44px}
#example>h2{margin-bottom:4px}
#example>p{margin:0 0 12px;color:var(--soft);line-height:1.4}
@media (min-width:1000px){
 .top{display:grid;grid-template-columns:minmax(250px,330px) minmax(0,1fr);gap:clamp(24px,3vw,48px);align-items:start;padding-top:16px}
 #introduction{margin:0}
}

button,select,textarea{font:inherit;color:inherit}
button,select{font-size:.88rem;line-height:1.2;min-height:36px;border:1px solid var(--line);border-radius:8px;background:var(--card);padding:6px 12px;cursor:pointer}
button.main{background:var(--accent);border-color:var(--accent);color:var(--on);font-weight:700}
button[aria-disabled="true"]{opacity:.6;cursor:default}
button[aria-pressed="true"]{border-color:var(--accent);box-shadow:inset 0 0 0 2px var(--accent);font-weight:700}

.stage{display:grid;grid-template-columns:minmax(0,1fr);grid-template-areas:"desc" "controls" "styles" "site" "note";gap:8px;scroll-margin-top:var(--nav)}
.label{font:700 .72rem/1.3 system-ui,sans-serif;text-transform:uppercase;letter-spacing:.07em;color:var(--soft);margin:0}
.descwrap{grid-area:desc;min-width:0}
.desc{position:relative;height:clamp(76px,15vh,130px);overflow:auto;background:var(--card);border:1px solid var(--line);border-radius:10px;padding:8px 12px;font-size:.92rem;line-height:1.4;margin-top:3px}
.desc p{margin:0}
.desc ul{margin:2px 0 0;padding-left:17px}
.desc li>span{display:inline;border-radius:3px;padding:0 2px}
.desc .new{background:var(--mark)}
.controls{grid-area:controls;display:flex;flex-direction:column;gap:6px;min-width:0}
.controls div{display:flex;gap:6px;flex-wrap:wrap}
.controls .main{flex:1 1 150px}
.controls select{flex:1 1 130px;min-width:0;width:0}
.styles{grid-area:styles;display:flex;flex-wrap:wrap;gap:4px 6px;align-items:center;justify-content:center;min-width:0}
.styles button{padding:5px 9px;font-size:.82rem;min-height:32px}
.slotwrap{grid-area:site;min-width:0}
.slot{position:relative;width:100%}
.note{grid-area:note;font-size:.85rem;color:var(--soft);margin:0;line-height:1.45;align-self:start}
@media (min-width:640px){
 .stage{grid-template-columns:minmax(230px,2fr) minmax(0,3fr);grid-template-areas:"controls styles" "desc site" "note site";grid-template-rows:auto auto 1fr;column-gap:20px}
 .desc{height:auto;max-height:max(110px,calc(100vh - 190px))}
}
@media (min-width:1000px){.desc{max-height:max(160px,calc(100vh - 310px))}}

/* the bakery's website */
.site{position:absolute;top:0;left:0;transform-origin:0 0;--s-bg:#fbf4e6;--s-card:#fffdf7;--s-ink:#33261b;--s-ac:#8d4a1f;--s-line:#e0cfb4;background:var(--s-bg);color:var(--s-ink);border:1px solid var(--s-line);border-radius:12px;padding:10px 12px;font-size:14px;line-height:1.35;text-align:center;font-family:Georgia,serif;display:flex;flex-direction:column;gap:8px}
.site svg{display:block;margin:0 auto;flex:none}
.site h4,.site h5,.site p{margin:0}
.site h4{font-size:1.6em;color:var(--s-ac);line-height:1.1}
.site h5{font-size:1em;margin-bottom:3px}
.shop{display:flex;align-items:center;justify-content:center;gap:10px}
.shop.flip{flex-direction:row-reverse}
.openrow{display:flex;justify-content:center;align-items:center;gap:14px;flex-wrap:wrap}
.status{border:1px solid var(--s-line);background:var(--s-card);border-radius:99px;padding:5px 14px;font-weight:700}
.sign{font:900 28px/1 "Arial Black",Arial,sans-serif;letter-spacing:.08em;color:#fff;background:#176b3a;border:4px double #fff;border-radius:6px;padding:7px 14px;box-shadow:0 0 0 2px #176b3a}
.dog{display:flex;align-items:center;gap:3px}
.bubble{font:700 12px/1 system-ui,sans-serif;background:#fff;color:#222;border:2px solid #555;border-radius:12px 12px 12px 2px;padding:5px 7px;align-self:flex-start}
.news{font-weight:700;color:var(--s-ac);font-size:1.08em}
.items{display:flex;justify-content:center;gap:6px}
.item{flex:1 1 0;min-width:0;background:var(--s-card);border:1px solid var(--s-line);border-radius:8px;padding:4px}
.item b{display:block}
.item small{display:block;font-size:.82em}
.route{display:flex;justify-content:center;align-items:flex-end;gap:5px}
.route span{display:block;border-radius:6px}
@media (prefers-color-scheme:dark){.s-calm{--s-bg:#2c251e;--s-card:#382f26;--s-ink:#f6ecdc;--s-ac:#f3b27d;--s-line:#5b4c3c}}
.s-fair{--s-bg:#ffd43b;--s-card:#fff6d5;--s-ink:#14213d;--s-ac:#b3121f;--s-line:#14213d;border:7px double #b3121f;border-radius:0;font-family:Rockwell,"Roboto Slab",Georgia,serif;font-weight:700}
.s-fair h4{font:900 2.25em/1 Impact,"Arial Narrow","Arial Black",sans-serif;text-transform:uppercase;text-shadow:2px 2px 0 #14213d}
.s-fair h5{font:900 1.35em/1.1 Impact,"Arial Black",sans-serif;text-transform:uppercase;background:#14213d;color:#ffd43b;padding:3px}
.s-fair .item,.s-fair .status{border:3px solid #14213d;border-radius:0}
.s-fair .sign{background:#b3121f;box-shadow:0 0 0 4px #14213d;border-radius:0;font-size:36px}
.s-fair .news{background:#0b6e8f;color:#fff;padding:3px;font-size:1.3em}
.s-receipt{--s-bg:#fff;--s-card:#fff;--s-ink:#222;--s-ac:#111;--s-line:#888;border:0;border-bottom:6px dotted #999;border-radius:0;font:13px/1.3 ui-monospace,"Courier New",monospace;box-shadow:0 2px 10px #0004;gap:6px}
.s-receipt h4{font-size:1.25em;text-transform:uppercase}
.s-receipt h5{text-transform:uppercase}
.s-receipt>div+div,.s-receipt>p{border-top:1px dashed #777;padding-top:6px}
.s-receipt .shop,.s-receipt .openrow,.s-receipt .items{flex-direction:column;gap:3px}
.s-receipt .item{display:flex;align-items:center;gap:8px;border:0;border-radius:0;text-align:left;flex:none;width:100%;padding:0}
.s-receipt .item svg{margin:0;width:44px;height:31px}
.s-receipt svg{filter:grayscale(1) contrast(1.3)}
.s-receipt .status,.s-receipt .sign{background:#fff;color:#111;border:2px dashed #111;border-radius:0;box-shadow:none}
.s-receipt .sign{font:700 26px/1 ui-monospace,"Courier New",monospace;padding:4px 16px}

.flash{outline:4px solid #e0287d;outline-offset:2px;animation:fade 2.4s forwards}
@keyframes fade{0%,70%{outline-color:#e0287d}100%{outline-color:transparent}}
@media (prefers-reduced-motion:reduce){.flash{animation:none}}

.under{margin:28px auto 36px;text-align:center;color:var(--soft);font-size:.95rem}
.reals{display:grid;gap:28px;grid-template-columns:minmax(0,1fr);max-width:1200px;margin:0 auto}
@media (min-width:760px){.reals{grid-template-columns:repeat(3,minmax(0,1fr))}}
.reals figure{margin:0}
.reals img{display:block;width:100%;height:auto;aspect-ratio:4/3;object-fit:cover;border:1px solid var(--line);border-radius:10px;background:var(--card);font-size:.9rem}
.reals figcaption{font-size:.95rem;margin-top:10px}
#realh{text-align:center}

.band{border-top:2px solid var(--line);padding-top:72px;padding-bottom:72px}

#try ol{padding-left:1.3em}
#try li{margin-bottom:28px}
textarea,pre{width:100%;background:var(--card);border:1px solid var(--line);border-radius:10px;padding:12px;margin:8px 0}
textarea{display:block;font-size:1rem;min-height:5.5em;resize:vertical}
pre{font:.9rem/1.5 ui-monospace,Consolas,monospace;white-space:pre-wrap;overflow-wrap:anywhere}
#copied{margin-left:10px;font-size:.9rem}

.explore{display:grid;grid-template-columns:minmax(0,1fr);gap:28px;margin-top:28px;align-items:start}
@media (min-width:820px){.explore{grid-template-columns:minmax(220px,290px) minmax(0,1fr)}}
#tree{font-size:.9rem;line-height:1.35}
#tree ul{list-style:none;margin:0;padding-left:12px;border-left:1px solid var(--line)}
#tree>ul{border:0;padding:0}
#tree a{display:inline-block;padding:3px 5px;border-radius:5px;text-decoration:none}
#tree a[aria-current]{background:var(--accent);color:var(--on);font-weight:700}
#view{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:clamp(14px,3vw,34px);min-width:0;scroll-margin-top:calc(var(--nav) + 8px)}
#crumbs{font-size:.88rem;border-bottom:1px solid var(--line);padding-bottom:10px;display:flex;flex-wrap:wrap;gap:4px 8px}
#doc{max-width:720px}
#doc h3{font-size:1.9rem;margin:.7em 0 .5em}
#doc code,#shelf code{font:.88em ui-monospace,Consolas,monospace;background:var(--bg);border-radius:4px;padding:1px 4px;overflow-wrap:anywhere}
#doc blockquote{margin:1em 0;padding:0 0 0 16px;border-left:4px solid var(--line)}
.tablewrap{overflow-x:auto}
table{border-collapse:collapse;width:100%;font-size:.9rem}
th,td{border:1px solid var(--line);padding:6px 9px;text-align:left;vertical-align:top}
#shelfpart{margin-top:64px}
.cards{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(230px,100%),1fr));gap:14px;margin-bottom:30px}
.card{position:relative;background:var(--card);border:1px solid var(--line);border-radius:10px;padding:14px;font-size:.92rem}
.card:hover{border-color:var(--accent)}
.card h5{margin:0 0 4px;font:700 1.1rem Georgia,serif}
.card h5 a::after{content:"";position:absolute;inset:0}
.card p{margin:0}
.card p a{position:relative;z-index:1}
</style>
</head>
<body>
<nav aria-label="Parts of this page">
 <a href="#introduction">Introduction</a><a href="#example">Example</a><a href="#try">Try it</a><a href="#explorer">Explorer</a>
</nav>
<main>
<div class="wrap top">
 <section id="introduction">
  <h1>Canon</h1>
  <p>Canon is a way to make software. You describe what you want in plain English, and an AI writes the code.</p>
  <p>You save the description. When you want to change the software, you edit the description and the AI writes all the code again.</p>
  <p>There is nothing to install. You need some text files and an AI that can write code.</p>
 </section>
 <section id="example">
  <h2>An example</h2>
  <p>This made-up bakery's website starts as one sentence. Add lines to the description and watch the website change.</p>
  <noscript><p><strong>The demonstration needs JavaScript.</strong></p></noscript>
  <div class="stage" id="stage">
   <div class="descwrap">
    <h3 class="label">The description</h3>
    <div class="desc" id="desc" tabindex="0" role="region" aria-label="The description"></div>
   </div>
   <div class="controls">
    <div><button class="main" id="next" type="button">Add the next line</button><button id="again" type="button">Build it again</button></div>
    <div><label class="sr" for="pick">Or choose a line</label><select id="pick"></select><button id="reset" type="button">Start again</button></div>
   </div>
   <div class="styles" role="group" aria-label="Style of the website">
    <h3 class="label">The website</h3>
    <button type="button" data-style="calm" aria-pressed="true">Calm page</button>
    <button type="button" data-style="fair" aria-pressed="false">Fairground poster</button>
    <button type="button" data-style="receipt" aria-pressed="false">Till receipt</button>
   </div>
   <div class="slotwrap"><div class="slot" id="slot"><div class="site s-calm" id="site"></div></div></div>
   <p class="note" id="note"></p>
  </div>
  <p class="sr" id="say" aria-live="polite"></p>
 </section>
</div>

<div class="wrap">
 <p class="under">To make this quick, the demonstration uses pieces prepared in advance. The three websites below were really written by an AI.</p>
 <h2 id="realh">What a real AI made</h2>
 <div class="reals">
  <figure><a href="bakery/one-line.html"><img src="bakery/one-line.jpg" width="1200" height="900" loading="lazy" alt="Website made from the first sentence only"></a>
   <figcaption><strong>From the first sentence only.</strong> The description doesn't say where the bakery is. The AI put it in Bergen, Norway, and checks the real weather there to decide whether it is open.</figcaption></figure>
  <figure><a href="bakery/opened.html"><img src="bakery/opened.jpg" width="1200" height="900" loading="lazy" alt="Website made from the whole description"></a>
   <figcaption><strong>From the whole description.</strong> The description now mentions an OPEN sign, three things in the oven and directions by puddle, so the website has all of them.</figcaption></figure>
  <figure><a href="bakery/poster.html"><img src="bakery/poster.jpg" width="1200" height="900" loading="lazy" alt="Website made from the whole description, as a fairground poster"></a>
   <figcaption><strong>From the whole description, in another style.</strong> The same description, plus a few words about what an old fairground poster looks like.</figcaption></figure>
 </div>
 <div class="read" style="padding:64px 0">
  <h2>Why work this way?</h2>
  <p>A description is much shorter than the code. We described a small web server in about 520 words. An AI turned that into 478 lines of JavaScript, 480 lines of Python and 1,374 lines of Rust. All three passed the same tests.</p>
  <p>You also don't need to know how to program to read a description, spot a mistake in it or suggest a change.</p>
  <p>At its smallest, this is the same as saving a prompt. The difference comes when the description grows. You can split it into pages, reuse a page in another project, or swap the page about Python for one about Rust.</p>
  <h2 style="margin-top:2em">What goes wrong?</h2>
  <p>The AI has to guess anything you leave out, and it guesses differently each time. Some of its guesses are bad. A detail you liked can also change the next time the code is written, unless you add it to the description. To find those details, we have the same description built several times and compare the results.</p>
  <p>This is an experiment. We have used it on small projects like the ones on this page, and we don't know yet how well it works on large ones. The code and all the results are on <a href="https://github.com/JKershaw/canon-research">GitHub</a>.</p>
 </div>
</div>

<section id="try" class="band">
 <div class="wrap"><div class="read">
  <h2>Try it yourself</h2>
  <p>You need an AI assistant that can write code, such as Claude or ChatGPT.</p>
  <ol>
   <li><strong>Describe something small.</strong> One sentence is enough.
    <label class="sr" for="idea">Your description</label>
    <textarea id="idea">A web page that tells me which of my houseplants needs watering today.</textarea></li>
   <li><strong>Copy this message and send it to the AI.</strong>
    <pre id="message"></pre>
    <button class="main" id="copy" type="button">Copy the message</button><span id="copied" role="status"></span></li>
   <li><strong>Look at what it made.</strong> If something isn't what you wanted, add a line to your description that says what you did want. Then send the whole message again in a new chat.</li>
  </ol>
 </div></div>
</section>

<section id="explorer" class="band">
 <div class="wrap">
  <div class="read">
   <h2>Canon's own description</h2>
   <p>We wrote a description of Canon too, and an AI built this website from it. A bigger description like this one is a set of pages that link to each other. You can read all of them here.</p>
  </div>
  <div class="explore" id="explore">
   <nav id="tree" aria-label="All the pages" style="position:static;height:auto;display:block;border:0;background:none"></nav>
   <div id="view"><div id="crumbs"></div><article id="doc"></article></div>
  </div>
  <div id="shelfpart">
   <div class="read">
    <h2>Packs</h2>
    <p>A pack is a page that many projects can reuse. Some describe a programming language, some describe a style, and some describe a feature such as signing in.</p>
   </div>
   <div id="shelf"></div>
  </div>
 </div>
</section>
</main>

<script type="application/json" id="pages">{}</script>
<script>
(function(){
"use strict";
const $=id=>document.getElementById(id);
const esc=s=>s.replace(/&/g,"&amp;").replace(/</g,"&lt;");
const NAV=42;

/* ---------- the example ---------- */
const FIRST="A website for a bakery that only opens when it rains.";
const LINES=[
 ["It says whether the bakery is open.",-1,"status"],
 ["In the rain, the sign says exactly OPEN. Firm.",0,"status"],
 ["The baker's dog reads the sign. It is the only word he knows.",1,"dog"],
 ["It treats the rain as good news.",0,"news"],
 ["It shows what is in the oven.",-1,"oven"],
 ["Puddle buns.",4,"bun"],
 ["Round, with a dip in the middle for the jam.",5,"bun"],
 ["Thunder loaf.",4,"loaf"],
 ["You can hear the crust from the street.",7,"loaf"],
 ["Drizzle cake, obviously.",4,"cake"],
 ["It tells you how to get there.",-1,"way"],
 ["By puddle, never by map.",10,"way"],
 ["The last puddle is shaped like a duck.",11,"duck"]
];
const CHOICES={
 name:["The Rainy Day Bakery","Puddle & Crumb","Gutter Lane Bakery","The Wet Whisk","Nimbus Bakehouse","Mrs Dabb's Bakery"],
 tag:["We only open when it rains.","Bread for wet days.","Rain on? Ovens on.","Closed in sunshine. Open in rain.","Baking whenever it pours."],
 pic:[0,1,2], flip:[false,true],
 status:["We're open today","Yes, come on in","The doors are open","Open for business","Serving now"],
 news:["Good news: it's raining!","Hooray, rain!","What lovely rain!","Rain at last. Splendid!"],
 dog:["#b9773f","#4a3a30","#e6c58f","#9a9a9a","#c25b2c"],
 guess:[[["Sourdough","cob"],["Cinnamon rolls","swirl"]],[["Rye bread","tin"],["Croissants","moon"]],[["Scones","cob"],["Baguettes","long"]],[["Bagels","ring"],["Farmhouse loaf","tin"]]],
 bun:["blob","knot","square"],
 jam:[["raspberry","#c0214e"],["apricot","#ee8c1c"],["blackcurrant","#4d2163"],["strawberry","#e23b32"],["gooseberry","#7c9a22"]],
 loaf:["cob","tin","long"],
 crack:["CRACK!","CRUNCH!","CRACKLE!","SNAP!"],
 cake:[["#fff6e0","round"],["#f6d21f","slice"],["#f29ab6","tin"],["#8a4b25","round"]],
 way:["Find us","Getting here","How to reach us","Visit"],
 address:["14 Mill Lane","3 Station Road","27 Harbour Street","8 Church Walk"],
 start:["Start at the bus stop.","Start at the post box.","Start at the old pump.","Start outside the library."],
 count:[3,4,5],
 ovenh:["In the oven","Baking now","Fresh from the oven","Today's bake"]
};
const pickIndex=(n,old)=>old===undefined?Math.floor(Math.random()*n):(old+1+Math.floor(Math.random()*(n-1)))%n;
let idx={},added=new Set(),style="calm";
function build(){for(const k in CHOICES)idx[k]=pickIndex(CHOICES[k].length,idx[k]);}
const val=k=>CHOICES[k][idx[k]];

const svg=(w,h,body)=>`<svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" aria-hidden="true">${body}</svg>`;
const drop=(x,y)=>`<path d="M${x} ${y}q-4 6 0 8q4-2 0-8z" fill="#3b8fd4"/>`;
const cloud='<path d="M14 26q-10 0-9-9t11-7q3-9 13-8t12 10q11-1 11 7t-10 7z" fill="#aab8c6"/>';
function picture(n){
 if(n===0)return svg(56,48,cloud+drop(16,30)+drop(28,35)+drop(41,30));
 if(n===1)return svg(56,48,'<path d="M5 25Q28-8 51 25z" fill="#d1495b"/><path d="M28 24v16q0 6-7 3" fill="none" stroke="#777" stroke-width="3"/>'+drop(8,30)+drop(46,32));
 return svg(56,48,'<path d="M8 20h40v26H8z" fill="#c9a27a"/><path d="M4 22l6-12h36l6 12z" fill="#3f7d8c"/><path d="M14 27h12v19H14z" fill="#6a452c"/><path d="M31 27h12v10H31z" fill="#ffe9a3"/>'+drop(8,0)+drop(30,0)+drop(49,0));
}
function dog(c){return svg(46,44,`<ellipse cx="9" cy="19" rx="7" ry="14" fill="${c}" stroke="#2a1c12"/><ellipse cx="37" cy="19" rx="7" ry="14" fill="${c}" stroke="#2a1c12"/><circle cx="23" cy="23" r="16" fill="${c}" stroke="#2a1c12"/><ellipse cx="23" cy="31" rx="10" ry="8" fill="#f7ead8"/><circle cx="17" cy="19" r="2.6" fill="#111"/><circle cx="29" cy="19" r="2.6" fill="#111"/><ellipse cx="23" cy="27" rx="4" ry="3" fill="#111"/><path d="M23 30v4q4 3 7 0M23 34q-4 3-7 0" fill="none" stroke="#111" stroke-width="1.3"/>`);}
function bake(kind,extra){
 const st='stroke="#7a4a1d" stroke-width="1.5"';
 const shapes={
  cob:`<path d="M10 36Q8 10 32 10t22 26z" fill="#d39a52" ${st}/><path d="M22 16l8 12M34 15l8 12" ${st}/>`,
  tin:`<path d="M13 38V22Q6 10 21 11q11-8 22 0q15-1 8 11v16z" fill="#c9893f" ${st}/>`,
  long:`<rect x="3" y="19" width="58" height="17" rx="8" fill="#d9a35c" ${st}/><path d="M16 21l7 12M30 21l7 12M44 21l7 12" ${st}/>`,
  swirl:`<circle cx="32" cy="24" r="17" fill="#d39a52" ${st}/><path d="M32 24q5 0 4 5t-9 1t0-13t15 3t-4 19" fill="none" ${st}/>`,
  moon:`<path d="M7 36Q10 8 32 9t25 27q-10-12-25-12T7 36z" fill="#dca450" ${st}/>`,
  ring:`<circle cx="32" cy="25" r="12" fill="none" stroke="#c9893f" stroke-width="10"/>`,
  blob:`<path d="M5 33q0-9 13-9q3-9 15-6t9 7q18-2 17 8t-18 6q-10 6-20 0q-16 2-16-6z" fill="#d8a45a" ${st}/>`,
  knot:`<path d="M10 34C16 4 50 48 55 18C40 4 24 48 10 20" fill="none" stroke="#c98d46" stroke-width="10" stroke-linecap="round"/>`,
  square:`<rect x="15" y="13" width="34" height="27" rx="4" fill="#d8a45a" ${st}/>`
 };
 return svg(64,44,shapes[kind]+(extra||""));
}
function jamBun(c){return svg(64,44,`<circle cx="32" cy="23" r="19" fill="#d8a45a" stroke="#7a4a1d" stroke-width="1.5"/><circle cx="32" cy="23" r="10" fill="#a9712f"/><circle cx="32" cy="24" r="7" fill="${c}"/>`);}
function cake(c){
 const [icing,shape]=c;
 const b=shape==="slice"?'<path d="M10 39V22L54 14v25z" fill="#e3b566" stroke="#7a4a1d"/>':shape==="tin"?'<rect x="9" y="19" width="46" height="21" rx="7" fill="#e3b566" stroke="#7a4a1d"/>':'<path d="M11 20h42v17q-21 9-42 0z" fill="#e3b566" stroke="#7a4a1d"/><ellipse cx="32" cy="20" rx="21" ry="7" fill="#eec77e" stroke="#7a4a1d"/>';
 return svg(64,44,b+`<path d="M12 21l7-4 4 11 6-13 5 9 6-10 4 14 8-10" fill="none" stroke="${icing}" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"/>`);
}
function puddle(i){const w=[34,30,37,32][i%4];return svg(40,30,`<ellipse cx="20" cy="${i%2?19:23}" rx="${w/2}" ry="6" fill="#4a9bd9" stroke="#1d5f93"/>`);}
const duck=()=>svg(52,36,'<path d="M5 17q9 6 17 3q-1-16 11-16q10 0 10 10l8 3l-9 3q9 14-13 14Q4 36 5 17z" fill="#4a9bd9" stroke="#1d5f93" stroke-width="1.5"/><circle cx="34" cy="11" r="2" fill="#0b2d49"/>');
const map=address=>svg(120,50,'<rect x="1" y="1" width="118" height="48" rx="4" fill="#dce8cf"/><path d="M0 34H120M38 0V50M88 0L70 50" stroke="#fff" stroke-width="7"/><path d="M58 31q-11-13-8-19q8-10 16 0q3 6-8 19z" fill="#d1323d"/>')+`<p>${address}</p>`;

function item(part,art,name,detail){return `<div class="item" data-part="${part}">${art}<span><b>${name}</b>${detail?`<small>${detail}</small>`:""}</span></div>`;}
function siteHTML(){
 const has=i=>added.has(i);
 let h=`<div class="shop${val("flip")?" flip":""}">${picture(val("pic"))}<div><h4>${esc(val("name"))}</h4><p>${val("tag")}</p></div></div>`;
 if(has(0)){
  h+='<div class="openrow">'+(has(1)?'<div class="sign" data-part="status">OPEN</div>':`<div class="status" data-part="status">${val("status")}</div>`);
  if(has(2))h+=`<div class="dog" data-part="dog" role="img" aria-label="The baker's dog reads: OPEN">${dog(val("dog"))}<span class="bubble">OPEN</span></div>`;
  h+="</div>";
 }
 if(has(3))h+=`<p class="news" data-part="news">${val("news")}</p>`;
 if(has(4)){
  let items="";
  if(has(5))items+=has(6)?item("bun",jamBun(val("jam")[1]),"Puddle buns",val("jam")[0]+" jam"):item("bun",bake(val("bun")),"Puddle buns");
  if(has(7))items+=item("loaf",bake(val("loaf"),has(8)?'<path d="M2 16l8 4-6 3 7 5M62 16l-8 4 6 3-7 5" fill="none" stroke="#e0621b" stroke-width="2.5"/>':""),"Thunder loaf",has(8)?`<strong>${val("crack")}</strong> Heard from the street.`:"");
  if(has(9))items+=item("cake",cake(val("cake")),"Drizzle cake","Obviously.");
  if(!items)items=val("guess").map(g=>item("guess",bake(g[1]),g[0])).join("");
  h+=`<div data-part="oven"><h5>${val("ovenh")}</h5><div class="items">${items}</div></div>`;
 }
 if(has(10)){
  h+=`<div data-part="way"><h5>${val("way")}</h5>`;
  if(has(11)){
   const n=val("count");let r="";
   for(let i=0;i<n-1;i++)r+=`<span>${puddle(i)}</span>`;
   r+=has(12)?`<span data-part="duck" role="img" aria-label="A puddle shaped like a duck">${duck()}</span>`:`<span>${puddle(n-1)}</span>`;
   h+=`<div class="route">${r}</div><p>Follow the puddles. ${val("start")}</p>`;
  }else h+=map(val("address"));
  h+="</div>";
 }
 return h;
}
function descHTML(newest){
 function list(parent){
  const kids=LINES.map((l,i)=>i).filter(i=>LINES[i][1]===parent&&added.has(i));
  if(!kids.length)return "";
  return "<ul>"+kids.map(i=>`<li><span${i===newest?' class="new" id="newline"':""}>${LINES[i][0]}</span>${list(i)}</li>`).join("")+"</ul>";
 }
 return `<p>${FIRST}</p>`+list(-1);
}
function noteText(){
 const has=i=>added.has(i),m=[];
 if(!has(0))m.push("whether to say it is open");
 else if(!has(1))m.push("what the sign says");
 if(!has(4))m.push("what is baking");
 else{
  if(!has(5)&&!has(7)&&!has(9))m.push("what is in the oven");
  if(has(5)&&!has(6))m.push("what a puddle bun looks like");
  if(has(6))m.push("the flavour of the jam");
  if(has(7)&&!has(8))m.push("what a thunder loaf is like");
  if(has(9))m.push("what the cake looks like");
 }
 if(!has(10))m.push("how to get there");
 else if(!has(11))m.push("the address");
 else m.push("where the puddle route starts");
 if(has(2))m.push("the colour of the dog");
 m.push("the bakery's name","prices","what happens on a dry day");
 return "Not mentioned yet, so the AI would make these up: "+m.join(", ")+".";
}

const stage=$("stage"),slot=$("slot"),site=$("site"),desc=$("desc"),next=$("next"),pick=$("pick");
const open=()=>LINES.map((l,i)=>i).filter(i=>!added.has(i)&&(LINES[i][1]<0||added.has(LINES[i][1])));
function fit(){
 const col=slot.clientWidth;if(!col)return;
 const big=innerWidth>=1000,max=style==="receipt"?300:520;
 const top=slot.getBoundingClientRect().top;
 const avail=Math.max(190,big?innerHeight-(top+scrollY)-12:innerHeight-NAV-(top-stage.getBoundingClientRect().top)-10);
 let w=Math.min(col,max);
 site.style.transform="none";site.style.width=w+"px";
 let h=site.offsetHeight;
 if(h>avail){w=Math.min(max,col*h/avail);site.style.width=w+"px";h=site.offsetHeight;}
 const s=Math.max(.5,Math.min(avail/h,col/w,big&&innerHeight>850?1.25:1));
 site.style.transform=`scale(${s})`;
 site.style.left=Math.max(0,(col-w*s)/2)+"px";
 slot.style.height=Math.ceil(h*s)+"px";
}
let timer;
function draw(newest){
 clearTimeout(timer);
 desc.innerHTML=descHTML(newest);
 site.className="site s-"+style;
 site.innerHTML=siteHTML();
 $("note").textContent=noteText();
 const can=open(),done=!can.length;
 next.textContent=done?"Every line is added":"Add the next line";
 next.setAttribute("aria-disabled",done);
 pick.innerHTML="";
 pick.add(new Option(done?"No lines left":"Or choose a line…",""));
 can.forEach(i=>pick.add(new Option(LINES[i][0],i)));
 pick.disabled=done;
 fit();
}
function flash(el){
 el.classList.add("flash");
}
function settle(){timer=setTimeout(()=>{document.querySelectorAll("#stage .flash,#stage .new").forEach(e=>e.classList.remove("flash","new"));},2400);}
function reveal(a,b){
 const ra=a.getBoundingClientRect(),rb=b.getBoundingClientRect();
 const top=Math.min(ra.top,rb.top),bottom=Math.max(ra.bottom,rb.bottom);
 if(top>=NAV&&bottom<=innerHeight)return;
 let d=stage.getBoundingClientRect().top-NAV-2;
 if(bottom-d>innerHeight)d=bottom-innerHeight+4;
 if(top-d<NAV)d=top-NAV-4;
 scrollBy(0,d);
}
function add(i){
 added.add(i);
 draw(i);
 const line=$("newline");
 desc.scrollTop=line.offsetTop-(desc.clientHeight-line.offsetHeight)/2;
 const part=site.querySelector(`[data-part="${LINES[i][2]}"]`)||site;
 flash(part);
 reveal(line,part);
 settle();
 $("say").textContent="Added: "+LINES[i][0]+" The website changed.";
}
next.onclick=()=>{const can=open();if(can.length)add(can[0]);};
pick.onchange=()=>{if(pick.value!=="")add(+pick.value);};
$("again").onclick=()=>{build();draw();flash(site);reveal(site,site);settle();$("say").textContent="Built again. The bakery is now called "+val("name")+".";};
$("reset").onclick=()=>{added.clear();draw();desc.scrollTop=0;$("say").textContent="Back to the first sentence.";};
document.querySelectorAll("[data-style]").forEach(b=>b.onclick=()=>{
 style=b.dataset.style;
 document.querySelectorAll("[data-style]").forEach(x=>x.setAttribute("aria-pressed",x===b));
 draw();flash(site);reveal(site,site);settle();
});
build();draw();
addEventListener("resize",fit);
addEventListener("load",fit);

/* ---------- try it ---------- */
const idea=$("idea"),message=$("message"),copy=$("copy"),copied=$("copied");
function update(){
 const t=idea.value.trim();
 message.textContent="Please build this:\n\n"+t+"\n\nIf I haven't mentioned something, decide for yourself. Give me one HTML file that I can open in a browser.";
 copy.setAttribute("aria-disabled",!t);
 copied.textContent=t?"":"Type a sentence first.";
}
idea.addEventListener("input",update);update();
function oldCopy(){
 const r=document.createRange();r.selectNodeContents(message);
 const s=getSelection();s.removeAllRanges();s.addRange(r);
 let ok=false;try{ok=document.execCommand("copy");}catch(e){}
 copied.textContent=ok?"Copied.":"Selected. Now copy it.";
}
copy.onclick=()=>{
 if(!idea.value.trim())return;
 if(navigator.clipboard)navigator.clipboard.writeText(message.textContent).then(()=>{copied.textContent="Copied.";},oldCopy);
 else oldCopy();
};

/* ---------- explorer ---------- */
let pages={};
try{pages=JSON.parse($("pages").textContent)||{};}catch(e){}
const has=p=>Object.prototype.hasOwnProperty.call(pages,p);
const REPO="https://github.com/JKershaw/canon-research/blob/main/canon/tree/";
const TOP="canon.md";
const route=p=>"#/"+encodeURI(p);
const el=(tag,text)=>{const e=document.createElement(tag);if(text!==undefined)e.textContent=text;return e;};
function link(href,from){
 const a=el("a");
 if(/^[a-z][a-z0-9+.-]*:|^\/\//i.test(href)){if(/^(https?:|mailto:|\/\/)/i.test(href))a.href=href;return a;}
 try{
  const u=new URL(href,"http://x/root/"+from);
  const p=decodeURIComponent(u.pathname.slice(6));
  if(u.pathname.startsWith("/root/")&&has(p)){a.href=route(p);a.dataset.page=p;return a;}
  a.href=new URL(href,REPO+from.slice(0,from.lastIndexOf("/")+1)).href;
 }catch(e){}
 return a;
}
function inline(parent,text,from){
 const re=/`([^`]+)`|\[((?:`[^`]*`|[^\]`])*)\]\(([^()\s]*(?:\([^()\s]*\)[^()\s]*)*)\)|\*\*((?:`[^`]*`|[^`])+?)\*\*|\*(?![\s*])((?:`[^`]*`|\*\*[^*]+\*\*|[^*`])+?)\*|(?<![A-Za-z0-9])_(?!\s)([^_]+?)_(?![A-Za-z0-9])/g;
 let last=0,m;
 while((m=re.exec(text))){
  parent.append(text.slice(last,m.index));last=re.lastIndex;
  let node;
  if(m[1]!==undefined)node=el("code",m[1]);
  else{
   node=m[2]!==undefined?link(m[3],from):el(m[4]!==undefined?"strong":"em");
   const at=re.lastIndex;
   inline(node,m[2]!==undefined?m[2]:m[4]||m[5]||m[6],from);
   re.lastIndex=at;
  }
  parent.append(node);
 }
 parent.append(text.slice(last));
}
const ITEM=/^( *)([-*+]|\d+[.)])\s+(.*)$/;
const STARTS=/^\s*(#{1,6}\s|>|[-*+]\s|\d+[.)]\s|\|)/;
const indent=s=>s.length-s.replace(/^ +/,"").length;
function blocks(parent,lines,from){
 let i=0;
 while(i<lines.length){
  const l=lines[i];let m;
  if(!l.trim()){i++;continue;}
  if((m=l.match(/^(#{1,6})\s+(.*)$/))){
   const h=el("h"+Math.min(6,m[1].length+2));if(m[1].length===1)h.dataset.h1="";
   inline(h,m[2],from);parent.append(h);i++;
  }else if(/^\s*>/.test(l)){
   const inner=[];while(i<lines.length&&/^\s*>/.test(lines[i]))inner.push(lines[i++].replace(/^\s*>\s?/,""));
   const q=el("blockquote");blocks(q,inner,from);parent.append(q);
  }else if((m=l.match(ITEM))){
   const base=m[1].length,num=/\d/.test(m[2]),list=el(num?"ol":"ul");
   if(num)list.start=parseInt(m[2],10);
   while(i<lines.length){
    const it=lines[i].match(ITEM);
    if(!it||it[1].length!==base||/\d/.test(it[2])!==num)break;
    const body=[it[3]];i++;
    while(i<lines.length){
     const s=lines[i];
     if(!s.trim()){
      let j=i;while(j<lines.length&&!lines[j].trim())j++;
      if(j<lines.length&&indent(lines[j])>=base+2){body.push("");i++;continue;}
      break;
     }
     if(indent(s)>=base+2)body.push(s.slice(Math.min(indent(s),base+(num?3:2))));
     else if(!STARTS.test(s)&&lines[i-1].trim())body.push(s.trim());
     else break;
     i++;
    }
    const li=el("li");blocks(li,body,from);
    const ps=[...li.children].filter(c=>c.tagName==="P");
    if(ps.length===1)ps[0].replaceWith(...ps[0].childNodes);
    list.append(li);
    let j=i;while(j<lines.length&&!lines[j].trim())j++;
    const nx=j<lines.length&&lines[j].match(ITEM);
    if(nx&&nx[1].length===base&&/\d/.test(nx[2])===num)i=j;
   }
   parent.append(list);
  }else if(/^\s*\|/.test(l)&&/^[\s|:-]*-[\s|:-]*$/.test(lines[i+1]||"")){
   const cells=s=>s.trim().replace(/^\||\|$/g,"").match(/(?:`[^`]*`|\\\||[^|])*(?:\||$)/g).filter((c,n,a)=>n<a.length-1||c!=="").map(c=>c.replace(/(^|[^\\])\|$/,"$1").replace(/\\\|/g,"|").trim());
   const wrap=el("div"),t=el("table");wrap.className="tablewrap";
   const row=(s,tag)=>{const tr=el("tr");cells(s).forEach(c=>{const d=el(tag);inline(d,c,from);tr.append(d);});t.append(tr);};
   row(l,"th");i+=2;
   while(i<lines.length&&/^\s*\|/.test(lines[i]))row(lines[i++],"td");
   wrap.append(t);parent.append(wrap);
  }else{
   const text=[l.trim()];i++;
   while(i<lines.length&&lines[i].trim()&&!STARTS.test(lines[i]))text.push(lines[i++].trim());
   const p=el("p");inline(p,text.join(" "),from);parent.append(p);
  }
 }
}
function render(path){const d=el("div");blocks(d,String(pages[path]).replace(/\r/g,"").split("\n"),path);return d;}

const info={},kids={},up={};
for(const p in pages){
 const d=render(p),h=d.querySelector("[data-h1]"),para=[...d.children].find(c=>c.tagName==="P");
 info[p]={title:h?h.textContent:p,para:para,links:[...d.querySelectorAll("a[data-page]")].map(a=>a.dataset.page)};
}
const title=p=>info[p].title;
function pageLink(p){const a=el("a",title(p));a.href=route(p);a.dataset.page=p;return a;}
if(has(TOP)){
 const seen=new Set([TOP]),queue=[TOP];
 for(let n=0;n<queue.length;n++){
  const p=queue[n];kids[p]=[];
  info[p].links.forEach(c=>{if(!seen.has(c)){seen.add(c);up[c]=p;kids[p].push(c);queue.push(c);}});
 }
 const branch=p=>{const li=el("li");li.append(pageLink(p));if(kids[p].length){const u=el("ul");kids[p].forEach(c=>u.append(branch(c)));li.append(u);}return li;};
 const root=el("ul");root.append(branch(TOP));$("tree").append(root);
}
if(has("packs.md")){
 let group="",cards=null;const done=new Set();
 String(pages["packs.md"]).split("\n").forEach(line=>{
  const h=line.match(/^#{2,6}\s+(.*)$/);
  if(h){group=h[1];cards=null;return;}
  const d=el("div");inline(d,line,"packs.md");
  d.querySelectorAll("a[data-page]").forEach(a=>{
   const p=a.dataset.page;
   if(!p.startsWith("packs/")||done.has(p))return;
   done.add(p);
   if(!cards){
    if(group){const t=el("h3");inline(t,group,"packs.md");$("shelf").append(t);}
    cards=el("div");cards.className="cards";$("shelf").append(cards);
   }
   const c=el("div"),t=el("h5");c.className="card";t.append(pageLink(p));c.append(t);
   if(info[p].para)c.append(info[p].para.cloneNode(true));
   cards.append(c);
  });
 });
}
if(!$("shelf").children.length)$("shelfpart").hidden=true;
if(!Object.keys(pages).length){$("tree").hidden=true;$("explore").style.gridTemplateColumns="minmax(0,1fr)";}

let current=null;
function show(path){
 current=path;
 const crumbs=$("crumbs"),doc=$("doc");
 crumbs.textContent="";doc.textContent="";
 crumbs.hidden=!has(path);
 document.querySelectorAll("#tree a").forEach(a=>{if(a.dataset.page===path)a.setAttribute("aria-current","page");else a.removeAttribute("aria-current");});
 if(!Object.keys(pages).length){doc.append(el("p","The pages are added when this website is published."));return;}
 if(!has(path)){
  const p=el("p","There is no page at this address. "),a=el("a","Go to the top page");a.href=route(TOP);p.append(a);doc.append(p);return;
 }
 const chain=[path];while(up[chain[0]])chain.unshift(up[chain[0]]);
 if(chain[0]!==TOP&&has(TOP))chain.unshift(TOP);
 chain.forEach((p,n)=>{
  if(n)crumbs.append(el("span","›"));
  crumbs.append(n===chain.length-1?el("strong",title(p)):pageLink(p));
 });
 if(chain.length>1){const a=pageLink(chain[chain.length-2]);a.textContent="↑ Up";a.style.marginLeft="auto";crumbs.append(a);}
 doc.append(...render(path).childNodes);
}
const fromHash=()=>{
 if(!location.hash.startsWith("#/"))return null;
 let p=location.hash.slice(2);try{p=decodeURIComponent(p);}catch(e){}
 return p||TOP;
};
const remember=()=>{try{history.replaceState({page:current},"");}catch(e){}};
const toView=()=>requestAnimationFrame(()=>$("view").scrollIntoView());
function onHash(){
 const p=fromHash(),was=current;
 const want=p||(history.state&&history.state.page)||current;
 if(want!==was)show(want);
 remember();
 if(p||want!==was)toView();
}
show(fromHash()||(history.state&&history.state.page)||TOP);
remember();
addEventListener("hashchange",onHash);
document.addEventListener("click",e=>{
 const a=e.target.closest&&e.target.closest('a[href^="#/"]');
 if(a&&a.getAttribute("href")===location.hash&&!e.ctrlKey&&!e.metaKey){e.preventDefault();show(fromHash());toView();}
});
if(fromHash())addEventListener("load",()=>setTimeout(toView,0));
})();
</script>
</body>
</html>
```

Choices I made where the pages left things open:

- **Choosing lines:** besides "Add the next line", a menu lets the visitor pick any line whose parent line is already showing.
- **Fitting the screen:** the bakery website shrinks to fit the window. If a new line or its change is off screen, the page scrolls to show both.
- **Pictures and pages:** the three screenshots and their websites need to sit in a `bakery/` folder beside the file. The explorer shows a short message until publishing fills in the pages.
