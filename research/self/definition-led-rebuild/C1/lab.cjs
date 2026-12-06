'use strict';
// lab.cjs: Canon engine for pinning and auditing a scoped spec/code mapping.
// Usage: node lab.cjs audit [DIR] | pin [DIR] | why [DIR] FILE LINE | where [DIR] SPEC

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

// The public API is exported before any CLI code runs. The main module is
// registered in require.cache, so evidence that requires this file gets the
// running engine's exports.
module.exports = { audit, pin };

let acornLib = null;
function acorn() {
  if (!acornLib) acornLib = require(path.join(__dirname, 'vendor', 'acorn.cjs'));
  return acornLib;
}

const PARSE_OPTS = { ecmaVersion: 'latest', sourceType: 'script', locations: true };
const JS_EXT = new Set(['.js', '.cjs', '.mjs']);

function sha256(text) {
  return crypto.createHash('sha256').update(text, 'utf8').digest('hex');
}

function validRange(lines, count) {
  return Array.isArray(lines) && lines.length === 2 &&
    Number.isInteger(lines[0]) && Number.isInteger(lines[1]) &&
    lines[0] >= 1 && lines[0] <= lines[1] && lines[1] <= count;
}

function rangeText(sourceLines, lines) {
  return sourceLines.slice(lines[0] - 1, lines[1]).join('\n');
}

function normRel(p) {
  if (typeof p !== 'string' || p === '') return null;
  const n = path.posix.normalize(p.replace(/\\/g, '/'));
  if (path.posix.isAbsolute(n) || n === '..' || n.startsWith('../') || n === '.') return null;
  return n;
}

function readJSON(file, label, errors) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (e) {
    errors.push(`${label}: cannot load: ${e.message}`);
    return null;
  }
}

function normRule(rule) {
  return rule.trim().replace(/\s+/g, ' ').toLowerCase();
}

function walkJS(root) {
  const out = [];
  (function walk(abs, rel) {
    let entries;
    try { entries = fs.readdirSync(abs, { withFileTypes: true }); } catch { return; }
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const ent of entries) {
      const r = rel ? rel + '/' + ent.name : ent.name;
      if (ent.isDirectory()) {
        if (ent.name === 'node_modules' || ent.name.startsWith('.')) continue;
        walk(path.join(abs, ent.name), r);
      } else if (ent.isFile() && JS_EXT.has(path.extname(ent.name))) {
        out.push(r);
      }
    }
  })(root, '');
  return out;
}

