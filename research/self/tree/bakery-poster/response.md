```html
<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<title>The bakery that only opens when it rains</title>
<style>
:root{
  color-scheme:light dark;
  --ink:#16123a; --red:#d4142d; --yellow:#ffd21f; --white:#fff;
  --hero:#1450d2; --hero-text:#fff;
  --oven:#ffd21f; --oven-text:#16123a; --oven-pop:#b80d25;
  --way:#ff9ec4; --way-text:#16123a;
  --puddle:#1450d2; --ripple:#9cc4ff;
  --dry:#f4b06a; --dry-text:#16123a;
  --display:Impact,Haettenschweiler,"Avenir Next Condensed","Arial Narrow","Roboto Condensed",sans-serif;
  --body:Rockwell,"Rockwell Nova","Roboto Slab",Georgia,serif;
}
@media (prefers-color-scheme:dark){
  :root{
    --hero:#0c1c5c;
    --oven:#1d1236; --oven-text:#ffe27a; --oven-pop:#ff8290;
    --way:#3b0f2f; --way-text:#ffc2da;
    --puddle:#3f7bf2; --ripple:#cfe1ff;
    --dry:#4d2a10; --dry-text:#ffe3c2;
  }
}
*{box-sizing:border-box}
body{margin:0;font:700 1.2rem/1.45 var(--body);background:var(--oven);color:var(--oven-text)}
h1,h2,h3,p,ul,ol,fieldset{margin:0;padding:0}
ul,ol{list-style:none}
svg{display:block;width:100%;height:auto;overflow:visible}
h1,h2,h3{font-family:var(--display);font-weight:900;text-transform:uppercase;line-height:1;text-wrap:balance}
.vh{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}

/* The weather switch: rain is the default, dry swaps the words */
.if-dry{display:none}
body:has(#dry:checked) .if-dry{display:block}
body:has(#dry:checked) .if-wet{display:none}

.wrap{max-width:1120px;margin:0 auto;padding:0 clamp(18px,4vw,48px)}

/* Hero */
.hero{position:relative;overflow:hidden;isolation:isolate;background:var(--hero);color:var(--hero-text);padding-bottom:clamp(36px,6vw,72px)}
body:has(#dry:checked) .hero{background:var(--dry);color:var(--dry-text)}
.awning{
  height:56px;margin-bottom:clamp(18px,3vw,32px);
  background:repeating-linear-gradient(90deg,var(--red) 0 40px,#fff 40px 80px);
  -webkit-mask:linear-gradient(#000 0 0) 0 0/100% 36px no-repeat,radial-gradient(20px at 50% 0,#000 97%,#0000) 0 36px/40px 20px repeat-x;
  mask:linear-gradient(#000 0 0) 0 0/100% 36px no-repeat,radial-gradient(20px at 50% 0,#000 97%,#0000) 0 36px/40px 20px repeat-x;
}
.rain{
  position:absolute;inset:-160px;z-index:-1;opacity:.38;
  background:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='160' height='160'%3E%3Cg stroke='%239cc4ff' stroke-width='4' stroke-linecap='round'%3E%3Cpath d='M30 12l-8 32M92 40l-8 32M142 8l-6 24M58 92l-8 32M124 104l-9 36M20 126l-5 20'/%3E%3C/g%3E%3C/svg%3E");
  animation:fall .9s linear infinite;
}
@keyframes fall{to{transform:translateY(160px)}}
body:has(#dry:checked) .rain{display:none}
h1{font-size:clamp(2.1rem,6vw,4.6rem);text-align:center;max-width:18ch;margin:0 auto}

.sign{
  width:min(100%,125vh);min-width:min(100%,300px);
  margin:clamp(22px,3.5vw,40px) auto;padding:clamp(14px,3vw,34px);
  background:var(--red);border:clamp(9px,1.5vw,16px) dotted #fff;
  box-shadow:0 0 0 clamp(5px,.7vw,8px) var(--ink);
  transform:rotate(-1.5deg);
}
body:has(#dry:checked) .sign{background:#4b4560;border-color:#a9a3bd}
.face{fill:var(--yellow)} .shade{fill:var(--ink)}
body:has(#dry:checked) .face{fill:#e4dff0}

.below{display:grid;grid-template-columns:minmax(96px,1fr) 2.3fr;gap:clamp(16px,4vw,56px);align-items:end;max-width:960px;margin:0 auto}
.news{font:900 clamp(1.9rem,5.6vw,4rem)/1.02 var(--display);text-transform:uppercase;margin-bottom:.3em}
.tail{transform-origin:52px 205px;animation:wag .32s ease-in-out infinite alternate}
@keyframes wag{from{transform:rotate(-10deg)}to{transform:rotate(16deg)}}
body:has(#dry:checked) .tail{animation:none;transform:rotate(-50deg)}

fieldset{border:0;max-width:960px;margin:clamp(26px,4vw,44px) auto 0}
legend{padding:0;margin-bottom:12px}
.choices{display:grid;grid-template-columns:1fr 1fr;gap:14px}
.choices label{
  display:grid;place-items:center;min-height:68px;padding:10px;text-align:center;cursor:pointer;
  background:#fff;color:var(--ink);border:6px double var(--ink);
  font:900 clamp(1.25rem,3.6vw,2rem)/1.05 var(--display);text-transform:uppercase;
}
.choices label:hover{background:#ffeb9b}
.choices input:checked+label{background:var(--yellow);box-shadow:0 0 0 5px var(--ink)}
.choices input:checked+label::before{content:"\2605"}
.choices input:focus-visible+label{outline:5px solid #fff;outline-offset:7px;box-shadow:0 0 0 14px var(--ink)}
.choice{position:relative}

/* Oven */
.oven,.way{padding:clamp(20px,3vw,36px) 0;border-top:14px solid var(--ink)}
.bill{border:12px double currentColor;padding:clamp(20px,5vw,60px) clamp(14px,4vw,52px)}
h2{font-size:clamp(3.4rem,14vw,10rem);line-height:.92;text-align:center}
.sub{text-align:center;margin-top:.7em}
.bakes li{display:grid;gap:16px;align-items:center;padding:clamp(26px,5vw,52px) 0;border-top:8px solid currentColor}
.bakes{margin-top:clamp(24px,4vw,44px)}
.bakes li:last-child{padding-bottom:0}
.bakes svg{max-width:330px;margin:0 auto}
h3{font-size:clamp(3.1rem,15vw,6.8rem);line-height:.92;color:var(--oven-pop);margin-bottom:.16em}
.bakes p{font-size:clamp(1.2rem,2.6vw,1.6rem);max-width:26ch}
.o{stroke:#16123a;stroke-width:6;stroke-linejoin:round;stroke-linecap:round}
@media (min-width:760px){
  .bakes li{grid-template-columns:1fr 1.7fr;gap:52px}
  .bakes li:nth-child(even){grid-template-columns:1.7fr 1fr}
  .bakes li:nth-child(even) svg{order:2}
}

/* Way */
.way{background:var(--way);color:var(--way-text)}
.way h2{font-size:clamp(3.2rem,13vw,9rem)}
.puddles{margin-top:clamp(28px,5vw,56px);display:grid;gap:clamp(28px,5vw,48px)}
.puddles li{display:grid;grid-template-columns:minmax(80px,var(--w)) 1fr;gap:20px;align-items:center;font-size:clamp(1.2rem,2.8vw,1.7rem);line-height:1.3}
.puddles li:nth-child(1){--w:16%}
.puddles li:nth-child(2){--w:24%;margin-left:7%}
.puddles li:nth-child(3){--w:34%;margin-left:2%}
.puddles .last{display:block;text-align:center}
.last svg{max-width:620px;margin:0 auto 22px}
.last p{font:900 clamp(2rem,6.6vw,4.6rem)/1 var(--display);text-transform:uppercase;text-wrap:balance}
.water{fill:var(--puddle)}
.rip{fill:none;stroke:var(--ripple);stroke-width:5;stroke-linecap:round}
body:has(#dry:checked) .water{fill:none;stroke:currentColor;stroke-width:4;stroke-dasharray:10 10}
body:has(#dry:checked) .rip{display:none}

@media (prefers-reduced-motion:reduce){.rain,.tail{animation:none}}
@media (forced-colors:active){.choices input:checked+label{outline:4px solid Highlight}}
</style>
</head>
<body>
<main>
<section class="hero">
  <div class="rain" aria-hidden="true"></div>
  <div class="awning" aria-hidden="true"></div>
  <div class="wrap">
    <h1>The bakery that only opens when it rains</h1>

    <div role="status">
      <div class="sign">
        <div class="if-wet">
          <span class="vh">OPEN</span>
          <svg viewBox="0 0 440 168" aria-hidden="true">
            <defs><g id="open" fill-rule="evenodd">
              <path d="M18 0H82L100 18V142L82 160H18L0 142V18ZM36 34V126H64V34Z"/>
              <path transform="translate(112)" d="M0 0H82L100 18V82L82 100H36V160H0ZM36 32V68H64V32Z"/>
              <path transform="translate(224)" d="M0 0H96V34H36V62H84V96H36V126H96V160H0Z"/>
              <path transform="translate(332)" d="M0 0H34L66 74V0H100V160H66L34 86V160H0Z"/>
            </g></defs>
            <use href="#open" class="shade" x="8" y="8"/><use href="#open" class="face"/>
          </svg>
        </div>
        <div class="if-dry">
          <span class="vh">SHUT</span>
          <svg viewBox="0 0 440 168" aria-hidden="true">
            <defs><g id="shut">
              <path d="M18 0H82L100 18V52H64V34H36V62H82L100 80V142L82 160H18L0 142V108H36V126H64V96H18L0 78V18Z"/>
              <path transform="translate(112)" d="M0 0H36V62H64V0H100V160H64V96H36V160H0Z"/>
              <path transform="translate(224)" d="M0 0H36V126H64V0H100V142L82 160H18L0 142Z"/>
              <path transform="translate(332)" d="M0 0H100V34H68V160H32V34H0Z"/>
            </g></defs>
            <use href="#shut" class="shade" x="8" y="8"/><use href="#shut" class="face"/>
          </svg>
        </div>
      </div>

      <div class="below">
        <svg viewBox="0 0 220 235" role="img" aria-label="The baker's dog, sitting under the sign and looking up at it">
          <g class="tail"><path d="M56 206C22 208 12 184 20 156" fill="none" stroke="#16123a" stroke-width="22" stroke-linecap="round"/><path d="M56 206C22 208 12 184 20 156" fill="none" stroke="#fff" stroke-width="10" stroke-linecap="round"/></g>
          <path class="o" fill="#fff" d="M58 224C36 172 60 116 98 96L148 104C156 146 154 190 154 224Z"/>
          <path class="o" fill="none" d="M62 178C84 160 112 176 110 224M126 160V224"/>
          <path class="o" fill="#fff" d="M124 224C124 208 168 206 170 224Z"/>
          <path d="M92 112Q118 130 150 118" fill="none" stroke="#d4142d" stroke-width="13" stroke-linecap="round"/>
          <g transform="rotate(-28 120 84)">
            <rect class="o" x="130" y="70" width="60" height="32" rx="16" fill="#fff"/>
            <ellipse class="o" cx="116" cy="78" rx="38" ry="33" fill="#fff"/>
            <rect x="136" y="75" width="30" height="22" fill="#fff"/>
            <circle cx="187" cy="77" r="9" fill="#16123a"/>
            <circle cx="133" cy="68" r="5.5" fill="#16123a"/>
            <path d="M104 56C78 54 64 88 76 118C96 122 112 96 112 70Z" fill="#16123a"/>
          </g>
        </svg>
        <div>
          <div class="if-wet">
            <p class="news">Wonderful news. It’s raining.</p>
            <p>The baker’s dog has read the sign. It is the only word he knows.</p>
          </div>
          <div class="if-dry">
            <p class="news">Bad luck. It’s dry.</p>
            <p>The baker’s dog can’t read this sign. He only knows the other one.</p>
          </div>
        </div>
      </div>
    </div>

    <fieldset>
      <legend>This page can’t see the sky. Is it raining out there?</legend>
      <div class="choices">
        <div class="choice"><input class="vh" type="radio" name="sky" id="wet" checked><label for="wet">Yes, raining</label></div>
        <div class="choice"><input class="vh" type="radio" name="sky" id="dry"><label for="dry">No, dry</label></div>
      </div>
    </fieldset>
  </div>
</section>

<section class="oven" aria-labelledby="oven-h">
  <div class="wrap"><div class="bill">
    <h2 id="oven-h">In the oven</h2>
    <p class="sub if-wet">Baking now, while it pours.</p>
    <p class="sub if-dry">The oven is cold. These go in at the first drop.</p>
    <ul class="bakes">
      <li>
        <svg viewBox="0 0 240 180" aria-hidden="true">
          <ellipse class="o" cx="120" cy="98" rx="108" ry="72" fill="#e58f2e"/>
          <path d="M34 118C52 150 88 160 120 160S188 150 206 118" fill="none" stroke="#a9540f" stroke-width="9" stroke-linecap="round"/>
          <ellipse class="o" cx="120" cy="78" rx="60" ry="30" fill="#a9540f"/>
          <ellipse cx="120" cy="84" rx="50" ry="21" fill="#d4142d"/>
          <path d="M88 80Q100 70 118 70" fill="none" stroke="#fff" stroke-width="6" stroke-linecap="round"/>
        </svg>
        <div><h3>Puddle buns</h3><p>Round, with a dip in the middle for the jam.</p></div>
      </li>
      <li>
        <svg viewBox="0 0 240 180" aria-hidden="true">
          <path class="o" fill="#c56a1b" d="M14 126C8 74 58 44 120 44S232 74 226 126C222 162 18 162 14 126Z"/>
          <path class="o" fill="#fff0b8" d="M58 74L122 66L108 92L176 84L92 138L108 108L50 114Z"/>
          <g fill="none" stroke="#d4142d" stroke-width="9" stroke-linecap="round" stroke-linejoin="round"><path d="M46 38L36 24L48 20L36 2M120 26L110 14L124 8L116 -10M194 38L190 24L204 20L198 2"/></g>
        </svg>
        <div><h3>Thunder loaf</h3><p>You can hear the crust from the street.</p></div>
      </li>
      <li>
        <svg viewBox="0 0 240 180" aria-hidden="true">
          <path class="o" fill="#f0b02f" d="M22 68H218L206 164H34Z"/>
          <path class="o" fill="#fff" d="M16 70C16 34 58 24 120 24S224 34 224 70C224 88 202 90 200 74C198 66 188 68 188 78V112C188 126 168 126 168 112V84C168 74 154 74 154 84V96C154 108 136 108 136 96V84C136 74 120 74 120 84V130C120 144 100 144 100 130V84C100 74 86 74 86 84V100C86 112 68 112 68 100V80C68 70 54 68 52 76C48 90 16 90 16 70Z"/>
          <path d="M64 48L76 42M112 50L126 46M164 44L176 50" stroke="#e0a800" stroke-width="7" stroke-linecap="round"/>
        </svg>
        <div><h3>Drizzle cake</h3><p>Obviously.</p></div>
      </li>
    </ul>
  </div></div>
</section>

<section class="way" aria-labelledby="way-h">
  <div class="wrap"><div class="bill">
    <h2 id="way-h">Come by puddle</h2>
    <p class="sub if-wet">Never by map.</p>
    <p class="sub if-dry">Never by map. The puddles are out of service until it rains.</p>
    <ol class="puddles">
      <li>
        <svg viewBox="0 0 200 90" aria-hidden="true"><path class="water" d="M14 48C10 18 62 8 104 12S194 24 188 52S130 82 88 80S18 74 14 48Z"/><path class="rip" d="M62 46Q100 28 138 44"/></svg>
        <p>Start at the first puddle you see.</p>
      </li>
      <li>
        <svg viewBox="0 0 200 90" aria-hidden="true"><path class="water" d="M10 40C20 10 70 20 100 12S184 10 190 40S150 74 116 72S60 88 34 74S4 58 10 40Z"/><path class="rip" d="M56 48Q96 30 144 42M84 58Q104 50 124 56"/></svg>
        <p>Go on to the next. Through it, not round it.</p>
      </li>
      <li>
        <svg viewBox="0 0 200 90" aria-hidden="true"><path class="water" d="M8 52C2 28 40 24 58 14S120 4 146 14S200 34 192 56S148 72 124 80S14 82 8 52Z"/><path class="rip" d="M44 50Q98 22 156 42M74 60Q104 46 132 56"/></svg>
        <p>Keep splashing.</p>
      </li>
      <li class="last">
        <svg viewBox="0 0 300 212" role="img" aria-label="A puddle shaped like a duck">
          <path class="water" d="M20 90C40 110 70 112 100 108C125 104 140 96 146 82C132 60 144 22 184 20C216 18 236 42 232 66C246 66 268 70 276 78C270 92 246 96 226 92C216 106 222 114 232 128C250 160 214 200 150 202C80 204 24 170 20 90Z"/>
          <circle class="rip" cx="196" cy="54" r="7"/>
          <path class="rip" d="M84 142Q128 122 170 142M104 160Q130 148 154 160"/>
        </svg>
        <p>The last puddle is shaped like a duck. You’re here.</p>
      </li>
    </ol>
  </div></div>
</section>
</main>
</body>
</html>
```