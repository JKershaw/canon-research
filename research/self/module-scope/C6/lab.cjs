'use strict';
// lab.cjs: Canon core engine (audit, pin, why, where)
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

// The public API is exported before any CLI execution. Evidence that requires
// this file while the CLI is running gets the same, already populated module.
module.exports = { audit, pin };

let acornLib = null;
function getAcorn() {
  if (!acornLib) {
    try { acornLib = require(path.join(__dirname, 'vendor', 'acorn.cjs')); }
    catch (e) { acornLib = require('acorn'); }
  }
  return acornLib;
}

const JS_EXT = /\.(js|mjs|cjs)$/;

function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function splitLines(source) { return source.split('\n'); }

function sha256(text) {
  return crypto.createHash('sha256').update(Buffer.from(text, 'utf8')).digest('hex');
}

// Returns the hex fingerprint, or null if the range is invalid.
function fingerprint(source, lines) {
  if (!Array.isArray(lines) || lines.length !== 2) return null;
  const [s, e] = lines;
  const all = splitLines(source);
  if (!Number.isInteger(s) || !Number.isInteger(e) || s < 1 || e < s || e > all.length) return null;
  return sha256(all.slice(s - 1, e).join('\n'));
}

function isNormalizedRel(p) {
  if (typeof p !== 'string' || p.length === 0) return false;
  if (p.includes('\\') || p.includes('\0')) return false;
  if (path.posix.isAbsolute(p) || /^[A-Za-z]:/.test(p)) return false;
  if (p.endsWith('/')) return false;
  if (path.posix.normalize(p) !== p) return false;
  if (p === '.' || p === '..' || p.startsWith('../')) return false;
  return true;
}

function normRule(r) {
  return typeof r === 'string' ? r.trim().replace(/\s+/g, ' ').toLowerCase() : '';
}

function lineStartsOf(source) {
  const starts = [0];
  for (let i = 0; i < source.length; i++) if (source.charCodeAt(i) === 10) starts.push(i + 1);
  return starts;
}

function lineOf(starts, offset) {
  let lo = 0, hi = starts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (starts[mid] <= offset) lo = mid; else hi = mid - 1;
  }
  return lo + 1;
}

function tokenize(source, sourceType) {
  const acorn = getAcorn();
  const starts = lineStartsOf(source);
  const out = [];
  const tk = acorn.tokenizer(source, {
    ecmaVersion: 'latest', sourceType, allowHashBang: true,
    allowReturnOutsideFunction: sourceType === 'script',
    allowAwaitOutsideFunction: true,
  });
  for (;;) {
    const t = tk.getToken();
    if (t.type === acorn.tokTypes.eof) break;
    const endOff = t.end > t.start ? t.end - 1 : t.start;
    out.push({
      start: t.start, end: t.end,
      startLine: lineOf(starts, t.start), endLine: lineOf(starts, endOff),
      owners: new Set(),
    });
  }
  return out;
}

function walk(root, rel, acc) {
  let entries;
  try { entries = fs.readdirSync(path.join(root, rel), { withFileTypes: true }); }
  catch (e) { return; }
  for (const ent of entries) {
    const r = rel ? rel + '/' + ent.name : ent.name;
    const abs = path.join(root, r);
    if (ent.isDirectory()) { walk(root, r, acc); continue; }
    if (ent.isSymbolicLink()) {
      let st; try { st = fs.statSync(abs); } catch (e) { continue; }
      if (!st.isFile()) continue; // do not follow directory links
    } else if (!ent.isFile()) continue;
    if (JS_EXT.test(ent.name)) acc.push(r);
  }
}

function readJson(dir, name, errors) {
  const p = path.join(dir, name);
  let text;
  try { text = fs.readFileSync(p, 'utf8'); }
  catch (e) { errors.push(`${name}: cannot read (${e.code || e.message})`); return null; }
  try { return JSON.parse(text); }
  catch (e) { errors.push(`${name}: invalid JSON (${e.message})`); return null; }
}

function errText(e) {
  if (e instanceof Error) return e.message;
  try { return String(e); } catch (x) { return 'unknown error'; }
}