function audit(dir, { runTests = true } = {}) {
  dir = path.resolve(dir == null ? process.cwd() : dir);
  const errors = [];
  const warnings = [];

  const spec = readJSON(path.join(dir, 'spec.json'), 'spec.json', errors) || {};
  const map = readJSON(path.join(dir, 'map.json'), 'map.json', errors) || {};

  // definitions
  const rawNodes = Array.isArray(spec.nodes) ? spec.nodes : [];
  if (!Array.isArray(spec.nodes)) errors.push('spec.json: nodes must be an array');
  const index = new Map(); // id -> node (first occurrence)
  const order = [];        // unique ids in declaration order
  const rules = new Map();
  rawNodes.forEach((node, i) => {
    if (!node || typeof node !== 'object' || typeof node.id !== 'string' || node.id === '') {
      errors.push(`spec.json: node ${i} has no valid id`);
      return;
    }
    if (index.has(node.id)) {
      errors.push(`spec.json: duplicate id ${node.id}`);
      return;
    }
    index.set(node.id, node);
    order.push(node.id);
    if (typeof node.rule !== 'string' || normRule(node.rule) === '') {
      errors.push(`spec.json: empty rule for ${node.id}`);
    } else {
      const key = normRule(node.rule);
      if (rules.has(key)) errors.push(`spec.json: duplicate rule for ${node.id} and ${rules.get(key)}`);
      else rules.set(key, node.id);
    }
    if (node.requires !== undefined && !Array.isArray(node.requires)) {
      errors.push(`spec.json: requires of ${node.id} must be an array`);
    }
  });
  const reqs = id => {
    const r = index.get(id).requires;
    return Array.isArray(r) ? r : [];
  };

  // scope
  const scope = Array.isArray(map.scope) ? map.scope : [];
  if (!Array.isArray(map.scope)) errors.push('map.json: scope must be an array');
  const files = new Map(); // normalized name -> {name, source, lines, tokens, owners}
  const declared = new Set();
  for (const entry of scope) {
    const name = normRel(entry);
    if (!name) { errors.push(`map.json: invalid scope entry ${JSON.stringify(entry)}`); continue; }
    if (declared.has(name)) { warnings.push(`map.json: duplicate scope entry ${name}`); continue; }
    declared.add(name);
    let source;
    try { source = fs.readFileSync(path.join(dir, name), 'utf8'); }
    catch (e) { errors.push(`scope: cannot read ${name}: ${e.message}`); continue; }
    const rec = { name, source, lines: source.split('\n'), tokens: [], parsed: false };
    try {
      acorn().parse(source, PARSE_OPTS);
      for (const tok of acorn().tokenizer(source, PARSE_OPTS)) {
        rec.tokens.push({ start: tok.loc.start.line, end: tok.loc.end.line, owners: new Set() });
      }
      rec.parsed = true;
    } catch (e) {
      errors.push(`scope: syntax error in ${name}: ${e.message}`);
      rec.tokens = [];
    }
    files.set(name, rec);
  }
  for (const rel of walkJS(dir)) {
    if (rel === 'cases.cjs') continue;
    if (!declared.has(rel)) errors.push(`scope: undeclared JavaScript file ${rel}`);
  }

  // closure
  const closures = new Map();
  for (const id of order) {
    const seen = new Set([id]);
    const stack = [id];
    while (stack.length) {
      const cur = stack.pop();
      for (const r of reqs(cur)) {
        if (index.has(r) && !seen.has(r)) { seen.add(r); stack.push(r); }
      }
    }
    closures.set(id, order.filter(x => seen.has(x)));
  }
  for (const id of order) {
    for (const r of reqs(id)) {
      if (typeof r !== 'string' || !index.has(r)) errors.push(`closure: ${id} requires unknown id ${JSON.stringify(r)}`);
    }
  }
  {
    const color = new Map();
    const pathStack = [];
    const visit = id => {
      color.set(id, 1);
      pathStack.push(id);
      for (const r of reqs(id)) {
        if (!index.has(r)) continue;
        const c = color.get(r) || 0;
        if (c === 1) {
          const cyc = pathStack.slice(pathStack.indexOf(r)).concat(r);
          errors.push(`closure: cycle ${cyc.join(' -> ')}`);
        } else if (c === 0) visit(r);
      }
      pathStack.pop();
      color.set(id, 2);
    };
    for (const id of order) if (!color.get(id)) visit(id);
  }
  if (typeof spec.root !== 'string' || !index.has(spec.root)) {
    errors.push(`closure: unknown root ${JSON.stringify(spec.root)}`);
  } else {
    const reach = new Set(closures.get(spec.root));
    for (const id of order) if (!reach.has(id)) errors.push(`closure: ${id} is unreachable from root ${spec.root}`);
  }

  // anchors
  const anchors = new Map(order.map(id => [id, []]));
  const links = map.links && typeof map.links === 'object' && !Array.isArray(map.links) ? map.links : {};
  if (map.links !== undefined && links !== map.links) errors.push('map.json: links must be an object');
  let anchorCount = 0;
  for (const [id, list] of Object.entries(links)) {
    if (!index.has(id)) { errors.push(`anchors: link for unknown id ${id}`); continue; }
    if (!Array.isArray(list)) { errors.push(`anchors: links for ${id} must be an array`); continue; }
    list.forEach((a, i) => {
      const where = `${id}[${i}]`;
      if (!a || typeof a !== 'object') { errors.push(`anchors: ${where} is not an object`); return; }
      const name = normRel(a.file);
      if (!name || !declared.has(name)) { errors.push(`anchors: ${where} file ${JSON.stringify(a.file)} is not in scope`); return; }
      const rec = files.get(name);
      if (!rec) { errors.push(`anchors: ${where} file ${name} was not loaded`); return; }
      if (!validRange(a.lines, rec.lines.length)) { errors.push(`anchors: ${where} invalid line range ${JSON.stringify(a.lines)} in ${name}`); return; }
      if (a.sha256 !== sha256(rangeText(rec.lines, a.lines))) { errors.push(`anchors: ${where} fingerprint mismatch for ${name}:${a.lines[0]}-${a.lines[1]}`); return; }
      const [s, e] = a.lines;
      const inside = [];
      let split = false;
      for (const t of rec.tokens) {
        if (t.start >= s && t.end <= e) inside.push(t);
        else if (t.start <= e && t.end >= s) split = true;
      }
      if (split) { errors.push(`anchors: ${where} splits a token in ${name}:${s}-${e}`); return; }
      for (const t of inside) t.owners.add(id);
      anchors.get(id).push({ file: a.file, lines: [s, e], sha256: a.sha256 });
      anchorCount++;
    });
  }
  for (const id of order) {
    if (!closures.get(id).some(x => anchors.get(x).length > 0)) {
      errors.push(`anchors: ${id} has no anchor in its dependency closure`);
    }
  }

  // coverage
  let tokens = 0, covered = 0, shared = 0;
  const fileReports = [];
  for (const rec of files.values()) {
    let c = 0, sh = 0;
    const missing = new Set();
    for (const t of rec.tokens) {
      if (t.owners.size >= 1) c++; else missing.add(t.start);
      if (t.owners.size >= 2) sh++;
    }
    tokens += rec.tokens.length; covered += c; shared += sh;
    fileReports.push({
      name: rec.name, source: rec.source, tokens: rec.tokens.length,
      covered: c, shared: sh, missing: [...missing].sort((a, b) => a - b),
    });
  }

  // evidence
  const evidence = [];
  if (runTests) {
    const casesPath = path.join(dir, 'cases.cjs');
    let cases = null;
    try {
      delete require.cache[require.resolve(casesPath)];
    } catch { /* not resolvable */ }
    try { cases = require(casesPath); }
    catch (e) { errors.push(`evidence: cannot load cases.cjs: ${e && e.message ? e.message : String(e)}`); }
    if (cases !== null && !Array.isArray(cases)) { errors.push('evidence: cases.cjs must export an array'); cases = null; }
    for (const [i, tc] of (cases || []).entries()) {
      if (!Array.isArray(tc) || !Array.isArray(tc[0]) || !tc[0].every(x => typeof x === 'string') ||
          typeof tc[1] !== 'string' || typeof tc[2] !== 'function') {
        errors.push(`evidence: case ${i} is not a valid [ids,name,fn] tuple`);
        continue;
      }
      const [ids, name, fn] = tc;
      for (const id of ids) if (!index.has(id)) errors.push(`evidence: test ${JSON.stringify(name)} references unknown id ${id}`);
      const rec = { ids: ids.slice(), name, pass: true };
      try {
        const r = fn();
        if (r && typeof r.then === 'function') throw new Error('test returned a promise; tests must be synchronous');
      } catch (e) {
        rec.pass = false;
        rec.error = e && e.message !== undefined ? String(e.message) : String(e);
      }
      evidence.push(rec);
    }
    for (const id of order) {
      if (reqs(id).length !== 0) continue;
      if (!evidence.some(ev => ev.pass && ev.ids.includes(id))) {
        warnings.push(`evidence: leaf ${id} has no passing directly linked evidence`);
      }
    }
  }

  // report
  const nodes = rawNodes.map(node => {
    const known = node && typeof node === 'object' && typeof node.id === 'string' && index.get(node.id) === node;
    return Object.assign({}, node, {
      anchors: known ? anchors.get(node.id) : [],
      closure: known ? closures.get(node.id) : [],
    });
  });
  return {
    title: spec.title === undefined ? null : spec.title,
    root: spec.root === undefined ? null : spec.root,
    nodes,
    scope,
    stats: {
      nodes: order.length, anchors: anchorCount, tokens, covered, shared,
      tests: evidence.length, passed: evidence.filter(e => e.pass).length,
    },
    files: fileReports,
    evidence,
    errors,
    warnings,
  };
}

