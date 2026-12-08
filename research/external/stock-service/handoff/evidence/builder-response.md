Notes on the design:

- **Live format.** The state file always holds one complete `canon-durable-state` snapshot. Each acknowledged adjustment writes the new totals and the key record together to `STOCK_FILE.tmp`, fsyncs it, and swaps it in with `os.replace` before the 204 is sent. A SIGKILL at any point leaves either the old state or the new state, never a partial one.
- **Adoption at start.** These inputs are read and fully validated before the port opens:
  - a missing file
  - a v4 handoff snapshot
  - a v2 log (exact header)
  - a v1 log, including a zero-byte file
  
  v1 and v2 logs are converted to the native snapshot in one atomic replace. If validation fails, the process writes a diagnostic to stderr, exits with status 1 and does not touch the file.
- **Export.** `python3 service.py export` uses the same loader, never writes, and prints the canonical snapshot followed by LF. Since the native format is the handoff contract, a v4 service can adopt it for rollback.

```python
#!/usr/bin/env python3
"""Stock Tally v4 -- Python runtime replacement (CPython 3.12+, stdlib only).

Durable state: durable-state v1, schema "stock-tally", handoff version 1.

Operator guide
--------------
Start:
    STOCK_FILE=/abs/path/stock.json PORT=8080 python3 service.py
    Prints "LISTENING <port>" on stdout once the socket is open.

Export (rollback or hand-off):
    Stop the running service first; it is the only writer, so stopping it
    quiesces all writes.  Then run
        STOCK_FILE=/abs/path/stock.json python3 service.py export > snap.json
    Export reads the file without modifying it and writes one
    canon-durable-state snapshot followed by LF to stdout.

Adopt:
    Copy a snapshot (from this service or from the accepted v4 service), or a
    Stock Tally v1/v2 log, and start the service with STOCK_FILE pointing at
    the copy.  The whole file is validated before listening.  Unsupported or
    malformed input makes the process exit nonzero with a diagnostic on
    stderr, and the file's bytes stay unchanged.

Native live format:
    The file always holds exactly one complete canon-durable-state snapshot
    (version 1) followed by LF.  Every acknowledged adjustment writes the
    totals and key history together to "<STOCK_FILE>.tmp", fsyncs it, and
    atomically renames it over STOCK_FILE before the 204 is sent.
"""

import json
import os
import re
import socketserver
import sys
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qsl

CODE_RE = re.compile(r"[A-Za-z0-9][A-Za-z0-9-]{0,7}")
ADJ_RE = re.compile(r"0|-?[1-9][0-9]{0,2}")
KEY_RE = re.compile(r"[A-Za-z0-9_-]{1,64}")
HEX_RE = re.compile(rb"[0-9A-Fa-f]{1,16}")
DIGITS_RE = re.compile(r"[0-9]{1,19}")

SAFE_MAX = 2**53 - 1
MAX_BODY = 1024
DRAIN_LIMIT = 1024 * 1024

SNAPSHOT_FORMAT = "canon-durable-state"
SNAPSHOT_SCHEMA = "stock-tally"
SNAPSHOT_VERSION = 1
V2_HEADER = b'{"format":"stock-tally-v2","magic":"c1e7a9f04b2d5e83"}\n'

THEME_PATH = os.path.join(os.path.dirname(os.path.abspath(__file__)), "theme.css")


class StateError(Exception):
    """The supplied state cannot be adopted."""


# ---------------------------------------------------------------- JSON helpers

def _no_duplicate_keys(pairs):
    obj = {}
    for key, value in pairs:
        if key in obj:
            raise ValueError(f"duplicate object key {key!r}")
        obj[key] = value
    return obj


def _reject_constant(name):
    raise ValueError(f"non-standard JSON constant {name}")


def strict_json(text):
    return json.loads(text, object_pairs_hook=_no_duplicate_keys,
                      parse_constant=_reject_constant)


def is_int(value):
    return isinstance(value, int) and not isinstance(value, bool)


def is_canonical_code(value):
    return isinstance(value, str) and CODE_RE.fullmatch(value) is not None \
        and value == value.upper()


def stock_record(value):
    """Validate a stock.record pair; return (UPPERCASE code, int) or None."""
    if not (isinstance(value, list) and len(value) == 2
            and isinstance(value[0], str) and isinstance(value[1], str)):
        return None
    code, adjustment = value
    if CODE_RE.fullmatch(code) is None or ADJ_RE.fullmatch(adjustment) is None:
        return None
    return code.upper(), int(adjustment)


# ------------------------------------------------------------- state formats

def snapshot_bytes(totals, keys):
    doc = {
        "format": SNAPSHOT_FORMAT,
        "schema": SNAPSHOT_SCHEMA,
        "version": SNAPSHOT_VERSION,
        "state": {
            "totals": [[code, totals[code]] for code in sorted(totals)],
            "keys": [[kid, keys[kid][0], keys[kid][1]] for kid in sorted(keys)],
        },
    }
    return json.dumps(doc, separators=(",", ":"), ensure_ascii=True).encode("ascii") + b"\n"


def parse_snapshot(data):
    try:
        text = data.decode("utf-8")
    except UnicodeDecodeError:
        raise StateError("state file is not valid UTF-8")
    try:
        doc = strict_json(text)
    except (ValueError, RecursionError) as exc:
        raise StateError(f"unrecognised state file: not a supported snapshot or log ({exc})")
    if not isinstance(doc, dict):
        raise StateError("snapshot is not a JSON object")
    fmt = doc.get("format")
    if fmt != SNAPSHOT_FORMAT:
        raise StateError(f"unsupported snapshot format {fmt!r}")
    schema = doc.get("schema")
    if schema != SNAPSHOT_SCHEMA:
        raise StateError(f"unsupported snapshot schema {schema!r}")
    version = doc.get("version")
    if not is_int(version) or version != SNAPSHOT_VERSION:
        raise StateError(f"unsupported {SNAPSHOT_SCHEMA} snapshot version {version!r}")
    if set(doc) != {"format", "schema", "version", "state"}:
        raise StateError("snapshot has missing or unexpected top-level fields")
    state = doc["state"]
    if not isinstance(state, dict) or set(state) != {"totals", "keys"}:
        raise StateError("snapshot state must be an object with exactly 'totals' and 'keys'")

    raw_totals = state["totals"]
    if not isinstance(raw_totals, list):
        raise StateError("state.totals is not an array")
    totals = {}
    previous = None
    for index, item in enumerate(raw_totals):
        where = f"state.totals[{index}]"
        if not (isinstance(item, list) and len(item) == 2):
            raise StateError(f"{where} is not a [code, total] pair")
        code, total = item
        if not is_canonical_code(code):
            raise StateError(f"{where} has an invalid or non-canonical stock code")
        if not is_int(total) or abs(total) > SAFE_MAX:
            raise StateError(f"{where} total is not a safe integer")
        if previous is not None and not previous < code:
            raise StateError(f"{where} is out of order or duplicated")
        previous = code
        totals[code] = total

    raw_keys = state["keys"]
    if not isinstance(raw_keys, list):
        raise StateError("state.keys is not an array")
    keys = {}
    previous = None
    for index, item in enumerate(raw_keys):
        where = f"state.keys[{index}]"
        if not (isinstance(item, list) and len(item) == 3):
            raise StateError(f"{where} is not an [id, code, adjustment] triple")
        kid, code, adjustment = item
        if not isinstance(kid, str) or KEY_RE.fullmatch(kid) is None:
            raise StateError(f"{where} has an invalid adjustment ID")
        if not is_canonical_code(code):
            raise StateError(f"{where} has an invalid or non-canonical stock code")
        if code not in totals:
            raise StateError(f"{where} names a stock code absent from totals")
        if not is_int(adjustment) or not -999 <= adjustment <= 999:
            raise StateError(f"{where} adjustment is outside -999..999")
        if previous is not None and not previous < kid:
            raise StateError(f"{where} is out of order or duplicated")
        previous = kid
        keys[kid] = (code, adjustment)
    return totals, keys


def _complete_lines(data):
    """Split into LF-terminated lines; drop an incomplete trailing record."""
    lines = data.split(b"\n")
    lines.pop()
    return lines


def _check_totals(totals):
    for code, total in totals.items():
        if abs(total) > SAFE_MAX:
            raise StateError(f"total for {code} exceeds the safe integer range")


def parse_v1(data):
    totals = {}
    records = 0
    for number, raw in enumerate(_complete_lines(data), 1):
        try:
            text = raw.decode("utf-8")
        except UnicodeDecodeError:
            raise StateError(f"v1 line {number} is not valid UTF-8")
        if not text.strip(" \t\r"):
            continue
        try:
            value = strict_json(text)
        except (ValueError, RecursionError):
            value = None
        record = stock_record(value)
        if record is None:
            if records == 0:
                raise StateError("unrecognised state file: not a supported snapshot or log")
            raise StateError(f"v1 line {number} is a malformed record")
        code, adjustment = record
        totals[code] = totals.get(code, 0) + adjustment
        records += 1
    if records == 0:
        raise StateError("unrecognised state file: no complete v1 record found")
    _check_totals(totals)
    return totals, {}


def parse_v2(body):
    totals = {}
    keys = {}
    line_offset = 1  # header is line 1
    for number, raw in enumerate(_complete_lines(body), 1 + line_offset):
        try:
            text = raw.decode("utf-8")
        except UnicodeDecodeError:
            raise StateError(f"v2 line {number} is not valid UTF-8")
        if not text.strip(" \t\r"):
            continue
        try:
            value = strict_json(text)
        except (ValueError, RecursionError):
            raise StateError(f"v2 line {number} is not valid JSON")
        if not (isinstance(value, list) and len(value) in (2, 3)):
            raise StateError(f"v2 line {number} is a malformed record")
        code, adjustment = value[0], value[1]
        if not is_canonical_code(code):
            raise StateError(f"v2 line {number} has an invalid stock code")
        if not is_int(adjustment) or not -999 <= adjustment <= 999:
            raise StateError(f"v2 line {number} has an invalid adjustment")
        if len(value) == 3:
            kid = value[2]
            if not isinstance(kid, str) or KEY_RE.fullmatch(kid) is None:
                raise StateError(f"v2 line {number} has an invalid adjustment ID")
            if kid in keys:
                raise StateError(f"v2 line {number} repeats adjustment ID {kid}")
            keys[kid] = (code, adjustment)
        totals[code] = totals.get(code, 0) + adjustment
    _check_totals(totals)
    return totals, keys


def load_state(path):
    """Return (totals, keys, kind). Never modifies the file."""
    try:
        with open(path, "rb") as handle:
            data = handle.read()
    except FileNotFoundError:
        return {}, {}, "missing"
    except OSError as exc:
        raise StateError(f"cannot read {path}: {exc.strerror or exc}")
    if data.startswith(V2_HEADER):
        totals, keys = parse_v2(data[len(V2_HEADER):])
        return totals, keys, "v2"
    if data.lstrip(b" \t\r\n").startswith(b"{"):
        totals, keys = parse_snapshot(data)
        return totals, keys, "snapshot"
    if not data:
        return {}, {}, "v1"
    totals, keys = parse_v1(data)
    return totals, keys, "v1"


def write_atomic(path, data):
    tmp = path + ".tmp"
    fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o644)
    try:
        view = memoryview(data)
        while view:
            written = os.write(fd, view)
            view = view[written:]
        os.fsync(fd)
    finally:
        os.close(fd)
    os.replace(tmp, path)
    try:
        dfd = os.open(os.path.dirname(path) or ".", os.O_RDONLY)
        try:
            os.fsync(dfd)
        finally:
            os.close(dfd)
    except OSError:
        pass


# ---------------------------------------------------------------------- store

class Store:
    def __init__(self, path, totals, keys):
        self.path = path
        self.totals = totals
        self.keys = keys
        self.lock = threading.Lock()

    def read(self, code=None):
        with self.lock:
            if code is None:
                pairs = [[c, self.totals[c]] for c in sorted(self.totals)]
            elif code in self.totals:
                pairs = [[code, self.totals[code]]]
            else:
                pairs = []
        return json.dumps(pairs, separators=(",", ":")).encode("ascii")

    def apply(self, code, adjustment, key):
        with self.lock:
            if key is not None and key in self.keys:
                return "replay" if self.keys[key] == (code, adjustment) else "conflict"
            new_total = self.totals.get(code, 0) + adjustment
            if abs(new_total) > SAFE_MAX:
                return "range"
            totals = dict(self.totals)
            totals[code] = new_total
            keys = self.keys
            if key is not None:
                keys = dict(keys)
                keys[key] = (code, adjustment)
            write_atomic(self.path, snapshot_bytes(totals, keys))
            self.totals, self.keys = totals, keys
            return "applied"


# ----------------------------------------------------------------------- page

PAGE_HTML = r"""<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Stock tally</title>
<style>
:root {
  color-scheme: light;
  --paper: #f8f3ea;
  --surface: #fffdf8;
  --ink: #1e1915;
  --muted: #564b42;
  --rule: #ddd2c3;
  --edge: #7a6e64;
  --bad: #8a1c1c;
  --good: #2c5e36;
}
*, *::before, *::after { box-sizing: border-box; }
html { -webkit-text-size-adjust: 100%; text-size-adjust: 100%; }
body {
  margin: 0;
  background: var(--paper);
  color: var(--ink);
  font-family: Georgia, "Iowan Old Style", "Palatino Linotype", "Times New Roman", serif;
  font-size: 1.0625rem;
  line-height: 1.55;
  overflow-wrap: anywhere;
}
main { max-width: 42rem; margin: 0 auto; padding: 2.5rem 1rem 3rem; }
header { border-bottom: 2px solid var(--ink); margin-bottom: 1.5rem; padding-bottom: .75rem; }
h1 { font-size: 2.25rem; font-weight: normal; letter-spacing: .01em; line-height: 1.15; margin: 0 0 .35rem; }
.lede { color: var(--muted); margin: 0; font-style: italic; }
h2 { font-size: 1.3rem; font-weight: normal; margin: 0 0 1rem; padding-bottom: .4rem; border-bottom: 1px solid var(--rule); }
section {
  background: var(--surface);
  border: 1px solid var(--rule);
  border-radius: 4px;
  padding: 1.25rem 1rem;
  margin: 0 0 1.5rem;
}
.field { margin: 0 0 1rem; }
label {
  display: block;
  font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
  font-size: .95rem;
  font-weight: 600;
  margin-bottom: .3rem;
}
input {
  display: block;
  width: 100%;
  max-width: 100%;
  min-height: 2.75rem;
  font: inherit;
  font-family: ui-monospace, "SF Mono", Menlo, Consolas, monospace;
  padding: .5rem .65rem;
  border: 1px solid var(--edge);
  border-radius: 3px;
  background: #ffffff;
  color: var(--ink);
}
button {
  font: inherit;
  font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
  font-weight: 600;
  min-height: 2.75rem;
  padding: .55rem 1.1rem;
  border: 1px solid transparent;
  border-radius: 3px;
  cursor: pointer;
}
.secondary { background: var(--surface); color: var(--ink); border-color: var(--edge); }
.actions { display: flex; flex-wrap: wrap; gap: .5rem; }
.status {
  margin: 0 0 1.5rem;
  min-height: 2.75rem;
  padding: .6rem .85rem;
  font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
  background: var(--surface);
  border: 1px solid var(--rule);
  border-left: 4px solid var(--edge);
  border-radius: 3px;
}
.status:empty { background: transparent; border-color: transparent; }
.status[data-kind="error"] { border-left-color: var(--bad); color: var(--bad); }
.status[data-kind="ok"] { border-left-color: var(--good); }
.scope { color: var(--muted); font-size: .95rem; margin: 1rem 0 .5rem; }
table { width: 100%; border-collapse: collapse; font-variant-numeric: tabular-nums; }
th, td { text-align: left; padding: .5rem .25rem; border-bottom: 1px solid var(--rule); vertical-align: top; }
thead th {
  font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
  font-size: .85rem;
  text-transform: uppercase;
  letter-spacing: .06em;
  color: var(--muted);
  border-bottom: 1px solid var(--ink);
}
tbody th { font-family: ui-monospace, "SF Mono", Menlo, Consolas, monospace; font-weight: normal; }
.num { text-align: right; }
.empty { color: var(--muted); font-style: italic; margin: .5rem 0 0; }
.filter { margin-bottom: .25rem; }
@media (min-width: 40rem) {
  main { padding-left: 1.5rem; padding-right: 1.5rem; }
  section { padding: 1.5rem; }
}
</style>
<link rel="stylesheet" href="./theme.css">
</head>
<body>
<main>
  <header>
    <h1>Stock tally</h1>
    <p class="lede">Record stock adjustments and review the running totals.</p>
  </header>

  <div id="status" class="status" role="status" aria-live="polite" aria-atomic="true" aria-label="Status"></div>

  <section aria-labelledby="record-heading">
    <h2 id="record-heading">Record an adjustment</h2>
    <form id="adjust-form" novalidate>
      <div class="field">
        <label for="code">Stock code</label>
        <input id="code" name="code" type="text" autocomplete="off" autocapitalize="characters" spellcheck="false">
      </div>
      <div class="field">
        <label for="adjustment">Adjustment</label>
        <input id="adjustment" name="adjustment" type="text" autocomplete="off" spellcheck="false">
      </div>
      <div class="field">
        <label for="adjustment-id">Adjustment ID</label>
        <input id="adjustment-id" name="adjustment-id" type="text" autocomplete="off" spellcheck="false">
      </div>
      <div class="actions">
        <button type="submit" data-primary-action>Record adjustment</button>
      </div>
    </form>
  </section>

  <section aria-labelledby="totals-heading">
    <h2 id="totals-heading">Stock totals</h2>
    <form id="filter-form" class="filter" role="search" novalidate>
      <div class="field">
        <label for="filter-code">Filter stock code</label>
        <input id="filter-code" name="filter-code" type="text" autocomplete="off" autocapitalize="characters" spellcheck="false">
      </div>
      <div class="actions">
        <button type="submit" class="secondary">Apply filter</button>
        <button type="button" id="show-all" class="secondary">Show all</button>
      </div>
    </form>
    <p id="totals-scope" class="scope">Showing all stock.</p>
    <table id="totals-table" aria-labelledby="totals-heading">
      <thead><tr><th scope="col">Stock code</th><th scope="col" class="num">Total</th></tr></thead>
      <tbody id="totals-body"></tbody>
    </table>
    <p id="totals-empty" class="empty" hidden>Loading totals&hellip;</p>
  </section>
</main>
<script>
(function () {
  'use strict';
  var statusEl = document.getElementById('status');
  var adjustForm = document.getElementById('adjust-form');
  var codeInput = document.getElementById('code');
  var adjInput = document.getElementById('adjustment');
  var idInput = document.getElementById('adjustment-id');
  var filterForm = document.getElementById('filter-form');
  var filterInput = document.getElementById('filter-code');
  var showAllButton = document.getElementById('show-all');
  var table = document.getElementById('totals-table');
  var tbody = document.getElementById('totals-body');
  var emptyEl = document.getElementById('totals-empty');
  var scopeEl = document.getElementById('totals-scope');
  var appliedFilter = null;
  var readSeq = 0;

  function setStatus(message, kind) {
    statusEl.textContent = message;
    if (kind) { statusEl.setAttribute('data-kind', kind); } else { statusEl.removeAttribute('data-kind'); }
  }

  function validPairs(data) {
    if (!Array.isArray(data)) { return false; }
    return data.every(function (p) {
      return Array.isArray(p) && p.length === 2 && typeof p[0] === 'string' && typeof p[1] === 'number';
    });
  }

  function render(pairs, filter) {
    var rows = pairs.map(function (pair) {
      var tr = document.createElement('tr');
      var th = document.createElement('th');
      th.scope = 'row';
      th.textContent = pair[0];
      var td = document.createElement('td');
      td.className = 'num';
      td.textContent = String(pair[1]);
      tr.appendChild(th);
      tr.appendChild(td);
      return tr;
    });
    tbody.replaceChildren.apply(tbody, rows);
    if (filter === null) {
      scopeEl.textContent = 'Showing all stock.';
    } else {
      scopeEl.textContent = 'Filtered to stock code ' + filter.toUpperCase() + '.';
    }
    if (pairs.length === 0) {
      table.hidden = true;
      emptyEl.hidden = false;
      emptyEl.textContent = filter === null
        ? 'No stock recorded yet.'
        : 'No matching stock for ' + filter.toUpperCase() + '.';
    } else {
      table.hidden = false;
      emptyEl.hidden = true;
    }
  }

  async function loadTotals(filter) {
    var seq = ++readSeq;
    var url = filter === null ? '/totals' : '/totals?code=' + encodeURIComponent(filter);
    var response;
    try {
      response = await fetch(url, { cache: 'no-store', headers: { 'Accept': 'application/json' } });
    } catch (e) {
      return { ok: false, reason: 'network' };
    }
    if (response.status === 400) { return { ok: false, reason: 'invalid' }; }
    if (!response.ok) { return { ok: false, reason: 'http' }; }
    var data;
    try { data = await response.json(); } catch (e) { return { ok: false, reason: 'http' }; }
    if (!validPairs(data)) { return { ok: false, reason: 'http' }; }
    if (seq !== readSeq) { return { ok: true, stale: true, count: data.length }; }
    render(data, filter);
    return { ok: true, stale: false, count: data.length };
  }

  adjustForm.addEventListener('submit', async function (event) {
    event.preventDefault();
    var code = codeInput.value;
    var adjustment = adjInput.value;
    var id = idInput.value;
    var headers = { 'Content-Type': 'application/json' };
    if (id !== '') {
      if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) {
        setStatus('Rejected: the Adjustment ID must be 1 to 64 letters, digits, hyphens or underscores. Nothing was recorded.', 'error');
        return;
      }
      headers['Idempotency-Key'] = id;
    }
    var response;
    try {
      response = await fetch('/adjustments', {
        method: 'POST',
        headers: headers,
        body: JSON.stringify([code, adjustment])
      });
    } catch (e) {
      setStatus('Could not reach the service. Totals show the last successful read.', 'error');
      return;
    }
    if (response.status === 204) {
      var result = await loadTotals(appliedFilter);
      if (result.ok) {
        setStatus('Recorded ' + adjustment + ' for ' + code.toUpperCase() + '.', 'ok');
      } else {
        setStatus('Recorded, but the totals could not be refreshed.', 'error');
      }
    } else if (response.status === 409) {
      setStatus('Conflict: Adjustment ID ' + id + ' was already used for a different adjustment. Nothing was changed.', 'error');
    } else if (response.status === 400) {
      setStatus('Rejected: use a stock code of 1 to 8 letters, digits or hyphens and a whole-number adjustment from -999 to 999. Nothing was recorded.', 'error');
    } else {
      setStatus('The service reported an error (status ' + response.status + '). Totals show the last successful read.', 'error');
    }
  });

  filterForm.addEventListener('submit', async function (event) {
    event.preventDefault();
    var value = filterInput.value;
    var result = await loadTotals(value);
    if (result.ok) {
      if (result.stale) { return; }
      appliedFilter = value;
      if (result.count === 0) {
        setStatus('No matching stock for ' + value.toUpperCase() + '.', 'ok');
      } else {
        setStatus('Showing stock code ' + value.toUpperCase() + '.', 'ok');
      }
    } else if (result.reason === 'invalid') {
      setStatus('Invalid stock code: use 1 to 8 letters, digits or hyphens, starting with a letter or digit. Totals are unchanged.', 'error');
    } else {
      setStatus('Could not load totals. Totals show the last successful read.', 'error');
    }
  });

  showAllButton.addEventListener('click', async function () {
    filterInput.value = '';
    appliedFilter = null;
    var result = await loadTotals(null);
    if (result.ok) {
      if (!result.stale) { setStatus('Showing all stock.', 'ok'); }
    } else {
      setStatus('Could not load totals. Totals show the last successful read.', 'error');
    }
  });

  loadTotals(null).then(function (result) {
    if (!result.ok) {
      setStatus('Could not load totals.', 'error');
    }
  });
}());
</script>
</body>
</html>
"""
PAGE_BYTES = PAGE_HTML.encode("utf-8")


# ----------------------------------------------------------------------- HTTP

class Server(ThreadingHTTPServer):
    daemon_threads = True
    request_queue_size = 128

    def server_bind(self):
        socketserver.TCPServer.server_bind(self)
        host, port = self.server_address[:2]
        self.server_name = host
        self.server_port = port

    def handle_error(self, request, client_address):
        pass


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    server_version = "StockTally/4"
    sys_version = ""
    timeout = 120

    def log_message(self, format, *args):
        pass

    def __getattr__(self, name):
        if name.startswith("do_"):
            return self._dispatch
        raise AttributeError(name)

    # -- response helpers
    def _send(self, status, body=b"", content_type=None):
        self.send_response(status)
        if content_type:
            self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        if self.close_connection:
            self.send_header("Connection", "close")
        self.end_headers()
        if body and self.command != "HEAD":
            self.wfile.write(body)

    def _error(self, status, message):
        body = json.dumps({"error": message}, separators=(",", ":")).encode("ascii")
        self._send(status, body, "application/json")

    # -- body framing
    def _discard(self, remaining):
        while remaining > 0:
            chunk = self.rfile.read(min(remaining, 65536))
            if not chunk:
                self.close_connection = True
                return
            remaining -= len(chunk)

    def _read_chunked(self, limit):
        buf = bytearray()
        total = 0
        too_big = False
        while True:
            line = self.rfile.readline(1024)
            if not line.endswith(b"\n"):
                self.close_connection = True
                return b"", "bad"
            size_text = line.split(b";", 1)[0].strip()
            if HEX_RE.fullmatch(size_text) is None:
                self.close_connection = True
                return b"", "bad"
            size = int(size_text, 16)
            if size == 0:
                break
            total += size
            if total > DRAIN_LIMIT:
                self.close_connection = True
                return b"", "big"
            chunk = self.rfile.read(size)
            if len(chunk) < size:
                self.close_connection = True
                return b"", "bad"
            if not too_big:
                if len(buf) + size > limit:
                    too_big = True
                    buf.clear()
                else:
                    buf += chunk
            if self.rfile.readline(4) not in (b"\r\n", b"\n"):
                self.close_connection = True
                return b"", "bad"
        while True:
            trailer = self.rfile.readline(8192)
            if not trailer:
                self.close_connection = True
                return b"", "bad"
            if trailer in (b"\r\n", b"\n"):
                break
        return (b"", "big") if too_big else (bytes(buf), None)

    def _read_body(self, limit):
        encodings = self.headers.get_all("Transfer-Encoding") or []
        lengths = self.headers.get_all("Content-Length") or []
        if encodings:
            if lengths or ",".join(encodings).strip().lower() != "chunked":
                self.close_connection = True
                return b"", "bad"
            return self._read_chunked(limit)
        if not lengths:
            return b"", None
        values = {value.strip() for value in lengths}
        if len(values) != 1:
            self.close_connection = True
            return b"", "bad"
        value = values.pop()
        if DIGITS_RE.fullmatch(value) is None:
            self.close_connection = True
            return b"", "bad"
        length = int(value)
        if length > limit:
            if length <= DRAIN_LIMIT:
                self._discard(length)
            else:
                self.close_connection = True
            return b"", "big"
        data = self.rfile.read(length)
        if len(data) < length:
            self.close_connection = True
            return b"", "bad"
        return data, None

    # -- routing
    def _dispatch(self):
        target = self.path
        path, _, query = target.partition("?")
        path = path.partition("#")[0]
        query = query.partition("#")[0]
        body, body_error = self._read_body(MAX_BODY)
        method = self.command

        if path == "/adjustments" and method == "POST":
            self._post_adjustment(body, body_error)
        elif method == "GET" and path == "/":
            self._send(200, PAGE_BYTES, "text/html; charset=utf-8")
        elif method == "GET" and path == "/theme.css":
            try:
                with open(THEME_PATH, "rb") as handle:
                    css = handle.read()
            except OSError:
                self._error(404, "not found")
                return
            self._send(200, css, "text/css")
        elif method == "GET" and path == "/totals":
            self._get_totals(query)
        else:
            self._error(404, "not found")

    def _get_totals(self, query):
        params = parse_qsl(query, keep_blank_values=True)
        codes = [value for name, value in params if name == "code"]
        if not codes:
            self._send(200, self.server.store.read(), "application/json")
            return
        if len(codes) != 1 or CODE_RE.fullmatch(codes[0]) is None:
            self._error(400, "invalid stock code filter")
            return
        self._send(200, self.server.store.read(codes[0].upper()), "application/json")

    def _post_adjustment(self, body, body_error):
        if body_error is not None:
            self._error(400, "invalid or oversized request body")
            return
        try:
            text = body.decode("utf-8")
            value = strict_json(text)
        except (UnicodeDecodeError, ValueError, RecursionError):
            self._error(400, "request body must be one JSON stock record")
            return
        record = stock_record(value)
        if record is None:
            self._error(400, "invalid stock record")
            return
        key = None
        key_headers = self.headers.get_all("Idempotency-Key")
        if key_headers is not None:
            if len(key_headers) != 1:
                self._error(400, "invalid Idempotency-Key")
                return
            key = key_headers[0].strip(" \t")
            if KEY_RE.fullmatch(key) is None:
                self._error(400, "invalid Idempotency-Key")
                return
        code, adjustment = record
        try:
            outcome = self.server.store.apply(code, adjustment, key)
        except OSError:
            self._error(500, "could not persist adjustment")
            return
        if outcome in ("applied", "replay"):
            self._send(204)
        elif outcome == "conflict":
            self._error(409, "Idempotency-Key already used for a different adjustment")
        else:
            self._error(400, "total would leave the safe integer range")


# ----------------------------------------------------------------------- main

def fail(message, code=1):
    sys.stderr.write(f"stock-tally: {message}\n")
    sys.stderr.flush()
    return code


def run_export(path):
    try:
        totals, keys, _ = load_state(path)
    except StateError as exc:
        return fail(f"export failed: {exc}")
    sys.stdout.buffer.write(snapshot_bytes(totals, keys))
    sys.stdout.buffer.flush()
    return 0


def run_service(path):
    try:
        totals, keys, kind = load_state(path)
    except StateError as exc:
        return fail(f"refusing to start: {exc}")
    if kind in ("v1", "v2"):
        try:
            write_atomic(path, snapshot_bytes(totals, keys))
        except OSError as exc:
            return fail(f"refusing to start: cannot adopt {kind} state: {exc.strerror or exc}")
    try:
        port = int(os.environ.get("PORT", "0"))
    except ValueError:
        return fail("PORT must be an integer", 2)
    try:
        server = Server(("127.0.0.1", port), Handler)
    except OSError as exc:
        return fail(f"cannot listen on 127.0.0.1:{port}: {exc.strerror or exc}")
    server.store = Store(path, totals, keys)
    sys.stdout.write(f"LISTENING {server.server_address[1]}\n")
    sys.stdout.flush()
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
    return 0


def main(argv):
    path = os.environ.get("STOCK_FILE")
    if not path:
        return fail("STOCK_FILE must be set to an absolute path", 2)
    if len(argv) == 2 and argv[1] == "export":
        return run_export(path)
    if len(argv) != 1:
        return fail("usage: python3 service.py [export]", 2)
    return run_service(path)


if __name__ == "__main__":
    sys.exit(main(sys.argv))
```

I haven't run this against the evaluator or real v1/v2/v4 data. Some cases the contracts don't settle, and I chose the strict reading for each:

- **Snapshots:** extra top-level or `state` fields are refused.
- **v2 logs:**
  - Lowercase codes are refused.
  - A duplicate ID is refused, because a valid v2 file holds each key exactly once.
  - A header without its trailing LF is refused.
- **Blank lines:** whitespace-only lines are skipped in both v1 and v2 logs.