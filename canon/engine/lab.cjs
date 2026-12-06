'use strict';
// lab.cjs: Canon core candidate from the C4 exploratory rebuild
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

let acornLib = null;
function getAcorn() {
  if (!acornLib) {
    try { acornLib = require(path.join(__dirname, 'vendor', 'acorn.cjs')); }
    catch (e) { acornLib = require('acorn'); }
  }
  return acornLib;
}

const PARSE_OPTS = { ecmaVersion: 'latest', locations: true };

// ---------- helpers ----------
function splitLines(text) { return text.split('\n'); }
function sha256(text) { return crypto.createHash('sha256').update(text, 'utf8').digest('hex'); }
function validRange(lines, count) {
  return Array.isArray(lines) && lines.length === 2 &&
    Number.isInteger(lines[0]) && Number.isInteger(lines[1]) &&
    lines[0] >= 1 && lines[0] <= lines[1] && lines[1] <= count;
}
function fingerprint(lineArr, s, e) { return sha256(lineArr.slice(s - 1, e).join('\n')); }
function normRel(p) {
  if (typeof p !== 'string' || !p) return null;
  let q = p.replace(/\\/g, '/');
  if (q.startsWith('/') || /^[A-Za-z]:/.test(q)) return null;
  q = path.posix.normalize(q);
  if (q === '.' || q === '..' || q.startsWith('../')) return null;
  return q;
}
function isPlainObject(v) { return v !== null && typeof v === 'object' && !Array.isArray(v); }
function readJson(dir, name, errors) {
  let text;
  try { text = fs.readFileSync(path.join(dir, name), 'utf8'); }
  catch (e) { errors.push(`cannot read ${name}: ${e.message}`); return null; }
  try { return JSON.parse(text); }
  catch (e) { errors.push(`invalid JSON in ${name}: ${e.message}`); return null; }
}
function walk(dir, rel, out) {
  let ents;
  try { ents = fs.readdirSync(rel ? path.join(dir, rel) : dir, { withFileTypes: true }); }
  catch (e) { return; }
  for (const d of ents) {
    const r = rel ? rel + '/' + d.name : d.name;
    if (d.isDirectory()) { walk(dir, r, out); continue; }
    if (!/\.(c|m)?js$/i.test(d.name)) continue;
    if (d.isFile()) out.push(r);
    else if (d.isSymbolicLink()) {
      try { if (fs.statSync(path.join(dir, r)).isFile()) out.push(r); } catch (e) { /* skip */ }
    }
  }
}
function errMsg(e) {
  if (e instanceof Error) return e.message;
  try { return String(e); } catch (x) { return 'unknown error'; }
}

