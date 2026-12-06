'use strict';
// lab.cjs: canon engine that audits a spec/map/evidence directory, pins anchor
// fingerprints, and answers why/where queries through the CLI.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

let acorn = null;
function getAcorn() {
  // Loaded lazily, relative to this file rather than the audited directory.
  if (!acorn) acorn = require(path.join(__dirname, 'vendor', 'acorn.cjs'));
  return acorn;
}

const PARSE_OPTS = { ecmaVersion: 'latest', sourceType: 'script', locations: true };

function splitLines(text) {
  return text.split('\n');
}

function validRange(range, count) {
  if (!Array.isArray(range) || range.length !== 2) return false;
  const [a, b] = range;
  if (!Number.isInteger(a) || !Number.isInteger(b)) return false;
  return a >= 1 && a <= b && b <= count;
}

function rangeText(lines, a, b) {
  return lines.slice(a - 1, b).join('\n');
}

function fingerprint(text) {
  return crypto.createHash('sha256').update(text, 'utf8').digest('hex');
}

function normRel(p) {
  if (typeof p !== 'string' || p === '') return null;
  const n = path.posix.normalize(p.replace(/\\/g, '/'));
  if (path.posix.isAbsolute(n) || n === '..' || n.startsWith('../') || n === '.') return null;
  return n;
}

function normRule(r) {
  return r.trim().replace(/\s+/g, ' ').toLowerCase();
}