function analyze(dirArg, { runTests = true } = {}) {
  const dir = path.resolve(dirArg || process.cwd());
  const errors = [];
  const warnings = [];

  let spec = readJson(dir, 'spec.json', errors);
  let map = readJson(dir, 'map.json', errors);
  if (spec !== null && !isPlainObject(spec)) { errors.push('spec.json: must be an object'); spec = null; }
  if (map !== null && !isPlainObject(map)) { errors.push('map.json: must be an object'); map = null; }
  spec = spec || {};
  map = map || {};

  // ---- definitions ----
  let rawNodes = spec.nodes;
  if (!Array.isArray(rawNodes)) {
    if (spec.nodes !== undefined || Object.keys(spec).length) errors.push('spec.json: nodes must be an array');
    rawNodes = [];
  }
  const nodes = [];
  const index = new Map();
  const order = [];
  const reqs = new Map();
  const seenRules = new Map();
  rawNodes.forEach((n, i) => {
    if (!isPlainObject(n)) { errors.push(`definition at index ${i}: must be an object`); return; }
    if (typeof n.id !== 'string' || n.id.trim() === '') {
      errors.push(`definition at index ${i}: missing or empty id`); return;
    }
    nodes.push(n);
    if (index.has(n.id)) { errors.push(`definition ${n.id}: duplicate id`); return; }
    index.set(n.id, n);
    order.push(n.id);
    const nr = normRule(n.rule);
    if (typeof n.rule !== 'string' || nr === '') errors.push(`definition ${n.id}: empty rule`);
    else if (seenRules.has(nr)) errors.push(`definition ${n.id}: duplicate rule of ${seenRules.get(nr)}`);
    else seenRules.set(nr, n.id);
    let r = [];
    if (n.requires === undefined) r = [];
    else if (!Array.isArray(n.requires)) errors.push(`definition ${n.id}: requires must be an array`);
    else {
      for (const x of n.requires) {
        if (typeof x !== 'string') errors.push(`definition ${n.id}: requires contains a non-string entry`);
        else r.push(x);
      }
    }
    reqs.set(n.id, r);
  });
  const declIndex = new Map(order.map((id, i) => [id, i]));

  // ---- closure ----
  for (const id of order) {
    for (const r of reqs.get(id)) {
      if (!index.has(r)) errors.push(`definition ${id}: requires unknown definition ${r}`);
    }
  }
  const closures = new Map();
  for (const id of order) {
    const seen = new Set([id]);
    const stack = [id];
    while (stack.length) {
      const cur = stack.pop();
      for (const r of reqs.get(cur)) {
        if (index.has(r) && !seen.has(r)) { seen.add(r); stack.push(r); }
      }
    }
    closures.set(id, [...seen].sort((a, b) => declIndex.get(a) - declIndex.get(b)));
  }
  // cycle detection
  {
    const color = new Map();
    const pathStack = [];
    const reported = new Set();
    const visit = (id) => {
      color.set(id, 1); pathStack.push(id);
      for (const r of reqs.get(id)) {
        if (!index.has(r)) continue;
        const c = color.get(r) || 0;
        if (c === 1) {
          const cyc = pathStack.slice(pathStack.indexOf(r)).concat(r);
          const key = [...new Set(cyc)].sort().join('\u0000');
          if (!reported.has(key)) { reported.add(key); errors.push(`cycle: ${cyc.join(' -> ')}`); }
        } else if (c === 0) visit(r);
      }
      pathStack.pop(); color.set(id, 2);
    };
    for (const id of order) if (!color.get(id)) visit(id);
  }
  const root = spec.root;
  if (typeof root !== 'string' || !index.has(root)) {
    errors.push(`root ${typeof root === 'string' ? root : JSON.stringify(root === undefined ? null : root)}: unknown definition`);
  } else {
    const reach = new Set(closures.get(root));
    for (const id of order) if (!reach.has(id)) errors.push(`definition ${id}: unreachable from root ${root}`);
  }

  // ---- scope ----
  let rawScope = map.scope;
  if (!Array.isArray(rawScope)) { errors.push('map.json: scope must be an array'); rawScope = []; }
  const scopeNames = new Set(); // normalized entries, readable or not
  const files = [];
  const fileMap = new Map();
  let realDir;
  try { realDir = fs.realpathSync(dir); } catch (e) { realDir = dir; }
  rawScope.forEach((entry, i) => {
    if (!isNormalizedRel(entry)) {
      errors.push(`scope entry ${JSON.stringify(entry)}: not a normalized relative path`); return;
    }
    if (scopeNames.has(entry)) { warnings.push(`scope entry ${entry}: duplicate`); return; }
    scopeNames.add(entry);
    const abs = path.join(dir, entry);
    let real, source;
    try {
      real = fs.realpathSync(abs);
      const relReal = path.relative(realDir, real);
      if (relReal.startsWith('..') || path.isAbsolute(relReal)) {
        errors.push(`scope entry ${entry}: resolves outside the audited directory`); return;
      }
      if (!fs.statSync(real).isFile()) { errors.push(`scope entry ${entry}: not a file`); return; }
      source = fs.readFileSync(real, 'utf8');
    } catch (e) {
      errors.push(`scope entry ${entry}: cannot read (${e.code || e.message})`); return;
    }
    const rec = { name: entry, source, real, lineCount: splitLines(source).length, tokens: [], sourceType: 'script' };
    files.push(rec);
    fileMap.set(entry, rec);
  });

  // sourceTypes
  if (map.sourceTypes !== undefined) {
    if (!isPlainObject(map.sourceTypes)) {
      errors.push('map.json: sourceTypes must be an object');
    } else {
      for (const [k, v] of Object.entries(map.sourceTypes)) {
        let ok = true;
        if (!isNormalizedRel(k) || !scopeNames.has(k)) {
          errors.push(`sourceTypes key ${JSON.stringify(k)}: not an exact normalized scoped path`); ok = false;
        }
        if (v !== 'script' && v !== 'module') {
          errors.push(`sourceTypes ${JSON.stringify(k)}: value must be "script" or "module"`); ok = false;
        }
        if (ok && fileMap.has(k)) fileMap.get(k).sourceType = v;
      }
    }
  }

  for (const f of files) {
    try { f.tokens = tokenize(f.source, f.sourceType); }
    catch (e) { errors.push(`scope file ${f.name}: tokenize failed (${e.message})`); f.tokens = []; }
  }

  // undeclared JavaScript files
  {
    const found = [];
    walk(dir, '', found);
    found.sort();
    for (const r of found) {
      if (r === 'cases.cjs') continue;
      if (!scopeNames.has(r)) errors.push(`undeclared JavaScript file: ${r}`);
    }
  }

  // ---- anchors ----
  const nodeAnchors = new Map(order.map((id) => [id, []]));
  const acceptedAnchors = []; // {id, file, lines}
  let links = map.links;
  if (!isPlainObject(links)) { errors.push('map.json: links must be an object'); links = {}; }
  for (const [id, list] of Object.entries(links)) {
    if (!index.has(id)) { errors.push(`links ${id}: unknown definition`); continue; }
    if (!Array.isArray(list)) { errors.push(`links ${id}: must be an array`); continue; }
    list.forEach((a, i) => {
      const where = `anchor ${id}[${i}]`;
      if (!isPlainObject(a)) { errors.push(`${where}: must be an object`); return; }
      if (typeof a.file !== 'string' || !fileMap.has(a.file)) {
        errors.push(`${where}: file ${JSON.stringify(a.file)} is not a readable scoped file`); return;
      }
      const f = fileMap.get(a.file);
      const fp = fingerprint(f.source, a.lines);
      if (fp === null) { errors.push(`${where}: invalid line range ${JSON.stringify(a.lines)}`); return; }
      if (a.sha256 !== fp) { errors.push(`${where}: fingerprint mismatch`); return; }
      const [s, e] = a.lines;
      const inside = [];
      let partial = false;
      for (const t of f.tokens) {
        if (t.startLine >= s && t.endLine <= e) inside.push(t);
        else if (t.startLine <= e && t.endLine >= s) partial = true;
      }
      if (partial) { errors.push(`${where}: range splits a syntax token`); return; }
      if (inside.length === 0) { errors.push(`${where}: contains no complete syntax token`); return; }
      for (const t of inside) t.owners.add(id);
      nodeAnchors.get(id).push({ file: a.file, lines: [s, e], sha256: a.sha256 });
      acceptedAnchors.push({ id, file: a.file, lines: [s, e] });
    });
  }
  for (const id of order) {
    if (!closures.get(id).some((c) => nodeAnchors.get(c).length > 0)) {
      errors.push(`definition ${id}: no anchor in dependency closure`);
    }
  }

  // ---- coverage ----
  const fileReports = [];
  let totTokens = 0, totCovered = 0, totShared = 0;
  for (const f of files) {
    let covered = 0, shared = 0;
    const missing = new Set();
    for (const t of f.tokens) {
      if (t.owners.size >= 1) covered++; else missing.add(t.startLine);
      if (t.owners.size >= 2) shared++;
    }
    totTokens += f.tokens.length; totCovered += covered; totShared += shared;
    const miss = [...missing].sort((a, b) => a - b);
    if (miss.length) errors.push(`coverage ${f.name}: ${f.tokens.length - covered} uncovered syntax token(s)`);
    fileReports.push({ name: f.name, source: f.source, tokens: f.tokens.length, covered, shared, missing: miss });
  }

  // ---- evidence ----
  const evidence = [];
  if (runTests) {
    const casesPath = path.join(dir, 'cases.cjs');
    let cases = null;
    try {
      const resolved = require.resolve(casesPath);
      delete require.cache[resolved];
      cases = require(resolved);
    } catch (e) {
      errors.push(`cases.cjs: cannot load (${errText(e)})`);
    }
    if (cases !== null && !Array.isArray(cases)) { errors.push('cases.cjs: must export an array'); cases = null; }
    if (cases) {
      cases.forEach((tc, i) => {
        if (!Array.isArray(tc) || !Array.isArray(tc[0]) || !tc[0].every((x) => typeof x === 'string') ||
            typeof tc[1] !== 'string' || typeof tc[2] !== 'function') {
          errors.push(`test at index ${i}: must be [ids, name, fn]`); return;
        }
        const [ids, name, fn] = tc;
        for (const x of ids) if (!index.has(x)) errors.push(`test ${name}: unknown definition ${x}`);
        const rec = { ids: ids.slice(), name, pass: true };
        try {
          const r = fn();
          if (r && typeof r.then === 'function') {
            if (typeof r.catch === 'function') r.catch(() => {});
            throw new Error('test returned a promise; tests must be synchronous');
          }
        } catch (e) {
          rec.pass = false; rec.error = errText(e);
          errors.push(`test ${name}: failed (${rec.error})`);
        }
        evidence.push(rec);
      });
    }
    for (const id of order) {
      if (reqs.get(id).length !== 0) continue;
      if (!evidence.some((ev) => ev.pass && ev.ids.includes(id))) {
        warnings.push(`definition ${id}: leaf without passing direct evidence`);
      }
    }
  }

  const report = {
    title: spec.title,
    root: spec.root,
    nodes: nodes.map((n) => ({
      ...n,
      anchors: (nodeAnchors.get(n.id) || []).map((a) => ({ file: a.file, lines: a.lines.slice(), sha256: a.sha256 })),
      closure: (closures.get(n.id) || []).slice(),
    })),
    scope: files.map((f) => f.name),
    stats: {
      nodes: nodes.length,
      anchors: acceptedAnchors.length,
      tokens: totTokens,
      covered: totCovered,
      shared: totShared,
      tests: evidence.length,
      passed: evidence.filter((e) => e.pass).length,
    },
    files: fileReports,
    evidence,
    errors,
    warnings,
  };
  return { report, dir, index, order, closures, nodeAnchors, acceptedAnchors, files, fileMap };
}

