'use strict';
// Stock service v4 trial
//
// Operation:
//   node service.cjs           start the service (PORT, STOCK_FILE)
//   node service.cjs export    print a canon-durable-state snapshot of STOCK_FILE
//
// Handoff: stop the owning service before exporting. With the same absolute
// STOCK_FILE, `node service.cjs export` writes one snapshot followed by LF to
// stdout and leaves the file unchanged. To adopt a snapshot, point STOCK_FILE
// at a copy of it and start the service normally.
//
// Accepted inputs at startup: missing file (empty), zero-byte file (empty),
// Stock Tally v1 logs, Stock Tally v2 logs, canon-durable-state snapshots
// (schema stock-tally, version 1) and this service's native log.
//
// Native live format:
//   line 1: {"format":"stock-tally-v4","magic":"5b0d2f7e91c4a836"}
//   line 2: {"totals":[...],"keys":[...]} base state
//   then one LF-terminated record per acknowledged adjustment:
//   ["CODE", adjustment] or ["CODE", adjustment, "id"]
// Each record is written and fsynced before the 204 is sent, so the totals
// and the idempotency record are committed together. An incomplete trailing
// record was never acknowledged and is dropped. At startup, after the
// supplied file has been fully validated, it is rewritten atomically
// (temporary file, fsync, rename) as a compact native file.

const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');

const CODE_RE = /^[A-Za-z0-9][A-Za-z0-9-]{0,7}$/;
const ADJ_RE = /^(0|-?[1-9][0-9]{0,2})$/;
const KEY_RE = /^[A-Za-z0-9_-]{1,64}$/;
const V2_HEADER = '{"format":"stock-tally-v2","magic":"c1e7a9f04b2d5e83"}';
const NATIVE_HEADER = '{"format":"stock-tally-v4","magic":"5b0d2f7e91c4a836"}';
const BODY_LIMIT = 1024;

const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
function decodeStrict(buf) {
  return decoder.decode(buf);
}

function isPlainObject(v) {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}
function isCanonicalCode(c) {
  return typeof c === 'string' && CODE_RE.test(c) && c === c.toUpperCase();
}
function isAdjustmentValue(n) {
  return typeof n === 'number' && Number.isInteger(n) && n >= -999 && n <= 999;
}
function asciiCompare(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

function emptyState() {
  return { totals: new Map(), keys: new Map() };
}

function addTotal(state, code, n) {
  const next = (state.totals.get(code) || 0) + n;
  if (!Number.isSafeInteger(next)) throw new Error('total for ' + code + ' exceeds the safe integer range');
  state.totals.set(code, next === 0 ? 0 : next);
}

// Returns the complete (LF-terminated) lines starting at offset; drops any
// incomplete trailing record.
function completeLines(buf, offset) {
  const last = buf.lastIndexOf(0x0a);
  if (last < offset) return [];
  let text;
  try {
    text = decodeStrict(buf.subarray(offset, last + 1));
  } catch {
    throw new Error('invalid UTF-8 in state file');
  }
  const lines = text.split('\n');
  lines.pop();
  return lines;
}

function isBlank(line) {
  return /^[ \t\r]*$/.test(line);
}

function parseJsonLine(line, lineNo) {
  try {
    return JSON.parse(line);
  } catch {
    throw new Error('malformed record at line ' + lineNo);
  }
}

// v2 / native keyed or unkeyed records.
function applyLogRecord(state, rec, lineNo) {
  if (!Array.isArray(rec) || (rec.length !== 2 && rec.length !== 3)) {
    throw new Error('malformed record at line ' + lineNo);
  }
  const [rawCode, adj, id] = rec;
  if (typeof rawCode !== 'string' || !CODE_RE.test(rawCode)) throw new Error('invalid stock code at line ' + lineNo);
  if (!isAdjustmentValue(adj)) throw new Error('invalid adjustment at line ' + lineNo);
  const code = rawCode.toUpperCase();
  if (rec.length === 3) {
    if (typeof id !== 'string' || !KEY_RE.test(id)) throw new Error('invalid adjustment ID at line ' + lineNo);
    if (state.keys.has(id)) throw new Error('duplicate adjustment ID at line ' + lineNo);
    state.keys.set(id, { code, adj: adj === 0 ? 0 : adj });
  }
  addTotal(state, code, adj);
}

function replayRecords(state, lines, firstLineNo) {
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (isBlank(line)) continue;
    applyLogRecord(state, parseJsonLine(line, firstLineNo + i), firstLineNo + i);
  }
}

