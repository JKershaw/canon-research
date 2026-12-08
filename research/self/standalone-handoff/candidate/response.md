Canon v8 is implemented below as a single Node.js CommonJS file, `lab.cjs`. It uses Acorn 8.15.0 as the parser and tokenizer, and it provides both the `canon` command and the synchronous `{audit, pin}` exports. I have not run it, so I have not confirmed the sample walkthrough figures (two nodes, one anchor, six of six tokens covered, one passing test).

## Files

### `package.json`

```json
{
  "name": "canon",
  "version": "8.0.0",
  "private": true,
  "description": "Canon v8 research engine",
  "main": "lab.cjs",
  "bin": { "canon": "lab.cjs" },
  "engines": { "node": ">=18" },
  "dependencies": { "acorn": "8.15.0" }
}
```

### `lab.cjs`

```js
#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const acorn = require('acorn');

const SOURCE_EXT = /\.(?:js|cjs|mjs)$/i;

// ---------------------------------------------------------------- helpers

function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function errMsg(e) {
  return e && typeof e.message === 'string' ? e.message : String(e);
}

function sha256(text) {
  return crypto.createHash('sha256').update(text, 'utf8').digest('hex');
}

function splitLines(source) {
  return source.split('\n');
}

function validRange(lines, count) {
  return Array.isArray(lines) && lines.length === 2 &&
    Number.isInteger(lines[0]) && Number.isInteger(lines[1]) &&
    lines[0] >= 1 && lines[0] <= lines[1] && lines[1] <= count;
}

function fingerprint(sourceLines, start, end) {
  return sha256(sourceLines.slice(start - 1, end).join('\n'));
}

function normalizeRel(p) {
  if (typeof p !== 'string') return { error: 'path is not a string' };
  if (p.length === 0) return { error: 'empty path' };
  const s = p.replace(/\\/g, '/');
  if (s.startsWith('/')) return { error: 'absolute path' };
  if (/^[A-Za-z]:/.test(s)) return { error: 'drive-prefixed path' };
  const n = path.posix.normalize(s);
  if (n === '.' || n === './') return { error: 'path names the subject directory itself' };
  if (n === '..' || n.startsWith('../')) return { error: 'path escapes the subject directory' };
  return { path: n };
}

function readJson(file, label, errors) {
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (e) {
    errors.push(`${label}: cannot read file (${e.code || errMsg(e)})`);
    return undefined;
  }
  try {
    return JSON.parse(text);
  } catch (e) {
    errors.push(`${label}: malformed JSON (${errMsg(e)})`);
    return undefined;
  }
}

// ---------------------------------------------------------------- definitions

function indexDefinitions(spec, errors) {
  const index = new Map();      // id -> {id, rule, requires, leaf}
  const order = [];             // indexed ids in declaration order
  const reportNodes = [];       // {node, id|null}
  if (spec === undefined) return { index, order, reportNodes, title: null, root: null };
  if (!isPlainObject(spec)) {
    errors.push('spec.json: expected a JSON object');
    return { index, order, reportNodes, title: null, root: null };
  }
  if (typeof spec.title !== 'string') errors.push('spec.json: "title" must be a string');
  if (typeof spec.root !== 'string') errors.push('spec.json: "root" must be a string');
  let nodes = spec.nodes;
  if (!Array.isArray(nodes)) {
    errors.push('spec.json: "nodes" must be an array');
    nodes = [];
  }
  const ruleSeen = new Map();
  nodes.forEach((node, i) => {
    if (!isPlainObject(node)) {
      errors.push(`spec.json: node ${i} is not an object`);
      return;
    }
    const entry = { node, id: null };
    reportNodes.push(entry);
    const label = typeof node.id === 'string' ? `node ${i} ("${node.id}")` : `node ${i}`;

    let validId = false;
    if (typeof node.id !== 'string') errors.push(`spec.json: ${label} has a non-string id`);
    else if (node.id.trim() === '') errors.push(`spec.json: ${label} has an empty or whitespace-only id`);
    else if (index.has(node.id)) errors.push(`spec.json: duplicate id "${node.id}" at ${label}`);
    else validId = true;

    if (typeof node.rule !== 'string') {
      errors.push(`spec.json: ${label} has a non-string rule`);
    } else {
      const norm = node.rule.trim().replace(/\s+/g, ' ').toLowerCase();
      if (norm === '') errors.push(`spec.json: ${label} has an empty rule`);
      else if (ruleSeen.has(norm)) errors.push(`spec.json: ${label} duplicates the rule text of ${ruleSeen.get(norm)}`);
      else ruleSeen.set(norm, label);
    }

    const requires = [];
    if (!Array.isArray(node.requires)) {
      errors.push(`spec.json: ${label} "requires" must be an array`);
    } else {
      node.requires.forEach((r, j) => {
        if (typeof r !== 'string') errors.push(`spec.json: ${label} requires[${j}] is not a string`);
        else requires.push(r);
      });
    }

    if (validId) {
      entry.id = node.id;
      index.set(node.id, {
        id: node.id,
        rule: node.rule,
        requires,
        leaf: Array.isArray(node.requires) && node.requires.length === 0,
      });
      order.push(node.id);
    }
  });
  return {
    index, order, reportNodes,
    title: spec.title === undefined ? null : spec.title,
    root: spec.root === undefined ? null : spec.root,
  };
}

// ---------------------------------------------------------------- closure

function computeGraph(index, order, root, errors) {
  for (const id of order) {
    const reported = new Set();
    for (const dep of index.get(id).requires) {
      if (!index.has(dep) && !reported.has(dep)) {
        reported.add(dep);
        errors.push(`spec.json: "${id}" requires unknown id "${dep}"`);
      }
    }
  }

  const closures = new Map();
  for (const id of order) {
    const visited = new Set([id]);
    const queue = [id];
    while (queue.length) {
      const cur = queue.shift();
      for (const dep of index.get(cur).requires) {
        if (index.has(dep) && !visited.has(dep)) {
          visited.add(dep);
          queue.push(dep);
        }
      }
    }
    closures.set(id, [...visited]);
  }

  // cycle detection (tri-colour DFS)
  const state = new Map();
  const stack = [];
  const cycleKeys = new Set();
  const visit = (id) => {
    state.set(id, 1);
    stack.push(id);
    for (const dep of new Set(index.get(id).requires)) {
      if (!index.has(dep)) continue;
      if (state.get(dep) === 1) {
        const cyc = stack.slice(stack.indexOf(dep));
        let minAt = 0;
        cyc.forEach((v, k) => { if (v < cyc[minAt]) minAt = k; });
        const rotated = cyc.slice(minAt).concat(cyc.slice(0, minAt));
        const key = JSON.stringify(rotated);
        if (!cycleKeys.has(key)) {
          cycleKeys.add(key);
          errors.push(`spec.json: dependency cycle ${cyc.concat(dep).map((v) => `"${v}"`).join(' -> ')}`);
        }
      } else if (!state.has(dep)) {
        visit(dep);
      }
    }
    stack.pop();
    state.set(id, 2);
  };
  for (const id of order) if (!state.has(id)) visit(id);

  if (typeof root === 'string') {
    if (!index.has(root)) {
      errors.push(`spec.json: unknown root "${root}"`);
    } else {
      const reach = new Set(closures.get(root));
      for (const id of order) {
        if (!reach.has(id)) errors.push(`spec.json: "${id}" is unreachable from root "${root}"`);
      }
    }
  }
  return closures;
}

// ---------------------------------------------------------------- scope and source

function discover(rootDir, rel, out, errors) {
  let entries;
  try {
    entries = fs.readdirSync(rel ? path.join(rootDir, rel) : rootDir, { withFileTypes: true });
  } catch (e) {
    errors.push(`discovery: cannot read directory "${rel || '.'}" (${e.code || errMsg(e)})`);
    return;
  }
  entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  for (const ent of entries) {
    const r = rel ? `${rel}/${ent.name}` : ent.name;
    if (ent.isDirectory()) {
      discover(rootDir, r, out, errors);
    } else if (SOURCE_EXT.test(ent.name)) {
      let isFile = ent.isFile();
      if (!isFile && ent.isSymbolicLink()) {
        try { isFile = fs.statSync(path.join(rootDir, r)).isFile(); } catch { isFile = false; }
      }
      if (isFile) out.push(r);
    }
  }
}

function analyzeSource(name, source, sourceType, errors) {
  const opts = { ecmaVersion: 'latest', sourceType, locations: true };
  let parseFailed = false;
  try {
    acorn.parse(source, opts);
  } catch (e) {
    parseFailed = true;
    errors.push(`${name}: syntax error in ${sourceType} mode: ${errMsg(e)}`);
  }
  const tokens = [];
  try {
    for (const t of acorn.tokenizer(source, { ...opts })) {
      tokens.push({ start: t.loc.start.line, end: t.loc.end.line });
    }
  } catch (e) {
    if (!parseFailed) errors.push(`${name}: tokenizer error in ${sourceType} mode: ${errMsg(e)}`);
  }
  return tokens;
}

// ---------------------------------------------------------------- evidence

function clearSubjectCache(rootDir) {
  let real = rootDir;
  try { real = fs.realpathSync(rootDir); } catch { /* keep */ }
  const prefixes = [rootDir + path.sep, real + path.sep];
  for (const key of Object.keys(require.cache)) {
    if (key === __filename) continue;
    if (prefixes.some((p) => key.startsWith(p))) delete require.cache[key];
  }
}

function runEvidence(rootDir, index, order, errors, warnings) {
  const results = [];
  const casesPath = path.join(rootDir, 'cases.cjs');
  let cases;
  try {
    clearSubjectCache(rootDir);
    cases = require(casesPath);
  } catch (e) {
    errors.push(`cases.cjs: failed to load (${errMsg(e)})`);
  }
  if (cases !== undefined && !Array.isArray(cases)) {
    errors.push('cases.cjs: export must be an array of [ids, name, fn] tuples');
    cases = undefined;
  }
  const passedIds = new Set();
  (cases || []).forEach((tuple, i) => {
    const label = `cases.cjs: case ${i}`;
    if (!Array.isArray(tuple) || tuple.length !== 3) {
      errors.push(`${label} is not an [ids, name, fn] tuple`);
      return;
    }
    const [ids, name, fn] = tuple;
    let ok = true;
    if (!Array.isArray(ids) || !ids.every((x) => typeof x === 'string')) {
      errors.push(`${label}: ids must be an array of strings`);
      ok = false;
    }
    if (typeof name !== 'string') {
      errors.push(`${label}: name must be a string`);
      ok = false;
    }
    if (typeof fn !== 'function') {
      errors.push(`${label}: fn must be a function`);
      ok = false;
    }
    if (!ok) return;
    for (const id of ids) {
      if (!index.has(id)) errors.push(`${label} ("${name}") references unknown id "${id}"`);
    }
    const record = { ids: [...ids], name, pass: true };
    try {
      const ret = fn();
      if (ret && typeof ret.then === 'function') {
        if (typeof ret.catch === 'function') ret.catch(() => {});
        throw new Error('case returned a promise; evidence functions must be synchronous');
      }
    } catch (e) {
      record.pass = false;
      record.error = errMsg(e);
      errors.push(`evidence failed: "${name}" [${ids.join(', ')}]: ${record.error}`);
    }
    if (record.pass) ids.forEach((id) => passedIds.add(id));
    results.push(record);
  });
  for (const id of order) {
    if (index.get(id).leaf && !passedIds.has(id)) {
      warnings.push(`leaf "${id}" has no passing test linked directly to it`);
    }
  }
  return results;
}

// ---------------------------------------------------------------- audit

function runAudit(dir, runTests) {
  const rootDir = path.resolve(dir === undefined || dir === null ? '.' : String(dir));
  const errors = [];
  const warnings = [];

  let isDir = false;
  try { isDir = fs.statSync(rootDir).isDirectory(); } catch { isDir = false; }
  if (!isDir) errors.push(`subject directory not found: ${rootDir}`);

  // definitions and graph
  const spec = readJson(path.join(rootDir, 'spec.json'), 'spec.json', errors);
  const defs = indexDefinitions(spec, errors);
  const { index, order } = defs;
  const closures = computeGraph(index, order, defs.root, errors);

  // map and scope
  let map = readJson(path.join(rootDir, 'map.json'), 'map.json', errors);
  if (map !== undefined && !isPlainObject(map)) {
    errors.push('map.json: expected a JSON object');
    map = undefined;
  }
  const scope = [];
  const scopeSet = new Set();
  if (map !== undefined) {
    if (!Array.isArray(map.scope)) {
      errors.push('map.json: "scope" must be an array');
    } else {
      map.scope.forEach((entry, i) => {
        const n = normalizeRel(entry);
        if (n.error) errors.push(`map.json: scope[${i}] ${JSON.stringify(entry)}: ${n.error}`);
        else if (!scopeSet.has(n.path)) { scopeSet.add(n.path); scope.push(n.path); }
      });
    }
  }

  // source types
  const sourceTypes = new Map();
  if (map !== undefined && map.sourceTypes !== undefined) {
    if (!isPlainObject(map.sourceTypes)) {
      errors.push('map.json: "sourceTypes" must be an object');
    } else {
      for (const [key, value] of Object.entries(map.sourceTypes)) {
        if (!scopeSet.has(key)) {
          errors.push(`map.json: sourceTypes key "${key}" is not an exact normalized scoped path`);
        } else if (value !== 'script' && value !== 'module') {
          errors.push(`map.json: sourceTypes["${key}"] must be "script" or "module"`);
        } else {
          sourceTypes.set(key, value);
        }
      }
    }
  }

  // read and tokenize scoped files
  const fileInfo = new Map();
  for (const name of scope) {
    let source;
    try {
      source = fs.readFileSync(path.join(rootDir, name), 'utf8');
    } catch (e) {
      errors.push(`scope: cannot read scoped file "${name}" (${e.code || errMsg(e)})`);
      continue;
    }
    const sourceType = sourceTypes.get(name) || 'script';
    const tokens = analyzeSource(name, source, sourceType, errors);
    const lines = splitLines(source);
    fileInfo.set(name, {
      name, source, lines, tokens,
      owners: tokens.map(() => new Set()),
    });
  }

  // discovery of undeclared JavaScript files
  if (isDir) {
    const found = [];
    discover(rootDir, '', found, errors);
    for (const f of found) {
      if (f === 'cases.cjs') continue;
      if (!scopeSet.has(f)) errors.push(`scope: undeclared JavaScript file "${f}"`);
    }
  }

  // anchors
  const anchorsById = new Map(order.map((id) => [id, []]));
  let acceptedCount = 0;
  if (map !== undefined) {
    if (!isPlainObject(map.links)) {
      errors.push('map.json: "links" must be an object');
    } else {
      for (const [id, list] of Object.entries(map.links)) {
        if (!index.has(id)) {
          errors.push(`map.json: links reference unknown definition "${id}"`);
          continue;
        }
        if (!Array.isArray(list)) {
          errors.push(`map.json: links["${id}"] must be an array`);
          continue;
        }
        list.forEach((a, k) => {
          const label = `map.json: anchor ${k} of "${id}"`;
          if (!isPlainObject(a)) { errors.push(`${label} is not an object`); return; }
          const n = normalizeRel(a.file);
          if (n.error) { errors.push(`${label}: file ${JSON.stringify(a.file)}: ${n.error}`); return; }
          const info = fileInfo.get(n.path);
          if (!info) { errors.push(`${label}: "${n.path}" is not a readable scoped file`); return; }
          if (!validRange(a.lines, info.lines.length)) {
            errors.push(`${label}: invalid line range ${JSON.stringify(a.lines)} for "${n.path}" (${info.lines.length} lines)`);
            return;
          }
          const [s, e] = a.lines;
          const actual = fingerprint(info.lines, s, e);
          if (typeof a.sha256 !== 'string' || a.sha256 !== actual) {
            errors.push(`${label}: stale or missing fingerprint for ${n.path}:${s}-${e}`);
            return;
          }
          const contained = [];
          let straddles = false;
          info.tokens.forEach((t, ti) => {
            if (t.start >= s && t.end <= e) contained.push(ti);
            else if (t.start <= e && t.end >= s) straddles = true;
          });
          if (straddles) {
            errors.push(`${label}: range ${n.path}:${s}-${e} cuts through a token that extends beyond it`);
            return;
          }
          if (contained.length === 0) {
            errors.push(`${label}: range ${n.path}:${s}-${e} contains no complete token`);
            return;
          }
          for (const ti of contained) info.owners[ti].add(id);
          anchorsById.get(id).push({ file: n.path, lines: [s, e], sha256: a.sha256 });
          acceptedCount++;
        });
      }
    }
  }

  for (const id of order) {
    if (!closures.get(id).some((c) => anchorsById.get(c).length > 0)) {
      errors.push(`definition "${id}" has no accepted anchor of its own or in its dependency closure`);
    }
  }

  // coverage
  const files = [];
  let totalTokens = 0, totalCovered = 0, totalShared = 0;
  for (const name of scope) {
    const info = fileInfo.get(name);
    if (!info) continue;
    let covered = 0, shared = 0;
    const missing = new Set();
    info.tokens.forEach((t, ti) => {
      const n = info.owners[ti].size;
      if (n >= 1) covered++; else missing.add(t.start);
      if (n > 1) shared++;
    });
    const missingList = [...missing].sort((a, b) => a - b);
    if (missingList.length) {
      errors.push(`coverage: "${name}" has uncovered tokens starting on lines ${missingList.join(', ')}`);
    }
    totalTokens += info.tokens.length;
    totalCovered += covered;
    totalShared += shared;
    files.push({
      name, source: info.source, tokens: info.tokens.length,
      covered, shared, missing: missingList,
    });
  }

  // evidence
  const evidence = runTests ? runEvidence(rootDir, index, order, errors, warnings) : [];

  const report = {
    title: defs.title,
    root: defs.root,
    nodes: defs.reportNodes.map(({ node, id }) => ({
      ...node,
      anchors: id ? anchorsById.get(id).map((a) => ({ file: a.file, lines: [...a.lines], sha256: a.sha256 })) : [],
      closure: id ? [...closures.get(id)] : [],
    })),
    scope: [...scope],
    stats: {
      nodes: order.length,
      anchors: acceptedCount,
      tokens: totalTokens,
      covered: totalCovered,
      shared: totalShared,
      tests: evidence.length,
      passed: evidence.filter((r) => r.pass).length,
    },
    files,
    evidence,
    errors,
    warnings,
  };
  return { report, rootDir, index, order, closures, anchorsById, fileInfo };
}

function audit(dir, options) {
  const runTests = !(options && options.runTests !== undefined && !options.runTests);
  return runAudit(dir, runTests).report;
}

// ---------------------------------------------------------------- pin

function pin(dir) {
  const rootDir = path.resolve(dir === undefined || dir === null ? '.' : String(dir));
  const mapPath = path.join(rootDir, 'map.json');
  let text;
  try {
    text = fs.readFileSync(mapPath, 'utf8');
  } catch (e) {
    throw new Error(`pin: cannot read map.json in ${rootDir} (${e.code || errMsg(e)})`);
  }
  let map;
  try {
    map = JSON.parse(text);
  } catch (e) {
    throw new Error(`pin: malformed map.json (${errMsg(e)})`);
  }
  if (!isPlainObject(map)) throw new Error('pin: map.json must be a JSON object');

  const cache = new Map();
  const linesOf = (rel) => {
    if (!cache.has(rel)) {
      let lines = null;
      try { lines = splitLines(fs.readFileSync(path.join(rootDir, rel), 'utf8')); } catch { lines = null; }
      cache.set(rel, lines);
    }
    return cache.get(rel);
  };
  if (isPlainObject(map.links)) {
    for (const list of Object.values(map.links)) {
      if (!Array.isArray(list)) continue;
      for (const a of list) {
        if (!isPlainObject(a)) continue;
        const n = normalizeRel(a.file);
        if (n.error) continue;
        const lines = linesOf(n.path);
        if (!lines || !validRange(a.lines, lines.length)) continue;
        a.sha256 = fingerprint(lines, a.lines[0], a.lines[1]);
      }
    }
  }
  fs.writeFileSync(mapPath, JSON.stringify(map, null, 2) + '\n');
  return map;
}

// ---------------------------------------------------------------- queries

function why(dir, file, line) {
  const ctx = runAudit(dir, false);
  const errors = [...ctx.report.errors];
  const empty = { direct: [], dependent: [], errors };

  let rel = null;
  if (typeof file === 'string' && file.length > 0) {
    if (path.isAbsolute(file)) {
      let r = ctx.rootDir, f = file;
      try { r = fs.realpathSync(ctx.rootDir); } catch { /* keep */ }
      try { f = fs.realpathSync(file); } catch { f = path.resolve(file); }
      rel = path.relative(r, f);
    } else {
      rel = file;
    }
  }
  const n = rel === null ? { error: 'missing file' } : normalizeRel(rel);
  const info = n.path ? ctx.fileInfo.get(n.path) : undefined;
  if (!info) {
    errors.push(`why: ${JSON.stringify(file)} is not a readable scoped file`);
    return empty;
  }
  let num = NaN;
  if (typeof line === 'number') num = line;
  else if (typeof line === 'string' && /^\d+$/.test(line)) num = Number(line);
  if (!Number.isInteger(num) || num < 1 || num > info.lines.length) {
    errors.push(`why: invalid line ${JSON.stringify(line)} for "${n.path}" (${info.lines.length} lines)`);
    return empty;
  }
  const directIds = ctx.order.filter((id) =>
    ctx.anchorsById.get(id).some((a) => a.file === n.path && a.lines[0] <= num && num <= a.lines[1]));
  const directSet = new Set(directIds);
  const dependentIds = ctx.order.filter((id) => ctx.closures.get(id).some((c) => directSet.has(c)));
  const pair = (id) => [id, ctx.index.get(id).rule];
  return { direct: directIds.map(pair), dependent: dependentIds.map(pair), errors };
}

function where(dir, id) {
  const ctx = runAudit(dir, false);
  if (typeof id !== 'string' || !ctx.index.has(id)) {
    throw new Error(`where: unknown definition id ${JSON.stringify(id)}`);
  }
  const members = new Set(ctx.closures.get(id));
  return ctx.order.filter((x) => members.has(x)).map((x) => ({
    id: x,
    rule: ctx.index.get(x).rule,
    anchors: ctx.anchorsById.get(x).map((a) => ({ file: a.file, lines: [...a.lines], sha256: a.sha256 })),
  }));
}

// Exports are assigned before any CLI dispatch so evidence can require the engine.
module.exports = { audit, pin, why, where };

// ---------------------------------------------------------------- CLI

const USAGE = [
  'usage:',
  '  canon audit [DIR]',
  '  canon pin [DIR]',
  '  canon why [DIR] FILE LINE',
  '  canon where [DIR] ID',
].join('\n');

function main(argv) {
  const out = (v) => process.stdout.write(JSON.stringify(v, null, 2) + '\n');
  const usage = (msg) => {
    process.stderr.write(`canon: ${msg}\n${USAGE}\n`);
    return 1;
  };
  const [cmd, ...rest] = argv;
  try {
    switch (cmd) {
      case 'audit': {
        if (rest.length > 1) return usage('audit takes at most one argument');
        const report = audit(rest.length ? rest[0] : '.', { runTests: true });
        report.files = report.files.map(({ source, ...f }) => f);
        out(report);
        return report.errors.length ? 1 : 0;
      }
      case 'pin': {
        if (rest.length > 1) return usage('pin takes at most one argument');
        pin(rest.length ? rest[0] : '.');
        return 0;
      }
      case 'why': {
        let d, f, l;
        if (rest.length === 2) [d, f, l] = ['.', ...rest];
        else if (rest.length === 3) [d, f, l] = rest;
        else return usage('why takes [DIR] FILE LINE');
        const res = why(d, f, l);
        out(res);
        return res.errors.length ? 1 : 0;
      }
      case 'where': {
        let d, id;
        if (rest.length === 1) [d, id] = ['.', rest[0]];
        else if (rest.length === 2) [d, id] = rest;
        else return usage('where takes [DIR] ID');
        out(where(d, id));
        return 0;
      }
      default:
        return usage(cmd === undefined ? 'missing command' : `unknown command "${cmd}"`);
    }
  } catch (e) {
    process.stderr.write(`canon: ${errMsg(e)}\n`);
    return 1;
  }
}

if (require.main === module) {
  process.exitCode = main(process.argv.slice(2));
}
```