function pin(dir) {
  dir = path.resolve(dir == null ? process.cwd() : dir);
  const mapPath = path.join(dir, 'map.json');
  const map = JSON.parse(fs.readFileSync(mapPath, 'utf8'));
  const cache = new Map();
  const linesOf = file => {
    if (!cache.has(file)) {
      let v = null;
      try { v = fs.readFileSync(path.join(dir, file), 'utf8').split('\n'); } catch { /* skip */ }
      cache.set(file, v);
    }
    return cache.get(file);
  };
  if (map && map.links && typeof map.links === 'object') {
    for (const list of Object.values(map.links)) {
      if (!Array.isArray(list)) continue;
      for (const a of list) {
        if (!a || typeof a !== 'object' || typeof a.file !== 'string') continue;
        const lines = linesOf(a.file);
        if (!lines || !validRange(a.lines, lines.length)) continue;
        a.sha256 = sha256(rangeText(lines, a.lines));
      }
    }
  }
  fs.writeFileSync(mapPath, JSON.stringify(map, null, 2) + '\n');
  return map;
}

function why(dir, file, line) {
  dir = path.resolve(dir);
  const rep = audit(dir, { runTests: false });
  const target = normRel(path.isAbsolute(file) ? path.relative(dir, file) : file);
  const known = rep.nodes.filter(n => n.closure.length > 0);
  const direct = known.filter(n => n.anchors.some(a =>
    normRel(a.file) === target && line >= a.lines[0] && line <= a.lines[1]));
  const directIds = new Set(direct.map(n => n.id));
  const dependent = known.filter(n => !directIds.has(n.id) && n.closure.some(id => directIds.has(id)));
  return {
    direct: direct.map(n => [n.id, n.rule]),
    dependent: dependent.map(n => [n.id, n.rule]),
    errors: rep.errors,
  };
}

