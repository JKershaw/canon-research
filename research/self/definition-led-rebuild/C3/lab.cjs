'use strict';
// lab.cjs: Canon engine for auditing, pinning and querying scoped spec/code mappings.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

let acorn;
try { acorn = require(path.join(__dirname, 'vendor', 'acorn.cjs')); }
catch (e) { acorn = require('acorn'); }

const JS_EXT = /\.(?:js|cjs|mjs)$/i;

// ---------- helpers ----------
function normRel(p) {
  if (typeof p !== 'string' || p === '') return null;
  const s = p.replace(/\\/g, '/');
  if (s.startsWith('/') || /^[A-Za-z]:\//.test(s)) return null;
  const n = path.posix.normalize(s);
  if (n === '..' || n.startsWith('../') || n === '.') return null;
  return n;
}

function normRule(r) {
  return String(r).trim().replace(/\s+/g, ' ').toLowerCase();
}

function sha256(text) {
  return crypto.createHash('sha256').update(Buffer.from(text, 'utf8')).digest('hex');
}

function splitLines(src) { return src.split('\n'); }

function validRange(lines, nLines) {
  return Array.isArray(lines) && lines.length === 2 &&
    Number.isInteger(lines[0]) && Number.isInteger(lines[1]) &&
    lines[0] >= 1 && lines[0] <= lines[1] && lines[1] <= nLines;
}

function fingerprint(srcLines, start, end) {
  return sha256(srcLines.slice(start - 1, end).join('\n'));
}

function readJson(file, errors) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (e) {
    errors.push(`cannot load ${path.basename(file)}: ${e.message}`);
    return null;
  }
}

function walk(dir, rel, out) {
  let ents;
  try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { return; }
  for (const ent of ents) {
    const r = rel ? rel + '/' + ent.name : ent.name;
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) walk(full, r, out);
    else if (ent.isFile() && JS_EXT.test(ent.name)) out.push(r);
  }
}

function errMsg(e) {
  if (e instanceof Error) return e.message;
  try { return String(e); } catch (_) { return 'unknown error'; }
}