// ---------- audit ----------
function audit(dir, { runTests = true } = {}) {
  dir = path.resolve(dir || process.cwd());
  const errors = [];
  const warnings = [];
  const spec = readJson(dir, 'spec.json', errors) || {};
  const map = readJson(dir, 'map.json', errors) || {};

  if (!isPlainObject(spec)) errors.push('spec.json must contain an object');
  const specObj = isPlainObject(spec) ? spec : {};
  const title = specObj.title;
  const root = specObj.root;
  if (typeof title !== 'string') errors.push('spec.json title must be a string');
  if (typeof root !== 'string') errors.push('spec.json root must be a string');

  // ----- definitions -----
  let rawNodes = specObj.nodes;
  if (!Array.isArray(rawNodes)) { errors.push('spec.json nodes must be an array'); rawNodes = []; }
  const byId = new Map();     // id -> node
  const reqs = new Map();     // id -> valid requires
  const order = [];           // unique ids in declaration order
  const rules = new Map();    // normalized rule -> id
  rawNodes.forEach((node, i) => {
    if (!isPlainObject(node)) { errors.push(`node at index ${i} is not an object`); return; }
    const id = node.id;
    if (typeof id !== 'string' || !id.trim()) { errors.push(`node at index ${i} has no valid id`); return; }
    if (byId.has(id)) { errors.push(`duplicate node id: ${id}`); return; }
    byId.set(id, node);
    order.push(id);
    if (typeof node.rule !== 'string') errors.push(`node ${id} rule must be a string`);
    else {
      const norm = node.rule.trim().replace(/\s+/g, ' ').toLowerCase();
      if (!norm) errors.push(`node ${id} has an empty rule`);
      else if (rules.has(norm)) errors.push(`node ${id} duplicates the rule of node ${rules.get(norm)}`);
      else rules.set(norm, id);
    }
    let r = node.requires;
    if (!Array.isArray(r)) { errors.push(`node ${id} requires must be an array`); r = []; }
    const valid = [];
    for (const x of r) {
      if (typeof x !== 'string') errors.push(`node ${id} has a non-string requirement`);
      else valid.push(x);
    }
    reqs.set(id, valid);
  });

  // ----- closure -----
  for (const id of order) for (const r of reqs.get(id)) {
    if (!byId.has(r)) errors.push(`node ${id} requires unknown id: ${r}`);
  }
  const closureCache = new Map();
  function closureOf(id) {
    if (closureCache.has(id)) return closureCache.get(id);
    const out = [], seen = new Set();
    const stack = [id];
    // iterative preorder DFS
    while (stack.length) {
      const x = stack.pop();
      if (seen.has(x) || !byId.has(x)) continue;
      seen.add(x); out.push(x);
      const rs = reqs.get(x);
      for (let k = rs.length - 1; k >= 0; k--) if (!seen.has(rs[k])) stack.push(rs[k]);
    }
    closureCache.set(id, out);
    return out;
  }
  {
    const color = new Map(); // 1 = in progress, 2 = done
    const pathStack = [];
    const visit = (x) => {
      color.set(x, 1); pathStack.push(x);
      for (const r of reqs.get(x)) {
        if (!byId.has(r)) continue;
        const c = color.get(r);
        if (c === 1) {
          const cyc = pathStack.slice(pathStack.indexOf(r)).concat(r);
          errors.push(`dependency cycle: ${cyc.join(' -> ')}`);
        } else if (!c) visit(r);
      }
      pathStack.pop(); color.set(x, 2);
    };
    for (const id of order) if (!color.get(id)) visit(id);
  }
  if (typeof root === 'string') {
    if (!byId.has(root)) errors.push(`unknown root id: ${root}`);
    else {
      const reach = new Set(closureOf(root));
      for (const id of order) if (!reach.has(id)) errors.push(`node unreachable from root: ${id}`);
    }
  }

  // ----- scope -----
  let scopeRaw = map && isPlainObject(map) ? map.scope : undefined;
  if (!Array.isArray(scopeRaw)) { errors.push('map.json scope must be an array'); scopeRaw = []; }
  const scope = [];
  const scopeSet = new Set();
  for (const entry of scopeRaw) {
    const n = normRel(entry);
    if (n === null) { errors.push(`invalid scope entry: ${JSON.stringify(entry)}`); continue; }
    if (scopeSet.has(n)) continue;
    scopeSet.add(n); scope.push(n);
  }
  const sourceTypes = new Map();
  if (isPlainObject(map) && Object.hasOwn(map, 'sourceTypes')) {
    if (!isPlainObject(map.sourceTypes)) {
      errors.push('map.json sourceTypes must be an object');
    } else {
      for (const [name, mode] of Object.entries(map.sourceTypes)) {
        if (!scopeSet.has(name)) errors.push(`sourceTypes path is not in normalized scope: ${name}`);
        else if (mode !== 'script' && mode !== 'module') errors.push(`invalid sourceTypes mode for ${name}`);
        else sourceTypes.set(name, mode);
      }
    }
  }
  const files = new Map(); // name -> {name, source, lines, tokens:[{s,e,owners:Set}]}
  for (const name of scope) {
    let source;
    try { source = fs.readFileSync(path.join(dir, name), 'utf8'); }
    catch (e) { errors.push(`cannot read scoped file ${name}: ${e.message}`); continue; }
    const acorn = getAcorn();
    const parseOptions = { ...PARSE_OPTS, sourceType: sourceTypes.get(name) ?? 'script' };
    try { acorn.parse(source, parseOptions); }
    catch (e) { errors.push(`syntax error in ${name}: ${e.message}`); }
    let tokens = [];
    try {
      for (const t of acorn.tokenizer(source, parseOptions)) {
        tokens.push({ s: t.loc.start.line, e: t.loc.end.line, owners: new Set() });
      }
    } catch (e) { tokens = []; }
    files.set(name, { name, source, lines: splitLines(source), tokens });
  }
  {
    const found = [];
    walk(dir, '', found);
    found.sort();
    for (const f of found) {
      if (f === 'cases.cjs') continue;
      if (!scopeSet.has(f)) errors.push(`undeclared JavaScript file: ${f}`);
    }
  }

  // ----- anchors -----
  const anchorsById = new Map();
  let anchorCount = 0;
  let links = map && isPlainObject(map) ? map.links : undefined;
  if (!isPlainObject(links)) { errors.push('map.json links must be an object'); links = {}; }
  for (const id of Object.keys(links)) {
    if (!byId.has(id)) { errors.push(`anchors linked to unknown node id: ${id}`); continue; }
    const arr = links[id];
    if (!Array.isArray(arr)) { errors.push(`links for ${id} must be an array`); continue; }
    arr.forEach((a, i) => {
      const where = `anchor ${i} of ${id}`;
      if (!isPlainObject(a)) { errors.push(`${where} is not an object`); return; }
      const fname = normRel(a.file);
      if (fname === null || !scopeSet.has(fname)) { errors.push(`${where} references file outside scope: ${JSON.stringify(a.file)}`); return; }
      const f = files.get(fname);
      if (!f) { errors.push(`${where} references unreadable file: ${fname}`); return; }
      if (!validRange(a.lines, f.lines.length)) { errors.push(`${where} has an invalid line range: ${JSON.stringify(a.lines)}`); return; }
      const [s, e] = a.lines;
      if (a.sha256 !== fingerprint(f.lines, s, e)) { errors.push(`${where} fingerprint mismatch in ${fname} lines ${s}-${e}`); return; }
      const contained = [];
      for (const t of f.tokens) {
        if (t.s <= e && t.e >= s) {
          if (t.s >= s && t.e <= e) contained.push(t);
          else { errors.push(`${where} partially contains a token in ${fname} lines ${s}-${e}`); return; }
        }
      }
      if (contained.length === 0) {
        errors.push(`${where} contains no complete syntax tokens in ${fname} lines ${s}-${e}`);
        return;
      }
      for (const t of contained) t.owners.add(id);
      if (!anchorsById.has(id)) anchorsById.set(id, []);
      anchorsById.get(id).push({ file: fname, lines: [s, e], sha256: a.sha256 });
      anchorCount++;
    });
  }
  for (const id of order) {
    if (!closureOf(id).some((x) => (anchorsById.get(x) || []).length > 0)) {
      errors.push(`no anchor in dependency closure of ${id}`);
    }
  }

  // ----- coverage -----
  const fileReports = [];
  let totTokens = 0, totCovered = 0, totShared = 0;
  for (const f of files.values()) {
    let covered = 0, shared = 0;
    const missing = new Set();
    for (const t of f.tokens) {
      if (t.owners.size >= 1) covered++; else missing.add(t.s);
      if (t.owners.size >= 2) shared++;
    }
    totTokens += f.tokens.length; totCovered += covered; totShared += shared;
    const miss = [...missing].sort((a, b) => a - b);
    if (miss.length) errors.push(`uncovered tokens in ${f.name} at lines ${miss.join(', ')}`);
    fileReports.push({ name: f.name, source: f.source, tokens: f.tokens.length, covered, shared, missing: miss });
  }

  // ----- evidence -----
  const evidence = [];
  if (runTests) {
    const casesPath = path.join(dir, 'cases.cjs');
    let cases = null;
    for (const k of Object.keys(require.cache)) {
      if (k !== __filename && k.startsWith(dir + path.sep)) delete require.cache[k];
    }
    try { cases = require(casesPath); }
    catch (e) { errors.push(`cannot load cases.cjs: ${errMsg(e)}`); }
    if (cases !== null && !Array.isArray(cases)) { errors.push('cases.cjs must export an array'); cases = null; }
    if (cases) {
      cases.forEach((tc, i) => {
        if (!Array.isArray(tc) || !Array.isArray(tc[0]) || typeof tc[1] !== 'string' || typeof tc[2] !== 'function') {
          errors.push(`malformed test tuple at index ${i}`); return;
        }
        const [ids, name, fn] = tc;
        for (const x of ids) if (typeof x !== 'string' || !byId.has(x)) errors.push(`test "${name}" references unknown id: ${x}`);
        const rec = { ids: ids.slice(), name, pass: true };
        try { fn(); }
        catch (e) { rec.pass = false; rec.error = errMsg(e); errors.push(`test failed: ${name}: ${rec.error}`); }
        evidence.push(rec);
      });
    }
    for (const id of order) {
      if (reqs.get(id).length) continue;
      if (!evidence.some((ev) => ev.pass && ev.ids.includes(id))) warnings.push(`leaf ${id} has no passing directly linked evidence`);
    }
  }

  // ----- report -----
  const nodes = rawNodes.filter(isPlainObject).map((n) => {
    const known = typeof n.id === 'string' && byId.has(n.id);
    return Object.assign({}, n, {
      anchors: known ? (anchorsById.get(n.id) || []).map((a) => ({ file: a.file, lines: a.lines.slice(), sha256: a.sha256 })) : [],
      closure: known ? closureOf(n.id).slice() : [],
    });
  });
  return {
    title, root, nodes, scope,
    stats: {
      nodes: order.length, anchors: anchorCount, tokens: totTokens, covered: totCovered,
      shared: totShared, tests: evidence.length, passed: evidence.filter((e) => e.pass).length,
    },
    files: fileReports, evidence, errors, warnings,
  };
}

