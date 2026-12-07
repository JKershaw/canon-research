'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const STOCK_FILE = process.env.STOCK_FILE;
const PORT = Number(process.env.PORT || 0);
const BODY_LIMIT = 1024;

const HEADER = '{"format":"stock-tally-v2","magic":"c1e7a9f04b2d5e83"}\n';
const HEADER_BUF = Buffer.from(HEADER, 'utf8');

const CODE_RE = /^[A-Za-z0-9][A-Za-z0-9-]{0,7}$/;
const ADJ_RE = /^(0|-?[1-9][0-9]{0,2})$/;
const KEY_RE = /^[A-Za-z0-9_-]{1,64}$/;

/* ---------- in-memory state ---------- */

const totals = new Map(); // CODE -> number
const keys = new Map();   // key -> { c, a }
let fd = null;
let fileSize = 0;

function applyRecord(code, value, key) {
  totals.set(code, (totals.get(code) || 0) + value);
  if (key !== undefined && !keys.has(key)) keys.set(key, { c: code, a: value });
}

function validateRecord(parsed) {
  if (!Array.isArray(parsed) || parsed.length !== 2) return null;
  const [code, adj] = parsed;
  if (typeof code !== 'string' || typeof adj !== 'string') return null;
  if (!CODE_RE.test(code) || !ADJ_RE.test(adj)) return null;
  const value = Number(adj);
  if (!Number.isInteger(value) || value < -999 || value > 999) return null;
  return { code: code.replace(/[a-z]/g, (ch) => ch.toUpperCase()), value };
}

function decodeUtf8(buf) {
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(buf);
  } catch {
    return null;
  }
}

function encodeLine(code, value, key) {
  const arr = key === undefined ? [code, value] : [code, value, key];
  return JSON.stringify(arr) + '\n';
}

/* ---------- storage ---------- */

function fsyncDir(dir) {
  let dfd;
  try {
    dfd = fs.openSync(dir, 'r');
    fs.fsyncSync(dfd);
  } catch {
    /* some platforms do not support directory fsync */
  } finally {
    if (dfd !== undefined) {
      try { fs.closeSync(dfd); } catch { /* ignore */ }
    }
  }
}

function atomicWrite(file, content) {
  const tmp = file + '.v2-upgrade.tmp';
  const tfd = fs.openSync(tmp, 'w');
  try {
    const buf = Buffer.from(content, 'utf8');
    let off = 0;
    while (off < buf.length) off += fs.writeSync(tfd, buf, off, buf.length - off, off);
    fs.fsyncSync(tfd);
  } finally {
    fs.closeSync(tfd);
  }
  fs.renameSync(tmp, file);
  fsyncDir(path.dirname(file));
}

function splitCompleteLines(buf, start) {
  const lines = [];
  let pos = start;
  while (pos < buf.length) {
    const nl = buf.indexOf(0x0a, pos);
    if (nl === -1) break; // incomplete trailing record: never acknowledged
    lines.push(buf.subarray(pos, nl));
    pos = nl + 1;
  }
  return { lines, end: pos };
}

function loadV2(buf) {
  const { lines, end } = splitCompleteLines(buf, HEADER_BUF.length);
  if (end < buf.length) {
    const tfd = fs.openSync(STOCK_FILE, 'r+');
    try {
      fs.ftruncateSync(tfd, end);
      fs.fsyncSync(tfd);
    } finally {
      fs.closeSync(tfd);
    }
  }
  for (const lineBuf of lines) {
    const text = decodeUtf8(lineBuf);
    if (text === null || text.trim() === '') continue;
    let parsed;
    try { parsed = JSON.parse(text); } catch { continue; }
    if (!Array.isArray(parsed) || (parsed.length !== 2 && parsed.length !== 3)) continue;
    const [code, value, key] = parsed;
    if (typeof code !== 'string' || !Number.isInteger(value)) continue;
    if (parsed.length === 3 && (typeof key !== 'string' || !KEY_RE.test(key))) continue;
    applyRecord(code, value, parsed.length === 3 ? key : undefined);
  }
  return end;
}

function upgradeLegacy(buf) {
  const { lines } = splitCompleteLines(buf, 0);
  let out = HEADER;
  for (const lineBuf of lines) {
    const text = decodeUtf8(lineBuf);
    if (text === null || text.trim() === '') continue;
    let parsed;
    try { parsed = JSON.parse(text); } catch { continue; }
    const rec = validateRecord(parsed);
    if (!rec) continue;
    out += encodeLine(rec.code, rec.value);
    applyRecord(rec.code, rec.value);
  }
  atomicWrite(STOCK_FILE, out);
  return Buffer.byteLength(out, 'utf8');
}