// ---------- audit ----------
function audit(dir, { runTests = true } = {}) {
  dir = path.resolve(dir || process.cwd());
  const errors = [];
  const warnings = [];

  let spec = readJson(path.join(dir, 'spec.json'), errors);
  let map = readJson(path.join(dir, 'map.json'), errors);
  if (!spec || typeof spec !== 'object' || Array.isArray(spec)) {
    if (spec) errors.push('spec.json must be an object');
    spec = {};
  }
  if (!map || typeof map !== 'object' || Array.isArray(map)) {
    if (map) errors.push('map.json must be an object');
    map = {};
  }
  if (typeof spec.title !== 'string') errors.push('spec title must be a string');
  if (typeof spec.root !== 'string') errors.push('spec root must be a string');
  const rawNodes = Array.isArray(spec.nodes) ? spec.nodes : [];
  if (!Array.isArray(spec.nodes)) errors.push('spec nodes must be an array');

  // ---- definitions ----
  const index = new Map(); // id -> node
  const order = [];        // declaration order of indexed ids
  const reqs = new Map();  // id -> requires array (strings)
  const ruleSeen = new Map();
  rawNodes.forEach((n, i) => {
    if (!n || typeof n !== 'object' || Array.isArray(n)) {
      errors.push(`node at index ${i} is not an object`); return;
    }
    if (typeof n.id !== 'string' || n.id === '') {
      errors.push(`node at index ${i} has no valid id`); return;
    }
    if (index.has(n.id)) { errors.push(`duplicate node id: ${n.id}`); return; }
    index.set(n.id, n);
    order.push(n.id);
    const nr = typeof n.rule === 'string' ? normRule(n.rule) : '';
    if (nr === '') errors.push(`empty rule: ${n.id}`);
    else if (ruleSeen.has(nr)) errors.push(`duplicate rule: ${n.id} duplicates ${ruleSeen.get(nr)}`);
    else ruleSeen.set(nr, n.id);
    let r = n.requires;
    if (r === undefined) r = [];
    if (!Array.isArray(r)) { errors.push(`requires of ${n.id} must be an array`); r = []; }
    reqs.set(n.id, r.filter(x => typeof x === 'string'));
    if (r.some(x => typeof x !== 'string')) errors.push(`requires of ${n.id} contains a non-string`);
  });
  const pos = new Map(order.map((id, i) => [id, i]));

  // ---- closure ----
  for (const id of order) {
    for (const r of reqs.get(id)) {
      if (!index.has(r)) errors.push(`unknown required id: ${id} requires ${r}`);
    }
  }
  const edges = id => reqs.get(id).filter(r => index.has(r));
  // cycles
  const color = new Map();
  const stack = [];
  const cycleKeys = new Set();
  function dfs(id) {
    color.set(id, 1); stack.push(id);
    for (const r of edges(id)) {
      const c = color.get(r) || 0;
      if (c === 1) {
        const cyc = stack.slice(stack.indexOf(r));
        const key = [...cyc].sort().join('\u0000');
        if (!cycleKeys.has(key)) {
          cycleKeys.add(key);
          errors.push(`cycle: ${cyc.concat(r).join(' -> ')}`);
        }
      } else if (c === 0) dfs(r);
    }
    stack.pop(); color.set(id, 2);
  }
  for (const id of order) if (!color.get(id)) dfs(id);

  const closures = new Map();
  for (const id of order) {
    const seen = new Set([id]);
    const q = [id];
    while (q.length) {
      const c = q.shift();
      for (const r of edges(c)) if (!seen.has(r)) { seen.add(r); q.push(r); }
    }
    closures.set(id, [...seen].sort((a, b) => pos.get(a) - pos.get(b)));
  }
  if (typeof spec.root === 'string') {
    if (!index.has(spec.root)) errors.push(`unknown root: ${spec.root}`);
    else {
      const reach = new Set(closures.get(spec.root));
      for (const id of order) if (!reach.has(id)) errors.push(`unreachable from root: ${id}`);
    }
  }

  // ---- scope ----
  const scopeList = [];
  if (!Array.isArray(map.scope)) errors.push('map scope must be an array');
  else {
    const seen = new Set();
    map.scope.forEach((s, i) => {
      const n = normRel(s);
      if (!n) { errors.push(`invalid scope entry at index ${i}: ${JSON.stringify(s)}`); return; }
      if (seen.has(n)) return;
      seen.add(n); scopeList.push(n);
    });
  }
  const files = [];
  const fileData = new Map(); // name -> {source, lines, tokens, owners}
  for (const name of scopeList) {
    let source;
    try { source = fs.readFileSync(path.join(dir, name), 'utf8'); }
    catch (e) { errors.push(`cannot read scoped file: ${name}`); continue; }
    let tokens = [];
    try {
      acorn.parse(source, { ecmaVersion: 'latest', sourceType: 'script', locations: true });
      for (const t of acorn.tokenizer(source, { ecmaVersion: 'latest', sourceType: 'script', locations: true })) {
        if (t.type === acorn.tokTypes.eof) break;
        tokens.push({ start: t.loc.start.line, end: t.loc.end.line });
      }
    } catch (e) {
      errors.push(`syntax error in ${name}: ${e.message}`);
      tokens = [];
    }
    fileData.set(name, { source, lines: splitLines(source), tokens, owners: tokens.map(() => new Set()) });
  }
  const discovered = [];
  walk(dir, '', discovered);
  const scopeSet = new Set(scopeList);
  for (const f of discovered.sort()) {
    if (f === 'cases.cjs') continue;
    if (!scopeSet.has(f)) errors.push(`undeclared JavaScript file: ${f}`);
  }

  // ---- anchors ----
  const anchorsOf = new Map(order.map(id => [id, []]));
  let anchorCount = 0;
  const links = map.links;
  if (!links || typeof links !== 'object' || Array.isArray(links)) {
    errors.push('map links must be an object');
  } else {
    for (const id of Object.keys(links)) {
      const list = links[id];
      if (!index.has(id)) { errors.push(`anchors for unknown node: ${id}`); continue; }
      if (!Array.isArray(list)) { errors.push(`links for ${id} must be an array`); continue; }
      list.forEach((a, i) => {
        const tag = `anchor ${id}[${i}]`;
        if (!a || typeof a !== 'object') { errors.push(`${tag}: not an object`); return; }
        const fname = normRel(a.file);
        if (!fname || !scopeSet.has(fname)) { errors.push(`${tag}: file not in scope: ${a.file}`); return; }
        const fd = fileData.get(fname);
        if (!fd) { errors.push(`${tag}: file not loaded: ${a.file}`); return; }
        if (!validRange(a.lines, fd.lines.length)) { errors.push(`${tag}: invalid line range`); return; }
        const [s, e] = a.lines;
        if (a.sha256 !== fingerprint(fd.lines, s, e)) { errors.push(`${tag}: fingerprint mismatch`); return; }
        const inside = [];
        let split = false;
        fd.tokens.forEach((t, k) => {
          if (t.start <= e && t.end >= s) {
            if (t.start >= s && t.end <= e) inside.push(k);
            else split = true;
          }
        });
        if (split) { errors.push(`${tag}: range splits a token`); return; }
        for (const k of inside) fd.owners[k].add(id);
        anchorsOf.get(id).push(a);
        anchorCount++;
      });
    }
  }
  for (const id of order) {
    if (closures.get(id).every(c => anchorsOf.get(c).length === 0)) {
      errors.push(`no anchor in closure: ${id}`);
    }
  }

  // ---- coverage ----
  let tTok = 0, tCov = 0, tShared = 0;
  for (const name of scopeList) {
    const fd = fileData.get(name);
    if (!fd) continue;
    let cov = 0, shared = 0;
    const missing = new Set();
    fd.tokens.forEach((t, k) => {
      const n = fd.owners[k].size;
      if (n >= 1) cov++; else missing.add(t.start);
      if (n >= 2) shared++;
    });
    const miss = [...missing].sort((a, b) => a - b);
    if (miss.length) errors.push(`uncovered tokens in ${name} at lines ${miss.join(', ')}`);
    tTok += fd.tokens.length; tCov += cov; tShared += shared;
    files.push({ name, source: fd.source, tokens: fd.tokens.length, covered: cov, shared, missing: miss });
  }

  // ---- evidence ----
  const evidence = [];
  if (runTests) {
    const casesPath = path.join(dir, 'cases.cjs');
    let cases = null;
    try {
      delete require.cache[require.resolve(casesPath)];
      cases = require(casesPath);
    } catch (e) {
      errors.push(`cannot load cases.cjs: ${errMsg(e)}`);
    }
    if (cases !== null && !Array.isArray(cases)) {
      errors.push('cases.cjs must export an array');
      cases = null;
    }
    const passedFor = new Set();
    if (cases) {
      cases.forEach((c, i) => {
        if (!Array.isArray(c) || !Array.isArray(c[0]) || !c[0].every(x => typeof x === 'string') ||
            typeof c[1] !== 'string' || typeof c[2] !== 'function') {
          errors.push(`invalid test tuple at index ${i}`); return;
        }
        const [ids, name, fn] = c;
        for (const id of ids) if (!index.has(id)) errors.push(`test "${name}" references unknown id: ${id}`);
        const rec = { ids: ids.slice(), name, pass: true };
        try {
          const r = fn();
          if (r && typeof r.then === 'function') throw new Error('test returned a promise; tests must be synchronous');
        } catch (e) {
          rec.pass = false;
          rec.error = errMsg(e);
        }
        evidence.push(rec);
        if (rec.pass) ids.forEach(id => passedFor.add(id));
        else errors.push(`test failed: ${name}: ${rec.error}`);
      });
    }
    for (const id of order) {
      if (reqs.get(id).length === 0 && !passedFor.has(id)) {
        warnings.push(`leaf without passing evidence: ${id}`);
      }
    }
  }

  // ---- report ----
  const nodes = rawNodes.map(n => {
    if (!n || typeof n !== 'object' || Array.isArray(n)) return n;
    const own = typeof n.id === 'string' && index.get(n.id) === n;
    return Object.assign({}, n, {
      anchors: own ? anchorsOf.get(n.id).slice() : [],
      closure: own ? closures.get(n.id).slice() : [],
    });
  });
  return {
    title: spec.title,
    root: spec.root,
    nodes,
    scope: scopeList,
    stats: {
      nodes: order.length,
      anchors: anchorCount,
      tokens: tTok,
      covered: tCov,
      shared: tShared,
      tests: evidence.length,
      passed: evidence.filter(e => e.pass).length,
    },
    files,
    evidence,
    errors,
    warnings,
  };
}