// ---------- pin ----------
function pin(dir) {
  dir = path.resolve(dir || process.cwd());
  const mapPath = path.join(dir, 'map.json');
  const map = JSON.parse(fs.readFileSync(mapPath, 'utf8'));
  const cache = new Map();
  const linesOf = (file) => {
    const n = normRel(file);
    if (n === null) return null;
    if (!cache.has(n)) {
      try { cache.set(n, splitLines(fs.readFileSync(path.join(dir, n), 'utf8'))); }
      catch (e) { cache.set(n, null); }
    }
    return cache.get(n);
  };
  if (isPlainObject(map) && isPlainObject(map.links)) {
    for (const id of Object.keys(map.links)) {
      const arr = map.links[id];
      if (!Array.isArray(arr)) continue;
      for (const a of arr) {
        if (!isPlainObject(a)) continue;
        const lines = linesOf(a.file);
        if (!lines || !validRange(a.lines, lines.length)) continue;
        a.sha256 = fingerprint(lines, a.lines[0], a.lines[1]);
      }
    }
  }
  fs.writeFileSync(mapPath, JSON.stringify(map, null, 2) + '\n');
  return map;
}

module.exports = { audit, pin };

// ---------- queries ----------
function uniqueNodes(report) {
  const seen = new Set(), out = [];
  for (const n of report.nodes) {
    if (typeof n.id !== 'string' || seen.has(n.id)) continue;
    seen.add(n.id); out.push(n);
  }
  return out;
}
function why(dir, file, line) {
  const report = audit(dir, { runTests: false });
  const errors = report.errors.slice();
  const empty = { direct: [], dependent: [], errors };
  const name = normRel(path.isAbsolute(file) ? path.relative(path.resolve(dir), file) : file);
  const ln = Number(line);
  if (name === null) { errors.push(`invalid file: ${file}`); return empty; }
  const f = report.files.find((x) => x.name === name);
  if (!f) { errors.push(`file not in readable scope: ${name}`); return empty; }
  if (!Number.isInteger(ln) || ln < 1) { errors.push(`invalid line number: ${line}`); return empty; }
  if (ln > splitLines(f.source).length) { errors.push(`line ${ln} exceeds line count of ${name}`); return empty; }
  const nodes = uniqueNodes(report);
  const direct = nodes.filter((n) => n.anchors.some((a) => a.file === name && a.lines[0] <= ln && ln <= a.lines[1]));
  const directIds = new Set(direct.map((n) => n.id));
  const dependent = nodes.filter((n) => n.closure.some((x) => directIds.has(x)));
  return { direct: direct.map((n) => [n.id, n.rule]), dependent: dependent.map((n) => [n.id, n.rule]), errors };
}
function where(dir, id) {
  const report = audit(dir, { runTests: false });
  const nodes = uniqueNodes(report);
  const target = nodes.find((n) => n.id === id);
  if (!target || !target.closure.length) throw new Error(`unknown definition id: ${id}`);
  const set = new Set(target.closure);
  return nodes.filter((n) => set.has(n.id)).map((n) => ({ id: n.id, rule: n.rule, anchors: n.anchors }));
}

