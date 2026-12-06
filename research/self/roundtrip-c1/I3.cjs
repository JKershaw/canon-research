'use strict';
// canon engine: audits spec/map/evidence/source consistency.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

// ---------- shared helpers ----------

let acornModule = null;
function getAcorn() {
  // Lazy load; on failure stays null so a later call retries.
  if (!acornModule) {
    acornModule = require(path.join(__dirname, 'vendor', 'acorn.cjs'));
  }
  return acornModule;
}

function errMsg(e) {
  return e && e.message !== undefined ? e.message : String(e);
}

function splitLines(text) {
  return text.split('\n');
}

function validRange(r, lineCount) {
  return (
    Array.isArray(r) &&
    r.length === 2 &&
    Number.isInteger(r[0]) &&
    Number.isInteger(r[1]) &&
    r[0] >= 1 &&
    r[0] <= r[1] &&
    r[1] <= lineCount
  );
}

function rangeText(lines, a, b) {
  return lines.slice(a - 1, b).join('\n');
}

function sha256(text) {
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

function cmpNames(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

function loadJson(file, label, errors) {
  let v;
  try {
    v = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (e) {
    errors.push(`${label}: cannot load: ${errMsg(e)}`);
    v = {};
  }
  if (!v) v = {};
  return v;
}

// ---------- audit ----------

function audit(dir, { runTests = true } = {}) {
  const root = path.resolve(dir == null ? process.cwd() : dir);
  const errors = [];
  const warnings = [];

  // Loading
  const spec = loadJson(path.join(root, 'spec.json'), 'spec.json', errors);
  const map = loadJson(path.join(root, 'map.json'), 'map.json', errors);

  // Definitions
  let rawNodes = spec.nodes;
  if (!Array.isArray(rawNodes)) {
    errors.push('spec.json: nodes must be an array');
    rawNodes = [];
  }
  const registry = new Map(); // id -> { index, requires, raw }
  const order = [];
  const indexToId = new Map();
  const rules = new Map(); // normalized rule -> id
  rawNodes.forEach((raw, i) => {
    if (raw === null || typeof raw !== 'object' || typeof raw.id !== 'string' || raw.id === '') {
      errors.push(`spec.json: node ${i} has no valid id`);
      return;
    }
    const id = raw.id;
    if (registry.has(id)) {
      errors.push(`spec.json: duplicate id ${id}`);
      return;
    }
    const entry = { index: i, requires: [], raw };
    registry.set(id, entry);
    order.push(id);
    indexToId.set(i, id);

    const nr = typeof raw.rule === 'string' ? normRule(raw.rule) : '';
    if (nr === '') {
      errors.push(`spec.json: empty rule for ${id}`);
    } else if (rules.has(nr)) {
      errors.push(`spec.json: duplicate rule for ${id} and ${rules.get(nr)}`);
    } else {
      rules.set(nr, id);
    }

    if (raw.requires !== undefined) {
      if (!Array.isArray(raw.requires)) {
        errors.push(`spec.json: requires of ${id} must be an array`);
      } else {
        entry.requires = raw.requires;
      }
    }
  });
  const isKnown = (r) => typeof r === 'string' && registry.has(r);

  // Scope
  let scopeRaw = map.scope;
  const scopeList = Array.isArray(scopeRaw) ? scopeRaw : [];
  if (!Array.isArray(scopeRaw)) errors.push('map.json: scope must be an array');
  const declared = new Set();
  const loaded = new Map(); // name -> file record (insertion = scope order)
  for (const entry of scopeList) {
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
      source = fs.readFileSync(path.join(root, name), 'utf8');
    } catch (e) {
      errors.push(`scope: cannot read ${name}: ${errMsg(e)}`);
      continue;
    }
    const lines = splitLines(source);
    const rec = { name, source, lines, lineCount: lines.length, tokens: [] };
    try {
      const acorn = getAcorn();
      const opts = { ecmaVersion: 'latest', sourceType: 'script', locations: true };
      acorn.parse(source, opts);
      const toks = [];
      for (const t of acorn.tokenizer(source, opts)) {
        toks.push({ start: t.loc.start.line, end: t.loc.end.line, owners: new Set() });
      }
      rec.tokens = toks;
    } catch (e) {
      errors.push(`scope: syntax error in ${name}: ${errMsg(e)}`);
      rec.tokens = [];
    }
    loaded.set(name, rec);
  }

  // Undeclared JavaScript files
  const walk = (abs, relParts) => {
    let entries;
    try {
      entries = fs.readdirSync(abs, { withFileTypes: true });
    } catch (e) {
      return;
    }
    entries.sort((a, b) => cmpNames(a.name, b.name));
    for (const ent of entries) {
      if (ent.isSymbolicLink()) continue;
      const parts = relParts.concat(ent.name);
      if (ent.isDirectory()) {
        if (ent.name === 'node_modules' || ent.name.startsWith('.')) continue;
        walk(path.join(abs, ent.name), parts);
      } else if (ent.isFile()) {
        const ext = path.extname(ent.name);
        if (ext !== '.js' && ext !== '.cjs' && ext !== '.mjs') continue;
        const rel = parts.join('/');
        if (rel === 'cases.cjs') continue;
        if (!declared.has(rel)) errors.push(`scope: undeclared JavaScript file ${rel}`);
      }
    }
  };
  walk(root, []);

  // Closure
  const closures = new Map();
  for (const id of order) {
    const seen = new Set([id]);
    const stack = [id];
    while (stack.length) {
      const u = stack.pop();
      for (const r of registry.get(u).requires) {
        if (isKnown(r) && !seen.has(r)) {
          seen.add(r);
          stack.push(r);
        }
      }
    }
    closures.set(id, order.filter((x) => seen.has(x)));
  }
  for (const id of order) {
    for (const r of registry.get(id).requires) {
      if (!isKnown(r)) errors.push(`closure: ${id} requires unknown id ${JSON.stringify(r)}`);
    }
  }
  {
    const visited = new Set();
    const onStack = [];
    const dfs = (u) => {
      visited.add(u);
      onStack.push(u);
      for (const r of registry.get(u).requires) {
        if (!isKnown(r)) continue;
        const pos = onStack.indexOf(r);
        if (pos !== -1) {
          errors.push(`closure: cycle ${onStack.slice(pos).concat(r).join(' -> ')}`);
        } else if (!visited.has(r)) {
          dfs(r);
        }
      }
      onStack.pop();
    };
    for (const id of order) if (!visited.has(id)) dfs(id);
  }
  if (typeof spec.root !== 'string' || !registry.has(spec.root)) {
    errors.push(`closure: unknown root ${JSON.stringify(spec.root)}`);
  } else {
    const reach = new Set(closures.get(spec.root));
    for (const id of order) {
      if (!reach.has(id)) errors.push(`closure: ${id} is unreachable from root ${spec.root}`);
    }
  }

  // Anchors
  let links = map.links;
  if (links === undefined) {
    links = {};
  } else if (!isPlainObject(links)) {
    errors.push('map.json: links must be an object');
    links = {};
  }
  const anchorsById = new Map();
  let anchorCount = 0;
  for (const id of Object.keys(links)) {
    if (!registry.has(id)) errors.push(`anchors: link for unknown id ${id}`);
    const list = links[id];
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
      if (!validRange(a.lines, rec.lineCount)) {
        errors.push(`${label} invalid line range ${JSON.stringify(a.lines)} in ${name}`);
        return;
      }
      const [s, e] = a.lines;
      const fp = sha256(rangeText(rec.lines, s, e));
      if (a.sha256 !== fp) {
        errors.push(`${label} fingerprint mismatch for ${name}:${s}-${e}`);
        return;
      }
      const inside = [];
      for (const t of rec.tokens) {
        const isInside = t.start >= s && t.end <= e;
        if (isInside) {
          inside.push(t);
        } else if (t.end >= s && t.start <= e) {
          errors.push(`${label} splits a token in ${name}:${s}-${e}`);
          return;
        }
      }
      for (const t of inside) t.owners.add(id);
      if (!anchorsById.has(id)) anchorsById.set(id, []);
      anchorsById.get(id).push({ file: a.file, lines: [s, e], sha256: fp });
      anchorCount++;
    });
  }
  for (const id of order) {
    if (!closures.get(id).some((x) => anchorsById.has(x))) {
      errors.push(`anchors: ${id} has no anchor in its dependency closure`);
    }
  }

  // Coverage
  const files = [];
  const totals = { tokens: 0, covered: 0, shared: 0 };
  for (const rec of loaded.values()) {
    let covered = 0;
    let shared = 0;
    const missing = new Set();
    for (const t of rec.tokens) {
      if (t.owners.size >= 1) covered++;
      else missing.add(t.start);
      if (t.owners.size >= 2) shared++;
    }
    files.push({
      name: rec.name,
      source: rec.source,
      tokens: rec.tokens.length,
      covered,
      shared,
      missing: Array.from(missing).sort((a, b) => a - b),
    });
    totals.tokens += rec.tokens.length;
    totals.covered += covered;
    totals.shared += shared;
  }

  // Evidence
  const evidence = [];
  if (runTests) {
    const casesPath = path.join(root, 'cases.cjs');
    try {
      delete require.cache[require.resolve(casesPath)];
    } catch (e) {
      // not resolvable; ignore
    }
    let ok = true;
    let exp;
    try {
      exp = require(casesPath);
    } catch (e) {
      ok = false;
      errors.push(`evidence: cannot load cases.cjs: ${errMsg(e)}`);
    }
    if (ok && exp !== null) {
      if (!Array.isArray(exp)) {
        errors.push('evidence: cases.cjs must export an array');
      } else {
        exp.forEach((c, i) => {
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
            if (!registry.has(id)) {
              errors.push(`evidence: test ${JSON.stringify(name)} references unknown id ${id}`);
            }
          }
          let error;
          let pass = true;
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
          const recd = { ids: ids.slice(), name, pass };
          if (!pass) recd.error = error;
          evidence.push(recd);
        });
      }
    }
    for (const id of order) {
      if (registry.get(id).requires.length !== 0) continue;
      if (!evidence.some((ev) => ev.pass && ev.ids.includes(id))) {
        warnings.push(`evidence: leaf ${id} has no passing directly linked evidence`);
      }
    }
  }

  // Report
  const nodes = rawNodes.map((raw, i) => {
    const out = Object.assign({}, raw);
    const id = indexToId.get(i);
    if (id !== undefined) {
      out.anchors = anchorsById.get(id) || [];
      out.closure = closures.get(id);
    } else {
      out.anchors = [];
      out.closure = [];
    }
    return out;
  });

  return {
    title: spec.title === undefined ? null : spec.title,
    root: spec.root === undefined ? null : spec.root,
    nodes,
    scope: Array.isArray(scopeRaw) ? scopeRaw : [],
    stats: {
      nodes: order.length,
      anchors: anchorCount,
      tokens: totals.tokens,
      covered: totals.covered,
      shared: totals.shared,
      tests: evidence.length,
      passed: evidence.filter((e) => e.pass).length,
    },
    files,
    evidence,
    errors,
    warnings,
  };
}

