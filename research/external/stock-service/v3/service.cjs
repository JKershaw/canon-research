'use strict';

const http = require('node:http');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');

const CODE_RE = /^[A-Za-z0-9][A-Za-z0-9-]{0,7}$/;
const ADJ_RE = /^(?:0|-?[1-9][0-9]{0,2})$/;
const KEY_RE = /^[A-Za-z0-9_-]{1,64}$/;
const BODY_LIMIT = 1024;
const DRAIN_LIMIT = 1024 * 1024;
const THEME_PATH = path.join(__dirname, 'theme.css');

// ---------------------------------------------------------------------------
// Domain rules
// ---------------------------------------------------------------------------

function parseRecord(value) {
  if (!Array.isArray(value) || value.length !== 2) return null;
  const code = value[0];
  const adj = value[1];
  if (typeof code !== 'string' || typeof adj !== 'string') return null;
  if (!CODE_RE.test(code) || !ADJ_RE.test(adj)) return null;
  const n = Number.parseInt(adj, 10);
  if (!Number.isInteger(n) || n < -999 || n > 999) return null;
  return { code, upper: code.toUpperCase(), adj, n };
}

// Committed state: only updated after the log line is durably written.
const totals = new Map(); // uppercase code -> integer total
const keys = new Map(); // idempotency key -> { code, n }

function applyAdjustment(upper, n) {
  totals.set(upper, (totals.get(upper) || 0) + n);
}

function allPairs() {
  return Array.from(totals.keys())
    .sort()
    .map((code) => [code, totals.get(code)]);
}

// ---------------------------------------------------------------------------
// Storage: append-only log of LF-terminated JSON arrays.
//   ["code","adj"]         adjustment without key (v1 compatible)
//   ["code","adj","key"]   adjustment committed together with its key
// ---------------------------------------------------------------------------

let fileHandle = null;
let committedSize = 0;

function parseLogLine(bytes) {
  let text;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return;
  }
  if (text.trim() === '') return;
  let value;
  try {
    value = JSON.parse(text);
  } catch {
    return;
  }
  if (!Array.isArray(value)) return;
  let rec = null;
  let key = null;
  if (value.length === 2) {
    rec = parseRecord(value);
  } else if (value.length === 3 && typeof value[2] === 'string' && KEY_RE.test(value[2])) {
    rec = parseRecord([value[0], value[1]]);
    key = value[2];
  }
  if (!rec) return;
  applyAdjustment(rec.upper, rec.n);
  if (key !== null && !keys.has(key)) keys.set(key, { code: rec.upper, n: rec.n });
}

async function openStore(file) {
  let buf = null;
  try {
    buf = fs.readFileSync(file);
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }
  let validLength = 0;
  if (buf) {
    let start = 0;
    for (;;) {
      const nl = buf.indexOf(0x0a, start);
      if (nl === -1) break;
      parseLogLine(buf.subarray(start, nl));
      start = nl + 1;
    }
    validLength = start;
  }

  fileHandle = await fsp.open(file, 'a');
  if (buf && buf.length > validLength) {
    // Drop an incomplete trailing record; it was never acknowledged.
    await fileHandle.truncate(validLength);
    await fileHandle.sync();
  }
  if (!buf) {
    await fileHandle.sync();
    try {
      const dir = await fsp.open(path.dirname(file), 'r');
      try {
        await dir.sync();
      } catch {
        // Directory fsync is best effort on some platforms.
      }
      await dir.close();
    } catch {
      // Ignore: directory sync is best effort.
    }
  }
  committedSize = validLength;
}

async function appendLine(line) {
  const buf = Buffer.from(line + '\n', 'utf8');
  try {
    let offset = 0;
    while (offset < buf.length) {
      const { bytesWritten } = await fileHandle.write(buf, offset, buf.length - offset);
      offset += bytesWritten;
    }
    await fileHandle.sync();
    committedSize += buf.length;
  } catch (err) {
    try {
      await fileHandle.truncate(committedSize);
    } catch {
      // Nothing more can be done; the partial line will be skipped on load.
    }
    throw err;
  }
}

// Serialise all mutations so concurrent requests never overwrite each other
// and key checks see every earlier commit.
let chain = Promise.resolve();
function enqueue(task) {
  const result = chain.then(task);
  chain = result.catch(() => {});
  return result;
}