## How to invoke

```sh
npm install                    # installs acorn 8.15.0
node lab.cjs pin sample
node lab.cjs audit sample
node lab.cjs where sample stock
node lab.cjs why sample stock.cjs 1

npm link                       # optional: exposes `canon` on PATH
canon audit sample
```

Programmatic use:

```js
const { audit, pin } = require('./lab.cjs');
pin('sample');                                   // returns the updated map
const report = audit('sample');                  // runTests defaults to true
const structural = audit('sample', { runTests: false });
```

`why(dir, file, line)` and `where(dir, id)` are also exported. `where` throws on an unknown ID.

## Dependencies

- **Node.js ≥ 18:** uses `node:` builtins (`fs`, `path`, `crypto`).
- **acorn 8.15.0:** the only npm dependency, pinned exactly. It parses and tokenizes with `ecmaVersion: 'latest'`, `locations: true`, and `sourceType` chosen per file.

## Assumptions that affect compatibility

- **Line numbers:** token lines come from Acorn, which also treats CR, U+2028 and U+2029 as line breaks. Anchor lines and fingerprints split only on LF, as the spec requires. Files with lone CR or U+2028/U+2029 can therefore disagree between the two numberings. CRLF files agree.
- **Tokenizer errors:** if parsing fails, only the syntax error is reported. Tokens produced before a tokenizer failure are still counted. A tokenizer error is reported separately only when the parse succeeded.
- **Report `nodes`:** non-object node entries are reported as errors and left out of `nodes`. Nodes with duplicate or invalid IDs are listed with empty `anchors` and `closure`. Only the first validly identified node supplies the graph and query data.
- **Unknown root:** this is reported as an error, and the unreachable-node check is skipped in that case.
- **Evidence tuples:**
  - Each tuple must have exactly three elements.
  - Tuples that are structurally valid run even if they reference unknown IDs, which are still reported as errors.
  - A case that returns a promise is recorded as a failure, because cases must be synchronous.
- **Re-running evidence:** before loading `cases.cjs`, the engine clears the `require` cache for modules under the subject directory, except the engine's own file. Repeated audits in one process therefore see fresh source.
- **Evidence output:** anything a case writes to stdout will mix with the JSON from the `canon audit` command.
- **Discovery:**
  - Symlinked directories are not followed, which avoids loops.
  - Symlinked files are included.
  - Path containment is checked on normalized strings, so symlinks that point outside the subject are not detected.
  - Duplicate scope entries are silently collapsed to the first occurrence.
- **Paths in `why` and `pin`:**
  - A relative `FILE` in `why` is resolved against the subject directory, not the current working directory.
  - An absolute `FILE` is compared after `realpath`, which handles macOS `/var` → `/private/var`.
  - `pin` refreshes anchors for any readable file at a valid relative path, whether or not it is in `scope`.
- **Fingerprint comparison:** stored digests must exactly equal the lowercase hex digest.