function initStorage() {
  let buf = null;
  try {
    buf = fs.readFileSync(STOCK_FILE);
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }
  if (buf === null) {
    atomicWrite(STOCK_FILE, HEADER);
    fileSize = HEADER_BUF.length;
  } else if (buf.length >= HEADER_BUF.length && buf.subarray(0, HEADER_BUF.length).equals(HEADER_BUF)) {
    fileSize = loadV2(buf);
  } else {
    fileSize = upgradeLegacy(buf);
  }
  fd = fs.openSync(STOCK_FILE, 'r+');
}

function appendDurable(line) {
  const buf = Buffer.from(line, 'utf8');
  const start = fileSize;
  try {
    let off = 0;
    while (off < buf.length) off += fs.writeSync(fd, buf, off, buf.length - off, start + off);
    fs.fsyncSync(fd);
  } catch (err) {
    try { fs.ftruncateSync(fd, start); fs.fsyncSync(fd); } catch { /* ignore */ }
    throw err;
  }
  fileSize = start + buf.length;
}

/* ---------- theme ---------- */

const THEME_PATH = path.join(__dirname, 'theme.css');
let themeBytes = null;
try { themeBytes = fs.readFileSync(THEME_PATH); } catch { themeBytes = null; }

/* ---------- page ---------- */

const PAGE = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Stock tally</title>
<link rel="icon" href="data:,">
<style>
*, *::before, *::after { box-sizing: border-box; }
html { -webkit-text-size-adjust: 100%; }
body {
  margin: 0;
  background: #f8f4ec;
  color: #1f1c18;
  font-family: Georgia, "Iowan Old Style", "Palatino Linotype", serif;
  font-size: 1.0625rem;
  line-height: 1.55;
}
main {
  max-width: 40rem;
  margin: 0 auto;
  padding: 1.5rem 1rem 3rem;
}
h1 {
  font-size: 1.9rem;
  font-weight: normal;
  letter-spacing: 0.01em;
  margin: 0.5rem 0 1.5rem;
  border-bottom: 1px solid #d8cfbf;
  padding-bottom: 0.5rem;
}
h2 {
  font-size: 1.2rem;
  font-weight: bold;
  margin: 0 0 0.75rem;
}
section {
  background: #fffdf8;
  border: 1px solid #e2d9c8;
  border-radius: 6px;
  padding: 1rem;
  margin-bottom: 1.25rem;
}
.field { margin-bottom: 0.9rem; }
label {
  display: block;
  font-family: system-ui, -apple-system, "Segoe UI", sans-serif;
  font-size: 0.95rem;
  font-weight: 600;
  margin-bottom: 0.25rem;
}
.hint {
  display: block;
  font-family: system-ui, -apple-system, "Segoe UI", sans-serif;
  font-size: 0.85rem;
  color: #4d463c;
  margin-top: 0.2rem;
}
input {
  display: block;
  width: 100%;
  max-width: 100%;
  font: inherit;
  font-family: ui-monospace, "SF Mono", Menlo, Consolas, monospace;
  padding: 0.5rem 0.6rem;
  border: 1px solid #8a7f6e;
  border-radius: 4px;
  background: #ffffff;
  color: #1f1c18;
}
button {
  font: inherit;
  font-family: system-ui, -apple-system, "Segoe UI", sans-serif;
  font-weight: 600;
  padding: 0.6rem 1.1rem;
  border: 1px solid transparent;
  border-radius: 4px;
  cursor: pointer;
  max-width: 100%;
}
#status {
  font-family: system-ui, -apple-system, "Segoe UI", sans-serif;
  min-height: 1.6em;
  margin: 0;
  overflow-wrap: anywhere;
}
table {
  width: 100%;
  border-collapse: collapse;
  font-family: ui-monospace, "SF Mono", Menlo, Consolas, monospace;
}
caption {
  text-align: left;
  font-family: system-ui, -apple-system, "Segoe UI", sans-serif;
  font-size: 0.9rem;
  color: #4d463c;
  padding-bottom: 0.4rem;
}
th, td {
  text-align: left;
  padding: 0.4rem 0.5rem;
  border-bottom: 1px solid #e2d9c8;
  overflow-wrap: anywhere;
}
th { font-family: system-ui, -apple-system, "Segoe UI", sans-serif; font-size: 0.9rem; }
td.num, th.num { text-align: right; }
#empty { margin: 0; color: #4d463c; }
</style>
<link rel="stylesheet" href="./theme.css">
</head>
<body>
<main>
<h1>Stock tally</h1>

