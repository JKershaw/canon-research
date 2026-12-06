'use strict';

const LIMIT = 65536;

let finished = false;

function fail(message) {
  if (finished) return;
  finished = true;
  process.exitCode = 2;
  try {
    process.stdin.removeAllListeners('data');
    process.stdin.removeAllListeners('end');
    process.stdin.pause();
  } catch (_) {
    // ignore
  }
  process.stderr.write(message + '\n', () => {
    process.exit(2);
  });
}

function succeed(output) {
  if (finished) return;
  finished = true;
  process.exitCode = 0;
  process.stdout.write(output, () => {
    process.exit(0);
  });
}

const args = process.argv.slice(2);
let format;
if (args.length === 0) {
  format = 'json';
} else if (args.length === 1 && args[0] === '--format=json') {
  format = 'json';
} else if (args.length === 1 && args[0] === '--format=csv') {
  format = 'csv';
} else {
  format = null;
}

const CODE_RE = /^[A-Za-z0-9][A-Za-z0-9-]{0,7}$/;
const ADJ_RE = /^(?:0|-?[1-9][0-9]{0,2})$/;
const BLANK_RE = /^[ \t]*$/;

function processInput(buf) {
  // Encoding check
  if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) {
    fail('input:encoding');
    return;
  }
  let text;
  try {
    text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(buf);
  } catch (_) {
    fail('input:encoding');
    return;
  }

  const parts = text.split('\n');
  const totals = new Map();

  for (let i = 0; i < parts.length; i++) {
    const isLast = i === parts.length - 1;
    let line = parts[i];
    if (isLast && line === '') break; // trailing LF or empty input
    const lineNo = i + 1;
    if (!isLast && line.endsWith('\r')) {
      line = line.slice(0, -1);
    }
    if (line.includes('\r')) {
      fail('input:' + lineNo);
      return;
    }
    if (BLANK_RE.test(line)) continue;

    let value;
    try {
      value = JSON.parse(line);
    } catch (_) {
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
  const pairs = codes.map((c) => [c, totals.get(c) + 0]);

  let output;
  if (format === 'csv') {
    output = 'code,total\n';
    for (const [c, t] of pairs) {
      output += c + ',' + String(t) + '\n';
    }
  } else {
    output = JSON.stringify(pairs) + '\n';
  }
  succeed(output);
}

if (format === null) {
  fail('usage');
} else {
  const chunks = [];
  let total = 0;
  process.stdin.on('data', (chunk) => {
    if (finished) return;
    total += chunk.length;
    if (total > LIMIT) {
      fail('input:size');
      return;
    }
    chunks.push(chunk);
  });
  process.stdin.on('end', () => {
    if (finished) return;
    processInput(Buffer.concat(chunks, total));
  });
  process.stdin.on('error', () => {
    // ignore stream errors; end handling covers normal termination
  });
}