// ---------- pin ----------

function pin(dir) {
  const root = path.resolve(dir == null ? process.cwd() : dir);
  const mapPath = path.join(root, 'map.json');
  const map = JSON.parse(fs.readFileSync(mapPath, 'utf8'));
  const links = map != null ? map.links : undefined;
  if (links && typeof links === 'object') {
    const cache = new Map();
    for (const key of Object.keys(links)) {
      const list = links[key];
      if (!Array.isArray(list)) continue;
      for (const a of list) {
        if (!a || typeof a !== 'object' || typeof a.file !== 'string') continue;
        if (!cache.has(a.file)) {
          let lines = null;
          try {
            lines = splitLines(fs.readFileSync(path.join(root, a.file), 'utf8'));
          } catch (e) {
            lines = null;
          }
          cache.set(a.file, lines);
        }
        const lines = cache.get(a.file);
        if (!lines) continue;
        if (!validRange(a.lines, lines.length)) continue;
        a.sha256 = sha256(rangeText(lines, a.lines[0], a.lines[1]));
      }
    }
  }
  fs.writeFileSync(mapPath, JSON.stringify(map, null, 2) + '\n');
  return map;
}

// ---------- why / where (internal) ----------

function knownNodes(report) {
  return report.nodes.filter((n) => n.closure.length > 0);
}