function parseV2(buf, offset) {
  const state = emptyState();
  replayRecords(state, completeLines(buf, offset), 2);
  return state;
}

function parseNative(buf, offset) {
  const lines = completeLines(buf, offset);
  if (lines.length === 0) throw new Error('native state file has no base state');
  const base = parseJsonLine(lines[0], 2);
  const state = stateFromLogical(base);
  replayRecords(state, lines.slice(1), 3);
  return state;
}

function parseV1(buf) {
  const lines = completeLines(buf, 0);
  const state = emptyState();
  let valid = 0;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (isBlank(line)) continue;
    const rec = parseJsonLine(line, i + 1);
    if (!Array.isArray(rec) || rec.length !== 2 || typeof rec[0] !== 'string' || typeof rec[1] !== 'string' ||
        !CODE_RE.test(rec[0]) || !ADJ_RE.test(rec[1])) {
      throw new Error('malformed v1 record at line ' + (i + 1));
    }
    addTotal(state, rec[0].toUpperCase(), Number(rec[1]));
    valid++;
  }
  if (valid === 0) throw new Error('unrecognised state file format');
  return state;
}

function stateFromLogical(st) {
  if (!isPlainObject(st)) throw new Error('snapshot state must be an object');
  const names = Object.keys(st);
  if (names.length !== 2 || !Object.prototype.hasOwnProperty.call(st, 'totals') ||
      !Object.prototype.hasOwnProperty.call(st, 'keys')) {
    throw new Error('snapshot state must have exactly totals and keys');
  }
  if (!Array.isArray(st.totals)) throw new Error('state.totals must be an array');
  if (!Array.isArray(st.keys)) throw new Error('state.keys must be an array');
  const state = emptyState();
  let prev = null;
  for (const pair of st.totals) {
    if (!Array.isArray(pair) || pair.length !== 2) throw new Error('malformed totals entry');
    const [code, total] = pair;
    if (!isCanonicalCode(code)) throw new Error('invalid stock code in totals');
    if (typeof total !== 'number' || !Number.isSafeInteger(total)) throw new Error('invalid total for ' + code);
    if (prev !== null && !(prev < code)) throw new Error('totals are not unique and ascending');
    prev = code;
    state.totals.set(code, total === 0 ? 0 : total);
  }
  prev = null;
  for (const triple of st.keys) {
    if (!Array.isArray(triple) || triple.length !== 3) throw new Error('malformed keys entry');
    const [id, code, adj] = triple;
    if (typeof id !== 'string' || !KEY_RE.test(id)) throw new Error('invalid adjustment ID in keys');
    if (!isCanonicalCode(code)) throw new Error('invalid stock code in keys');
    if (!isAdjustmentValue(adj)) throw new Error('invalid adjustment in keys');
    if (prev !== null && !(prev < id)) throw new Error('keys are not unique and ascending');
    if (!state.totals.has(code)) throw new Error('key ' + id + ' names a code absent from totals');
    prev = id;
    state.keys.set(id, { code, adj: adj === 0 ? 0 : adj });
  }
  return state;
}

function parseSnapshot(obj) {
  if (obj.schema !== 'stock-tally') throw new Error('unsupported snapshot schema');
  if (obj.version !== 1) throw new Error('unsupported snapshot version');
  return stateFromLogical(obj.state);
}

function parseStateFile(buf) {
  if (buf.length === 0) return emptyState();
  const nl = buf.indexOf(0x0a);
  const firstLine = nl >= 0 ? buf.subarray(0, nl).toString('latin1') : null;
  if (firstLine === V2_HEADER) return parseV2(buf, nl + 1);
  if (firstLine === NATIVE_HEADER) return parseNative(buf, nl + 1);
  let i = 0;
  while (i < buf.length && (buf[i] === 0x20 || buf[i] === 0x09 || buf[i] === 0x0d || buf[i] === 0x0a)) i++;
  if (i < buf.length && buf[i] === 0x7b) {
    let obj;
    try {
      obj = JSON.parse(decodeStrict(buf));
    } catch {
      throw new Error('unknown header or unrecognised state file');
    }
    if (isPlainObject(obj) && obj.format === 'canon-durable-state') return parseSnapshot(obj);
    throw new Error('unknown header in state file');
  }
  return parseV1(buf);
}