// ---------- pin ----------
function pin(dir) {
  dir = path.resolve(dir || process.cwd());
  const mapPath = path.join(dir, 'map.json');
  const map = JSON.parse(fs.readFileSync(mapPath, 'utf8'));
  const cache = new Map();
  let updated = 0, skipped = 0;
  const links = map && map.links && typeof map.links === 'object' ? map.links : {};
  for (const id of Object.keys(links)) {
    const list = links[id];
    if (!Array.isArray(list)) continue;
    for (const a of list) {
      if (!a || typeof a !== 'object') { skipped++; continue; }
      const f = normRel(a.file);
      if (!f) { skipped++; continue; }
      if (!cache.has(f)) {
        try { cache.set(f, splitLines(fs.readFileSync(path.join(dir, f), 'utf8'))); }
        catch (e) { cache.set(f, null); }
      }
      const lines = cache.get(f);
      if (!lines || !validRange(a.lines, lines.length)) { skipped++; continue; }
      a.sha256 = fingerprint(lines, a.lines[0], a.lines[1]);
      updated++;
    }
  }
  fs.writeFileSync(mapPath, JSON.stringify(map, null, 2) + '\n');
  return { updated, skipped };
}

// ---------- queries ----------
function why(dir, file, line) {
  dir = path.resolve(dir || process.cwd());
  const r = audit(dir, { runTests: false });
  let f = file;
  if (typeof f === 'string' && path.isAbsolute(f)) f = path.relative(dir, f);
  f = normRel(f);
  const ln = Number(line);
  const valid = r.nodes.filter(n => n && typeof n === 'object' && typeof n.id === 'string' && Array.isArray(n.closure) && n.closure.length);
  const directIds = new Set();
  for (const n of valid) {
    for (const a of n.anchors) {
      if (normRel(a.file) === f && ln >= a.lines[0] && ln <= a.lines[1]) { directIds.add(n.id); break; }
    }
  }
  const direct = valid.filter(n => directIds.has(n.id)).map(n => [n.id, n.rule]);
  const dependent = valid.filter(n => n.closure.some(c => directIds.has(c))).map(n => [n.id, n.rule]);
  return { direct, dependent, errors: r.errors };
}

