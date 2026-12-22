I couldn't open this in a browser here, so give it a quick look before you publish it. The example is a bakery that only opens when it rains, and its "builder" picks from answers written into the page, which the page says plainly.

```html
<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<title>Canon: software, kept as words</title>
<meta name="description" content="Say what a thing is, and a builder can make it. An experiment you can open line by line.">
<style>
:root {
  color-scheme: light dark;
  --bg: #f5eee3;
  --paper: #fffaf1;
  --ink: #2b2620;
  --muted: #62584b;
  --line: #d8cbb8;
  --accent: #1d5c78;
  --serif: "Iowan Old Style", "Palatino Linotype", Palatino, "Book Antiqua", Georgia, serif;
}
@media (prefers-color-scheme: dark) {
  :root {
    --bg: #1f1b17;
    --paper: #29241f;
    --ink: #f0e7da;
    --muted: #b9ad9c;
    --line: #4a4138;
    --accent: #8cc4dd;
  }
}
* { box-sizing: border-box; }
html { -webkit-text-size-adjust: 100%; }
body {
  margin: 0;
  background: var(--bg);
  color: var(--ink);
  font: 1.125rem/1.6 var(--serif);
}
.wrap { max-width: 70rem; margin: 0 auto; padding: 0 1.25rem; }
p { margin: 0 0 1em; }
a { color: var(--accent); text-underline-offset: .2em; }
:focus-visible { outline: 3px solid var(--accent); outline-offset: 3px; border-radius: 3px; }
[hidden] { display: none !important; }

header { padding: clamp(2.5rem, 8vw, 6rem) 0 clamp(2rem, 5vw, 3.5rem); }
.brand { color: var(--muted); margin-bottom: .6rem; }
h1 {
  font-size: clamp(2.4rem, 7vw, 4.25rem);
  line-height: 1.08;
  font-weight: 500;
  letter-spacing: -.02em;
  margin: 0 0 1.4rem;
  text-wrap: balance;
}
.intro { max-width: 36rem; font-size: 1.25rem; margin: 0; }

.bench {
  display: grid;
  gap: 2.5rem;
  border-top: 1px solid var(--line);
  padding-top: 2.5rem;
}
.bench > * { min-width: 0; }
h2 { font-size: 1.125rem; font-weight: 600; margin: 0 0 1rem; }
@media (min-width: 56rem) {
  .bench { grid-template-columns: minmax(0, 1.08fr) minmax(0, .92fr); gap: 4.5rem; }
  .built { position: sticky; top: 1.5rem; align-self: start; }
}

/* The definition */
.tree, .tree ul { list-style: none; margin: 0; padding: 0; }
.tree ul { margin-left: .7rem; padding-left: .9rem; border-left: 1px solid var(--line); }
summary { cursor: pointer; list-style: none; }
summary::-webkit-details-marker { display: none; }
.tree summary, .leaf {
  display: grid;
  grid-template-columns: 1.4rem 1fr;
  padding: .5rem 0;
}
.tree summary::before { content: "+"; color: var(--accent); font-weight: 700; }
.tree details[open] > summary::before { content: "\2212"; }
.leaf::before { content: ""; }
.tree summary:hover .t { text-decoration: underline; text-decoration-color: var(--accent); text-underline-offset: .25em; }
.root > details > summary {
  grid-template-columns: 1.7rem 1fr;
  font-size: clamp(1.45rem, 4vw, 1.85rem);
  line-height: 1.3;
}
.firm {
  color: var(--accent);
  border: 1px solid currentColor;
  border-radius: 3px;
  font-size: .85rem;
  line-height: 1;
  padding: .1rem .35rem .2rem;
  margin-left: .35rem;
  white-space: nowrap;
}
.note { color: var(--muted); margin: 1.2rem 0 1rem; max-width: 32rem; }

button {
  font: inherit;
  font-size: 1.05rem;
  color: var(--accent);
  background: transparent;
  border: 1px solid currentColor;
  border-radius: 6px;
  padding: .5rem 1rem;
  min-height: 2.75rem;
  cursor: pointer;
}
button:hover { background: var(--accent); color: var(--bg); }

/* Packs */
fieldset { border: 0; margin: 2.5rem 0 0; padding: 1.75rem 0 0; border-top: 1px solid var(--line); min-width: 0; }
legend { float: left; width: 100%; padding: 0; margin: 0 0 .5rem; font-weight: 600; }
.pack { clear: both; display: grid; grid-template-columns: 1.7rem 1fr; padding: .5rem 0; cursor: pointer; }
.pack input { accent-color: var(--accent); width: 1.1rem; height: 1.1rem; margin: .38rem 0 0; }
.pack small { display: block; font-size: 1rem; line-height: 1.45; color: var(--muted); }

/* The thing that gets built */
.frame { container-type: inline-size; }
.shop {
  display: flex;
  flex-direction: column;
  background: var(--paper);
  border: 1px solid var(--line);
  border-radius: 4px;
  padding: clamp(1.5rem, 9cqi, 2.75rem);
  overflow-wrap: anywhere;
}
.shop h3, .shop h4, .shop p, .shop ul { margin: 0; }
.shop ul { list-style: none; padding: 0; }
.shop .name { font-size: 1.9rem; line-height: 1.15; font-weight: 500; }
.shop .sign { font-size: 1.35rem; color: var(--accent); margin: .7rem 0 .2rem; }
.shop h4 { font-size: 1.05rem; font-weight: 600; margin: 1.6rem 0 .3rem; }
.shop li { padding: .2rem 0; }
.shop li span { display: block; color: var(--muted); font-size: 1rem; line-height: 1.4; }

.shop[data-pack="poster"] {
  background: #f5c526;
  color: #211707;
  border: 6px solid #211707;
  border-radius: 0;
  text-align: center;
  padding: clamp(1.25rem, 6cqi, 2rem);
  line-height: 1.35;
}
.shop[data-pack="poster"] .name,
.shop[data-pack="poster"] .sign,
.shop[data-pack="poster"] h4,
.shop[data-pack="poster"] li {
  font-family: Impact, Haettenschweiler, "Arial Narrow Bold", "Arial Black", sans-serif;
  font-weight: 400;
}
.shop[data-pack="poster"] .sign {
  order: -1;
  background: #9c1510;
  color: #fff6dc;
  font-size: clamp(2.2rem, 15cqi, 4.2rem);
  line-height: 1.05;
  padding: .15em .2em .2em;
  margin: 0 0 1.1rem;
}
.shop[data-pack="poster"] .name { font-size: clamp(2.1rem, 13cqi, 3.6rem); line-height: 1.02; margin-bottom: .7rem; }
.shop[data-pack="poster"] h4 { color: #8d120d; font-size: 1.35rem; margin-top: 1.4rem; }
.shop[data-pack="poster"] li { font-size: 1.75rem; line-height: 1.15; }
.shop[data-pack="poster"] li span { font: 1.05rem/1.35 var(--serif); color: #211707; }

.shop[data-pack="receipt"] {
  background: #fdfdfa;
  color: #262626;
  width: 100%;
  max-width: 20rem;
  margin: 0 auto;
  border: 1px solid #c9c9c2;
  border-radius: 0;
  padding: 1.75rem 1.25rem 2.5rem;
  font: .95rem/1.5 ui-monospace, "SF Mono", Menlo, Consolas, "Courier New", monospace;
}
.shop[data-pack="receipt"] .name { font-size: 1.15rem; font-weight: 700; text-align: center; }
.shop[data-pack="receipt"] .sign {
  color: #262626;
  font-size: 1rem;
  text-align: center;
  border: dashed #77776f;
  border-width: 1px 0;
  padding: .5rem 0;
  margin: .9rem 0;
}
.shop[data-pack="receipt"] h4 { font-size: .95rem; border-top: 1px dashed #77776f; padding-top: .8rem; margin-top: 1rem; }
.shop[data-pack="receipt"] li span { color: #55554f; font-size: .9rem; padding-left: 1.2rem; }

.ledger { color: var(--muted); margin: 1.1rem 0; }

/* The end */
.after { max-width: 38rem; padding: clamp(3.5rem, 9vw, 6.5rem) 0 5rem; }
.after h2 { font-size: 1.7rem; font-weight: 500; line-height: 1.25; }
.self { margin-top: 2.5rem; border-top: 1px solid var(--line); padding-top: 1.25rem; }
.self summary { color: var(--accent); padding: .4rem 0; }
.self summary::before { content: "+ "; font-weight: 700; }
.self[open] summary::before { content: "\2212  "; }
.self ul { padding-left: 1.3rem; }
.self li { margin-bottom: .5rem; }
</style>
</head>
<body>
<div class="wrap">
  <header>
    <p class="brand">Canon</p>
    <h1>Software, kept as words.</h1>
    <p class="intro">Say what a thing is, and a builder can make it. Here is a thing. Open it a line at a time and watch what gets built.</p>
  </header>

  <main>
    <div class="bench">
      <section aria-labelledby="words-h">
        <h2 id="words-h">The words</h2>
        <ul class="tree" id="tree">
          <li class="line root">
            <details data-id="root">
              <summary><span class="t">A website for a bakery that only opens when it rains.</span></summary>
              <ul>
                <li class="line">
                  <details data-id="says">
                    <summary><span class="t">It says whether the bakery is open.</span></summary>
                    <ul>
                      <li class="line">
                        <details data-id="sign">
                          <summary><span><span class="t">In the rain, the sign says exactly OPEN.</span> <span class="firm">firm</span></span></summary>
                          <ul>
                            <li class="line"><div class="leaf"><span>The baker’s dog reads the sign. It is the only word he knows.</span></div></li>
                          </ul>
                        </details>
                      </li>
                      <li class="line"><div class="leaf"><span>It treats the rain as good news.</span></div></li>
                    </ul>
                  </details>
                </li>
                <li class="line">
                  <details data-id="oven">
                    <summary><span class="t">It shows what is in the oven.</span></summary>
                    <ul>
                      <li class="line">
                        <details data-id="buns">
                          <summary><span class="t">Puddle buns.</span></summary>
                          <ul><li class="line"><div class="leaf"><span>Round, with a dip in the middle for the jam.</span></div></li></ul>
                        </details>
                      </li>
                      <li class="line">
                        <details data-id="loaf">
                          <summary><span class="t">Thunder loaf.</span></summary>
                          <ul><li class="line"><div class="leaf"><span>You can hear the crust from the street.</span></div></li></ul>
                        </details>
                      </li>
                      <li class="line"><div class="leaf"><span>Drizzle cake, obviously.</span></div></li>
                    </ul>
                  </details>
                </li>
                <li class="line">
                  <details data-id="way">
                    <summary><span class="t">It tells you how to get there.</span></summary>
                    <ul>
                      <li class="line">
                        <details data-id="puddle">
                          <summary><span class="t">By puddle, never by map.</span></summary>
                          <ul><li class="line"><div class="leaf"><span>The last puddle is shaped like a duck.</span></div></li></ul>
                        </details>
                      </li>
                    </ul>
                  </details>
                </li>
              </ul>
            </details>
          </li>
        </ul>
        <p class="note" id="depth" role="status">One line. That is already a complete definition, so it already has a website. Open it to say more.</p>
        <button type="button" id="all" hidden>Open every line</button>

        <fieldset id="packs" hidden>
          <legend>Made with</legend>
          <label class="pack"><input type="radio" name="pack" value="calm" checked autocomplete="off"><span>Calm page<small>Quiet, with generous space and nothing shouting.</small></span></label>
          <label class="pack"><input type="radio" name="pack" value="poster" autocomplete="off"><span>Fairground poster<small>Enormous letters. Everything is an announcement.</small></span></label>
          <label class="pack"><input type="radio" name="pack" value="receipt" autocomplete="off"><span>Till receipt<small>A narrow strip of paper with dashed lines.</small></span></label>
          <p class="note" id="swap" role="status">A pack is a definition that many projects share. Swap this one and see what moves.</p>
        </fieldset>
      </section>

      <section class="built" aria-labelledby="built-h">
        <h2 id="built-h">What got built</h2>
        <div class="frame">
          <div class="shop" id="shop" data-pack="calm">
            <h3 class="name">The Wet Loaf</h3>
            <p class="sign">Yes, we’re open!</p>
            <p>Fresh bread in bad weather. Check the sky before you set out.</p>
          </div>
        </div>
        <p class="ledger" id="ledger">The builder made up the name, the sign, and how much to say. The words didn’t mention them.</p>
        <button type="button" id="again" hidden>Build it again</button>
        <p class="note" id="built-note" role="status"></p>
      </section>
    </div>

    <section class="after">
      <h2>That’s the whole idea, more or less.</h2>
      <p>You keep the words and look after them. The code can always be made again. Be firm about the parts something else depends on, like the dog, and let the rest come out a little different each time.</p>
      <p>The builder on this page is a pretend one. It picks from a few answers written in advance, so that you can see the shape of the thing without waiting for a real one.</p>
      <p><strong>Canon is an experiment.</strong> It might be a good way to keep software. It might only be a good way to describe bakeries. Finding out is the point.</p>
      <p><a href="https://github.com/JKershaw/canon-research">See the project on GitHub</a></p>

      <details class="self">
        <summary>The words this page was made from</summary>
        <p>One page that lets somebody who has never heard of Canon understand it in a minute and enjoy it.</p>
        <ul>
          <li>It shows the idea instead of explaining it. The heart of the page is a definition the visitor can open line by line, starting from a single sentence and growing into a tree.</li>
          <li>The visitor can swap one pack for another and see what changes and what stays.</li>
          <li>It sounds like a person with a slightly strange, rather nice idea. It is not selling anything.</li>
          <li>It says plainly that Canon is an experiment.</li>
          <li>It links to the project at https://github.com/JKershaw/canon-research.</li>
        </ul>
        <p>Made with Static page and Calm page. The bakery wasn’t mentioned. The builder decided that.</p>
      </details>
    </section>
  </main>
</div>

<script>
(function () {
  var $ = function (id) { return document.getElementById(id); };
  var tree = $("tree"), shop = $("shop");
  var details = Array.from(tree.querySelectorAll("details"));
  var lines = Array.from(tree.querySelectorAll(".line"));
  var build = 0;

  // Several answers for everything the words leave fluid.
  var made = {
    name: ["The Wet Loaf", "Puddle & Crumb", "Cloudburst Bakery"],
    sign: ["Yes, we’re open!", "Open, probably", "Come in, come in"],
    blurb: [
      "Fresh bread in bad weather. Check the sky before you set out.",
      "We bake when it pours. On sunny days we are at the beach, sulking.",
      "Opening hours: ask a cloud."
    ],
    hello: ["Come in out of the wet.", "Umbrellas by the door, please.", "Mind the step, it’s slippery."],
    news: ["Good news: it is pouring.", "Wonderful weather. Absolutely filthy.", "It’s coming down beautifully."],
    ovenTitle: ["In the oven", "Baking now", "Nearly ready"],
    menu: [
      ["White loaf", "Cheese rolls", "Something with raisins"],
      ["Sourdough", "Croissants", "Flapjack"],
      ["Brown loaf", "Scones", "A very long baguette"]
    ],
    wayTitle: ["Finding us", "How to get here", "The way"],
    address: ["12 Mill Lane, behind the chemist.", "The old boathouse, Quay Street.", "Opposite the station, under the clock."],
    puddles: [
      "Left at the deep puddle, then follow the small ones uphill.",
      "Three puddles on from the post box. Go round the second.",
      "Start at the widest puddle and keep your reflection on your right."
    ],
    duck: ["Stop at the one shaped like a duck.", "When you meet a puddle like a duck, knock.", "The duck-shaped puddle is our doorstep."]
  };
  function pick(key) { return made[key][build % made[key].length]; }

  function showing(node) {
    var d = node.parentElement.closest("details");
    while (d) {
      if (!d.open) return false;
      d = d.parentElement.closest("details");
    }
    return true;
  }
  function isOpen(id) {
    var d = tree.querySelector('[data-id="' + id + '"]');
    return d.open && showing(d);
  }
  function el(tag, text, cls) {
    var n = document.createElement(tag);
    n.textContent = text;
    if (cls) n.className = cls;
    return n;
  }
  function list(items) {
    if (items.length < 2) return items.join("");
    return items.slice(0, -1).join(", ") + " and " + items[items.length - 1];
  }

  function render() {
    var root = isOpen("root"), says = isOpen("says"), oven = isOpen("oven"), way = isOpen("way");
    var parts = [
      el("h3", pick("name"), "name"),
      el("p", says ? "OPEN" : pick("sign"), "sign")
    ];
    if (!root) {
      parts.push(el("p", pick("blurb")));
    } else {
      parts.push(el("p", pick(says ? "news" : "hello")));
      parts.push(el("h4", pick("ovenTitle")));
      var ul = document.createElement("ul");
      var items = oven ? [
        ["Puddle buns", isOpen("buns") && "Round, with a dip in the middle for the jam."],
        ["Thunder loaf", isOpen("loaf") && "You can hear the crust from the street."],
        ["Drizzle cake", false]
      ] : pick("menu").map(function (m) { return [m, false]; });
      items.forEach(function (item) {
        var li = el("li", item[0]);
        if (item[1]) li.appendChild(el("span", item[1]));
        ul.appendChild(li);
      });
      parts.push(ul);
      parts.push(el("h4", pick("wayTitle")));
      var route = pick(way ? "puddles" : "address");
      if (isOpen("puddle")) route += " " + pick("duck");
      parts.push(el("p", route));
    }
    shop.replaceChildren.apply(shop, parts);
    shop.dataset.pack = document.querySelector('input[name="pack"]:checked').value;

    var guesses = ["the name"];
    if (!says) guesses.push("the sign");
    if (!root) guesses.push("how much to say");
    if (root && !oven) guesses.push("everything in the oven");
    if (root && !way) guesses.push("the address");
    $("ledger").textContent = guesses.length === 1
      ? "The builder still made up the name. Nobody told it one."
      : "The builder made up " + list(guesses) + ". The words didn’t say.";

    var count = lines.filter(showing).length;
    var everything = details.every(function (d) { return d.open; });
    $("depth").textContent = !root
      ? "One line. That is already a complete definition, so it already has a website. Open it to say more."
      : everything
        ? count + " lines, and nothing left to open. You could always write more. It’s only words."
        : count + " lines. Still complete. Leave any line closed and the builder decides the rest.";
    $("all").textContent = everything ? "Close it back to one line" : "Open every line";
  }

  details.forEach(function (d) {
    d.addEventListener("toggle", function () {
      $("built-note").textContent = "";
      render();
    });
  });

  $("all").addEventListener("click", function () {
    var target = !details.every(function (d) { return d.open; });
    details.forEach(function (d) { d.open = target; });
    render();
  });

  $("again").addEventListener("click", function () {
    build += 1;
    render();
    $("built-note").textContent = isOpen("says")
      ? "Same words, built again. The sign still says OPEN, because that line is firm."
      : "Same words, different website. Nothing in view is firm yet.";
  });

  var changed = {
    calm: "the colours, the lettering and the volume, which went down.",
    poster: "the colours, the lettering and the order. The sign has barged to the front.",
    receipt: "the colours, the lettering and the width. It would now fit in a pocket."
  };
  $("packs").addEventListener("change", function (e) {
    render();
    $("swap").textContent = "Changed: " + changed[e.target.value] +
      " Stayed: the bakery, its name, its sign and every other word.";
  });

  ["all", "packs", "again"].forEach(function (id) { $(id).hidden = false; });
  render();
})();
</script>
</body>
</html>
```