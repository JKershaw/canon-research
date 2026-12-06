'use strict';
// lab.cjs: Canon core engine (pin / audit / why / where)
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

let acorn;
try { acorn = require(path.join(__dirname, 'vendor', 'acorn.cjs')); }
catch (_) { acorn = require('acorn'); }

// Expose the public API before any CLI execution, so evidence that imports
// the running engine sees a complete export object.
module.exports = { audit, pin };

const JS_EXT = /\.(?:js|cjs|mjs)$/i;
const ACORN_OPTS = { ecmaVersion: 'latest', sourceType: 'script' };

function isPlainObject(v) { return v !== null && typeof v === 'object' && !Array.isArray(v); }
function normRule(r) { return r.trim().replace(/\s+/g, ' ').toLowerCase(); }
function sha256(text) { return crypto.createHash('sha256').update(text, 'utf8').digest('hex'); }
function splitLines(src) { return src.split('\n'); }
function validRange(lines, count) {
  return Array.isArray(lines) && lines.length === 2 &&
    Number.isInteger(lines[0]) && Number.isInteger(lines[1]) &&
    lines[0] >= 1 && lines[0] <= lines[1] && lines[1] <= count;
}
function fingerprint(srcLines, range) {
  return sha256(srcLines.slice(range[0] - 1, range[1]).join('\n'));
}
function errText(e) {
  if (e instanceof Error) return e.message || String(e);
  try { return String(e); } catch (_) { return 'unknown error'; }
}