function where(dir, id) {
  dir = path.resolve(dir || process.cwd());
  const r = audit(dir, { runTests: false });
  const valid = r.nodes.filter(n => n && typeof n === 'object' && typeof n.id === 'string' && Array.isArray(n.closure) && n.closure.length);
  const target = valid.find(n => n.id === id);
  if (!target) throw new Error(`unknown definition id: ${id}`);
  const set = new Set(target.closure);
  return valid.filter(n => set.has(n.id)).map(n => ({ id: n.id, rule: n.rule, anchors: n.anchors }));
}

module.exports = { audit, pin };

// ---------- CLI ----------
function main(argv) {
  const [cmd, ...args] = argv;
  const out = v => process.stdout.write(JSON.stringify(v, null, 2) + '\n');
  try {
    if (cmd === 'audit') {
      const r = audit(args[0] || process.cwd(), { runTests: true });
      r.files = r.files.map(({ source, ...rest }) => rest);
      out(r);
      return r.errors.length ? 1 : 0;
    }
    if (cmd === 'pin') {
      out(pin(args[0] || process.cwd()));
      return 0;
    }
    if (cmd === 'why') {
      let d, f, l;
      if (args.length >= 3) [d, f, l] = args;
      else if (args.length === 2) { d = process.cwd(); [f, l] = args; }
      else throw new Error('usage: why [DIR] FILE LINE');
      if (!/^\d+$/.test(String(l))) throw new Error(`invalid line: ${l}`);
      const r = why(d, f, Number(l));
      out(r);
      return r.errors.length ? 1 : 0;
    }
    if (cmd === 'where') {
      let d, s;
      if (args.length >= 2) [d, s] = args;
      else if (args.length === 1) { d = process.cwd(); [s] = args; }
      else throw new Error('usage: where [DIR] SPEC');
      out(where(d, s));
      return 0;
    }
    throw new Error(`unknown command: ${cmd === undefined ? '(none)' : cmd}; expected audit, pin, why or where`);
  } catch (e) {
    process.stderr.write(`error: ${errMsg(e)}\n`);
    return 1;
  }
}

if (require.main === module) {
  process.exitCode = main(process.argv.slice(2));
}