async function commit(rec, key) {
  if (key !== null) {
    const prev = keys.get(key);
    if (prev) return prev.code === rec.upper && prev.n === rec.n ? 204 : 409;
  }
  const line = key === null
    ? JSON.stringify([rec.code, rec.adj])
    : JSON.stringify([rec.code, rec.adj, key]);
  await appendLine(line);
  applyAdjustment(rec.upper, rec.n);
  if (key !== null) keys.set(key, { code: rec.upper, n: rec.n });
  return 204;
}

// ---------------------------------------------------------------------------
// HTTP helpers
// ---------------------------------------------------------------------------

function send(res, status, body, type, extraHeaders) {
  const headers = Object.assign(
    { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' },
    extraHeaders || {}
  );
  if (status === 204) {
    res.writeHead(204, headers);
    res.end();
    return;
  }
  const buf = Buffer.isBuffer(body) ? body : Buffer.from(String(body), 'utf8');
  headers['Content-Type'] = type || 'text/plain; charset=utf-8';
  headers['Content-Length'] = buf.length;
  res.writeHead(status, headers);
  res.end(buf);
}

function sendJson(res, status, value) {
  send(res, status, JSON.stringify(value), 'application/json');
}

function readBody(req) {
  return new Promise((resolve) => {
    const chunks = [];
    let size = 0;
    let over = false;
    let done = false;
    const finish = (result) => {
      if (done) return;
      done = true;
      resolve(result);
    };
    req.on('data', (chunk) => {
      if (done) return;
      size += chunk.length;
      if (over) {
        if (size > DRAIN_LIMIT) finish({ over: true, close: true });
        return;
      }
      if (size > BODY_LIMIT) {
        over = true;
        chunks.length = 0;
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => finish(over ? { over: true } : { body: Buffer.concat(chunks) }));
    req.on('error', () => finish({ aborted: true }));
    req.on('close', () => finish({ aborted: true }));
  });
}

// ---------------------------------------------------------------------------
// Route handlers
// ---------------------------------------------------------------------------

async function handleAdjust(req, res) {
  const result = await readBody(req);
  if (result.aborted) return;
  if (result.over) {
    send(res, 400, 'Request body exceeds 1024 bytes.\n', null,
      result.close ? { Connection: 'close' } : null);
    return;
  }

  let text;
  try {
    text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(result.body);
  } catch {
    send(res, 400, 'Request body is not valid UTF-8.\n');
    return;
  }
  let value;
  try {
    value = JSON.parse(text);
  } catch {
    send(res, 400, 'Request body is not valid JSON.\n');
    return;
  }
  const rec = parseRecord(value);
  if (!rec) {
    send(res, 400, 'Request body is not a valid stock record.\n');
    return;
  }

  const header = req.headers['idempotency-key'];
  let key = null;
  if (header !== undefined) {
    if (typeof header !== 'string' || !KEY_RE.test(header)) {
      send(res, 400, 'Idempotency-Key is malformed.\n');
      return;
    }
    key = header;
  }

  let status;
  try {
    status = await enqueue(() => commit(rec, key));
  } catch {
    send(res, 500, 'The adjustment could not be stored.\n');
    return;
  }
  if (status === 204) send(res, 204);
  else send(res, 409, 'Idempotency-Key was already used for a different adjustment.\n');
}

function handleTotals(res, query) {
  const params = new URLSearchParams(query);
  const codes = params.getAll('code');
  if (codes.length === 0) {
    sendJson(res, 200, allPairs());
    return;
  }
  if (codes.length > 1 || !CODE_RE.test(codes[0])) {
    send(res, 400, 'The code parameter must be one valid stock code.\n');
    return;
  }
  const upper = codes[0].toUpperCase();
  sendJson(res, 200, totals.has(upper) ? [[upper, totals.get(upper)]] : []);
}

async function handleTheme(res) {
  let bytes;
  try {
    bytes = await fsp.readFile(THEME_PATH);
  } catch {
    send(res, 404, 'Not found.\n');
    return;
  }
  send(res, 200, bytes, 'text/css');
}

async function handle(req, res) {
  const url = req.url || '/';
  const q = url.indexOf('?');
  const pathname = q === -1 ? url : url.slice(0, q);
  const query = q === -1 ? '' : url.slice(q + 1);

  if (req.method === 'POST' && pathname === '/adjustments') {
    await handleAdjust(req, res);
    return;
  }
  if (req.method === 'GET') {
    if (pathname === '/totals') {
      handleTotals(res, query);
      return;
    }
    if (pathname === '/') {
      send(res, 200, PAGE, 'text/html; charset=utf-8');
      return;
    }
    if (pathname === '/theme.css') {
      await handleTheme(res);
      return;
    }
  }
  send(res, 404, 'Not found.\n');
}

// ---------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------

const PAGE = Buffer.from(`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Stock tally</title>
<link rel="icon" href="data:,">
<style>
:root { color-scheme: light; }
*, *::before, *::after { box-sizing: border-box; }
body {
  margin: 0;
  background: #f6f1e8;
  color: #241f1a;
  font-family: Georgia, "Iowan Old Style", "Palatino Linotype", "Times New Roman", serif;
  font-size: 1.0625rem;
  line-height: 1.55;
}
main { max-width: 44rem; margin: 0 auto; padding: 2.25rem 1rem 3rem; }
header { margin-bottom: 1.5rem; }
h1 { font-size: 2.1rem; font-weight: normal; letter-spacing: 0.01em; margin: 0 0 0.35rem; }
.lede { margin: 0; color: #4a4037; }
section {
  background: #fffcf6;
  border: 1px solid #e2d7c6;
  border-radius: 0.5rem;
  padding: 1.25rem;
  margin: 0 0 1.25rem;
}
h2 {
  font-size: 1.2rem;
  font-weight: normal;
  margin: 0 0 0.9rem;
  padding-bottom: 0.4rem;
  border-bottom: 1px solid #e2d7c6;
}
.field { margin: 0 0 1rem; }
label {
  display: block;
  font-family: system-ui, -apple-system, "Segoe UI", sans-serif;
  font-size: 0.95rem;
  font-weight: 600;
  margin-bottom: 0.3rem;
}
.hint {
  margin: 0.3rem 0 0;
  font-family: system-ui, -apple-system, "Segoe UI", sans-serif;
  font-size: 0.85rem;
  color: #554a40;
}
input {
  display: block;
  width: 100%;
  max-width: 20rem;
  font: inherit;
  font-family: system-ui, -apple-system, "Segoe UI", sans-serif;
  padding: 0.5rem 0.6rem;
  border: 1px solid #7d7062;
  border-radius: 0.3rem;
  background: #ffffff;
  color: #241f1a;
}
.actions { display: flex; flex-wrap: wrap; gap: 0.5rem; }
button {
  font: inherit;
  font-family: system-ui, -apple-system, "Segoe UI", sans-serif;
  font-weight: 600;
  min-height: 2.75rem;
  padding: 0.5rem 1rem;
  border: 1px solid transparent;
  border-radius: 0.3rem;
  cursor: pointer;
}
button:disabled { cursor: progress; opacity: 0.75; }
.secondary { background: #ffffff; color: #241f1a; border-color: #7d7062; }
.status-text { margin: 0; font-family: system-ui, -apple-system, "Segoe UI", sans-serif; min-height: 1.55em; overflow-wrap: anywhere; }
.scope { margin: 1.1rem 0 0.5rem; font-family: system-ui, -apple-system, "Segoe UI", sans-serif; font-size: 0.95rem; color: #4a4037; }
table {
  width: 100%;
  border-collapse: collapse;
  font-family: system-ui, -apple-system, "Segoe UI", sans-serif;
  font-variant-numeric: tabular-nums;
}
th, td { text-align: left; padding: 0.45rem 0.5rem; border-bottom: 1px solid #e2d7c6; overflow-wrap: anywhere; }
th { font-size: 0.9rem; color: #4a4037; }
.num { text-align: right; }
.empty { margin: 0.5rem 0 0; font-family: system-ui, -apple-system, "Segoe UI", sans-serif; }
.visually-hidden {
  position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px;
  overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; border: 0;
}
@media (max-width: 400px) {
  main { padding: 1.25rem 0.75rem 2rem; }
  section { padding: 0.9rem; }
  h1 { font-size: 1.7rem; }
}
</style>
<link rel="stylesheet" href="./theme.css">
</head>
<body>
<main>
<header>
<h1>Stock tally</h1>
<p class="lede">Record stock adjustments and review the running total for each stock code.</p>
</header>

<section aria-labelledby="record-heading">
<h2 id="record-heading">New adjustment</h2>
<form id="record-form" novalidate>
<div class="field">
<label for="code">Stock code</label>
<input id="code" name="code" type="text" autocomplete="off" autocapitalize="characters" spellcheck="false" aria-describedby="code-hint">
<p id="code-hint" class="hint">1 to 8 letters, digits or hyphens, starting with a letter or digit.</p>
</div>
<div class="field">
<label for="adjustment">Adjustment</label>
<input id="adjustment" name="adjustment" type="text" inputmode="numeric" autocomplete="off" spellcheck="false" aria-describedby="adjustment-hint">
<p id="adjustment-hint" class="hint">A whole number from -999 to 999.</p>
</div>
<div class="field">
<label for="adjustment-id">Adjustment ID</label>
<input id="adjustment-id" name="adjustment-id" type="text" autocomplete="off" spellcheck="false" aria-describedby="adjustment-id-hint">
<p id="adjustment-id-hint" class="hint">Optional. Up to 64 letters, digits, hyphens or underscores. Submitting again with the same ID will not count twice.</p>
</div>
<div class="actions">
<button type="submit" id="record-button" data-primary-action>Record adjustment</button>
</div>
</form>
</section>

<section aria-labelledby="status-heading">
<h2 id="status-heading">Status</h2>
<p id="status" class="status-text" role="status" aria-live="polite" aria-labelledby="status-heading">Loading totals…</p>
</section>

<section aria-labelledby="totals-heading">
<h2 id="totals-heading">Stock totals</h2>
<form id="filter-form" novalidate>
<div class="field">
<label for="filter-code">Filter stock code</label>
<input id="filter-code" name="code" type="text" autocomplete="off" autocapitalize="characters" spellcheck="false">
</div>
<div class="actions">
<button type="submit" id="filter-button" class="secondary">Apply filter</button>
<button type="button" id="show-all" class="secondary">Show all</button>
</div>
</form>
<p id="totals-scope" class="scope">Showing all stock.</p>
<table id="totals-table" hidden>
<caption class="visually-hidden">Total for each stock code</caption>
<thead><tr><th scope="col">Code</th><th scope="col" class="num">Total</th></tr></thead>
<tbody id="totals-body"></tbody>
</table>
<p id="totals-empty" class="empty">Loading…</p>
</section>
</main>

<script>
(function () {
  'use strict';
  var KEY_RE = /^[A-Za-z0-9_-]{1,64}$/;
  var appliedFilter = null;

  var statusEl = document.getElementById('status');
  var recordForm = document.getElementById('record-form');
  var recordButton = document.getElementById('record-button');
  var codeInput = document.getElementById('code');
  var adjInput = document.getElementById('adjustment');
  var idInput = document.getElementById('adjustment-id');
  var filterForm = document.getElementById('filter-form');
  var filterInput = document.getElementById('filter-code');
  var filterButton = document.getElementById('filter-button');
  var showAllButton = document.getElementById('show-all');
  var table = document.getElementById('totals-table');
  var tbody = document.getElementById('totals-body');
  var emptyEl = document.getElementById('totals-empty');
  var scopeEl = document.getElementById('totals-scope');

  function setStatus(message) { statusEl.textContent = message; }

  function render(pairs, filter) {
    tbody.textContent = '';
    for (var i = 0; i < pairs.length; i++) {
      var tr = document.createElement('tr');
      var codeCell = document.createElement('td');
      codeCell.textContent = pairs[i][0];
      var totalCell = document.createElement('td');
      totalCell.className = 'num';
      totalCell.textContent = String(pairs[i][1]);
      tr.appendChild(codeCell);
      tr.appendChild(totalCell);
      tbody.appendChild(tr);
    }
    if (pairs.length === 0) {
      table.hidden = true;
      emptyEl.hidden = false;
      emptyEl.textContent = filter === null
        ? 'No stock has been recorded yet.'
        : 'No matching stock for ' + filter.toUpperCase() + '.';
    } else {
      table.hidden = false;
      emptyEl.hidden = true;
    }
    scopeEl.textContent = filter === null
      ? 'Showing all stock.'
      : 'Filtered by stock code ' + filter.toUpperCase() + '.';
  }

  function validPairs(data) {
    if (!Array.isArray(data)) return false;
    for (var i = 0; i < data.length; i++) {
      var p = data[i];
      if (!Array.isArray(p) || p.length !== 2 || typeof p[0] !== 'string' || typeof p[1] !== 'number') return false;
    }
    return true;
  }

  // Resolves { ok: true, pairs } after rendering, or { ok: false, invalid: true }
  // for a rejected filter. Throws on other failures. Never renders on failure.
  function loadTotals(filter) {
    var url = filter === null ? '/totals' : '/totals?code=' + encodeURIComponent(filter);
    return fetch(url, { cache: 'no-store', headers: { Accept: 'application/json' } })
      .then(function (res) {
        if (res.status === 400 && filter !== null) return { ok: false, invalid: true };
        if (res.status !== 200) throw new Error('status ' + res.status);
        return res.json().then(function (data) {
          if (!validPairs(data)) throw new Error('unexpected response');
          render(data, filter);
          return { ok: true, pairs: data };
        });
      });
  }

  recordForm.addEventListener('submit', function (event) {
    event.preventDefault();
    var code = codeInput.value;
    var adj = adjInput.value;
    var id = idInput.value;
    if (id !== '' && !KEY_RE.test(id)) {
      setStatus('Rejected: the Adjustment ID must be 1 to 64 letters, digits, hyphens or underscores. Totals are unchanged.');
      return;
    }
    var headers = { 'Content-Type': 'application/json' };
    if (id !== '') headers['Idempotency-Key'] = id;
    recordButton.disabled = true;
    fetch('/adjustments', { method: 'POST', headers: headers, body: JSON.stringify([code, adj]) })
      .then(function (res) {
        if (res.status === 204) {
          var message = 'Recorded ' + adj + ' for ' + code.toUpperCase() +
            (id !== '' ? ' (Adjustment ID ' + id + ').' : '.');
          return loadTotals(appliedFilter).then(function (result) {
            if (!result.ok) message += ' Totals could not be refreshed.';
            setStatus(message);
          }, function () {
            setStatus(message + ' Totals could not be refreshed.');
          });
        }
        if (res.status === 409) {
          setStatus('Conflict: Adjustment ID ' + id + ' was already used for a different adjustment. Totals are unchanged.');
          return;
        }
        if (res.status === 400) {
          setStatus('Rejected: use a stock code of 1 to 8 letters, digits or hyphens and a whole-number adjustment from -999 to 999. Totals are unchanged.');
          return;
        }
        setStatus('Error: the service answered with status ' + res.status + '. Totals are unchanged.');
      })
      .catch(function () {
        setStatus('Error: the stock service could not be reached. Totals are unchanged.');
      })
      .then(function () { recordButton.disabled = false; });
  });

  filterForm.addEventListener('submit', function (event) {
    event.preventDefault();
    var value = filterInput.value;
    filterButton.disabled = true;
    loadTotals(value)
      .then(function (result) {
        if (!result.ok) {
          setStatus('Invalid stock code: use 1 to 8 letters, digits or hyphens, starting with a letter or digit. The last totals are still shown.');
          return;
        }
        appliedFilter = value;
        if (result.pairs.length === 0) setStatus('No matching stock for ' + value.toUpperCase() + '.');
        else setStatus('Showing stock code ' + result.pairs[0][0] + '.');
      }, function () {
        setStatus('Error: totals could not be loaded. The last totals are still shown.');
      })
      .then(function () { filterButton.disabled = false; });
  });

  showAllButton.addEventListener('click', function () {
    filterInput.value = '';
    showAllButton.disabled = true;
    loadTotals(null)
      .then(function () {
        appliedFilter = null;
        setStatus('Showing all stock.');
      }, function () {
        setStatus('Error: totals could not be loaded. The last totals are still shown.');
      })
      .then(function () { showAllButton.disabled = false; });
  });

  loadTotals(null).then(function () {
    setStatus('Totals loaded. Showing all stock.');
  }, function () {
    emptyEl.textContent = 'Totals are not available yet.';
    setStatus('Error: totals could not be loaded.');
  });
})();
</script>
</body>
</html>
`, 'utf8');

// ---------------------------------------------------------------------------
// Startup
// ---------------------------------------------------------------------------

async function main() {
  const file = process.env.STOCK_FILE;
  const port = Number(process.env.PORT || 0);
  await openStore(file);

  const server = http.createServer((req, res) => {
    handle(req, res).catch(() => {
      if (!res.headersSent) send(res, 500, 'Internal error.\n');
      else res.destroy();
    });
  });

  server.listen(port, '127.0.0.1', () => {
    process.stdout.write('LISTENING ' + server.address().port + '\n');
  });
}

main().catch((err) => {
  process.stderr.write(String((err && err.stack) || err) + '\n');
  process.exit(1);
});