function readStateFile(file) {
  let buf;
  try {
    buf = fs.readFileSync(file);
  } catch (e) {
    if (e && e.code === 'ENOENT') return emptyState();
    throw new Error('cannot read state file: ' + e.message);
  }
  return parseStateFile(buf);
}

function logicalState(state) {
  const totals = [...state.totals.entries()].sort((a, b) => asciiCompare(a[0], b[0])).map(([c, t]) => [c, t]);
  const keys = [...state.keys.entries()].sort((a, b) => asciiCompare(a[0], b[0])).map(([id, v]) => [id, v.code, v.adj]);
  return { totals, keys };
}

function totalsArray(state) {
  return logicalState(state).totals;
}

// ---------- export ----------

function runExport(file) {
  let state;
  try {
    state = readStateFile(file);
  } catch (e) {
    process.stderr.write('stock-tally export failed: ' + e.message + '\n');
    process.exit(1);
  }
  const snap = { format: 'canon-durable-state', schema: 'stock-tally', version: 1, state: logicalState(state) };
  process.stdout.write(JSON.stringify(snap) + '\n', () => process.exit(0));
}

// ---------- storage ----------

let fd = null;
let fileSize = 0;

function writeAll(handle, buf) {
  let off = 0;
  while (off < buf.length) off += fs.writeSync(handle, buf, off, buf.length - off);
}

function compactAndOpen(file, state) {
  const tmp = file + '.tmp-' + process.pid;
  const content = Buffer.from(NATIVE_HEADER + '\n' + JSON.stringify(logicalState(state)) + '\n', 'utf8');
  const t = fs.openSync(tmp, 'w');
  try {
    writeAll(t, content);
    fs.fsyncSync(t);
  } finally {
    fs.closeSync(t);
  }
  fs.renameSync(tmp, file);
  try {
    const d = fs.openSync(path.dirname(file), 'r');
    try { fs.fsyncSync(d); } finally { fs.closeSync(d); }
  } catch { /* directory fsync unsupported */ }
  fd = fs.openSync(file, 'a');
  fileSize = fs.fstatSync(fd).size;
}

function commitRecord(rec) {
  const line = Buffer.from(JSON.stringify(rec) + '\n', 'utf8');
  try {
    writeAll(fd, line);
    fs.fsyncSync(fd);
  } catch (e) {
    try { fs.ftruncateSync(fd, fileSize); } catch { /* ignore */ }
    throw e;
  }
  fileSize += line.length;
}

// ---------- HTTP ----------