function where(dir, id) {
  const rep = audit(path.resolve(dir), { runTests: false });
  const node = rep.nodes.find(n => n.id === id && n.closure.length > 0);
  if (!node) throw new Error(`unknown definition id ${id}`);
  const inClosure = new Set(node.closure);
  return rep.nodes
    .filter(n => n.closure.length > 0 && inClosure.has(n.id))
    .map(n => ({ id: n.id, rule: n.rule, anchors: n.anchors }));
}

function main(argv) {
  const [cmd, ...rest] = argv;
  const out = v => process.stdout.write(JSON.stringify(v, null, 2) + '\n');
  try {
    if (cmd === 'audit') {
      const rep = audit(rest[0] || process.cwd(), { runTests: true });
      rep.files = rep.files.map(({ source, ...f }) => f);
      out(rep);
      if (rep.errors.length) process.exitCode = 1;
    } else if (cmd === 'pin') {
      pin(rest[0] || process.cwd());
    } else if (cmd === 'why') {
      let dir, file, line;
      if (rest.length >= 3) [dir, file, line] = rest;
      else if (rest.length === 2) { dir = process.cwd(); [file, line] = rest; }
      else throw new Error('usage: why [DIR] FILE LINE');
      const n = Number(line);
      if (!Number.isInteger(n) || n < 1) throw new Error(`invalid line ${line}`);
      const res = why(dir, file, n);
      out(res);
      if (res.errors.length) process.exitCode = 1;
    } else if (cmd === 'where') {
      let dir, id;
      if (rest.length >= 2) [dir, id] = rest;
      else if (rest.length === 1) { dir = process.cwd(); [id] = rest; }
      else throw new Error('usage: where [DIR] SPEC');
      out(where(dir, id));
    } else {
      throw new Error('usage: node lab.cjs audit|pin|why|where [DIR] ...');
    }
  } catch (e) {
    process.stderr.write(`error: ${e && e.message ? e.message : String(e)}\n`);
    process.exitCode = 1;
  }
}

if (require.main === module) main(process.argv.slice(2));
