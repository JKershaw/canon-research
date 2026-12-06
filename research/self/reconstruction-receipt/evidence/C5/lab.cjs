'use strict';
// lab.cjs - Canon core engine (audit, pin, why, where)
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

let acorn;
try { acorn = require(path.join(__dirname, 'vendor', 'acorn.cjs')); }
catch (e) { acorn = require('acorn'); }

// Expose the API before any CLI execution, so evidence can import the running engine.
module.exports = { audit, pin };

const JS_EXT = new Set(['.js', '.cjs', '.mjs']);

function splitLines(text) { return text.split('\n'); }

function sha256(text) {
  return crypto.createHash('sha256').update(Buffer.from(text, 'utf8')).digest('hex');
}

function validRange(lines, count) {
  return Array.isArray(lines) && lines.length === 2 &&
    Number.isInteger(lines[0]) && Number.isInteger(lines[1]) &&
    lines[0] >= 1 && lines[0] <= lines[1] && lines[1] <= count;
}

function fingerprint(text, start, end) {
  return sha256(splitLines(text).slice(start - 1, end).join('\n'));
}

function normRel(p) {
  if (typeof p !== 'string' || p === '') return null;
  const s = p.replace(/\\/g, '/');
  if (path.posix.isAbsolute(s) || /^[A-Za-z]:\//.test(s)) return null;
  const n = path.posix.normalize(s);
  if (n === '..' || n.startsWith('../') || n === '.') return null;
  return n;
}

function readJSON(file, errors, label) {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); }
  catch (e) { errors.push(`${label}: cannot read (${e.message})`); return undefined; }
  try { return JSON.parse(text); }
  catch (e) { errors.push(`${label}: invalid JSON (${e.message})`); return undefined; }
}

function tokenize(source) {
  const tokens = [];
  const opts = { ecmaVersion: 'latest', sourceType: 'script', locations: true, allowHashBang: true,
    onToken: (t) => { if (t.type !== acorn.tokTypes.eof) tokens.push(t); } };
  acorn.parse(source, opts);
  return tokens.map((t) => ({ start: t.loc.start.line, end: t.loc.end.line }));
}

function walk(root) {
  const out = [];
  const rec = (abs, rel) => {
    let ents;
    try { ents = fs.readdirSync(abs, { withFileTypes: true }); } catch (e) { return; }
    for (const d of ents) {
      const r = rel ? rel + '/' + d.name : d.name;
      const a = path.join(abs, d.name);
      if (d.isDirectory()) rec(a, r);
      else if (d.isFile() && JS_EXT.has(path.extname(d.name).toLowerCase())) out.push(r);
    }
  };
  rec(root, '');
  return out.sort();
}

function errMsg(e) {
  if (e instanceof Error) return e.message || String(e);
  try { return String(e); } catch (x) { return 'unknown error'; }
}

