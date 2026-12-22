```html
<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<meta name="description" content="A bakery that only opens when it rains.">
<title>Bakery: open when it rains</title>
<style>
  :root {
    color-scheme: light dark;
    --paper: #f7f0e4;
    --ink: #2c2420;
    --soft: #5f5148;
    --crust: #dcc6a4;
    --line: #d5c6b1;
    --accent: #1d5c72;
  }
  @media (prefers-color-scheme: dark) {
    :root {
      --paper: #201a17;
      --ink: #f4ebdf;
      --soft: #cbbdad;
      --crust: #66523f;
      --line: #4a3e36;
      --accent: #8fc7d9;
    }
  }

  * { box-sizing: border-box; }
  html { -webkit-text-size-adjust: 100%; }
  body {
    margin: 0;
    background: var(--paper);
    color: var(--ink);
    font: 1.1875rem/1.6 "Iowan Old Style", "Palatino Linotype", Palatino, "Book Antiqua", Georgia, serif;
  }
  .wrap {
    max-width: 62rem;
    margin: 0 auto;
    padding: 0 1.5rem;
  }
  h1, h2, h3, p, ul, ol, fieldset { margin: 0; padding: 0; }
  h1, h2, h3 { font-weight: 600; line-height: 1.15; text-wrap: balance; }
  h1 { font-size: clamp(2.5rem, 7vw, 4.25rem); letter-spacing: -0.02em; }
  h2 { font-size: clamp(1.875rem, 4.5vw, 2.625rem); letter-spacing: -0.01em; }
  h3 { font-size: 1.4375rem; }
  p { max-width: 34rem; }
  ul, ol { list-style: none; }
  svg { display: block; }

  /* The weather choice decides which words show. Rain is the default. */
  .dry { display: none; }
  body:has(#is-dry:checked) .rain { display: none; }
  body:has(#is-dry:checked) .dry { display: block; }

  /* Weather and sign */
  .today {
    display: grid;
    gap: 3.5rem;
    padding-block: clamp(3rem, 9vw, 6.5rem);
  }
  .today .lede { margin-top: 1.25rem; font-size: 1.3125rem; }

  fieldset { border: 0; margin-top: 2.25rem; min-width: 0; }
  legend { padding: 0; margin-bottom: 0.75rem; color: var(--soft); }
  .choices { display: flex; flex-wrap: wrap; gap: 0.75rem; }
  .choices label {
    display: flex;
    align-items: center;
    gap: 0.625rem;
    min-height: 3rem;
    padding: 0.5rem 1.125rem;
    border: 1px solid var(--soft);
    border-radius: 0.5rem;
    cursor: pointer;
  }
  .choices label:hover { border-color: var(--accent); }
  .choices label:has(:checked) {
    border-color: var(--accent);
    box-shadow: inset 0 0 0 1px var(--accent);
  }
  .choices label:has(:focus-visible) {
    outline: 3px solid var(--accent);
    outline-offset: 3px;
  }
  input[type="radio"] {
    width: 1.125rem;
    height: 1.125rem;
    margin: 0;
    accent-color: var(--accent);
  }
  .choices input:focus-visible { outline: none; }

  .door { max-width: 27rem; width: 100%; }
  .string { width: 60%; margin: 0 auto -1px; color: var(--soft); }
  .sign {
    background: var(--accent);
    color: var(--paper);
    border: 1px solid transparent;
    border-radius: 0.625rem;
    padding: 1.75rem 1rem;
    text-align: center;
    font-size: clamp(3.25rem, 15vw, 5.25rem);
    font-weight: 700;
    line-height: 1;
    letter-spacing: 0.06em;
  }
  body:has(#is-dry:checked) .sign {
    background: transparent;
    color: var(--ink);
    border-color: var(--soft);
  }
  .reader {
    display: flex;
    flex-direction: row-reverse;
    align-items: flex-end;
    gap: 1.25rem;
    margin-top: 1.5rem;
  }
  .reader svg { flex: 0 0 7rem; width: 7rem; }
  .reader > div { flex: 1; color: var(--soft); }

  /* Oven */
  section { border-top: 1px solid var(--line); padding-block: clamp(3rem, 8vw, 5.5rem); }
  .state { margin-top: 0.875rem; color: var(--soft); }
  .bakes { display: grid; gap: 2.75rem; margin-top: 2.75rem; }
  .bakes svg { width: 100%; max-width: 11rem; margin-bottom: 1.125rem; }
  .bakes p { margin-top: 0.375rem; }

  /* Puddles */
  .puddles { margin-top: 2.75rem; display: grid; gap: 2.25rem; }
  .puddles li {
    display: grid;
    grid-template-columns: 6.5rem 1fr;
    gap: 1.5rem;
    align-items: center;
  }
  .puddles svg { width: 100%; color: var(--accent); }
  .puddles .last { margin-top: 1rem; }

  footer {
    border-top: 1px solid var(--line);
    padding-block: 2rem 3.5rem;
    color: var(--soft);
  }

  @media (max-width: 47.99rem) {
    .puddles .last { grid-template-columns: 1fr; }
    .puddles .last svg { max-width: 15rem; }
  }
  @media (min-width: 48rem) {
    .today { grid-template-columns: 1.1fr 1fr; align-items: center; }
    .door { justify-self: end; }
    .bakes { grid-template-columns: repeat(3, 1fr); }
    .puddles li { grid-template-columns: 15rem 1fr; gap: 2.5rem; }
    .puddles li:not(.last) svg { width: 9rem; justify-self: center; }
  }
  @media (forced-colors: active) {
    .sign { border-color: CanvasText; }
  }
</style>
</head>
<body>
<main class="wrap">

  <div class="today">
    <div>
      <h1>
        <span class="rain">Good news, it’s raining.</span>
        <span class="dry">Dry, for now.</span>
      </h1>
      <p class="lede rain">We’re a bakery that only opens when it rains. So today is a lovely day.</p>
      <p class="lede dry">We’re a bakery that only opens when it rains. Keep an eye on the clouds and hope for the best.</p>

      <fieldset>
        <legend>Look out of the window. What’s it doing?</legend>
        <div class="choices">
          <label><input type="radio" name="weather" id="is-rain" checked> Raining</label>
          <label><input type="radio" name="weather" id="is-dry"> Not raining</label>
        </div>
      </fieldset>
    </div>

    <div class="door">
      <svg class="string" viewBox="0 0 200 50" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
        <path d="M10 50 100 6 190 50"/>
        <circle cx="100" cy="5" r="4" fill="currentColor" stroke="none"/>
      </svg>
      <div class="sign" role="status"><span class="rain">OPEN</span><span class="dry">CLOSED</span></div>
      <div class="reader">
        <svg viewBox="0 0 122 126" role="img" aria-label="The baker’s dog, sitting and looking up at the sign">
          <path d="M90 115C108 116 116 105 113 93" fill="none" stroke="var(--ink)" stroke-width="7" stroke-linecap="round"/>
          <path fill="var(--ink)" d="M20 30C22 24 34 22 40 14 50 6 66 12 68 28 70 42 78 50 86 66 94 82 98 100 94 120L44 120C42 114 48 112 54 112L52 74C46 66 44 56 44 48 34 48 22 46 19 40Z"/>
          <path d="M46 57C56 60 67 56 74 49" fill="none" stroke="var(--accent)" stroke-width="5"/>
          <path d="M57 15C70 18 76 34 69 46 59 43 54 30 57 15Z" fill="var(--crust)"/>
          <circle cx="42" cy="26" r="2.6" fill="var(--paper)"/>
        </svg>
        <div>
          <p class="rain">The baker’s dog has read the sign. It is the only word he knows.</p>
          <p class="dry">The baker’s dog is studying the sign. He only knows the other one.</p>
        </div>
      </div>
    </div>
  </div>

  <section aria-labelledby="oven">
    <h2 id="oven">In the oven</h2>
    <p class="state rain">All three are in there now, warming up the windows.</p>
    <p class="state dry">Nothing yet. These go in at the first drop.</p>
    <ul class="bakes">
      <li>
        <svg viewBox="0 0 160 100" aria-hidden="true" stroke="var(--ink)" stroke-width="2.5" stroke-linejoin="round">
          <path d="M14 58C14 32 42 18 80 18s66 14 66 40-26 34-66 34-66-8-66-34Z" fill="var(--crust)"/>
          <ellipse cx="80" cy="43" rx="35" ry="14" fill="var(--accent)"/>
        </svg>
        <h3>Puddle buns</h3>
        <p>Round, with a dip in the middle for the jam.</p>
      </li>
      <li>
        <svg viewBox="0 0 160 100" aria-hidden="true" stroke="var(--ink)" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round">
          <path d="M10 74C10 40 40 18 80 18s70 22 70 56c0 12-8 18-20 18H30C18 92 10 86 10 74Z" fill="var(--crust)"/>
          <path d="M88 28 64 57h17l-9 24 27-32H82Z" fill="var(--accent)"/>
          <path d="M42 42 32 60M120 42l10 18" fill="none"/>
        </svg>
        <h3>Thunder loaf</h3>
        <p>You can hear the crust from the street.</p>
      </li>
      <li>
        <svg viewBox="0 0 160 100" aria-hidden="true" stroke="var(--ink)" stroke-width="2.5" stroke-linejoin="round">
          <path d="M18 36h124l-7 50c-.6 4-3 6-7 6H32c-4 0-6.400-2-7-6Z" fill="var(--crust)"/>
          <path d="M14 36C16 22 42 16 80 16s64 6 66 20c0 7-10 7-11 0-2 0-4 0-5 2v18c0 8-12 8-12 0V44c0-6-10-6-10 0v6c0 7-12 7-12 0v-6c0-6-10-6-10 0v24c0 8-12 8-12 0V44c0-6-10-6-10 0v10c0 7-12 7-12 0V42c0-6-10-6-12-2-4 6-16 4-16-4Z" fill="var(--accent)"/>
        </svg>
        <h3>Drizzle cake</h3>
        <p>Obviously.</p>
      </li>
    </ul>
  </section>

  <section aria-labelledby="way">
    <h2 id="way">Getting here</h2>
    <p class="state">Go by puddle, never by map. Wear the good boots.</p>
    <ol class="puddles">
      <li>
        <svg viewBox="0 0 160 80" aria-hidden="true">
          <path fill="currentColor" d="M12 44C8 24 38 22 58 16s62-8 78 10 14 38-14 42-40-4-64 0-42-6-46-24Z"/>
          <path d="M52 40c14-8 40-8 54 0" fill="none" stroke="var(--paper)" stroke-width="2.500" stroke-linecap="round"/>
        </svg>
        <div>
          <h3>The first puddle</h3>
          <p>It’s the one nearest your front door. Step in it, so you know you’ve started.</p>
        </div>
      </li>
      <li>
        <svg viewBox="0 0 160 80" aria-hidden="true">
          <path fill="currentColor" d="M6 42c4-14 30-12 48-16s50-6 74-2 30 14 24 24-30 8-50 12-38 6-62 2S2 56 6 42Z"/>
          <path d="M34 42c18-6 34-6 48-2M96 38c10-3 20-3 30 0" fill="none" stroke="var(--paper)" stroke-width="2.500" stroke-linecap="round"/>
        </svg>
        <div>
          <h3>The long one</h3>
          <p>Follow it from one end to the other. Walking around it is allowed, but we’ll wonder why.</p>
        </div>
      </li>
      <li>
        <svg viewBox="0 0 160 80" aria-hidden="true">
          <path fill="currentColor" d="M34 36c0-16 24-24 48-22s46 12 42 30-26 24-48 22-42-12-42-30Z"/>
          <circle cx="138" cy="60" r="8" fill="currentColor"/>
          <circle cx="20" cy="58" r="5" fill="currentColor"/>
          <ellipse cx="79" cy="40" rx="23" ry="10" fill="none" stroke="var(--paper)" stroke-width="2.500"/>
        </svg>
        <div>
          <h3>The deep one</h3>
          <p>Deeper than it looks. From here you should be able to hear the thunder loaf.</p>
        </div>
      </li>
      <li class="last">
        <svg viewBox="0 0 220 160" role="img" aria-label="A puddle shaped like a duck">
          <path fill="currentColor" d="M20 58C32 54 40 52 46 50 46 26 64 12 86 14 110 16 122 36 116 58 114 68 116 74 126 76 150 80 172 74 196 58 206 90 196 140 140 146 90 150 48 140 46 108 45 94 54 84 60 78 52 74 48 70 46 66 36 68 26 66 20 58Z"/>
          <circle cx="74" cy="42" r="5" fill="var(--paper)"/>
          <path d="M100 104c18 14 44 12 62-6" fill="none" stroke="var(--paper)" stroke-width="3" stroke-linecap="round"/>
        </svg>
        <div>
          <h3>The last puddle</h3>
          <p>It’s shaped like a duck. When you see the duck, look up. That’s us.</p>
        </div>
      </li>
    </ol>
  </section>

  <footer>
    <p>Come in wet. Everybody does.</p>
  </footer>

</main>
</body>
</html>
```

The page can't check the weather itself, because it loads nothing from outside. Instead it asks the visitor to look out of the window and choose. It starts on "Raining", with the sign reading exactly OPEN. Choosing "Not raining" changes the sign to CLOSED and updates the words around it.

I made up the first three puddles to lead to the duck, along with the dry-day wording, so change those if you have a real route in mind. I haven't opened the page in a browser.