function audit(dir, { runTests = true } = {}) {
  return analyze(dir, { runTests }).report;
}

function pin(dirArg) {
  const dir = path.resolve(dirArg || process.cwd());
  const mapPath = path.join(dir, 'map.json');
  const map = JSON.parse(fs.readFileSync(mapPath, 'utf8'));
  let pinned = 0, changed = 0;
  if (isPlainObject(map) && isPlainObject(map.links)) {
    const cache = new Map();
    for (const list of Object.values(map.links)) {
      if (!Array.isArray(list)) continue;
      for (const a of list) {
        if (!isPlainObject(a) || typeof a.file !== 'string') continue;
        let source = cache.get(a.file);
        if (source === undefined) {
          try { source = fs.readFileSync(path.resolve(dir, a.file), 'utf8'); } catch (e) { source = null; }
          cache.set(a.file, source);
        }
        if (source === null) continue;
        const fp = fingerprint(source, a.lines);
        if (fp === null) continue;
        if (a.sha256 !== fp) changed++;
        a.sha256 = fp;
        pinned++;
      }
    }
  }
  fs.writeFileSync(mapPath, JSON.stringify(map, null, 2) + '\n');
  return { pinned, changed };
}

function why(dirArg, file, line) {
  const a = analyze(dirArg, { runTests: false });
  const errors = a.report.errors.slice();
  const empty = (msg) => { errors.push(msg); return { direct: [], dependent: [], errors }; };
  let rec = null;
  if (typeof file === 'string' && file.length) {
    for (const base of [a.dir, process.cwd()]) {
      let real;
      try { real = fs.realpathSync(path.resolve(base, file)); } catch (e) { continue; }
      rec = a.files.find((f) => f.real === real) || null;
      if (rec) break;
    }
  }
  if (!rec) return empty(`query: ${JSON.stringify(file)} is not a readable scoped file`);
  const n = typeof line === 'number' ? line : (/^\s*\d+\s*$/.test(String(line)) ? Number(line) : NaN);
  if (!Number.isInteger(n) || n < 1) return empty(`query: invalid line ${JSON.stringify(line)}`);
  if (n > rec.lineCount) return empty(`query: line ${n} exceeds ${rec.name} line count ${rec.lineCount}`);
  const directSet = new Set();
  for (const an of a.acceptedAnchors) {
    if (an.file === rec.name && an.lines[0] <= n && n <= an.lines[1]) directSet.add(an.id);
  }
  const pair = (id) => [id, a.index.get(id).rule];
  const direct = a.order.filter((id) => directSet.has(id)).map(pair);
  const dependent = a.order.filter((id) => a.closures.get(id).some((c) => directSet.has(c))).map(pair);
  return { direct, dependent, errors };
}