function audit(dir, { runTests = true } = {}) {
  dir = path.resolve(dir || process.cwd());
  const errors = [];
  const warnings = [];
  const spec = readJSON(path.join(dir, 'spec.json'), errors, 'spec.json');
  const map = readJSON(path.join(dir, 'map.json'), errors, 'map.json');
  const specObj = spec && typeof spec === 'object' && !Array.isArray(spec) ? spec : {};
  const mapObj = map && typeof map === 'object' && !Array.isArray(map) ? map : {};
  if (spec !== undefined && specObj !== spec) errors.push('spec.json: must be an object');
  if (map !== undefined && mapObj !== map) errors.push('map.json: must be an object');

  // ---- definitions
  const rawNodes = Array.isArray(specObj.nodes) ? specObj.nodes : [];
  if (spec !== undefined && !Array.isArray(specObj.nodes)) errors.push('spec.json: nodes must be an array');
  const nodes = [];
  const byId = new Map();
  const rules = new Map();
  rawNodes.forEach((n, i) => {
    if (!n || typeof n !== 'object' || Array.isArray(n)) { errors.push(`node ${i}: must be an object`); return; }
    if (typeof n.id !== 'string' || n.id === '') { errors.push(`node ${i}: invalid id`); return; }
    if (byId.has(n.id)) { errors.push(`node ${n.id}: duplicate id`); return; }
    const requires = Array.isArray(n.requires) ? n.requires : [];
    if (n.requires !== undefined && !Array.isArray(n.requires)) errors.push(`node ${n.id}: requires must be an array`);
    const norm = typeof n.rule === 'string' ? n.rule.trim().replace(/\s+/g, ' ').toLowerCase() : '';
    if (!norm) errors.push(`node ${n.id}: empty rule`);
    else if (rules.has(norm)) errors.push(`node ${n.id}: duplicate rule of ${rules.get(norm)}`);
    else rules.set(norm, n.id);
    const rec = { raw: n, id: n.id, requires };
    nodes.push(rec);
    byId.set(n.id, rec);
  });
  const root = specObj.root;
  if (spec !== undefined && !byId.has(root)) errors.push(`root: unknown definition ${JSON.stringify(root)}`);

  // ---- closure
  for (const n of nodes) for (const r of n.requires) {
    if (!byId.has(r)) errors.push(`node ${n.id}: unknown requirement ${JSON.stringify(r)}`);
  }
  const deps = (n) => n.requires.filter((r) => byId.has(r));
  const reach = (id) => {
    const seen = new Set([id]); const stack = [id];
    while (stack.length) { const c = stack.pop(); for (const r of deps(byId.get(c))) if (!seen.has(r)) { seen.add(r); stack.push(r); } }
    return seen;
  };
  const closures = new Map();
  for (const n of nodes) closures.set(n.id, reach(n.id));
  { // cycle detection
    const color = new Map();
    const visit = (id, trail) => {
      color.set(id, 1); trail.push(id);
      for (const r of deps(byId.get(id))) {
        if (color.get(r) === 1) errors.push(`cycle: ${trail.slice(trail.indexOf(r)).concat(r).join(' -> ')}`);
        else if (!color.get(r)) visit(r, trail);
      }
      trail.pop(); color.set(id, 2);
    };
    for (const n of nodes) if (!color.get(n.id)) visit(n.id, []);
  }
  if (byId.has(root)) {
    const rs = closures.get(root);
    for (const n of nodes) if (!rs.has(n.id)) errors.push(`node ${n.id}: unreachable from root ${root}`);
  }

  // ---- scope
  const scope = [];
  const scopeSet = new Set();
  if (map !== undefined && !Array.isArray(mapObj.scope)) errors.push('map.json: scope must be an array');
  for (const s of Array.isArray(mapObj.scope) ? mapObj.scope : []) {
    const n = normRel(s);
    if (!n) { errors.push(`scope: invalid path ${JSON.stringify(s)}`); continue; }
    if (scopeSet.has(n)) continue;
    scopeSet.add(n); scope.push(n);
  }
  const fileData = new Map();
  for (const name of scope) {
    const fd = { name, source: '', tokens: [], readable: false, owners: [] };
    fileData.set(name, fd);
    try { fd.source = fs.readFileSync(path.join(dir, name), 'utf8'); fd.readable = true; }
    catch (e) { errors.push(`scope: cannot read ${name} (${e.message})`); continue; }
    try { fd.tokens = tokenize(fd.source); }
    catch (e) { errors.push(`scope: syntax error in ${name} (${e.message})`); fd.tokens = []; }
    fd.lineCount = splitLines(fd.source).length;
    fd.owners = fd.tokens.map(() => new Set());
  }
  for (const f of walk(dir)) {
    if (f === 'cases.cjs') continue;
    if (!scopeSet.has(f)) errors.push(`scope: undeclared JavaScript file ${f}`);
  }

  // ---- anchors
  const accepted = new Map(nodes.map((n) => [n.id, []]));
  const links = mapObj.links;
  if (map !== undefined && (!links || typeof links !== 'object' || Array.isArray(links))) errors.push('map.json: links must be an object');
  if (links && typeof links === 'object' && !Array.isArray(links)) {
    for (const id of Object.keys(links)) {
      if (!byId.has(id)) { errors.push(`links: unknown definition ${id}`); continue; }
      const arr = links[id];
      if (!Array.isArray(arr)) { errors.push(`links ${id}: must be an array`); continue; }
      arr.forEach((a, i) => {
        const where = `links ${id}[${i}]`;
        if (!a || typeof a !== 'object') { errors.push(`${where}: invalid anchor`); return; }
        const fn = normRel(a.file);
        if (!fn || !scopeSet.has(fn)) { errors.push(`${where}: file not in scope ${JSON.stringify(a.file)}`); return; }
        const fd = fileData.get(fn);
        if (!fd.readable) { errors.push(`${where}: file unreadable ${fn}`); return; }
        if (!validRange(a.lines, fd.lineCount)) { errors.push(`${where}: invalid line range`); return; }
        const [s, e] = a.lines;
        if (a.sha256 !== fingerprint(fd.source, s, e)) { errors.push(`${where}: fingerprint mismatch`); return; }
        const inside = [];
        let partial = false;
        fd.tokens.forEach((t, k) => {
          if (t.start >= s && t.end <= e) inside.push(k);
          else if (t.start <= e && t.end >= s) partial = true;
        });
        if (partial) { errors.push(`${where}: range splits a syntax token`); return; }
        if (!inside.length) { errors.push(`${where}: no complete syntax token`); return; }
        for (const k of inside) fd.owners[k].add(id);
        accepted.get(id).push({ file: a.file, lines: [s, e], sha256: a.sha256, _file: fn });
      });
    }
  }
  for (const n of nodes) {
    let any = false;
    for (const c of closures.get(n.id)) if (accepted.get(c).length) { any = true; break; }
    if (!any) errors.push(`node ${n.id}: no anchor in dependency closure`);
  }

  // ---- coverage
  const files = [];
  const stats = { nodes: nodes.length, anchors: 0, tokens: 0, covered: 0, shared: 0, tests: 0, passed: 0 };
  for (const n of nodes) stats.anchors += accepted.get(n.id).length;
  for (const name of scope) {
    const fd = fileData.get(name);
    let covered = 0, shared = 0; const missing = new Set();
    fd.tokens.forEach((t, k) => {
      const c = fd.owners[k].size;
      if (c >= 1) covered++; else missing.add(t.start);
      if (c >= 2) shared++;
    });
    if (missing.size) errors.push(`coverage: ${name} has ${fd.tokens.length - covered} uncovered token(s)`);
    stats.tokens += fd.tokens.length; stats.covered += covered; stats.shared += shared;
    files.push({ name, source: fd.source, tokens: fd.tokens.length, covered, shared,
      missing: [...missing].sort((a, b) => a - b) });
  }

  // ---- evidence
  const evidence = [];
  if (runTests) {
    const casesPath = path.join(dir, 'cases.cjs');
    let cases;
    try { delete require.cache[require.resolve(casesPath)]; } catch (e) { /* ignore */ }
    try { cases = require(casesPath); }
    catch (e) { errors.push(`evidence: cannot load cases.cjs (${errMsg(e)})`); }
    if (cases !== undefined && !Array.isArray(cases)) { errors.push('evidence: cases.cjs must export an array'); cases = undefined; }
    for (const [i, c] of (cases || []).entries()) {
      if (!Array.isArray(c) || !Array.isArray(c[0]) || typeof c[1] !== 'string' || typeof c[2] !== 'function') {
        errors.push(`evidence: invalid test tuple ${i}`); continue;
      }
      const [ids, name, fn] = c;
      for (const id of ids) if (!byId.has(id)) errors.push(`evidence ${name}: unknown definition ${JSON.stringify(id)}`);
      const rec = { ids: ids.slice(), name, pass: true };
      try { fn(); } catch (e) { rec.pass = false; rec.error = errMsg(e); errors.push(`evidence ${name}: failed (${rec.error})`); }
      evidence.push(rec);
    }
    stats.tests = evidence.length;
    stats.passed = evidence.filter((e) => e.pass).length;
    for (const n of nodes) {
      if (n.requires.length) continue;
      if (!evidence.some((e) => e.pass && e.ids.includes(n.id))) warnings.push(`node ${n.id}: leaf without passing direct evidence`);
    }
  }

  const order = nodes.map((n) => n.id);
  const outNodes = nodes.map((n) => Object.assign({}, n.raw, {
    anchors: accepted.get(n.id).map(({ file, lines, sha256 }) => ({ file, lines: lines.slice(), sha256 })),
    closure: order.filter((id) => closures.get(n.id).has(id)),
  }));

  const report = { title: specObj.title, root, nodes: outNodes, scope, stats, files, evidence, errors, warnings };
  Object.defineProperty(report, '_internal', { value: { dir, accepted, closures, fileData, order, byId }, enumerable: false });
  return report;
}

