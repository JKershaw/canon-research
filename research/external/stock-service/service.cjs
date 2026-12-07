'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const STOCK_FILE = process.env.STOCK_FILE;
const PORT = Number(process.env.PORT || 0);
const BODY_LIMIT = 1024;

const CODE_RE = /^[A-Za-z0-9][A-Za-z0-9-]{0,7}$/;
const ADJ_RE = /^(?:0|-?[1-9][0-9]{0,2})$/;

// Committed totals: uppercase code -> integer
const totals = new Map();

function validateRecord(value) {
  if (!Array.isArray(value) || value.length !== 2) return null;
  const [code, adj] = value;
  if (typeof code !== 'string' || typeof adj !== 'string') return null;
  if (!CODE_RE.test(code) || !ADJ_RE.test(adj)) return null;
  return [code, adj];
}

function applyRecord(rec) {
  const key = rec[0].toUpperCase(); // codes are ASCII-only, so this is ASCII uppercase
  totals.set(key, (totals.get(key) || 0) + Number(rec[1]));
}

function totalsJson() {
  const keys = Array.from(totals.keys()).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  return JSON.stringify(keys.map((k) => [k, totals.get(k)]));
}

// ---- Storage ----

let fd = null;
let fileSize = 0;

function loadState() {
  let buf;
  try {
    buf = fs.readFileSync(STOCK_FILE);
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
    buf = null;
  }

  if (buf === null) {
    fd = fs.openSync(STOCK_FILE, 'a');
    fs.fsyncSync(fd);
    try {
      const dfd = fs.openSync(path.dirname(STOCK_FILE), 'r');
      try { fs.fsyncSync(dfd); } finally { fs.closeSync(dfd); }
    } catch (_) { /* directory fsync not supported everywhere */ }
    fileSize = 0;
    return;
  }

  // Discard an incomplete trailing line (an unacknowledged, interrupted write).
  const lastLf = buf.lastIndexOf(0x0a);
  const completeLen = lastLf + 1;
  const complete = buf.subarray(0, completeLen).toString('utf8');

  for (const line of complete.split('\n')) {
    if (line.trim() === '') continue;
    let parsed;
    try { parsed = JSON.parse(line); } catch (_) { continue; }
    const rec = validateRecord(parsed);
    if (rec) applyRecord(rec);
  }

  if (completeLen !== buf.length) {
    fs.truncateSync(STOCK_FILE, completeLen);
  }

  fd = fs.openSync(STOCK_FILE, 'a');
  if (completeLen !== buf.length) fs.fsyncSync(fd);
  fileSize = completeLen;
}

// Serialize all writes so concurrent requests never interleave or overwrite.
let queue = Promise.resolve();

function writeAll(data) {
  return new Promise((resolve, reject) => {
    let offset = 0;
    const step = () => {
      fs.write(fd, data, offset, data.length - offset, null, (err, n) => {
        if (err) return reject(err);
        offset += n;
        if (offset < data.length) step();
        else resolve();
      });
    };
    step();
  });
}

function fsyncAsync() {
  return new Promise((resolve, reject) => {
    fs.fsync(fd, (err) => (err ? reject(err) : resolve()));
  });
}

function persist(rec) {
  const job = queue.then(async () => {
    const data = Buffer.from(JSON.stringify(rec) + '\n', 'utf8');
    const before = fileSize;
    try {
      await writeAll(data);
      await fsyncAsync();
    } catch (err) {
      // Roll back any partial write so stored state stays unchanged.
      try { fs.ftruncateSync(fd, before); fs.fsyncSync(fd); } catch (_) {}
      throw err;
    }
    fileSize = before + data.length;
    applyRecord(rec); // committed: visible to reads only after durable
  });
  queue = job.catch(() => {});
  return job;
}

// ---- HTTP ----

const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

function send(res, status, body, type) {
  const headers = {};
  if (body !== undefined) {
    const b = Buffer.from(body, 'utf8');
    headers['Content-Type'] = type;
    headers['Content-Length'] = b.length;
    res.writeHead(status, headers);
    res.end(b);
  } else {
    res.writeHead(status);
    res.end();
  }
}

function handleAdjust(req, res) {
  const chunks = [];
  let size = 0;
  let oversize = false;

  const declared = req.headers['content-length'];
  if (declared !== undefined && Number(declared) > BODY_LIMIT) oversize = true;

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
    if (!res.headersSent) { try { send(res, 400); } catch (_) {} }
  });

  req.on('end', () => {
    if (oversize) return send(res, 400);
    const buf = Buffer.concat(chunks);
    let text;
    try { text = decoder.decode(buf); } catch (_) { return send(res, 400); }
    let parsed;
    try { parsed = JSON.parse(text); } catch (_) { return send(res, 400); }
    const rec = validateRecord(parsed);
    if (!rec) return send(res, 400);

    persist(rec).then(
      () => send(res, 204),
      () => send(res, 500, 'storage error\n', 'text/plain; charset=utf-8')
    );
  });
}

function handler(req, res) {
  const url = req.url || '';
  const q = url.indexOf('?');
  const pathname = q === -1 ? url : url.slice(0, q);

  if (pathname === '/adjustments' && req.method === 'POST') {
    return handleAdjust(req, res);
  }
  if (pathname === '/totals' && req.method === 'GET') {
    req.resume();
    return send(res, 200, totalsJson(), 'application/json');
  }
  req.resume();
  send(res, 404);
}

function main() {
  loadState();
  const server = http.createServer(handler);
  server.listen(PORT, '127.0.0.1', () => {
    process.stdout.write(`LISTENING ${server.address().port}\n`);
  });

  const shutdown = () => {
    server.close();
    queue.finally(() => {
      try { fs.closeSync(fd); } catch (_) {}
      process.exit(0);
    });
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

main();