function where(dirArg, id) {
  const a = analyze(dirArg, { runTests: false });
  if (typeof id !== 'string' || !a.index.has(id)) throw new Error(`unknown definition: ${id}`);
  const inClosure = new Set(a.closures.get(id));
  return a.order.filter((x) => inClosure.has(x)).map((x) => ({
    id: x,
    rule: a.index.get(x).rule,
    anchors: a.nodeAnchors.get(x).map((an) => ({ file: an.file, lines: an.lines.slice(), sha256: an.sha256 })),
  }));
}

function main(argv) {
  const out = (v) => process.stdout.write(JSON.stringify(v, null, 2) + '\n');
  const [cmd, ...rest] = argv;
  try {
    switch (cmd) {
      case 'audit': {
        const rep = audit(path.resolve(rest[0] || process.cwd()));
        rep.files = rep.files.map(({ source, ...f }) => f);
        out(rep);
        if (rep.errors.length) process.exitCode = 1;
        break;
      }
      case 'pin': {
        out(pin(path.resolve(rest[0] || process.cwd())));
        break;
      }
      case 'why': {
        let dir, file, line;
        if (rest.length >= 3) [dir, file, line] = rest;
        else if (rest.length === 2) { dir = process.cwd(); [file, line] = rest; }
        else throw new Error('usage: why DIR FILE LINE');
        const r = why(path.resolve(dir), file, line);
        out(r);
        if (r.errors.length) process.exitCode = 1;
        break;
      }
      case 'where': {
        let dir, id;
        if (rest.length >= 2) [dir, id] = rest;
        else if (rest.length === 1) { dir = process.cwd(); [id] = rest; }
        else throw new Error('usage: where DIR SPEC');
        out(where(path.resolve(dir), id));
        break;
      }
      default:
        throw new Error('usage: node lab.cjs audit|pin [DIR] | why [DIR] FILE LINE | where [DIR] SPEC');
    }
  } catch (e) {
    process.stderr.write(`error: ${errText(e)}\n`);
    process.exitCode = 1;
  }
}

if (require.main === module) main(process.argv.slice(2));