function why(dir, file, line) {
  const root = path.resolve(dir == null ? process.cwd() : dir);
  const report = audit(root, { runTests: false });
  const rel = typeof file === 'string' && path.isAbsolute(file) ? path.relative(root, file) : file;
  const target = normRel(rel);
  const known = knownNodes(report);
  const directIds = new Set();
  if (target !== null) {
    for (const n of known) {
      if (n.anchors.some((a) => normRel(a.file) === target && a.lines[0] <= line && line <= a.lines[1])) {
        directIds.add(n.id);
      }
    }
  }
  const direct = [];
  const dependent = [];
  for (const n of known) {
    if (directIds.has(n.id)) direct.push([n.id, n.rule]);
    else if (n.closure.some((x) => directIds.has(x))) dependent.push([n.id, n.rule]);
  }
  return { direct, dependent, errors: report.errors };
}

function where(dir, id) {
  const report = audit(dir, { runTests: false });
  const known = knownNodes(report);
  const node = known.find((n) => n.id === id);
  if (!node) throw new Error(`unknown definition id ${id}`);
  const byId = new Map(known.map((n) => [n.id, n]));
  return node.closure
    .filter((x) => byId.has(x))
    .map((x) => {
      const n = byId.get(x);
      return { id: n.id, rule: n.rule, anchors: n.anchors };
    });
}