<section aria-labelledby="form-heading">
<h2 id="form-heading">Record an adjustment</h2>
<form id="adjust-form" novalidate>
  <div class="field">
    <label for="code">Stock code</label>
    <input id="code" name="code" type="text" autocomplete="off" autocapitalize="characters" spellcheck="false" maxlength="8" required aria-describedby="code-hint">
    <span class="hint" id="code-hint">1–8 letters, digits or hyphens, starting with a letter or digit.</span>
  </div>
  <div class="field">
    <label for="adjustment">Adjustment</label>
    <input id="adjustment" name="adjustment" type="text" inputmode="numeric" autocomplete="off" spellcheck="false" maxlength="4" required aria-describedby="adjustment-hint">
    <span class="hint" id="adjustment-hint">Whole number from −999 to 999.</span>
  </div>
  <div class="field">
    <label for="adjustment-id">Adjustment ID</label>
    <input id="adjustment-id" name="adjustmentId" type="text" autocomplete="off" spellcheck="false" maxlength="64" aria-describedby="id-hint">
    <span class="hint" id="id-hint">Optional. Reuse the same ID to safely repeat a submission.</span>
  </div>
  <button type="submit" data-primary-action>Record adjustment</button>
</form>
</section>

<section aria-labelledby="status-heading">
<h2 id="status-heading">Status</h2>
<p id="status" role="status" aria-live="polite" aria-labelledby="status-heading"></p>
</section>

<section aria-labelledby="totals-heading">
<h2 id="totals-heading">Stock totals</h2>
<p id="empty">Loading totals…</p>
<table id="totals-table" hidden>
  <caption>Totals by stock code</caption>
  <thead><tr><th scope="col">Stock code</th><th scope="col" class="num">Total</th></tr></thead>
  <tbody id="totals-body"></tbody>