// ---------- CLI ----------
function main(argv) {
  const [cmd, ...rest] = argv;
  const out = (v) => process.stdout.write(JSON.stringify(v, null, 2) + '\n');
  try {
    if (cmd === 'audit') {
      const r = audit(path.resolve(rest[0] || process.cwd()));
      r.files = r.files.map(({ source, ...f }) => f);
      out(r);
      if (r.errors.length) process.exitCode = 1;
    } else if (cmd === 'pin') {
      pin(path.resolve(rest[0] || process.cwd()));
    } else if (cmd === 'why') {
      let d, file, line;
      if (rest.length >= 3) [d, file, line] = rest;
      else if (rest.length === 2) { d = process.cwd(); [file, line] = rest; }
      else throw new Error('usage: why DIR FILE LINE');
      const r = why(path.resolve(d), file, line);
      out(r);
      if (r.errors.length) process.exitCode = 1;
    } else if (cmd === 'where') {
      let d, id;
      if (rest.length >= 2) [d, id] = rest;
      else if (rest.length === 1) { d = process.cwd(); [id] = rest; }
      else throw new Error('usage: where DIR SPEC');
      out(where(path.resolve(d), id));
    } else {
      throw new Error('usage: lab.cjs audit|pin|why|where [DIR] ...');
    }
  } catch (e) {
    process.stderr.write(`error: ${errMsg(e)}\n`);
    process.exitCode = 1;
  }
}

if (require.main === module) main(process.argv.slice(2));