function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function codeUnitCompare(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

function audit(dir, { runTests = true } = {}) {
  dir = path.resolve(dir == null ? process.cwd() : dir);
  const errors = [];
  const warnings = [];

  // 1. Loading
  let spec = {};
  try {
    spec = JSON.parse(fs.readFileSync(path.join(dir, 'spec.json'), 'utf8'));
  } catch (e) {
    errors.push(`spec.json: cannot load: ${e && e.message !== undefined ? e.message : String(e)}`);
    spec = {};
  }
  if (!spec) spec = {};

  let map = {};
  try {
    map = JSON.parse(fs.readFileSync(path.join(dir, 'map.json'), 'utf8'));
  } catch (e) {
    errors.push(`map.json: cannot load: ${e && e.message !== undefined ? e.message : String(e)}`);
    map = {};
  }
  if (!map) map = {};

  // 2. Definitions
  let rawNodes = spec.nodes;
  if (!Array.isArray(rawNodes)) {
    errors.push('spec.json: nodes must be an array');
    rawNodes = [];
  }
  const registered = new Map(); // id -> { node, index, requires }
  const order = [];
  const rulesSeen = new Map();
  rawNodes.forEach((raw, i) => {
    if (raw === null || typeof raw !== 'object' || typeof raw.id !== 'string' || raw.id === '') {
      errors.push(`spec.json: node ${i} has no valid id`);
      return;
    }
    const id = raw.id;
    if (registered.has(id)) {
      errors.push(`spec.json: duplicate id ${id}`);
      return;
    }
    let requires = [];
    const entry = { node: raw, index: i, requires };
    registered.set(id, entry);
    order.push(id);

    const nr = typeof raw.rule === 'string' ? normRule(raw.rule) : '';
    if (nr === '') {
      errors.push(`spec.json: empty rule for ${id}`);
    } else if (rulesSeen.has(nr)) {
      errors.push(`spec.json: duplicate rule for ${id} and ${rulesSeen.get(nr)}`);
    } else {
      rulesSeen.set(nr, id);
    }

    if (raw.requires !== undefined) {
      if (!Array.isArray(raw.requires)) {
        errors.push(`spec.json: requires of ${id} must be an array`);
      } else {
        entry.requires = raw.requires;
      }
    }
  });
  const isKnown = (r) => typeof r === 'string' && registered.has(r);

  // 3. Scope
  let scope = map.scope;
  if (!Array.isArray(scope)) {
    errors.push('map.json: scope must be an array');
    scope = [];
  }
  const declared = new Set();
  const loaded = new Map(); // name -> file record
  const loadedOrder = [];
  for (const entry of scope) {
    const name = normRel(entry);
    if (name === null) {
      errors.push(`map.json: invalid scope entry ${JSON.stringify(entry)}`);
      continue;
    }
    if (declared.has(name)) {
      warnings.push(`map.json: duplicate scope entry ${name}`);
      continue;
    }
    declared.add(name);
    let source;
    try {
      source = fs.readFileSync(path.join(dir, name), 'utf8');
    } catch (e) {
      errors.push(`scope: cannot read ${name}: ${e && e.message !== undefined ? e.message : String(e)}`);
      continue;
    }
    let tokens = [];
    try {
      const ac = getAcorn();
      ac.parse(source, PARSE_OPTS);
      for (const t of ac.tokenizer(source, PARSE_OPTS)) {
        tokens.push({ start: t.loc.start.line, end: t.loc.end.line, owners: new Set() });
      }
    } catch (e) {
      errors.push(`scope: syntax error in ${name}: ${e && e.message !== undefined ? e.message : String(e)}`);
      tokens = [];
    }
    const rec = { name, source, lines: splitLines(source), tokens };
    loaded.set(name, rec);
    loadedOrder.push(rec);
  }

  // Undeclared JavaScript files
  const walk = (abs, prefix) => {
    let entries;
    try {
      entries = fs.readdirSync(abs, { withFileTypes: true });
    } catch (e) {
      return;
    }
    entries.sort((x, y) => codeUnitCompare(x.name, y.name));
    for (const d of entries) {
      if (d.isSymbolicLink()) continue;
      const rel = prefix ? `${prefix}/${d.name}` : d.name;
      if (d.isDirectory()) {
        if (d.name === 'node_modules' || d.name.startsWith('.')) continue;
        walk(path.join(abs, d.name), rel);
      } else if (d.isFile()) {
        const ext = path.extname(d.name);
        if (ext !== '.js' && ext !== '.cjs' && ext !== '.mjs') continue;
        if (rel === 'cases.cjs') continue;
        if (!declared.has(rel)) errors.push(`scope: undeclared JavaScript file ${rel}`);
      }
    }
  };
  walk(dir, '');

  // 4. Closure
  const closures = new Map();
  for (const id of order) {
    const seen = new Set([id]);
    const stack = [id];
    while (stack.length) {
      const cur = stack.pop();
      for (const r of registered.get(cur).requires) {
        if (isKnown(r) && !seen.has(r)) {
          seen.add(r);
          stack.push(r);
        }
      }
    }
    closures.set(id, order.filter((x) => seen.has(x)));
  }
  for (const id of order) {
    for (const r of registered.get(id).requires) {
      if (!isKnown(r)) errors.push(`closure: ${id} requires unknown id ${JSON.stringify(r)}`);
    }
  }
  const state = new Map();
  const dfsStack = [];
  const visit = (u) => {
    state.set(u, 1);
    dfsStack.push(u);
    for (const r of registered.get(u).requires) {
      if (!isKnown(r)) continue;
      const s = state.get(r) || 0;
      if (s === 0) visit(r);
      else if (s === 1) {
        const p = dfsStack.slice(dfsStack.indexOf(r)).concat(r);
        errors.push(`closure: cycle ${p.join(' -> ')}`);
      }
    }
    dfsStack.pop();
    state.set(u, 2);
  };
  for (const id of order) if (!state.get(id)) visit(id);

  if (typeof spec.root !== 'string' || !registered.has(spec.root)) {
    errors.push(`closure: unknown root ${JSON.stringify(spec.root)}`);
  } else {
    const rc = new Set(closures.get(spec.root));
    for (const id of order) {
      if (!rc.has(id)) errors.push(`closure: ${id} is unreachable from root ${spec.root}`);
    }
  }

  // 5. Anchors
  let links = map.links;
  if (links === undefined) links = {};
  else if (!isPlainObject(links)) {
    errors.push('map.json: links must be an object');
    links = {};
  }
  const accepted = new Map(order.map((id) => [id, []]));
  let acceptedCount = 0;
  for (const [id, list] of Object.entries(links)) {
    if (!registered.has(id)) {
      errors.push(`anchors: link for unknown id ${id}`);
      continue;
    }
    if (!Array.isArray(list)) {
      errors.push(`anchors: links for ${id} must be an array`);
      continue;
    }
    list.forEach((a, i) => {
      const label = `anchors: ${id}[${i}]`;
      if (!a || typeof a !== 'object') {
        errors.push(`${label} is not an object`);
        return;
      }
      const name = normRel(a.file);
      if (name === null || !declared.has(name)) {
        errors.push(`${label} file ${JSON.stringify(a.file)} is not in scope`);
        return;
      }
      const rec = loaded.get(name);
      if (!rec) {
        errors.push(`${label} file ${name} was not loaded`);
        return;
      }
      if (!validRange(a.lines, rec.lines.length)) {
        errors.push(`${label} invalid line range ${JSON.stringify(a.lines)} in ${name}`);
        return;
      }
      const [s, e] = a.lines;
      const fp = fingerprint(rangeText(rec.lines, s, e));
      if (a.sha256 !== fp) {
        errors.push(`${label} fingerprint mismatch for ${name}:${s}-${e}`);
        return;
      }
      const inside = [];
      for (const t of rec.tokens) {
        if (t.start >= s && t.end <= e) inside.push(t);
        else if (t.start <= e && t.end >= s) {
          errors.push(`${label} splits a token in ${name}:${s}-${e}`);
          return;
        }
      }
      for (const t of inside) t.owners.add(id);
      accepted.get(id).push({ file: a.file, lines: [s, e], sha256: a.sha256 });
      acceptedCount++;
    });
  }
  for (const id of order) {
    if (!closures.get(id).some((x) => accepted.get(x).length > 0)) {
      errors.push(`anchors: ${id} has no anchor in its dependency closure`);
    }
  }

  // 6. Coverage
  const files = [];
  let totTokens = 0, totCovered = 0, totShared = 0;
  for (const rec of loadedOrder) {
    let covered = 0, shared = 0;
    const missing = new Set();
    for (const t of rec.tokens) {
      if (t.owners.size >= 1) covered++;
      else missing.add(t.start);
      if (t.owners.size >= 2) shared++;
    }
    totTokens += rec.tokens.length;
    totCovered += covered;
    totShared += shared;
    files.push({
      name: rec.name,
      source: rec.source,
      tokens: rec.tokens.length,
      covered,
      shared,
      missing: [...missing].sort((x, y) => x - y),
    });
  }

  // 7. Evidence
  const evidence = [];
  let passed = 0;
  if (runTests) {
    const casesPath = path.join(dir, 'cases.cjs');
    try {
      delete require.cache[require.resolve(casesPath)];
    } catch (e) { /* ignore resolution failures */ }
    let cases;
    let ok = false;
    try {
      cases = require(casesPath);
      ok = true;
    } catch (e) {
      errors.push(`evidence: cannot load cases.cjs: ${e && e.message !== undefined ? e.message : String(e)}`);
    }
    if (ok && cases !== null) {
      if (!Array.isArray(cases)) {
        errors.push('evidence: cases.cjs must export an array');
      } else {
        cases.forEach((c, i) => {
          if (
            !Array.isArray(c) ||
            !Array.isArray(c[0]) ||
            !c[0].every((x) => typeof x === 'string') ||
            typeof c[1] !== 'string' ||
            typeof c[2] !== 'function'
          ) {
            errors.push(`evidence: case ${i} is not a valid [ids,name,fn] tuple`);
            return;
          }
          const [ids, name, fn] = c;
          for (const id of ids) {
            if (!registered.has(id)) {
              errors.push(`evidence: test ${JSON.stringify(name)} references unknown id ${id}`);
            }
          }
          let pass = true;
          let error;
          try {
            const r = fn();
            if (r && (typeof r === 'object' || typeof r === 'function') && typeof r.then === 'function') {
              pass = false;
              error = 'test returned a promise; tests must be synchronous';
            }
          } catch (e) {
            pass = false;
            error = e && e.message !== undefined ? String(e.message) : String(e);
          }
          const rec = { ids: ids.slice(), name, pass };
          if (!pass) rec.error = error;
          evidence.push(rec);
          if (pass) passed++;
        });
      }
    }
    const directlyPassed = new Set();
    for (const ev of evidence) if (ev.pass) for (const id of ev.ids) directlyPassed.add(id);
    for (const id of order) {
      if (registered.get(id).requires.length === 0 && !directlyPassed.has(id)) {
        warnings.push(`evidence: leaf ${id} has no passing directly linked evidence`);
      }
    }
  }

  const nodes = rawNodes.map((raw, i) => {
    const o = Object.assign({}, raw);
    const isFirst =
      raw !== null && typeof raw === 'object' && typeof raw.id === 'string' &&
      registered.has(raw.id) && registered.get(raw.id).index === i;
    o.anchors = isFirst ? accepted.get(raw.id) : [];
    o.closure = isFirst ? closures.get(raw.id) : [];
    return o;
  });

  return {
    title: spec.title === undefined ? null : spec.title,
    root: spec.root === undefined ? null : spec.root,
    nodes,
    scope: Array.isArray(map.scope) ? map.scope : [],
    stats: {
      nodes: order.length,
      anchors: acceptedCount,
      tokens: totTokens,
      covered: totCovered,
      shared: totShared,
      tests: evidence.length,
      passed,
    },
    files,
    evidence,
    errors,
    warnings,
  };
}

function pin(dir) {
  dir = path.resolve(dir == null ? process.cwd() : dir);
  const mapPath = path.join(dir, 'map.json');
  const map = JSON.parse(fs.readFileSync(mapPath, 'utf8'));
  const links = map && map.links;
  if (links && typeof links === 'object') {
    const cache = new Map();
    for (const list of Object.values(links)) {
      if (!Array.isArray(list)) continue;
      for (const a of list) {
        if (!a || typeof a !== 'object' || typeof a.file !== 'string') continue;
        if (!cache.has(a.file)) {
          let text = null;
          try {
            text = fs.readFileSync(path.join(dir, a.file), 'utf8');
          } catch (e) {
            text = null;
          }
          cache.set(a.file, text === null ? null : splitLines(text));
        }
        const lines = cache.get(a.file);
        if (lines === null) continue;
        if (!validRange(a.lines, lines.length)) continue;
        a.sha256 = fingerprint(rangeText(lines, a.lines[0], a.lines[1]));
      }
    }
  }
  fs.writeFileSync(mapPath, JSON.stringify(map, null, 2) + '\n');
  return map;
}

function why(dir, file, line) {
  dir = path.resolve(dir == null ? process.cwd() : dir);
  const report = audit(dir, { runTests: false });
  const rel = path.isAbsolute(file) ? path.relative(dir, file) : file;
  const target = normRel(rel);
  const known = report.nodes.filter((n) => n.closure.length > 0);
  const directIds = new Set();
  if (target !== null) {
    for (const n of known) {
      for (const a of n.anchors) {
        if (normRel(a.file) === target && a.lines[0] <= line && line <= a.lines[1]) {
          directIds.add(n.id);
          break;
        }
      }
    }
  }
  const direct = known.filter((n) => directIds.has(n.id));
  const dependent = known.filter(
    (n) => !directIds.has(n.id) && n.closure.some((c) => directIds.has(c))
  );
  return {
    direct: direct.map((n) => [n.id, n.rule]),
    dependent: dependent.map((n) => [n.id, n.rule]),
    errors: report.errors,
  };
}

function where(dir, id) {
  dir = path.resolve(dir == null ? process.cwd() : dir);
  const report = audit(dir, { runTests: false });
  const known = report.nodes.filter((n) => n.closure.length > 0);
  const node = known.find((n) => n.id === id);
  if (!node) throw new Error(`unknown definition id ${id}`);
  const members = new Set(node.closure);
  return known
    .filter((n) => members.has(n.id))
    .map((n) => ({ id: n.id, rule: n.rule, anchors: n.anchors }));
}

module.exports = { audit, pin };

function printJson(v) {
  process.stdout.write(JSON.stringify(v, null, 2) + '\n');
}

function main(argv) {
  const cmd = argv[0];
  const rest = argv.slice(1);
  switch (cmd) {
    case 'audit': {
      const report = audit(rest[0] ? rest[0] : process.cwd(), { runTests: true });
      const out = Object.assign({}, report, {
        files: report.files.map((f) => {
          const c = Object.assign({}, f);
          delete c.source;
          return c;
        }),
      });
      printJson(out);
      process.exitCode = report.errors.length ? 1 : 0;
      return;
    }
    case 'pin': {
      pin(rest[0] ? rest[0] : process.cwd());
      return;
    }
    case 'why': {
      let d, f, l;
      if (rest.length >= 3) [d, f, l] = rest;
      else if (rest.length === 2) {
        d = process.cwd();
        [f, l] = rest;
      } else throw new Error('usage: why [DIR] FILE LINE');
      const n = Number(l);
      if (!Number.isInteger(n) || n < 1) throw new Error(`invalid line ${l}`);
      const res = why(d, f, n);
      printJson(res);
      process.exitCode = res.errors.length ? 1 : 0;
      return;
    }
    case 'where': {
      let d, s;
      if (rest.length >= 2) [d, s] = rest;
      else if (rest.length === 1) {
        d = process.cwd();
        s = rest[0];
      } else throw new Error('usage: where [DIR] SPEC');
      printJson(where(d, s));
      return;
    }
    default:
      throw new Error('usage: node lab.cjs audit|pin|why|where [DIR] ...');
  }
}

if (require.main === module) {
  try {
    main(process.argv.slice(2));
  } catch (e) {
    const msg = e && e.message !== undefined ? e.message : String(e);
    process.stderr.write(`error: ${msg}\n`);
    process.exitCode = 1;
  }
}