</table>
</section>
</main>
<script>
(function () {
  'use strict';
  var form = document.getElementById('adjust-form');
  var codeInput = document.getElementById('code');
  var adjInput = document.getElementById('adjustment');
  var idInput = document.getElementById('adjustment-id');
  var statusEl = document.getElementById('status');
  var emptyEl = document.getElementById('empty');
  var table = document.getElementById('totals-table');
  var tbody = document.getElementById('totals-body');
  var button = form.querySelector('[data-primary-action]');
  var hasTotals = false;

  function setStatus(text) { statusEl.textContent = text; }

  function render(rows) {
    while (tbody.firstChild) tbody.removeChild(tbody.firstChild);
    if (rows.length === 0) {
      table.hidden = true;
      emptyEl.hidden = false;
      emptyEl.textContent = 'No stock recorded yet.';
    } else {
      rows.forEach(function (row) {
        var tr = document.createElement('tr');
        var th = document.createElement('th');
        th.scope = 'row';
        th.textContent = row[0];
        var td = document.createElement('td');
        td.className = 'num';
        td.textContent = String(row[1]).replace('-', '\\u2212');
        tr.appendChild(th);
        tr.appendChild(td);
        tbody.appendChild(tr);
      });
      emptyEl.hidden = true;
      table.hidden = false;
    }
    hasTotals = true;
  }

  function valid(rows) {
    return Array.isArray(rows) && rows.every(function (r) {
      return Array.isArray(r) && r.length === 2 && typeof r[0] === 'string' && typeof r[1] === 'number';
    });
  }

  function loadTotals() {
    return fetch('/totals', { headers: { 'Accept': 'application/json' }, cache: 'no-store' })
      .then(function (res) {
        if (!res.ok) throw new Error('status ' + res.status);
        return res.json();
      })
      .then(function (rows) {
        if (!valid(rows)) throw new Error('bad totals');
        render(rows);
        return true;
      });
  }

  loadTotals().catch(function () {
    if (!hasTotals) emptyEl.textContent = 'Totals could not be loaded.';
    setStatus('Error: the stock totals could not be loaded.');
  });

  form.addEventListener('submit', function (event) {
    event.preventDefault();
    var code = codeInput.value.trim();
    var adj = adjInput.value.trim().replace('\\u2212', '-');
    var id = idInput.value.trim();
    var headers = { 'Content-Type': 'application/json' };
    if (id !== '') headers['Idempotency-Key'] = id;
    button.disabled = true;
    setStatus('Sending…');
    fetch('/adjustments', {
      method: 'POST',
      headers: headers,
      body: JSON.stringify([code, adj])
    }).then(function (res) {
      if (res.status === 204) {
        return loadTotals().then(function () {
          setStatus('Recorded: ' + code.toUpperCase() + ' ' + adj + (id ? ' (ID ' + id + ')' : '') + '.');
        }, function () {
          setStatus('Recorded, but the totals could not be refreshed.');
        });
      }
      if (res.status === 409) {
        setStatus('Conflict: this adjustment ID was already used for a different adjustment. Nothing was changed.');
      } else if (res.status === 400) {
        setStatus('Error: the adjustment was rejected. Check the stock code, adjustment and adjustment ID.');
      } else {
        setStatus('Error: the server could not record the adjustment (status ' + res.status + ').');
      }
    }).catch(function () {
      setStatus('Error: the server could not be reached. You can repeat the submission with the same adjustment ID.');
    }).then(function () {
      button.disabled = false;
    });
  });
})();
</script>
</body>
</html>
`;

/* ---------- HTTP ---------- */

function send(res, status, body, type) {
  if (status === 204) {
    res.writeHead(204);
    res.end();
    return;
  }
  const buf = Buffer.isBuffer(body) ? body : Buffer.from(body || '', 'utf8');
  res.writeHead(status, {
    'Content-Type': type || 'text/plain; charset=utf-8',
    'Content-Length': buf.length,
    'Cache-Control': 'no-store',
  });
  res.end(buf);
}

function totalsJson() {
  const codes = Array.from(totals.keys()).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  return JSON.stringify(codes.map((c) => [c, totals.get(c)]));
}

function handleAdjust(req, res) {
  const chunks = [];
  let size = 0;
  let oversize = false;
  let done = false;
  req.on('data', (chunk) => {
    if (oversize) return;
    size += chunk.length;
    if (size > BODY_LIMIT) {
      oversize = true;
      chunks.length = 0;
      return;
    }
    chunks.push(chunk);
  });
  req.on('error', () => {
    if (!done) { done = true; try { send(res, 400, 'Bad request\n'); } catch { /* ignore */ } }
  });
  req.on('end', () => {
    if (done) return;
    done = true;
    if (oversize) return send(res, 400, 'Body too large\n');
    const text = decodeUtf8(Buffer.concat(chunks));
    if (text === null) return send(res, 400, 'Invalid UTF-8\n');
    let parsed;
    try { parsed = JSON.parse(text); } catch { return send(res, 400, 'Invalid JSON\n'); }
    const rec = validateRecord(parsed);
    if (!rec) return send(res, 400, 'Invalid record\n');

    const rawKey = req.headers['idempotency-key'];
    let key;
    if (rawKey !== undefined) {
      if (typeof rawKey !== 'string' || !KEY_RE.test(rawKey)) {
        return send(res, 400, 'Invalid Idempotency-Key\n');
      }
      key = rawKey;
      const prior = keys.get(key);
      if (prior) {
        if (prior.c === rec.code && prior.a === rec.value) return send(res, 204);
        return send(res, 409, 'Idempotency-Key already used for a different adjustment\n');
      }
    }

    try {
      appendDurable(encodeLine(rec.code, rec.value, key));
    } catch {
      return send(res, 500, 'Storage error\n');
    }
    applyRecord(rec.code, rec.value, key);
    send(res, 204);
  });
}

function handler(req, res) {
  let pathname;
  try {
    pathname = new URL(req.url, 'http://localhost').pathname;
  } catch {
    return send(res, 404, 'Not found\n');
  }
  const method = req.method;

  if (pathname === '/adjustments' && method === 'POST') return handleAdjust(req, res);

  const drainAnd = (fn) => { req.resume(); fn(); };

  if (pathname === '/totals' && method === 'GET') {
    return drainAnd(() => send(res, 200, totalsJson(), 'application/json'));
  }
  if (pathname === '/' && method === 'GET') {
    return drainAnd(() => send(res, 200, PAGE, 'text/html; charset=utf-8'));
  }
  if (pathname === '/theme.css' && method === 'GET') {
    return drainAnd(() => {
      let bytes = themeBytes;
      if (!bytes) {
        try { bytes = fs.readFileSync(THEME_PATH); themeBytes = bytes; } catch { bytes = null; }
      }
      if (!bytes) return send(res, 404, 'Not found\n');
      send(res, 200, bytes, 'text/css');
    });
  }
  drainAnd(() => send(res, 404, 'Not found\n'));
}

initStorage();

const server = http.createServer(handler);
server.listen(PORT, '127.0.0.1', () => {
  process.stdout.write('LISTENING ' + server.address().port + '\n');
});
