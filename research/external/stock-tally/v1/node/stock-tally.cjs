'use strict';

const MAX_BYTES = 65536;

function fail(msg) {
  process.stderr.write(msg + '\n');
  process.exitCode = 2;
}

function main() {
  const args = process.argv.slice(2);
  if (!(args.length === 0 || (args.length === 1 && args[0] === '--format=json'))) {
    fail('usage');
    return;
  }

  const chunks = [];
  let total = 0;
  let oversize = false;
  let done = false;

  const finish = () => {
    if (done) return;
    done = true;
    if (oversize) {
      fail('input:size');
      return;
    }
    process_(Buffer.concat(chunks, total));
  };

  process.stdin.on('data', (chunk) => {
    if (oversize) return;
    total += chunk.length;
    if (total > MAX_BYTES) {
      oversize = true;
      chunks.length = 0;
      return;
    }
    chunks.push(chunk);
  });
  process.stdin.on('end', finish);
  process.stdin.on('error', () => {
    if (done) return;
    done = true;
    fail('input:encoding');
  });
}

const CODE_RE = /^[A-Za-z0-9][A-Za-z0-9-]{0,7}$/;
const ADJ_RE = /^(?:0|-?[1-9][0-9]{0,2})$/;

function process_(buf) {
  if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) {
    fail('input:encoding');
    return;
  }
  let text;
  try {
    text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(buf);
  } catch (e) {
    fail('input:encoding');
    return;
  }
  if (text.length > 0 && text.charCodeAt(0) === 0xfeff) {
    fail('input:encoding');
    return;
  }

  const parts = text.split('\n');
  if (parts.length > 0 && parts[parts.length - 1] === '') parts.pop();

  const totals = new Map();
  for (let i = 0; i < parts.length; i++) {
    const lineNo = i + 1;
    let line = parts[i];
    if (line.endsWith('\r') && i < parts.length - 1) {
      line = line.slice(0, -1);
    } else if (line.endsWith('\r') && text.endsWith('\n')) {
      // last physical line terminated by CRLF
      line = line.slice(0, -1);
    }
    if (line.indexOf('\r') !== -1) {
      fail('input:' + lineNo);
      return;
    }
    if (/^[ \t]*$/.test(line)) continue;

    let value;
    try {
      value = JSON.parse(line);
    } catch (e) {
      fail('input:' + lineNo);
      return;
    }
    if (
      !Array.isArray(value) ||
      value.length !== 2 ||
      typeof value[0] !== 'string' ||
      typeof value[1] !== 'string' ||
      !CODE_RE.test(value[0]) ||
      !ADJ_RE.test(value[1])
    ) {
      fail('input:' + lineNo);
      return;
    }
    const code = value[0].toUpperCase();
    const adj = parseInt(value[1], 10);
    totals.set(code, (totals.get(code) || 0) + adj);
  }

  const codes = Array.from(totals.keys()).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const out = codes.map((c) => {
    const t = totals.get(c);
    return [c, t === 0 ? 0 : t];
  });
  process.stdout.write(JSON.stringify(out) + '\n');
  process.exitCode = 0;
}

main();