function pin(dir) {
  dir = path.resolve(dir || process.cwd());
  const mapPath = path.join(dir, 'map.json');
  const map = JSON.parse(fs.readFileSync(mapPath, 'utf8'));
  const cache = new Map();
  const read = (f) => {
    if (!cache.has(f)) { let t = null; try { t = fs.readFileSync(path.resolve(dir, f), 'utf8'); } catch (e) { /* skip */ } cache.set(f, t); }
    return cache.get(f);
  };
  if (map && map.links && typeof map.links === 'object') {
    for (const id of Object.keys(map.links)) {
      const arr = map.links[id];
      if (!Array.isArray(arr)) continue;
      for (const a of arr) {
        if (!a || typeof a !== 'object' || typeof a.file !== 'string') continue;
        const text = read(a.file);
        if (text === null) continue;
        if (!validRange(a.lines, splitLines(text).length)) continue;
        a.sha256 = fingerprint(text, a.lines[0], a.lines[1]);
      }
    }
  }
  fs.writeFileSync(mapPath, JSON.stringify(map, null, 2) + '\n');
  return map;
}

function why(dir, file, line) {
  const rep = audit(dir, { runTests: false });
  const I = rep._internal;
  const errors = rep.errors.slice();
  const empty = (msg) => { errors.push(msg); return { direct: [], dependent: [], errors }; };
  const abs = path.resolve(I.dir, String(file));
  const rel = path.relative(I.dir, abs).split(path.sep).join('/');
  const fd = I.fileData.get(rel);
  if (!fd || !fd.readable) return empty(`query: ${file} is not a readable scoped file`);
  const n = Number(line);
  if (!/^\s*\d+\s*$/.test(String(line)) || !Number.isInteger(n) || n < 1) return empty(`query: invalid line ${line}`);
  if (n > splitLines(fd.source).length) return empty(`query: line ${n} exceeds line count of ${rel}`);
  const direct = new Set();
  for (const id of I.order) for (const a of I.accepted.get(id)) {
    if (a._file === rel && a.lines[0] <= n && n <= a.lines[1]) direct.add(id);
  }
  const rule = (id) => [id, I.byId.get(id).raw.rule];
  const d = I.order.filter((id) => direct.has(id));
  const dep = I.order.filter((id) => d.some((x) => I.closures.get(id).has(x)));
  return { direct: d.map(rule), dependent: dep.map(rule), errors };
}

