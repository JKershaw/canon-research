```html
<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Pøs, the bakery that opens when it rains</title>
<meta name="description" content="A bakery in Bergen that opens when it rains and shuts when it stops.">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Bagel+Fat+One&family=Familjen+Grotesk:wght@400;500;700&display=swap" rel="stylesheet">
<style>
:root{
  --ink:#13232b; --cream:#fbe9c6; --paint:#952947; --paint-deep:#6d1a32;
  --glow:#ffc562; --pale:#e4ebe9;
  --sky:#38505b; --on-sky:#edf4f4; --line:#8aa3ac; --road:#22343c;
  --display:"Bagel Fat One","Arial Rounded MT Bold",system-ui,sans-serif;
  --body:"Familjen Grotesk",system-ui,sans-serif;
  --pad:clamp(16px,4vw,56px);
}
body.dry{--sky:#b9dbe8;--on-sky:#13232b;--line:#527482;--road:#a9aba4}
*{box-sizing:border-box}
html{scroll-behavior:smooth}
body{margin:0;font:400 1.0625rem/1.55 var(--body);background:var(--sky);color:var(--on-sky);transition:background-color .9s,color .5s}
h1,h2,h3,p,ul,dl,dd{margin:0;padding:0}
ul{list-style:none}
h1,h2,h3{font-family:var(--display);font-weight:400;line-height:1.02;text-wrap:balance}
a{color:inherit;text-underline-offset:.25em}
button{font:inherit;color:inherit;cursor:pointer}
:focus-visible{outline:3px solid var(--glow);outline-offset:3px}
body.dry .on-sky :focus-visible{outline-color:var(--paint)}
.wrap{max-width:1280px;margin:auto;padding-inline:var(--pad)}

/* Shopfront */
.street{position:relative;overflow:hidden}
#rain{position:absolute;inset:0;width:100%;height:100%;pointer-events:none;z-index:3}
nav{display:flex;flex-wrap:wrap;justify-content:space-between;gap:4px 24px;padding-block:16px}
nav ul{display:flex;gap:22px}
nav a{display:inline-block;padding:6px 0}
.shop{background:var(--paint);color:var(--cream);border-radius:6px 6px 0 0}
.fascia{display:flex;align-items:center;justify-content:space-between;gap:24px;padding:14px clamp(18px,3vw,40px) 18px;background:var(--paint-deep);border-radius:6px 6px 0 0}
.name{font:400 clamp(4.2rem,12vw,9.5rem)/.95 var(--display)}
.fascia p{max-width:15em;text-align:right;font-size:clamp(1rem,1.7vw,1.35rem);line-height:1.3}
.front{display:grid;grid-template-columns:minmax(290px,5fr) 8fr;gap:clamp(20px,3vw,40px);padding:clamp(18px,3vw,40px)}
.front>*{min-width:0}
.entry{display:flex;flex-direction:column;align-items:flex-start;gap:18px}
.sign{background:var(--cream);color:var(--paint-deep);font:400 1.6rem/1 var(--display);padding:12px 22px 14px;border-radius:5px;transform:rotate(-3deg);transition:background-color .5s,color .5s}
.dry .sign{background:var(--ink);color:var(--cream);transform:rotate(2deg)}
h1{font-size:clamp(2.6rem,5vw,4.3rem)}
#status{font-size:1.15rem;line-height:1.45;max-width:27em;min-height:4.3em}
.modes{margin-top:auto}
.modes p{font-size:.95rem;margin-bottom:8px}
.modes div{display:flex;flex-wrap:wrap;gap:8px}
.modes button,.wipe{min-height:44px;padding:8px 15px;border:1.5px solid var(--cream);border-radius:5px;background:transparent;color:var(--cream)}
.modes button:hover,.wipe:hover{background:var(--paint-deep)}
.modes button[aria-pressed=true]{background:var(--cream);color:var(--paint-deep);font-weight:700}
.pane{position:relative;height:clamp(300px,42vw,500px);overflow:hidden;border:10px solid var(--paint-deep);border-radius:4px;background:#a75d22}
.pane svg.scene,#fog{position:absolute;inset:0;width:100%;height:100%;display:block}
#fog{opacity:.9;touch-action:pan-y;cursor:grab}
.shutter{position:absolute;inset:0;z-index:2;display:grid;place-items:center;padding:20px;transform:translateY(-102%);visibility:hidden;transition:transform 1.3s cubic-bezier(.5,0,.2,1),visibility 0s 1.3s;
  background:repeating-linear-gradient(#8fa1a5 0 3px,#b9c6c7 3px 6px,#a5b4b6 6px 24px,#76888d 24px 26px)}
.dry .shutter{transform:none;visibility:visible;transition:transform 1.3s cubic-bezier(.5,0,.2,1),visibility 0s}
.note{background:#fffdf4;color:var(--ink);padding:24px 28px;max-width:330px;transform:rotate(-2deg);box-shadow:0 3px 8px #13232b55}
.note b{display:block;font:400 1.75rem/1.1 var(--display);margin-bottom:8px}
.under{display:flex;justify-content:space-between;align-items:center;gap:16px;margin-top:12px}
.dry .under{visibility:hidden}
.road{height:46px;background:var(--road);transition:background-color .9s}

/* Forecast */
section{padding-block:clamp(56px,8vw,104px)}
h2{font-size:clamp(2.1rem,4.6vw,3.6rem);margin-bottom:16px}
.lede{max-width:36em;font-size:1.15rem}
.hours{display:grid;grid-template-columns:4fr 9fr;gap:clamp(28px,5vw,72px);margin-top:40px}
.hours>*{min-width:0}
#slots li{padding:12px 0;border-bottom:1px solid var(--line);display:flex;justify-content:space-between;gap:16px}
#slots span:last-child{font-weight:700;font-variant-numeric:tabular-nums;text-align:right}
.scroll{overflow-x:auto;padding-bottom:6px}
#chart{display:grid;grid-template-columns:repeat(48,minmax(11px,1fr));gap:3px;min-width:640px;height:230px;border-top:3px solid currentColor}
#chart div{position:relative}
#chart i{display:block;border-radius:0 0 8px 8px;background:var(--glow)}
.dry #chart i{background:var(--paint)}
#chart .none{height:4px;background:var(--line)!important;opacity:.6}
#chart span{position:absolute;bottom:0;left:0;white-space:nowrap;font-size:.875rem;line-height:1.3}
#source{font-size:.95rem;margin-top:12px}

/* Bakes */
.bakes{background:var(--pale);color:var(--ink)}
.tier{display:grid;grid-template-columns:4fr 9fr;gap:20px clamp(28px,5vw,72px);padding-block:32px;border-top:2px solid var(--ink)}
.tier:first-of-type{margin-top:40px}
.tier h3{font-size:clamp(2.1rem,4vw,3.2rem);color:var(--paint)}
.flag{display:inline-block;margin-top:12px;padding:3px 10px;border-radius:4px;border:1.5px solid var(--ink);font-size:.95rem}
.tier.on .flag{background:var(--glow);font-weight:700}
.tier dl>div{display:grid;grid-template-columns:1fr auto;gap:0 20px;padding-bottom:18px}
.tier dl>div:last-child{padding-bottom:0}
dt{font-weight:700;font-size:1.25rem}
.price{font-weight:700;font-size:1.25rem;font-variant-numeric:tabular-nums}
.what{grid-column:1/-1;max-width:34em}

/* Rules */
.rules{background:var(--paint);color:var(--cream)}
.rules ul{columns:2;column-gap:clamp(28px,5vw,72px);margin-top:36px}
.rules li{break-inside:avoid;padding-bottom:28px;max-width:32em}
.rules strong{display:block;font:400 1.45rem/1.2 var(--display);margin-bottom:6px}
footer{background:var(--ink);color:var(--pale);padding-block:44px}
footer .wrap{display:flex;flex-wrap:wrap;justify-content:space-between;gap:24px 48px}

@media(max-width:800px){
  .front,.hours,.tier{grid-template-columns:1fr}
  .front .display{order:-1}
  .rules ul{columns:1}
  .modes{margin-top:4px}
  #status{min-height:0}
}
@media(max-width:480px){.fascia p{font-size:.95rem}.under{font-size:.95rem}}
@media(prefers-reduced-motion:reduce){*{transition:none!important;scroll-behavior:auto!important}}
</style>
</head>
<body>
<header class="street on-sky">
  <canvas id="rain" aria-hidden="true"></canvas>
  <nav class="wrap" aria-label="Main">
    <span style="padding:6px 0">Nordnes, Bergen</span>
    <ul><li><a href="#hours">Hours</a></li><li><a href="#bakes">Bakes</a></li><li><a href="#rules">Rules</a></li></ul>
  </nav>
  <div class="wrap">
    <div class="shop">
      <div class="fascia"><div class="name" lang="no">Pøs</div><p>A bakery for bad weather</p></div>
      <div class="front">
        <div class="entry">
          <div class="sign" id="sign" lang="no">Åpent</div>
          <h1>We open when it rains.</h1>
          <p id="status" role="status">Checking the sky over Bergen…</p>
          <div class="modes">
            <p id="modeLabel">See the shop in other weather</p>
            <div role="group" aria-labelledby="modeLabel">
              <button data-mode="live" aria-pressed="true">Bergen now</button>
              <button data-mode="wet" aria-pressed="false">Make it rain</button>
              <button data-mode="dry" aria-pressed="false">Dry it up</button>
            </div>
          </div>
        </div>
        <div class="display">
          <div class="pane" id="pane">
            <svg class="scene" viewBox="0 0 800 500" preserveAspectRatio="xMidYMid slice" role="img" aria-label="Lit bakery shelves stacked with loaves and buns, seen through a steamed-up window">
              <defs>
                <radialGradient id="g" cx=".5" cy=".3" r=".8"><stop stop-color="#ffdc8c"/><stop offset=".55" stop-color="#e99a43"/><stop offset="1" stop-color="#8d431c"/></radialGradient>
                <symbol id="loaf" viewBox="0 0 120 74"><path d="M6 66Q-4 22 38 10Q60 4 82 10Q124 22 114 66Q60 75 6 66Z" fill="#a9571b"/><path d="M14 42Q22 17 60 14Q34 24 26 48Z" fill="#cf8237"/><path d="M36 19q12 10 8 30M60 15q12 12 8 34M83 19q10 12 5 30" fill="none" stroke="#f9d79b" stroke-width="6" stroke-linecap="round"/></symbol>
                <symbol id="bun" viewBox="0 0 70 60"><ellipse cx="35" cy="33" rx="33" ry="25" fill="#c87730"/><path d="M35 32q6-5 9 1t-9 9q-15 1-15-10t16-14q19 1 19 15t-17 18" fill="none" stroke="#71340f" stroke-width="5" stroke-linecap="round"/><path d="M17 22h.1M28 14h.1M45 13h.1M56 24h.1M12 36h.1M30 26h.1M47 27h.1" stroke="#fff3d6" stroke-width="4" stroke-linecap="round"/></symbol>
                <symbol id="skole" viewBox="0 0 70 60"><ellipse cx="35" cy="34" rx="33" ry="24" fill="#bd6e2a"/><ellipse cx="35" cy="29" rx="25" ry="16" fill="#fff6e2"/><ellipse cx="35" cy="28" rx="13" ry="9" fill="#ffc83d"/></symbol>
                <symbol id="rye" viewBox="0 0 110 66"><path d="M8 64V24Q8 6 30 6H80Q102 6 102 24V64Z" fill="#5b2c14"/><path d="M16 24q3-11 18-11h42q15 0 18 11" fill="none" stroke="#99592b" stroke-width="6" stroke-linecap="round"/></symbol>
              </defs>
              <path fill="url(#g)" d="M0 0h800v500H0z"/>
              <g stroke="#4b2212" stroke-width="4"><path d="M170 0v52M400 0v36M630 0v52"/></g>
              <g fill="#4b2212"><path d="M130 88q4-38 40-38t40 38zM360 72q4-38 40-38t40 38zM590 88q4-38 40-38t40 38z"/></g>
              <g fill="#fff8d8"><ellipse cx="170" cy="89" rx="27" ry="9"/><ellipse cx="400" cy="73" rx="27" ry="9"/><ellipse cx="630" cy="89" rx="27" ry="9"/></g>
              <g fill="#6b3216"><path d="M40 214h720v14H40zM40 338h720v14H40z"/><path d="M70 228h12v110H70zM718 228h12v110h-12z"/></g>
              <use href="#rye" x="60" y="143" width="120" height="72"/><use href="#rye" x="186" y="143" width="120" height="72"/><use href="#loaf" x="325" y="133" width="135" height="84"/><use href="#loaf" x="470" y="133" width="135" height="84"/><use href="#loaf" x="614" y="133" width="135" height="84"/>
              <use href="#bun" x="98" y="270" width="80" height="70"/><use href="#bun" x="182" y="270" width="80" height="70"/><use href="#bun" x="266" y="270" width="80" height="70"/><use href="#bun" x="140" y="224" width="80" height="70"/><use href="#bun" x="224" y="224" width="80" height="70"/>
              <use href="#skole" x="390" y="271" width="80" height="70"/><use href="#skole" x="474" y="271" width="80" height="70"/><use href="#skole" x="558" y="271" width="80" height="70"/><use href="#skole" x="638" y="271" width="80" height="70"/>
              <path d="M0 440h800v60H0z" fill="#4b2212"/><path d="M0 432h800v12H0z" fill="#8a4a24"/>
              <use href="#loaf" x="40" y="342" width="155" height="96"/><use href="#loaf" x="180" y="342" width="155" height="96"/><use href="#rye" x="352" y="354" width="135" height="82"/><use href="#bun" x="508" y="358" width="90" height="78"/><use href="#bun" x="600" y="358" width="90" height="78"/><use href="#skole" x="692" y="358" width="90" height="78"/>
            </svg>
            <canvas id="fog" aria-hidden="true"></canvas>
            <div class="shutter"><div class="note"><b>Shut. It's dry out.</b><span id="note">Go and enjoy it. We'll be back with the rain.</span></div></div>
          </div>
          <div class="under"><span>The glass steams up. Wipe it to see in.</span><button class="wipe" id="wipe">Wipe it all</button></div>
        </div>
      </div>
    </div>
  </div>
  <div class="road"></div>
</header>

<main>
<section id="hours" class="on-sky"><div class="wrap">
  <h2>Opening hours are the forecast</h2>
  <p class="lede">If it's raining, the oven is on, day or night. These are the next 48 hours in Bergen. The longer the bar, the harder the rain.</p>
  <div class="hours">
    <ul id="slots"><li>Reading the forecast…</li></ul>
    <div>
      <div class="scroll" tabindex="0" role="region" aria-label="Hourly rain chart. The same opening times are given in the list."><div id="chart" aria-hidden="true"></div></div>
      <p id="source"></p>
    </div>
  </div>
</div></section>

<section id="bakes" class="bakes"><div class="wrap">
  <h2>The harder it rains, the more we bake</h2>
  <p class="lede">Drizzle gets you a bun and a coffee. A proper downpour gets you the whole counter.</p>
  <article class="tier" data-min="0">
    <div><h3 lang="no">Yr</h3><p>Drizzle, any rain at all</p><span class="flag"></span></div>
    <dl>
      <div><dt>Skillingsbolle</dt><dd class="price">48 kr</dd><dd class="what">Bergen's own cinnamon bun, rolled wide and heavy with sugar.</dd></div>
      <div><dt>Filter coffee</dt><dd class="price">38 kr</dd><dd class="what">Refills until it stops.</dd></div>
    </dl>
  </article>
  <article class="tier" data-min="1">
    <div><h3 lang="no">Regn</h3><p>Steady rain, from 1 mm an hour</p><span class="flag"></span></div>
    <dl>
      <div><dt>Skolebolle</dt><dd class="price">54 kr</dd><dd class="what">Cardamom bun with a custard middle and a coconut rim.</dd></div>
      <div><dt>Dark rye</dt><dd class="price">96 kr</dd><dd class="what">Dense, sour and still good three dry days later.</dd></div>
    </dl>
  </article>
  <article class="tier" data-min="4">
    <div><h3 lang="no">Pøsregn</h3><p>Bucketing down, from 4 mm an hour</p><span class="flag"></span></div>
    <dl>
      <div><dt>Downpour loaf</dt><dd class="price">118 kr</dd><dd class="what">Big sourdough, baked until the crust is almost black.</dd></div>
      <div><dt>Chocolate cake</dt><dd class="price">75 kr</dd><dd class="what">Cut from the tray, still warm. Say when.</dd></div>
      <div><dt>Cheese toastie</dt><dd class="price">89 kr</dd><dd class="what">Rye, brown cheese and butter, pressed on the oven door.</dd></div>
    </dl>
  </article>
</div></section>

<section id="rules" class="rules"><div class="wrap">
  <h2>What counts as rain</h2>
  <ul>
    <li><strong>Three drops on the step</strong>The baker lives upstairs and goes down to check. Three drops and the shutter goes up.</li>
    <li><strong>Sleet counts, snow doesn't</strong>Snow is pretty. You don't need a bun to get through it.</li>
    <li><strong>If it stops, you're still served</strong>Anyone already in the queue gets their bread. Then the shutter comes down.</li>
    <li><strong>Drip wherever you like</strong>The floor is stone and there are hooks by the oven for wet coats.</li>
    <li><strong>No pre-orders</strong>We don't know when we'll be open either.</li>
    <li><strong>Umbrellas go home with someone</strong>Take one from the stand if you need it. Bring it back next time it rains.</li>
  </ul>
</div></section>
</main>

<footer><div class="wrap">
  <p><strong>Pøs</strong><br>Nordnes, Bergen, Norway</p>
  <p style="max-width:27em">In Norwegian a <i lang="no">pøs</i> is a bucket, and <i lang="no">pøsregn</i> is the kind of rain that seems to come out of one.</p>
  <p>Weather by <a href="https://open-meteo.com/">Open-Meteo</a></p>
</div></footer>

<script>
const $=s=>document.querySelector(s), $$=s=>[...document.querySelectorAll(s)];
const calm=matchMedia('(prefers-reduced-motion: reduce)').matches;
let mode='live', live=null, failed=false, slots=[], wet=true;

/* ---------- Weather ---------- */
const HOUR=36e5;
const fmt=(d,o)=>new Intl.DateTimeFormat('en-GB',{...o,timeZone:'UTC'}).format(d);
const clock=d=>fmt(d,{hour:'2-digit',minute:'2-digit'});
function dayName(d,first){
  const n=Math.floor(d/864e5)-Math.floor(first/864e5);
  return n===0?'Today':n===1?'Tomorrow':fmt(d,{weekday:'long'});
}
function showForecast(hours,sample){
  slots=[];
  const first=hours[0].t;
  hours.forEach((h,i)=>{
    if(h.mm<.1)return;
    const last=slots[slots.length-1];
    if(last&&last.end===i)last.end=i+1; else slots.push({start:i,end:i+1});
  });
  slots.forEach(s=>{
    s.from=hours[s.start].t; s.to=new Date(+hours[s.end-1].t+HOUR);
    s.day=dayName(s.from,first); s.open=s.end===hours.length;
  });
  $('#slots').replaceChildren(...(slots.length?slots.slice(0,6).map(s=>{
    const li=document.createElement('li'),a=document.createElement('span'),b=document.createElement('span');
    a.textContent=s.day;
    b.textContent=s.open?`from ${clock(s.from)}`:`${clock(s.from)}–${clock(s.to)}`;
    li.append(a,b);return li;
  }):[Object.assign(document.createElement('li'),{textContent:'No rain in the next 48 hours. Sorry.'})]));
  const max=Math.max(3,...hours.map(h=>h.mm));
  $('#chart').replaceChildren(...hours.map((h,i)=>{
    const d=document.createElement('div'),bar=document.createElement('i');
    if(h.mm<.1)bar.className='none'; else bar.style.height=12+h.mm/max*168+'px';
    d.append(bar);
    if(i%6===0&&i<46){const s=document.createElement('span');s.textContent=clock(h.t);d.append(s);}
    return d;
  }));
  $('#source').textContent=sample?"We couldn't reach the weather service, so this is a sample forecast.":'Live forecast for Bergen, in local time.';
}
async function getWeather(){
  try{
    const u='https://api.open-meteo.com/v1/forecast?latitude=60.39&longitude=5.32&current=temperature_2m,rain,showers&hourly=rain,showers&forecast_hours=49&timezone=Europe%2FOslo';
    const ctl=new AbortController(), timer=setTimeout(()=>ctl.abort(),8000);
    const r=await fetch(u,{signal:ctl.signal}); 
    if(!r.ok)throw Error(r.status);
    const j=await r.json(); clearTimeout(timer);
    const c=j.current,h=j.hourly;
    // Hourly totals cover the hour before each timestamp, so shift by one.
    const hours=h.time.slice(0,48).map((t,i)=>({t:new Date(t+':00Z'),mm:(h.rain[i+1]||0)+(h.showers[i+1]||0)}));
    live={rate:((c.rain||0)+(c.showers||0))*3600/(c.interval||900),temp:Math.round(c.temperature_2m)};
    showForecast(hours,false);
  }catch(e){
    failed=true;
    const now=Math.floor(Date.now()/HOUR)*HOUR;
    showForecast(Array.from({length:48},(_,i)=>({t:new Date(now+i*HOUR),mm:Math.max(0,Math.sin(i/4+.9)*3+Math.sin(i*1.7)*1.1)})),true);
  }
  apply();
}
function apply(){
  const rate=mode==='wet'?5:mode==='dry'?0:live?live.rate:2;
  wet=rate>0;
  document.body.classList.toggle('dry',!wet);
  $('#sign').textContent=wet?'Åpent':'Stengt';
  const next=slots.find(s=>s.start>0)||slots[0];
  const when=next?`Next rain: ${next.day.toLowerCase().replace(/^[^t]/,c=>c.toUpperCase())} around ${clock(next.from)}.`:'No rain due in the next 48 hours.';
  let msg;
  if(mode==='wet')msg="This is a preview. It's pouring, the shutter is up and everything is on the counter.";
  else if(mode==='dry')msg="This is a preview. It's dry, so the shutter is down and the oven is off.";
  else if(live)msg=wet?`It's raining in Bergen and ${live.temp}°C. We're open, come in and drip.`:`It's dry in Bergen and ${live.temp}°C, so we're shut. ${when}`;
  else msg=failed?"We can't reach the weather right now, so here's the shop on a rainy day. Look out of the window to be sure.":'Checking the sky over Bergen…';
  $('#status').textContent=msg;
  $('#note').textContent=live?`Go and enjoy it. ${when}`:"Go and enjoy it. We'll be back with the rain.";
  $$('.tier').forEach(t=>{
    const on=wet&&rate>=+t.dataset.min;
    t.classList.toggle('on',on);
    t.querySelector('.flag').textContent=on?'On the counter':wet?'Needs more rain':'Waiting for rain';
  });
  $$('[data-mode]').forEach(b=>b.setAttribute('aria-pressed',b.dataset.mode===mode));
  heavy=Math.min(1,.35+rate/7);
  start();
}
$$('[data-mode]').forEach(b=>b.onclick=()=>{mode=b.dataset.mode;apply()});

/* ---------- Steamed glass and rain ---------- */
const fog=$('#fog'),f=fog.getContext('2d'),rain=$('#rain'),r=rain.getContext('2d');
let W=0,H=0,RW=0,RH=0,heavy=.6,running=false,visible=true,prev=0,mist=0,last=null,drops=[],streaks=[];
function steam(a){
  f.globalCompositeOperation='source-over';f.globalAlpha=a;
  const g=f.createLinearGradient(0,0,0,H);
  g.addColorStop(0,'#d9c9a4');g.addColorStop(.5,'#c3c7bb');g.addColorStop(1,'#98aaad');
  f.fillStyle=g;f.fillRect(0,0,W,H);f.globalAlpha=1;
}
function rub(x1,y1,x2,y2,w,a){
  f.globalCompositeOperation='destination-out';f.lineCap='round';
  for(const [k,o] of [[1.35,.35],[1,1]]){
    f.globalAlpha=a*o;f.lineWidth=w*k;f.beginPath();f.moveTo(x1,y1);f.lineTo(x2,y2+.01);f.stroke();
  }
  f.globalAlpha=1;
}
// One wiped patch always stays mostly clear, as if someone just looked in.
function smear(a){
  const w=H*.2;
  rub(W*.24,H*.42,W*.68,H*.33,w,a);rub(W*.68,H*.46,W*.27,H*.57,w,a);rub(W*.3,H*.71,W*.62,H*.63,w,a);
}
function size(){
  const w=fog.clientWidth,h=fog.clientHeight;
  if(w!==W||h!==H){
    W=fog.width=w;H=fog.height=h;steam(1);smear(1);
    drops=Array.from({length:Math.round(W/24)},()=>({x:Math.random()*W,y:Math.random()*H,s:1.5+Math.random()*3,v:0}));
  }
  const d=Math.min(devicePixelRatio||1,2);
  RW=rain.clientWidth;RH=rain.clientHeight;rain.width=RW*d;rain.height=RH*d;r.setTransform(d,0,0,d,0,0);
  streaks=Array.from({length:Math.min(170,Math.round(RW/8))},()=>({x:Math.random()*(RW+80),y:Math.random()*RH,l:12+Math.random()*20,v:.7+Math.random()*.5}));
}
function frame(t){
  if(!wet||!visible){running=false;prev=0;r.clearRect(0,0,RW,RH);return}
  const dt=Math.min(40,t-(prev||t));prev=t;
  mist+=dt;
  if(mist>400){mist=0;steam(.014);smear(.04)}
  for(const d of drops){
    if(d.v<=0&&Math.random()<.006*heavy)d.v=.04+Math.random()*.13;
    if(d.v>0){
      const y=d.y,x=d.x;d.y+=d.v*dt;d.x+=(Math.random()-.5)*.9;
      rub(x,y,d.x,d.y,d.s*1.6,.8);
      if(Math.random()<.012)d.v=0;
      if(d.y>H){d.y=-5;d.x=Math.random()*W;d.v=0}
    }
  }
  r.clearRect(0,0,RW,RH);r.strokeStyle='rgba(222,238,242,.3)';r.lineWidth=1.1;r.beginPath();
  streaks.slice(0,Math.round(streaks.length*heavy)).forEach(s=>{
    s.y+=s.v*dt;s.x-=s.v*dt*.14;
    if(s.y>RH){s.y=-s.l;s.x=Math.random()*(RW+80)}
    r.moveTo(s.x,s.y);r.lineTo(s.x-s.l*.14,s.y+s.l);
  });
  r.stroke();
  requestAnimationFrame(frame);
}
function start(){if(!running&&!calm&&wet&&visible){running=true;prev=0;requestAnimationFrame(frame)}}
const at=e=>{const b=fog.getBoundingClientRect();return[e.clientX-b.left,e.clientY-b.top]};
fog.addEventListener('pointerdown',e=>{last=at(e);rub(...last,...last,52,1)});
fog.addEventListener('pointermove',e=>{const p=at(e);if(last)rub(...last,...p,52,1);last=p});
for(const n of ['pointerleave','pointercancel'])fog.addEventListener(n,()=>last=null);
$('#wipe').onclick=()=>f.clearRect(0,0,W,H);
new ResizeObserver(size).observe($('.street'));
new IntersectionObserver(([e])=>{visible=e.isIntersecting;start()}).observe($('.street'));
size();apply();getWeather();
</script>
</body>
</html>
```

The bakery is called Pøs, after the Norwegian for "bucket" (*pøsregn* is bucketing rain). I set it in Bergen because the city is famously wet. I haven't run the page in a browser, so give it a quick look before sharing it.

- **Real weather:** the page checks live conditions in Bergen. If it's raining, the shop is open. If it's dry, a shutter rolls down with a note saying when rain is next due. If the weather service can't be reached, it says so and shows a labelled sample forecast.
- **Steamed-up window:** visitors wipe the glass with a cursor or finger to see the shelves. It slowly fogs over again, and raindrops cut trails through it.
- **Opening hours:** these are the next 48 hours of forecast rain, shown as a list and a chart.
- **Menu:** more bakes become available as the rain gets heavier.
- **Preview buttons:** "Make it rain" and "Dry it up" show both versions of the shop, whatever Bergen is doing.

The name, prices, menu and house rules are all invented, and there's no street address or contact information yet. To move the bakery, change the latitude, longitude and timezone in the `getWeather` web address, then replace the mentions of Bergen in the text. The fonts load from Google Fonts, with fallbacks if they're unavailable.