module.exports = { audit, pin };

// ---------- CLI ----------

if (require.main === module) {
  const out = (v) => process.stdout.write(JSON.stringify(v, null, 2) + '\n');
  try {
    const [cmd, ...rest] = process.argv.slice(2);
    if (cmd === 'audit') {
      const d = typeof rest[0] === 'string' && rest[0] !== '' ? rest[0] : process.cwd();
      const report = audit(d, { runTests: true });
      report.files = report.files.map((f) => {
        const c = Object.assign({}, f);
        delete c.source;
        return c;
      });
      out(report);
      process.exitCode = report.errors.length ? 1 : 0;
    } else if (cmd === 'pin') {
      const d = typeof rest[0] === 'string' && rest[0] !== '' ? rest[0] : process.cwd();
      pin(d);
    } else if (cmd === 'why') {
      let d, file, lineArg;
      if (rest.length >= 3) [d, file, lineArg] = rest;
      else if (rest.length === 2) {
        d = process.cwd();
        [file, lineArg] = rest;
      } else throw new Error('usage: why [DIR] FILE LINE');
      const n = Number(lineArg);
      if (!Number.isInteger(n) || n < 1) throw new Error(`invalid line ${lineArg}`);
      const res = why(d === '' ? process.cwd() : d, file, n);
      out(res);
      process.exitCode = res.errors.length ? 1 : 0;
    } else if (cmd === 'where') {
      let d, id;
      if (rest.length >= 2) [d, id] = rest;
      else if (rest.length === 1) {
        d = process.cwd();
        id = rest[0];
      } else throw new Error('usage: where [DIR] SPEC');
      out(where(d === '' ? process.cwd() : d, id));
      process.exitCode = 0;
    } else {
      throw new Error('usage: node lab.cjs audit|pin|why|where [DIR] ...');
    }
  } catch (e) {
    process.stderr.write(`error: ${errMsg(e)}\n`);
    process.exitCode = 1;
  }
}