function where(dir, id) {
  const rep = audit(dir, { runTests: false });
  const I = rep._internal;
  if (!I.byId.has(id)) throw new Error(`unknown definition ${JSON.stringify(id)}`);
  const cl = I.closures.get(id);
  return rep.nodes.filter((n) => cl.has(n.id)).map((n) => ({ id: n.id, rule: n.rule, anchors: n.anchors }));
}

function main(argv) {
  const out = (v) => process.stdout.write(JSON.stringify(v, null, 2) + '\n');
  const [cmd, ...args] = argv;
  try {
    if (cmd === 'audit') {
      const rep = audit(path.resolve(args[0] || process.cwd()));
      const copy = Object.assign({}, rep, { files: rep.files.map(({ source, ...rest }) => rest) });
      out(copy);
      return rep.errors.length ? 1 : 0;
    }
    if (cmd === 'pin') { pin(path.resolve(args[0] || process.cwd())); return 0; }
    if (cmd === 'why') {
      let d, f, l;
      if (args.length >= 3) [d, f, l] = args; else { d = process.cwd(); [f, l] = args; }
      if (f === undefined || l === undefined) throw new Error('usage: why DIR FILE LINE');
      const r = why(path.resolve(d), f, l);
      out(r);
      return r.errors.length ? 1 : 0;
    }
    if (cmd === 'where') {
      let d, s;
      if (args.length >= 2) [d, s] = args; else { d = process.cwd(); [s] = args; }
      if (s === undefined) throw new Error('usage: where DIR SPEC');
      out(where(path.resolve(d), s));
      return 0;
    }
    throw new Error(`unknown command ${JSON.stringify(cmd)}; expected audit, pin, why or where`);
  } catch (e) {
    process.stderr.write(`error: ${errMsg(e)}\n`);
    return 1;
  }
}

if (require.main === module) process.exitCode = main(process.argv.slice(2));