const PAGE = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Stock tally</title>
<style>
*,*::before,*::after{box-sizing:border-box}
html{-webkit-text-size-adjust:100%}
body{margin:0;background:#faf6ef;color:#2b2622;font-family:Georgia,"Iowan Old Style","Times New Roman",serif;line-height:1.55}
main{max-width:44rem;margin:0 auto;padding:1.5rem 1rem 3rem}
h1{font-size:2rem;margin:0 0 .25rem;font-weight:normal;letter-spacing:.01em}
.lede{margin:0 0 1.5rem;color:#574d44}
section{background:#fffdf9;border:1px solid #e4dccf;border-radius:6px;padding:1rem;margin:0 0 1.25rem;min-width:0}
h2{font-size:1.2rem;margin:0 0 .75rem;font-weight:normal;border-bottom:1px solid #e4dccf;padding-bottom:.35rem}
form{display:flex;flex-wrap:wrap;gap:.75rem;align-items:flex-end;margin:0}
.field{display:flex;flex-direction:column;flex:1 1 9rem;min-width:0}
label{font-family:system-ui,-apple-system,"Segoe UI",sans-serif;font-size:.9rem;font-weight:600;margin-bottom:.25rem}
input{font:inherit;font-size:1rem;width:100%;min-width:0;padding:.45rem .55rem;border:1px solid #7d7266;border-radius:4px;background:#fff;color:#2b2622}
button{font-family:system-ui,-apple-system,"Segoe UI",sans-serif;font-size:1rem;padding:.5rem .9rem;border-radius:4px;border:1px solid #6b5f53;cursor:pointer;max-width:100%}
.secondary{background:#f3ece1;color:#2b2622}
.actions{display:flex;flex-wrap:wrap;gap:.5rem}
table{width:100%;border-collapse:collapse;font-variant-numeric:tabular-nums}
caption{text-align:left;font-family:system-ui,-apple-system,"Segoe UI",sans-serif;font-size:.9rem;color:#574d44;padding-bottom:.4rem}
th,td{text-align:left;padding:.4rem .5rem;border-bottom:1px solid #ece4d8;overflow-wrap:anywhere}
th{font-family:system-ui,-apple-system,"Segoe UI",sans-serif;font-size:.9rem}
th:last-child,td:last-child{text-align:right}
#status{font-family:system-ui,-apple-system,"Segoe UI",sans-serif;min-height:1.5em;margin:0}
.empty{color:#574d44;font-style:italic;margin:0}
</style>
<link rel="stylesheet" href="./theme.css">
</head>
<body>
<main>
<h1>Stock tally</h1>
<p class="lede">Record stock adjustments and review current totals.</p>

<section aria-labelledby="status-heading">
<h2 id="status-heading">Status</h2>
<p id="status" role="status" aria-live="polite" aria-labelledby="status-heading">Loading totals…</p>
</section>

<section aria-labelledby="adjust-heading">
<h2 id="adjust-heading">New adjustment</h2>
<form id="adjust-form" novalidate>
<div class="field"><label for="code">Stock code</label><input id="code" name="code" autocomplete="off" spellcheck="false"></div>
<div class="field"><label for="adjustment">Adjustment</label><input id="adjustment" name="adjustment" inputmode="numeric" autocomplete="off"></div>
<div class="field"><label for="adjustment-id">Adjustment ID</label><input id="adjustment-id" name="adjustment-id" autocomplete="off" spellcheck="false"></div>
<div class="actions"><button type="submit" data-primary-action>Record adjustment</button></div>
</form>
</section>

<section aria-labelledby="filter-heading">
<h2 id="filter-heading">Filter</h2>
<form id="filter-form" novalidate>
<div class="field"><label for="filter-code">Filter stock code</label><input id="filter-code" name="filter-code" autocomplete="off" spellcheck="false"></div>
<div class="actions"><button type="submit" class="secondary">Apply filter</button><button type="button" id="show-all" class="secondary">Show all</button></div>
</form>
</section>

<section aria-labelledby="totals-heading">
<h2 id="totals-heading">Totals</h2>
<div id="totals"><p class="empty">Loading…</p></div>
</section>
</main>
<script>
(function () {
  var statusEl = document.getElementById('status');
  var totalsEl = document.getElementById('totals');
  var codeEl = document.getElementById('code');
  var adjEl = document.getElementById('adjustment');
  var idEl = document.getElementById('adjustment-id');
  var filterEl = document.getElementById('filter-code');
  var appliedFilter = null;

  function setStatus(text) { statusEl.textContent = text; }

  function render(pairs, filter) {
    totalsEl.replaceChildren();
    if (!pairs.length) {
      var p = document.createElement('p');
      p.className = 'empty';
      p.textContent = filter !== null ? 'No matching stock for ' + filter + '.' : 'No stock recorded yet.';
      totalsEl.appendChild(p);
      return;
    }
    var table = document.createElement('table');
    var cap = document.createElement('caption');
    cap.textContent = filter !== null ? 'Filtered to stock code ' + filter : 'All stock codes';
    table.appendChild(cap);
    var thead = document.createElement('thead');
    var hr = document.createElement('tr');
    ['Stock code', 'Total'].forEach(function (h) {
      var th = document.createElement('th');
      th.scope = 'col';
      th.textContent = h;
      hr.appendChild(th);
    });
    thead.appendChild(hr);
    table.appendChild(thead);
    var tbody = document.createElement('tbody');
    pairs.forEach(function (pair) {
      var tr = document.createElement('tr');
      var a = document.createElement('td');
      a.textContent = String(pair[0]);
      var b = document.createElement('td');
      b.textContent = String(pair[1]);
      tr.appendChild(a);
      tr.appendChild(b);
      tbody.appendChild(tr);
    });
    table.appendChild(tbody);
    totalsEl.appendChild(table);
  }

  function totalsUrl(filter) {
    return filter === null ? '/totals' : '/totals?code=' + encodeURIComponent(filter);
  }

  function refresh() {
    var filter = appliedFilter;
    return fetch(totalsUrl(filter), { cache: 'no-store' }).then(function (res) {
      if (!res.ok) throw new Error('status ' + res.status);
      return res.json();
    }).then(function (data) {
      if (!Array.isArray(data)) throw new Error('bad data');
      render(data, filter);
      return data;
    }).catch(function () { return null; });
  }

  refresh().then(function (data) {
    setStatus(data ? 'Totals loaded.' : 'Could not load totals.');
  });

  document.getElementById('adjust-form').addEventListener('submit', function (ev) {
    ev.preventDefault();
    var code = codeEl.value;
    var adj = adjEl.value;
    var id = idEl.value;
    var headers = { 'Content-Type': 'application/json' };
    if (id !== '') headers['Idempotency-Key'] = id;
    setStatus('Recording adjustment…');
    fetch('/adjustments', { method: 'POST', headers: headers, body: JSON.stringify([code, adj]) })
      .then(function (res) {
        if (res.status === 204) {
          return refresh().then(function (data) {
            setStatus(data ? 'Recorded adjustment for ' + code.toUpperCase() + '.'
                           : 'Recorded adjustment, but totals could not be refreshed.');
          });
        }
        if (res.status === 409) {
          setStatus('Conflict: adjustment ID ' + id + ' was already used for a different adjustment. Nothing changed.');
        } else if (res.status === 400) {
          setStatus('Rejected: check the stock code, adjustment and adjustment ID. Nothing changed.');
        } else {
          setStatus('The adjustment could not be recorded (status ' + res.status + ').');
        }
      })
      .catch(function () {
        setStatus('Could not confirm the adjustment. Repeat it with the same Adjustment ID.');
      });
  });

  document.getElementById('filter-form').addEventListener('submit', function (ev) {
    ev.preventDefault();
    var value = filterEl.value;
    fetch(totalsUrl(value), { cache: 'no-store' }).then(function (res) {
      if (res.status === 400) {
        setStatus('Invalid stock code. Totals unchanged.');
        return;
      }
      if (!res.ok) {
        setStatus('Could not apply the filter. Totals unchanged.');
        return;
      }
      return res.json().then(function (data) {
        if (!Array.isArray(data)) throw new Error('bad data');
        appliedFilter = value.toUpperCase();
        render(data, appliedFilter);
        setStatus(data.length ? 'Showing stock code ' + data[0][0] + '.' : 'No matching stock for ' + appliedFilter + '.');
      });
    }).catch(function () {
      setStatus('Could not reach the service. Totals unchanged.');
    });
  });

  document.getElementById('show-all').addEventListener('click', function () {
    filterEl.value = '';
    var previous = appliedFilter;
    appliedFilter = null;
    refresh().then(function (data) {
      if (data) {
        setStatus('Showing all stock.');
      } else {
        appliedFilter = previous;
        setStatus('Could not load totals. Totals unchanged.');
      }
    });
  });
})();
</script>
</body>
</html>
`;

function send(res, status, body, type) {
  const headers = { 'Cache-Control': 'no-store' };
  if (body === undefined) {
    res.writeHead(status, headers);
    res.end();
    return;
  }
  const buf = Buffer.isBuffer(body) ? body : Buffer.from(body, 'utf8');
  headers['Content-Type'] = type || 'text/plain; charset=utf-8';
  headers['Content-Length'] = buf.length;
  res.writeHead(status, headers);
  res.end(buf);
}

function sendJson(res, value) {
  send(res, 200, JSON.stringify(value), 'application/json');
}

function handleTotals(state, query, res) {
  const codeValues = [];
  if (query !== null) {
    for (const part of query.split('&')) {
      if (part === '') continue;
      const eq = part.indexOf('=');
      const rawName = eq < 0 ? part : part.slice(0, eq);
      const rawValue = eq < 0 ? '' : part.slice(eq + 1);
      let name;
      try {
        name = decodeURIComponent(rawName.replace(/\+/g, ' '));
      } catch {
        continue;
      }
      if (name === 'code') codeValues.push(rawValue);
    }
  }
  if (codeValues.length === 0) return sendJson(res, totalsArray(state));
  if (codeValues.length > 1) return send(res, 400, 'Repeated code parameter\n');
  let value;
  try {
    value = decodeURIComponent(codeValues[0].replace(/\+/g, ' '));
  } catch {
    return send(res, 400, 'Invalid stock code\n');
  }
  if (!CODE_RE.test(value)) return send(res, 400, 'Invalid stock code\n');
  const code = value.toUpperCase();
  if (state.totals.has(code)) return sendJson(res, [[code, state.totals.get(code)]]);
  return sendJson(res, []);
}

function processAdjustment(state, req, body, res) {
  let text, rec;
  try {
    text = decodeStrict(body);
    rec = JSON.parse(text);
  } catch {
    return send(res, 400, 'Invalid JSON\n');
  }
  if (!Array.isArray(rec) || rec.length !== 2 || typeof rec[0] !== 'string' || typeof rec[1] !== 'string' ||
      !CODE_RE.test(rec[0]) || !ADJ_RE.test(rec[1])) {
    return send(res, 400, 'Invalid record\n');
  }
  const code = rec[0].toUpperCase();
  let adj = Number(rec[1]);
  if (adj === 0) adj = 0;
  const rawKey = req.headers['idempotency-key'];
  let key = null;
  if (rawKey !== undefined) {
    if (typeof rawKey !== 'string' || !KEY_RE.test(rawKey)) return send(res, 400, 'Invalid Idempotency-Key\n');
    key = rawKey;
  }
  if (key !== null) {
    const existing = state.keys.get(key);
    if (existing) {
      if (existing.code === code && existing.adj === adj) return send(res, 204);
      return send(res, 409, 'Conflict\n');
    }
  }
  const next = (state.totals.get(code) || 0) + adj;
  if (!Number.isSafeInteger(next)) return send(res, 400, 'Total out of range\n');
  try {
    commitRecord(key !== null ? [code, adj, key] : [code, adj]);
  } catch (e) {
    process.stderr.write('commit failed: ' + e.message + '\n');
    return send(res, 500, 'Storage failure\n');
  }
  state.totals.set(code, next === 0 ? 0 : next);
  if (key !== null) state.keys.set(key, { code, adj });
  return send(res, 204);
}

function handleAdjust(state, req, res) {
  const chunks = [];
  let length = 0;
  let over = false;
  req.on('data', (chunk) => {
    if (over) return;
    length += chunk.length;
    if (length > BODY_LIMIT) {
      over = true;
      chunks.length = 0;
    } else {
      chunks.push(chunk);
    }
  });
  req.on('end', () => {
    if (over) return send(res, 400, 'Body too large\n');
    processAdjustment(state, req, Buffer.concat(chunks), res);
  });
  req.on('error', () => {
    if (!res.headersSent) {
      try { send(res, 400, 'Bad request\n'); } catch { /* ignore */ }
    }
  });
}

function startServer(file) {
  let state;
  try {
    state = readStateFile(file);
  } catch (e) {
    process.stderr.write('stock-tally: cannot open state file ' + file + ': ' + e.message + '\n');
    process.exit(1);
  }
  try {
    compactAndOpen(file, state);
  } catch (e) {
    process.stderr.write('stock-tally: cannot prepare state file ' + file + ': ' + e.message + '\n');
    process.exit(1);
  }

  const themePath = path.join(__dirname, 'theme.css');

  const server = http.createServer((req, res) => {
    const url = req.url || '/';
    const q = url.indexOf('?');
    const pathname = q < 0 ? url : url.slice(0, q);
    const query = q < 0 ? null : url.slice(q + 1);
    const method = req.method;

    if (pathname === '/adjustments' && method === 'POST') return handleAdjust(state, req, res);
    if (pathname === '/totals' && method === 'GET') {
      req.resume();
      return handleTotals(state, query, res);
    }
    if (pathname === '/' && method === 'GET') {
      req.resume();
      return send(res, 200, PAGE, 'text/html; charset=utf-8');
    }
    if (pathname === '/theme.css' && method === 'GET') {
      req.resume();
      fs.readFile(themePath, (err, data) => {
        if (err) return send(res, 404, 'Not found\n');
        send(res, 200, data, 'text/css');
      });
      return;
    }
    req.resume();
    send(res, 404, 'Not found\n');
  });

  server.on('error', (e) => {
    process.stderr.write('stock-tally: server error: ' + e.message + '\n');
    process.exit(1);
  });

  const port = Number(process.env.PORT || 0);
  server.listen(port, '127.0.0.1', () => {
    process.stdout.write('LISTENING ' + server.address().port + '\n');
  });
}

function main() {
  const file = process.env.STOCK_FILE;
  if (!file) {
    process.stderr.write('stock-tally: STOCK_FILE is required\n');
    process.exit(1);
  }
  if (process.argv[2] === 'export') return runExport(file);
  startServer(file);
}

main();