// Normalise a scope-relative path; returns null if invalid or escaping dir.
function normRel(p) {
  if (typeof p !== 'string' || p.trim() === '') return null;
  const s = p.replace(/\\/g, '/');
  if (s.startsWith('/') || /^[a-zA-Z]:/.test(s)) return null;
  const n = path.posix.normalize(s);
  if (n === '.' || n === '..' || n.startsWith('../')) return null;
  return n.replace(/^\.\//, '');
}

function readJson(dir, name, errors) {
  const file = path.join(dir, name);
  let text;
  try { text = fs.readFileSync(file, 'utf8'); }
  catch (e) { errors.push(`${name}: cannot read (${errText(e)})`); return null; }
  try { return JSON.parse(text); }
  catch (e) { errors.push(`${name}: invalid JSON (${errText(e)})`); return null; }
}

function tokenize(src) {
  acorn.parse(src, ACORN_OPTS); // validates script syntax; throws on error
  const out = [];
  const tz = acorn.tokenizer(src, Object.assign({ locations: true }, ACORN_OPTS));
  for (;;) {
    const t = tz.getToken();
    if (t.type === acorn.tokTypes.eof) break;
    out.push({ start: t.loc.start.line, end: t.loc.end.line });
  }
  return out;
}

function discoverJs(dir) {
  const found = [];
  const walk = (abs, rel) => {
    let ents;
    try { ents = fs.readdirSync(abs, { withFileTypes: true }); } catch (_) { return; }
    for (const d of ents) {
      const r = rel ? rel + '/' + d.name : d.name;
      if (d.isDirectory()) walk(path.join(abs, d.name), r);
      else if (d.isFile() && JS_EXT.test(d.name)) found.push(r);
    }
  };
  walk(dir, '');
  return found.sort();
}

function audit(dir, { runTests = true } = {}) {
  dir = path.resolve(dir || process.cwd());
  const errors = [];
  const warnings = [];
  const spec = readJson(dir, 'spec.json', errors) || {};
  const map = readJson(dir, 'map.json', errors) || {};
  if (!isPlainObject(spec)) errors.push('spec.json: must be an object');
  if (!isPlainObject(map)) errors.push('map.json: must be an object');
  const title = spec.title;
  const root = spec.root;
  if (typeof title !== 'string') errors.push('spec: title must be a string');
  if (typeof root !== 'string') errors.push('spec: root must be a string');

  // ---- definitions
  const rawNodes = Array.isArray(spec.nodes) ? spec.nodes : [];
  if (!Array.isArray(spec.nodes)) errors.push('spec: nodes must be an array');
  const byId = new Map();
  const order = [];
  const rules = new Map();
  rawNodes.forEach((n, i) => {
    if (!isPlainObject(n)) { errors.push(`definitions: node ${i} is not an object`); return; }
    if (typeof n.id !== 'string' || n.id === '') { errors.push(`definitions: node ${i} has no valid id`); return; }
    if (byId.has(n.id)) { errors.push(`definitions: duplicate id '${n.id}'`); return; }
    let requires = [];
    if (n.requires === undefined) requires = [];
    else if (!Array.isArray(n.requires)) errors.push(`definitions: '${n.id}' requires must be an array`);
    else requires = n.requires;
    requires = requires.filter((r) => {
      if (typeof r === 'string') return true;
      errors.push(`definitions: '${n.id}' has a non-string requirement`); return false;
    });
    if (typeof n.rule !== 'string' || normRule(n.rule) === '') {
      errors.push(`definitions: '${n.id}' has an empty rule`);
    } else {
      const k = normRule(n.rule);
      if (rules.has(k)) errors.push(`definitions: '${n.id}' duplicates the rule of '${rules.get(k)}'`);
      else rules.set(k, n.id);
    }
    byId.set(n.id, { node: n, requires: [...new Set(requires)], anchors: [] });
    order.push(n.id);
  });
  const declIndex = new Map(order.map((id, i) => [id, i]));
  const byDecl = (a, b) => declIndex.get(a) - declIndex.get(b);

  // ---- closure
  for (const id of order) {
    for (const r of byId.get(id).requires) {
      if (!byId.has(r)) errors.push(`closure: '${id}' requires unknown id '${r}'`);
    }
  }
  const deps = (id) => byId.get(id).requires.filter((r) => byId.has(r));
  const closures = new Map();
  for (const id of order) {
    const seen = new Set([id]);
    const stack = [id];
    while (stack.length) {
      const c = stack.pop();
      for (const d of deps(c)) if (!seen.has(d)) { seen.add(d); stack.push(d); }
    }
    closures.set(id, [...seen].sort(byDecl));
  }
  // cycles via Tarjan SCC
  {
    let idx = 0; const index = new Map(); const low = new Map(); const on = new Set(); const st = [];
    const strong = (v) => {
      index.set(v, idx); low.set(v, idx); idx++; st.push(v); on.add(v);
      for (const w of deps(v)) {
        if (!index.has(w)) { strong(w); low.set(v, Math.min(low.get(v), low.get(w))); }
        else if (on.has(w)) low.set(v, Math.min(low.get(v), index.get(w)));
      }
      if (low.get(v) === index.get(v)) {
        const comp = [];
        let w;
        do { w = st.pop(); on.delete(w); comp.push(w); } while (w !== v);
        if (comp.length > 1 || deps(v).includes(v)) {
          errors.push(`closure: cycle among ${comp.sort(byDecl).join(', ')}`);
        }
      }
    };
    for (const id of order) if (!index.has(id)) strong(id);
  }
  if (typeof root === 'string') {
    if (!byId.has(root)) errors.push(`closure: unknown root '${root}'`);
    else {
      const reach = new Set(closures.get(root));
      for (const id of order) if (!reach.has(id)) errors.push(`closure: '${id}' is unreachable from root '${root}'`);
    }
  }

  // ---- scope
  const scope = [];
  const scopeSet = new Set();
  const fileData = new Map();
  if (!Array.isArray(map.scope)) errors.push('scope: map scope must be an array');
  for (const s of Array.isArray(map.scope) ? map.scope : []) {
    const n = normRel(s);
    if (n === null) { errors.push(`scope: invalid file name ${JSON.stringify(s)}`); continue; }
    if (scopeSet.has(n)) { warnings.push(`scope: duplicate file '${n}'`); continue; }
    scopeSet.add(n); scope.push(n);
    let source;
    try { source = fs.readFileSync(path.join(dir, n), 'utf8'); }
    catch (e) { errors.push(`scope: cannot read '${n}' (${errText(e)})`); continue; }
    let tokens = [];
    try { tokens = tokenize(source); }
    catch (e) { errors.push(`scope: '${n}' is not valid script syntax (${errText(e)})`); tokens = []; }
    fileData.set(n, { name: n, source, lines: splitLines(source), tokens, owners: tokens.map(() => new Set()) });
  }
  for (const rel of discoverJs(dir)) {
    if (rel === 'cases.cjs') continue;
    if (!scopeSet.has(rel)) errors.push(`scope: undeclared JavaScript file '${rel}'`);
  }

  // ---- anchors
  let links = map.links;
  if (links === undefined) links = {};
  if (!isPlainObject(links)) { errors.push('anchors: map links must be an object'); links = {}; }
  let accepted = 0;
  for (const [id, arr] of Object.entries(links)) {
    if (!byId.has(id)) { errors.push(`anchors: links reference unknown id '${id}'`); continue; }
    if (!Array.isArray(arr)) { errors.push(`anchors: links for '${id}' must be an array`); continue; }
    arr.forEach((a, j) => {
      const where = `anchors: '${id}' anchor ${j}`;
      if (!isPlainObject(a)) { errors.push(`${where} is not an object`); return; }
      const f = normRel(a.file);
      if (f === null || !scopeSet.has(f)) { errors.push(`${where} file ${JSON.stringify(a.file)} is not in scope`); return; }
      const fd = fileData.get(f);
      if (!fd) { errors.push(`${where} file '${f}' could not be loaded`); return; }
      if (!validRange(a.lines, fd.lines.length)) { errors.push(`${where} has an invalid line range`); return; }
      if (typeof a.sha256 !== 'string' || a.sha256 !== fingerprint(fd.lines, a.lines)) {
        errors.push(`${where} fingerprint mismatch in '${f}' lines ${a.lines[0]}-${a.lines[1]}`); return;
      }
      const [s, e] = a.lines;
      const inside = [];
      let partial = false;
      fd.tokens.forEach((t, k) => {
        const overlap = t.start <= e && t.end >= s;
        const contained = t.start >= s && t.end <= e;
        if (contained) inside.push(k); else if (overlap) partial = true;
      });
      if (partial) { errors.push(`${where} partially contains a token in '${f}' lines ${s}-${e}`); return; }
      for (const k of inside) fd.owners[k].add(id);
      byId.get(id).anchors.push({ file: f, lines: [s, e], sha256: a.sha256 });
      accepted++;
    });
  }
  for (const id of order) {
    if (!closures.get(id).some((c) => byId.get(c).anchors.length > 0)) {
      errors.push(`anchors: '${id}' has no anchor in its dependency closure`);
    }
  }

  // ---- coverage
  const files = [];
  let tTok = 0, tCov = 0, tShared = 0;
  for (const n of scope) {
    const fd = fileData.get(n);
    if (!fd) continue;
    let cov = 0, shared = 0;
    const missing = new Set();
    fd.tokens.forEach((t, k) => {
      const c = fd.owners[k].size;
      if (c >= 1) cov++; else missing.add(t.start);
      if (c >= 2) shared++;
    });
    const miss = [...missing].sort((a, b) => a - b);
    if (miss.length) errors.push(`coverage: '${n}' has ${fd.tokens.length - cov} uncovered tokens`);
    tTok += fd.tokens.length; tCov += cov; tShared += shared;
    files.push({ name: n, source: fd.source, tokens: fd.tokens.length, covered: cov, shared, missing: miss });
  }

  // ---- evidence
  const evidence = [];
  if (runTests) {
    const casesPath = path.join(dir, 'cases.cjs');
    let cases = null;
    if (!fs.existsSync(casesPath)) errors.push('evidence: cases.cjs not found');
    else {
      try {
        delete require.cache[require.resolve(casesPath)];
        cases = require(casesPath);
      } catch (e) { errors.push(`evidence: cannot load cases.cjs (${errText(e)})`); }
      if (cases !== null && !Array.isArray(cases)) { errors.push('evidence: cases.cjs must export an array'); cases = null; }
    }
    (cases || []).forEach((c, i) => {
      if (!Array.isArray(c) || c.length < 3 || !Array.isArray(c[0]) || typeof c[1] !== 'string' || typeof c[2] !== 'function') {
        errors.push(`evidence: case ${i} is not a valid [ids,name,fn] tuple`); return;
      }
      const ids = c[0].slice();
      const name = c[1];
      for (const id of ids) if (!byId.has(id)) errors.push(`evidence: test '${name}' references unknown id ${JSON.stringify(id)}`);
      const rec = { ids, name, pass: true };
      try {
        const r = c[2]();
        if (r && typeof r.then === 'function') throw new Error('test returned a promise; tests must be synchronous');
      } catch (e) { rec.pass = false; rec.error = errText(e); }
      if (!rec.pass) errors.push(`evidence: test '${name}' failed: ${rec.error}`);
      evidence.push(rec);
    });
    for (const id of order) {
      if (byId.get(id).requires.length) continue;
      if (!evidence.some((ev) => ev.pass && ev.ids.includes(id))) {
        warnings.push(`evidence: leaf '${id}' has no passing directly linked evidence`);
      }
    }
  }

  // ---- report
  const nodes = rawNodes.filter(isPlainObject).map((n) => {
    const d = typeof n.id === 'string' ? byId.get(n.id) : undefined;
    return Object.assign({}, n, {
      anchors: d ? d.anchors.map((a) => ({ file: a.file, lines: a.lines.slice(), sha256: a.sha256 })) : [],
      closure: d ? closures.get(n.id).slice() : [],
    });
  });
  return {
    title, root, nodes, scope,
    stats: {
      nodes: order.length, anchors: accepted, tokens: tTok, covered: tCov, shared: tShared,
      tests: evidence.length, passed: evidence.filter((e) => e.pass).length,
    },
    files, evidence, errors, warnings,
  };
}

function pin(dir) {
  dir = path.resolve(dir || process.cwd());
  const mapPath = path.join(dir, 'map.json');
  const map = JSON.parse(fs.readFileSync(mapPath, 'utf8'));
  const cache = new Map();
  const linesOf = (f) => {
    if (!cache.has(f)) {
      let v = null;
      try { v = splitLines(fs.readFileSync(path.join(dir, f), 'utf8')); } catch (_) { v = null; }
      cache.set(f, v);
    }
    return cache.get(f);
  };
  let updated = 0;
  if (isPlainObject(map) && isPlainObject(map.links)) {
    for (const arr of Object.values(map.links)) {
      if (!Array.isArray(arr)) continue;
      for (const a of arr) {
        if (!isPlainObject(a)) continue;
        const f = normRel(a.file);
        if (f === null) continue;
        const lines = linesOf(f);
        if (!lines || !validRange(a.lines, lines.length)) continue;
        a.sha256 = fingerprint(lines, a.lines);
        updated++;
      }
    }
  }
  fs.writeFileSync(mapPath, JSON.stringify(map, null, 2) + '\n');
  return map;
}

function why(dir, file, line) {
  dir = path.resolve(dir || process.cwd());
  const ln = Number(line);
  if (!Number.isInteger(ln) || ln < 1) throw new Error(`why: invalid line ${JSON.stringify(line)}`);
  let rel = path.isAbsolute(file) ? path.relative(dir, file) : file;
  rel = normRel(rel);
  if (rel === null) throw new Error(`why: invalid file ${JSON.stringify(file)}`);
  const r = audit(dir, { runTests: false });
  const direct = r.nodes.filter((n) => n.anchors.some((a) => a.file === rel && a.lines[0] <= ln && ln <= a.lines[1]));
  const ids = new Set(direct.map((n) => n.id));
  const dependent = r.nodes.filter((n) => n.closure.some((c) => ids.has(c)));
  return {
    direct: direct.map((n) => [n.id, n.rule]),
    dependent: dependent.map((n) => [n.id, n.rule]),
    errors: r.errors,
  };
}

function where(dir, id) {
  dir = path.resolve(dir || process.cwd());
  const r = audit(dir, { runTests: false });
  const target = r.nodes.find((n) => n.id === id);
  if (!target) throw new Error(`where: unknown id ${JSON.stringify(id)}`);
  const set = new Set(target.closure);
  return r.nodes.filter((n) => set.has(n.id)).map((n) => ({ id: n.id, rule: n.rule, anchors: n.anchors }));
}

function main(argv) {
  const [cmd, ...args] = argv;
  const out = (v) => process.stdout.write(JSON.stringify(v, null, 2) + '\n');
  switch (cmd) {
    case 'audit': {
      const r = audit(path.resolve(args[0] || process.cwd()), { runTests: true });
      r.files = r.files.map(({ source, ...rest }) => rest);
      out(r);
      if (r.errors.length) process.exitCode = 1;
      return;
    }
    case 'pin': {
      const dir = path.resolve(args[0] || process.cwd());
      pin(dir);
      out({ pinned: path.join(dir, 'map.json') });
      return;
    }
    case 'why': {
      let dir, file, line;
      if (args.length >= 3) [dir, file, line] = args;
      else if (args.length === 2) { dir = process.cwd(); [file, line] = args; }
      else throw new Error('usage: why [DIR] FILE LINE');
      out(why(path.resolve(dir), file, line));
      return;
    }
    case 'where': {
      let dir, id;
      if (args.length >= 2) [dir, id] = args;
      else if (args.length === 1) { dir = process.cwd(); [id] = args; }
      else throw new Error('usage: where [DIR] SPEC');
      out(where(path.resolve(dir), id));
      return;
    }
    default:
      throw new Error('usage: node lab.cjs audit|pin [DIR] | why [DIR] FILE LINE | where [DIR] SPEC');
  }
}

if (require.main === module) {
  try { main(process.argv.slice(2)); }
  catch (e) { process.stderr.write(errText(e) + '\n'); process.exitCode = 1; }
}
