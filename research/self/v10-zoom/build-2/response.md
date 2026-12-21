Canon is implemented here as one CommonJS file plus a `package.json`. I had no way to execute code in this session, so **it hasn't been run**. Try the sample walkthrough below before relying on it.

## `package.json`

```json
{
  "name": "canon-lab",
  "version": "10.0.0",
  "private": true,
  "description": "Canon v10 research engine",
  "main": "lab.cjs",
  "bin": { "canon": "lab.cjs" },
  "engines": { "node": ">=18" },
  "dependencies": { "acorn": "8.15.0" }
}
```

## `lab.cjs`

```js
#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { types } = require('node:util');
const acorn = require('acorn');

// Exported before anything else runs, so evidence can import the engine mid-audit.
module.exports = { audit, pin };

// ---------------------------------------------------------------- helpers

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isId = (v) => typeof v === 'string' && v.trim() !== '';
const show = (v) => {
  const text = JSON.stringify(v);
  return text === undefined ? String(v) : text;
};

function messageOf(error) {
  try {
    if (error && typeof error.message === 'string' && error.message) return error.message;
    return String(error);
  } catch {
    return 'unknown error';
  }
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

// ---------------------------------------------------------------- words

// Reads one definition file. Structural problems are returned, not thrown, so
// the subject's own spec can be checked as far as it is usable.
function loadDefinition(file) {
  const def = { file, key: null, title: null, root: null, nodes: [], ids: new Set(), rootIndex: -1 };
  const problems = [];
  let data;
  try {
    def.key = fs.realpathSync(file);
    data = readJson(file);
  } catch (error) {
    problems.push(`cannot read definition ${file}: ${messageOf(error)}`);
    return { def, problems };
  }
  if (!isObject(data)) {
    problems.push(`malformed definition ${file}: expected an object`);
    return { def, problems };
  }
  if (typeof data.title === 'string') def.title = data.title;
  else problems.push(`malformed definition ${file}: title must be a string`);
  if (typeof data.root === 'string') def.root = data.root;
  else problems.push(`malformed definition ${file}: root must be a string`);
  if (Array.isArray(data.nodes)) def.nodes = data.nodes;
  else problems.push(`malformed definition ${file}: nodes must be an array`);

  def.nodes.forEach((node, i) => {
    if (!isObject(node) || !isId(node.id)) return;
    def.ids.add(node.id);
    if (def.rootIndex < 0 && node.id === def.root) def.rootIndex = i;
  });
  return { def, problems };
}

// Joins a definition and everything it opens into one graph.
//
// An "instance" is one opening of one definition file:
//   { def, parent, opener, items, rootInner }
// An "entry" is one joined node. The root of an opened file has no entry of its
// own: it is folded into the entry of the node that opened it.
function joinDefinitions(specFile) {
  const errors = [];
  const entries = [];
  const index = new Map();
  const texts = new Map(); // normalized rule text -> { origin, id }

  const joinedId = (inst, id) => {
    if (!inst.opener) return id;
    return id === inst.def.root ? inst.opener.id : `${inst.opener.id}/${id}`;
  };

  function readRequires(entry, inst, raw) {
    if (!Array.isArray(raw.requires)) {
      errors.push(`requires of ${show(entry.id)} must be an array of strings`);
      return [];
    }
    const deps = [];
    for (const id of raw.requires) {
      if (typeof id !== 'string') {
        errors.push(`requires of ${show(entry.id)} contains a non-string: ${show(id)}`);
        continue;
      }
      const known = inst.def.ids.has(id);
      if (!known) errors.push(`unknown dependency ${show(id)} required by ${show(entry.id)}`);
      deps.push({ id, joined: joinedId(inst, id), known });
    }
    return deps;
  }

  function checkRule(entry, raw, origin) {
    if (typeof raw.rule !== 'string') {
      errors.push(`rule of ${show(entry.id)} must be a string`);
      return;
    }
    const text = raw.rule.trim().replace(/\s+/g, ' ').toLowerCase();
    if (text === '') {
      errors.push(`empty rule: ${show(entry.id)}`);
      return;
    }
    const first = texts.get(text);
    if (!first) texts.set(text, { origin, id: entry.id });
    else if (first.origin !== origin) {
      errors.push(`duplicate rule text: ${show(entry.id)} repeats ${show(first.id)}`);
    }
  }

  function openDefinition(entry, inst, raw, stack) {
    const fail = (message) => {
      entry.openError = `${show(entry.id)}: ${message}`;
      errors.push(entry.openError);
      return null;
    };
    const target = raw.opens;
    if (Object.hasOwn(raw, 'rule')) {
      if (typeof raw.rule === 'string') entry.rule = raw.rule;
      return fail('a node cannot have both rule and opens');
    }
    if (typeof target !== 'string' || target.trim() === '' || target.includes('\\') ||
        target.startsWith('/') || /^[A-Za-z]:/.test(target)) {
      return fail(`opens must be a nonempty relative path written with "/", got ${show(target)}`);
    }
    const file = path.resolve(path.dirname(inst.def.file), target);
    const { def, problems } = loadDefinition(file);
    if (def.key !== null && stack.includes(def.key)) {
      return fail(`definition opens itself: ${file}`);
    }
    if (problems.length) return fail(problems.join('; '));
    if (def.rootIndex < 0) {
      return fail(`malformed definition ${file}: unknown root ${show(def.root)}`);
    }
    return def;
  }

  // Fills in the rule and dependencies of an entry from a raw node, opening
  // further files as needed. Runs again for the root of each opened file.
  function settle(entry, inst, raw, position, stack) {
    const own = readRequires(entry, inst, raw);
    if (!Object.hasOwn(raw, 'opens')) {
      entry.rule = typeof raw.rule === 'string' ? raw.rule : '';
      checkRule(entry, raw, `${inst.def.key}#${position}`);
      entry.deps = own;
      entry.own = own;
      return;
    }
    const def = openDefinition(entry, inst, raw, stack);
    if (!def) {
      entry.deps = own;
      entry.own = own;
      return;
    }
    const child = { def, parent: inst, opener: entry, items: [], rootInner: null };
    if (inst.opener === entry) inst.rootInner = child;
    else entry.inner = child;

    const inside = [...stack, def.key];
    settle(entry, child, def.nodes[def.rootIndex], def.rootIndex, inside);
    entry.deps = entry.deps.concat(own);
    entry.own = own;
    def.nodes.forEach((node, i) => {
      if (i !== def.rootIndex) addNode(child, node, i, inside);
    });
  }

  function addNode(inst, raw, position, stack) {
    if (!isObject(raw)) {
      errors.push(`node ${position} of ${inst.def.file} must be an object`);
      return;
    }
    const valid = isId(raw.id);
    const entry = {
      id: valid ? joinedId(inst, raw.id) : `(node ${position} of ${inst.def.file})`,
      raw, position, encloser: inst.opener, indexed: false,
      rule: '', deps: [], own: [], edges: [], inner: null, openError: null,
    };
    if (!valid) {
      errors.push(`node ${position} of ${inst.def.file} has an empty or invalid id: ${show(raw.id)}`);
    } else if (!inst.opener || inst.opener.indexed) {
      if (index.has(entry.id)) errors.push(`duplicate id: ${show(entry.id)}`);
      else {
        index.set(entry.id, entry);
        entry.indexed = true;
      }
    }
    entries.push(entry);
    inst.items.push(entry);
    settle(entry, inst, raw, position, stack);
  }

  const { def, problems } = loadDefinition(specFile);
  errors.push(...problems);
  const top = { def, parent: null, opener: null, items: [], rootInner: null };
  def.nodes.forEach((node, i) => addNode(top, node, i, [def.key]));

  const nodes = entries.filter((entry) => entry.indexed);
  for (const entry of nodes) {
    entry.edges = entry.deps.filter((d) => d.known && index.has(d.joined)).map((d) => d.joined);
  }
  return { top, problems, errors, index, nodes };
}

// Computes closures and reports unknown roots, cycles and unreachable nodes.
function checkGraph(graph, errors) {
  const { index, nodes, top } = graph;
  const closures = new Map();
  for (const entry of nodes) {
    const seen = new Set([entry.id]);
    for (const id of seen) { // a Set iterates over members added during the loop
      for (const next of index.get(id).edges) seen.add(next);
    }
    closures.set(entry.id, seen);
  }

  const reported = new Set();
  for (const entry of nodes) {
    if (reported.has(entry.id)) continue;
    if (!entry.edges.some((id) => closures.get(id).has(entry.id))) continue;
    const members = [...closures.get(entry.id)].filter((id) => closures.get(id).has(entry.id));
    members.forEach((id) => reported.add(id));
    errors.push(`dependency cycle: ${members.map(show).join(', ')}`);
  }

  const root = top.def.root;
  if (root !== null) {
    if (!index.has(root) || top.def.rootIndex < 0) {
      errors.push(`unknown root: ${show(root)}`);
    } else {
      const reachable = closures.get(root);
      for (const entry of nodes) {
        if (!reachable.has(entry.id)) {
          errors.push(`unreachable from root ${show(root)}: ${show(entry.id)}`);
        }
      }
    }
  }
  return closures;
}

// ---------------------------------------------------------------- map

function normalizePath(value) {
  if (typeof value !== 'string' || value === '') return null;
  const slashed = value.replace(/\\/g, '/');
  if (slashed.startsWith('/') || /^[A-Za-z]:/.test(slashed)) return null;
  const result = path.posix.normalize(slashed);
  if (result === '.' || result === './' || result === '..' || result.startsWith('../')) return null;
  return result;
}

const splitLines = (source) => source.split('\n');

function isRange(lines) {
  return Array.isArray(lines) && lines.length === 2 && lines.every(Number.isInteger) &&
    lines[0] >= 1 && lines[0] <= lines[1];
}

function fingerprint(lines, start, end) {
  return crypto.createHash('sha256')
    .update(lines.slice(start - 1, end).join('\n'), 'utf8')
    .digest('hex');
}

function discoverJavaScript(dir, errors) {
  const found = [];
  const pending = [''];
  while (pending.length) {
    const rel = pending.pop();
    let children;
    try {
      children = fs.readdirSync(path.join(dir, rel), { withFileTypes: true });
    } catch (error) {
      errors.push(`cannot read directory ${show(rel || '.')}: ${messageOf(error)}`);
      continue;
    }
    for (const child of children) {
      const name = rel ? `${rel}/${child.name}` : child.name;
      if (child.isDirectory()) {
        pending.push(name);
        continue;
      }
      if (!/\.(js|cjs|mjs)$/i.test(child.name)) continue;
      let isFile = child.isFile();
      if (child.isSymbolicLink()) {
        try {
          isFile = fs.statSync(path.join(dir, name)).isFile();
        } catch {
          isFile = true; // a broken link is still an undeclared source path
        }
      }
      if (isFile) found.push(name);
    }
  }
  return found.sort();
}

function readScope(map, errors) {
  const scope = new Set();
  if (!Array.isArray(map.scope)) {
    errors.push('map.json: scope must be an array of relative paths');
    return scope;
  }
  for (const item of map.scope) {
    const name = normalizePath(item);
    if (name === null) errors.push(`invalid scope path: ${show(item)}`);
    else scope.add(name);
  }
  return scope;
}

function readSourceTypes(map, scope, errors) {
  const result = new Map();
  if (!Object.hasOwn(map, 'sourceTypes')) return result;
  if (!isObject(map.sourceTypes)) {
    errors.push('map.json: sourceTypes must be an object');
    return result;
  }
  for (const [name, type] of Object.entries(map.sourceTypes)) {
    if (!scope.has(name)) {
      errors.push(`sourceTypes key is not a normalized scoped path: ${show(name)}`);
    } else if (type !== 'script' && type !== 'module') {
      errors.push(`invalid source type for ${show(name)}: ${show(type)}`);
    } else {
      result.set(name, type);
    }
  }
  return result;
}

function analyzeSource(name, source, sourceType, errors) {
  const options = { ecmaVersion: 'latest', sourceType, locations: true };
  let parsed = true;
  try {
    acorn.parse(source, options);
  } catch (error) {
    parsed = false;
    errors.push(`syntax error in ${show(name)} (${sourceType}): ${messageOf(error)}`);
  }
  const tokens = [];
  try {
    const tokenizer = acorn.tokenizer(source, options);
    for (;;) {
      const token = tokenizer.getToken();
      if (token.type === acorn.tokTypes.eof) break;
      tokens.push({ start: token.loc.start.line, end: token.loc.end.line });
    }
  } catch (error) {
    if (parsed) errors.push(`cannot tokenize ${show(name)} (${sourceType}): ${messageOf(error)}`);
  }
  return tokens;
}

function readSources(dir, scope, sourceTypes, errors) {
  const files = new Map();
  for (const name of scope) {
    let source;
    try {
      source = fs.readFileSync(path.join(dir, name), 'utf8');
    } catch (error) {
      errors.push(`cannot read scoped file ${show(name)}: ${messageOf(error)}`);
      continue;
    }
    const tokens = analyzeSource(name, source, sourceTypes.get(name) || 'script', errors);
    files.set(name, { name, source, lines: splitLines(source), tokens, owners: new Map() });
  }
  return files;
}

// Returns { anchor } when the link is acceptable, otherwise { problem }.
function checkAnchor(raw, scope, files) {
  if (!isObject(raw)) return { problem: 'anchor must be an object' };
  const name = normalizePath(raw.file);
  if (name === null) return { problem: `invalid file path ${show(raw.file)}` };
  if (!scope.has(name)) return { problem: `file is not in scope: ${show(name)}` };
  const file = files.get(name);
  if (!file) return { problem: `file is not readable: ${show(name)}` };
  const where = `${name}:${show(raw.lines)}`;
  if (!isRange(raw.lines) || raw.lines[1] > file.lines.length) {
    return { problem: `invalid line range ${where}` };
  }
  const [start, end] = raw.lines;
  if (typeof raw.sha256 !== 'string' || raw.sha256 === '') {
    return { problem: `anchor is not pinned: ${where}` };
  }
  if (fingerprint(file.lines, start, end) !== raw.sha256) {
    return { problem: `stale anchor, digest does not match: ${where}` };
  }
  let complete = 0;
  for (const token of file.tokens) {
    if (token.end < start || token.start > end) continue;
    if (token.start < start || token.end > end) {
      return { problem: `range cuts through a token on lines ${token.start}-${token.end}: ${where}` };
    }
    complete += 1;
  }
  if (complete === 0) return { problem: `range contains no complete token: ${where}` };
  return { anchor: { file: name, lines: [start, end], sha256: raw.sha256 } };
}

function readAnchors(map, graph, scope, files, errors) {
  const anchors = new Map(graph.nodes.map((entry) => [entry.id, []]));
  if (!isObject(map.links)) {
    errors.push('map.json: links must be an object');
    return anchors;
  }
  for (const [id, list] of Object.entries(map.links)) {
    if (!anchors.has(id)) {
      errors.push(`link to unknown definition: ${show(id)}`);
      continue;
    }
    if (!Array.isArray(list)) {
      errors.push(`links of ${show(id)} must be an array`);
      continue;
    }
    for (const raw of list) {
      const { anchor, problem } = checkAnchor(raw, scope, files);
      if (problem) {
        errors.push(`${show(id)}: ${problem}`);
        continue;
      }
      anchors.get(id).push(anchor);
      const { owners } = files.get(anchor.file);
      for (let line = anchor.lines[0]; line <= anchor.lines[1]; line += 1) {
        if (!owners.has(line)) owners.set(line, new Set());
        owners.get(line).add(id);
      }
    }
  }
  return anchors;
}

function checkMapped(graph, closures, anchors, errors, warnings) {
  for (const entry of graph.nodes) {
    if ([...closures.get(entry.id)].some((id) => anchors.get(id).length > 0)) continue;
    let outer = entry.encloser;
    while (outer && !(anchors.get(outer.id) || []).length) outer = outer.encloser;
    if (outer) {
      warnings.push(`${show(entry.id)} has no anchor of its own; mapped at the coarser rule ${show(outer.id)}`);
    } else {
      errors.push(`no accepted anchor for ${show(entry.id)} or anything it requires`);
    }
  }
}

function measureCoverage(file, errors) {
  let covered = 0;
  let shared = 0;
  const missing = new Set();
  for (const token of file.tokens) {
    // Accepted ranges never cut a token, so owning its first line means owning it all.
    const owners = file.owners.get(token.start);
    if (!owners) {
      missing.add(token.start);
      continue;
    }
    covered += 1;
    if (owners.size > 1) shared += 1;
  }
  const lines = [...missing].sort((a, b) => a - b);
  if (lines.length) {
    errors.push(`uncovered tokens in ${show(file.name)} on lines ${lines.join(', ')}`);
  }
  return {
    name: file.name, source: file.source, tokens: file.tokens.length, covered, shared, missing: lines,
  };
}

function pin(dir = process.cwd()) {
  const base = path.resolve(dir);
  const mapFile = path.join(base, 'map.json');
  const map = readJson(mapFile);
  if (!isObject(map)) throw new Error(`malformed map ${mapFile}: expected an object`);

  const cache = new Map();
  const linesOf = (name) => {
    if (!cache.has(name)) {
      let lines = null;
      try {
        lines = splitLines(fs.readFileSync(path.join(base, name), 'utf8'));
      } catch {
        // Unreadable: leave the anchor for the next audit to report.
      }
      cache.set(name, lines);
    }
    return cache.get(name);
  };

  const lists = isObject(map.links) ? Object.values(map.links).filter(Array.isArray) : [];
  for (const anchor of lists.flat()) {
    if (!isObject(anchor) || !isRange(anchor.lines)) continue;
    const name = normalizePath(anchor.file);
    const lines = name === null ? null : linesOf(name);
    if (!lines) continue;
    const [start, end] = anchor.lines;
    const inBounds = end <= lines.length;

    if (anchor.sha256 === undefined || anchor.sha256 === '') {
      if (inBounds) anchor.sha256 = fingerprint(lines, start, end);
      continue;
    }
    if (typeof anchor.sha256 !== 'string') continue;
    if (inBounds && fingerprint(lines, start, end) === anchor.sha256) continue;

    const size = end - start + 1;
    const matches = [];
    for (let s = 1; s + size - 1 <= lines.length && matches.length < 2; s += 1) {
      if (fingerprint(lines, s, s + size - 1) === anchor.sha256) matches.push(s);
    }
    if (matches.length === 1) anchor.lines = [matches[0], matches[0] + size - 1];
  }

  fs.writeFileSync(mapFile, `${JSON.stringify(map, null, 2)}\n`);
  return map;
}

// ---------------------------------------------------------------- evidence

// Runs fn with the subject's own modules absent from the require cache, so that
// repeated audits in one process see current code. The cache is restored after.
function withFreshModules(dir, fn) {
  const real = fs.realpathSync(dir);
  const prefix = real.endsWith(path.sep) ? real : real + path.sep;
  const owned = (file) => file !== __filename && file.startsWith(prefix) &&
    !file.slice(prefix.length).split(path.sep).includes('node_modules');
  const clear = () => {
    const removed = [];
    for (const key of Object.keys(require.cache)) {
      if (!owned(key)) continue;
      removed.push([key, require.cache[key]]);
      delete require.cache[key];
    }
    return removed;
  };
  const saved = clear();
  try {
    return fn(path.join(real, 'cases.cjs'));
  } finally {
    clear();
    for (const [key, value] of saved) require.cache[key] = value;
  }
}

function runCase(ids, name, fn) {
  try {
    const result = fn();
    if (result && typeof result.then === 'function') {
      Promise.resolve(result).catch(() => {});
      throw new Error('evidence must be synchronous, but it returned a promise');
    }
    return { ids: [...ids], name, pass: true };
  } catch (error) {
    return { ids: [...ids], name, pass: false, error: messageOf(error) };
  }
}

function runEvidence(dir, graph, errors, warnings) {
  const evidence = [];
  try {
    withFreshModules(dir, (file) => {
      const cases = require(file);
      if (!Array.isArray(cases)) throw new Error('module must export an array');
      cases.forEach((item, i) => {
        const valid = Array.isArray(item) && item.length === 3 &&
          Array.isArray(item[0]) && item[0].every((id) => typeof id === 'string') &&
          typeof item[1] === 'string' && typeof item[2] === 'function' &&
          !types.isAsyncFunction(item[2]) && !types.isGeneratorFunction(item[2]);
        if (!valid) {
          errors.push(`cases.cjs: malformed case ${i}, expected [ids, name, synchronous fn]`);
          return;
        }
        const [ids, name, fn] = item;
        for (const id of ids) {
          if (!graph.index.has(id)) errors.push(`case ${show(name)} references unknown id ${show(id)}`);
        }
        const outcome = runCase(ids, name, fn);
        evidence.push(outcome);
        if (!outcome.pass) errors.push(`failed test ${show(name)}: ${outcome.error}`);
      });
    });
  } catch (error) {
    errors.push(`cannot load cases.cjs: ${messageOf(error)}`);
  }

  const proven = new Set(evidence.filter((e) => e.pass).flatMap((e) => e.ids));
  for (const entry of graph.nodes) {
    if (entry.deps.length === 0 && !proven.has(entry.id)) {
      warnings.push(`leaf ${show(entry.id)} has no passing test linked to it`);
    }
  }
  return evidence;
}

// ---------------------------------------------------------------- audit

function audit(dir = process.cwd(), options = {}) {
  const base = path.resolve(dir);
  const runTests = !options || options.runTests === undefined ? true : Boolean(options.runTests);
  const warnings = [];

  const graph = joinDefinitions(path.join(base, 'spec.json'));
  const errors = [...graph.errors];
  const closures = checkGraph(graph, errors);

  let map = { scope: [], links: {} };
  try {
    const data = readJson(path.join(base, 'map.json'));
    if (!isObject(data)) throw new Error('expected an object');
    map = data;
  } catch (error) {
    errors.push(`cannot read map.json: ${messageOf(error)}`);
  }

  const scope = readScope(map, errors);
  const sourceTypes = readSourceTypes(map, scope, errors);
  for (const name of discoverJavaScript(base, errors)) {
    if (name !== 'cases.cjs' && !scope.has(name)) {
      errors.push(`undeclared JavaScript file: ${show(name)}`);
    }
  }
  const sources = readSources(base, scope, sourceTypes, errors);
  const anchors = readAnchors(map, graph, scope, sources, errors);
  checkMapped(graph, closures, anchors, errors, warnings);
  const files = [...sources.values()].map((file) => measureCoverage(file, errors));
  const evidence = runTests ? runEvidence(base, graph, errors, warnings) : [];

  const nodes = graph.nodes.map((entry) => {
    const node = { ...entry.raw, id: entry.id };
    if (Object.hasOwn(entry.raw, 'opens')) node.rule = entry.rule;
    node.requires = entry.deps.map((d) => d.joined);
    node.anchors = anchors.get(entry.id);
    node.closure = [...closures.get(entry.id)];
    return node;
  });
  const sum = (key) => files.reduce((total, file) => total + file[key], 0);

  return {
    title: graph.top.def.title,
    root: graph.top.def.root,
    nodes,
    scope: [...scope],
    stats: {
      nodes: nodes.length,
      anchors: nodes.reduce((total, node) => total + node.anchors.length, 0),
      tokens: sum('tokens'),
      covered: sum('covered'),
      shared: sum('shared'),
      tests: evidence.length,
      passed: evidence.filter((e) => e.pass).length,
    },
    files,
    evidence,
    errors,
    warnings,
  };
}

// ---------------------------------------------------------------- queries

function findScopedFile(base, file, files) {
  const target = path.isAbsolute(file) ? path.resolve(file) : path.resolve(base, file.replace(/\\/g, '/'));
  const name = path.relative(base, target).split(path.sep).join('/');
  const direct = files.find((f) => f.name === name);
  if (direct) return direct;
  try {
    const real = fs.realpathSync(target);
    return files.find((f) => fs.realpathSync(path.join(base, f.name)) === real);
  } catch {
    return undefined;
  }
}

function why(dir, file, line) {
  const base = path.resolve(dir);
  const report = audit(base, { runTests: false });
  const fail = (message) => ({ direct: [], dependent: [], errors: [...report.errors, message] });

  const found = findScopedFile(base, file, report.files);
  if (!found) return fail(`query: not a readable scoped file: ${show(file)}`);
  const number = /^\d+$/.test(String(line)) ? Number(line) : NaN;
  const count = splitLines(found.source).length;
  if (!(number >= 1 && number <= count)) {
    return fail(`query: line ${show(line)} is not within 1-${count} of ${show(found.name)}`);
  }

  const pair = (node) => [node.id, node.rule];
  const direct = report.nodes.filter((node) => node.anchors.some((a) =>
    a.file === found.name && a.lines[0] <= number && number <= a.lines[1]));
  const ids = new Set(direct.map((node) => node.id));
  const dependent = report.nodes.filter((node) => node.closure.some((id) => ids.has(id)));
  return { direct: direct.map(pair), dependent: dependent.map(pair), errors: report.errors };
}

function where(dir, id) {
  const report = audit(dir, { runTests: false });
  const start = report.nodes.find((node) => node.id === id);
  if (!start) throw new Error(`unknown id: ${show(id)}`);
  const closure = new Set(start.closure);
  return report.nodes
    .filter((node) => closure.has(node.id))
    .map((node) => ({ id: node.id, rule: node.rule, anchors: node.anchors }));
}

function zoom(dir, id, all) {
  const graph = joinDefinitions(path.join(path.resolve(dir), 'spec.json'));
  if (graph.problems.length) throw new Error(graph.problems.join('; '));
  if (graph.top.def.rootIndex < 0) throw new Error(`unknown root: ${show(graph.top.def.root)}`);

  let shown = graph.top;
  if (id !== undefined) {
    const entry = graph.index.get(id);
    if (!entry) throw new Error(`unknown id: ${show(id)}`);
    if (!entry.inner) throw new Error(entry.openError || `${show(id)} does not open a definition`);
    shown = entry.inner;
  }
  const { opener } = shown;

  const code = (text) => `\`${text}\``;
  const relative = (joined) => {
    if (!opener) return joined;
    return joined === opener.id ? shown.def.root : joined.slice(opener.id.length + 1);
  };
  const ruleOf = (entry) => {
    if (entry.openError) throw new Error(entry.openError);
    return entry.rule.trim();
  };
  const rootEntry = (inst) => inst.opener ||
    inst.items.find((entry) => entry.position === inst.def.rootIndex);
  // The definition opened by an instance's own root node, if there is one.
  const rootInside = (inst) => (inst.opener ? inst.rootInner : rootEntry(inst).inner);
  const others = (inst) => inst.items.filter((entry) => entry.indexed && entry !== rootEntry(inst));
  const countInside = (inst) => {
    const nested = rootInside(inst);
    return others(inst).reduce((total, entry) => {
      ruleOf(entry); // an unreadable definition would make the count wrong
      return total + 1 + (entry.inner ? countInside(entry.inner) : 0);
    }, nested ? countInside(nested) : 0);
  };

  const rules = [];
  const renderNode = (entry) => {
    rules.push(`### ${code(relative(entry.id))}`, ruleOf(entry));
    const tail = [];
    if (entry.own.length) {
      tail.push(`Requires ${entry.own.map((d) => code(relative(d.joined))).join(', ')}.`);
    }
    if (entry.inner && !all) {
      const count = countInside(entry.inner);
      tail.push(`Opens into ${count} ${count === 1 ? 'rule' : 'rules'}.`);
    }
    if (tail.length) rules.push(tail.join(' '));
    if (entry.inner && all) renderInside(entry.inner);
  };
  const renderInside = (inst) => {
    const nested = rootInside(inst);
    if (all && nested) renderInside(nested);
    others(inst).forEach(renderNode);
  };

  const blocks = [`# ${shown.def.title}`, ruleOf(rootEntry(shown))];
  if (opener) {
    const enclosing = [];
    for (let inst = shown.parent; inst; inst = inst.parent) enclosing.unshift(inst);
    blocks.push('## Part of');
    for (const inst of enclosing) blocks.push(`### ${inst.def.title}`, ruleOf(rootEntry(inst)));
  }
  renderInside(shown);
  if (rules.length) blocks.push('## Rules', ...rules);
  if (opener) {
    const needed = opener.own.filter((d) => d.known && graph.index.has(d.joined));
    if (needed.length) blocks.push('## Relies on');
    for (const d of needed) blocks.push(`### ${code(d.id)}`, ruleOf(graph.index.get(d.joined)));
  }
  return `${blocks.filter((block) => block !== '').join('\n\n')}\n`;
}

// ---------------------------------------------------------------- cli

const USAGE = `Usage:
  canon audit [DIR]
  canon pin [DIR]
  canon why [DIR] FILE LINE
  canon where [DIR] ID
  canon zoom DIR [ID] [--all]`;

// Evidence may print. Keep stdout for the JSON report by sending that to stderr.
function withStdoutOnStderr(fn) {
  const original = process.stdout.write;
  process.stdout.write = (...args) => process.stderr.write(...args);
  try {
    return fn();
  } finally {
    process.stdout.write = original;
  }
}

function main(argv) {
  const [command, ...args] = argv;
  const printJson = (value) => process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);
  const expect = (list, min, max) => {
    if (list.length < min || list.length > max) {
      throw new Error(`wrong number of arguments for ${command}\n${USAGE}`);
    }
  };

  switch (command) {
    case 'audit': {
      expect(args, 0, 1);
      const report = withStdoutOnStderr(() => audit(args[0]));
      printJson({ ...report, files: report.files.map(({ source, ...rest }) => rest) });
      return report.errors.length ? 1 : 0;
    }
    case 'pin':
      expect(args, 0, 1);
      pin(args[0]);
      return 0;
    case 'why': {
      expect(args, 2, 3);
      const [file, line] = args.slice(-2);
      const result = why(args.length === 3 ? args[0] : process.cwd(), file, line);
      printJson(result);
      return result.errors.length ? 1 : 0;
    }
    case 'where':
      expect(args, 1, 2);
      printJson(where(args.length === 2 ? args[0] : process.cwd(), args[args.length - 1]));
      return 0;
    case 'zoom': {
      const rest = args.filter((arg) => arg !== '--all');
      expect(rest, 1, 2);
      process.stdout.write(zoom(rest[0], rest[1], rest.length !== args.length));
      return 0;
    }
    default:
      throw new Error(`${command ? `unknown command: ${command}` : 'missing command'}\n${USAGE}`);
  }
}

if (require.main === module) {
  let status = 1;
  try {
    status = main(process.argv.slice(2));
  } catch (error) {
    process.stderr.write(`canon: ${messageOf(error)}\n`);
  }
  process.exitCode = status;
}
```

## Install and run

Put both files in their own directory, outside any subject. Otherwise the engine and its `node_modules` count as undeclared source.

```sh
cd /path/to/canon
npm install                 # needs the network once; Canon then runs offline
npm link                    # optional: puts `canon` on PATH
```

Then, from the parent directory of `sample`:

```sh
canon pin sample
canon audit sample
canon where sample stock
canon why sample stock.cjs 1
canon zoom sample --all
```

Without `npm link`, use `node /path/to/canon/lab.cjs` in place of `canon`.

From CommonJS:

```js
const { audit, pin } = require('/path/to/canon/lab.cjs');
pin('sample');
const report = audit('sample', { runTests: true });
```

**Interfaces implemented:** the full command line, and the synchronous `{audit, pin}` exports.

## Dependencies

| Dependency | Version |
| --- | --- |
| Node.js | 18 or later |
| `acorn` | 8.15.0 (exact) |

## Assumptions

**Definitions**
- `report.nodes` holds only indexed nodes. Nodes with duplicate or invalid IDs are reported as errors and left out.
- An opened file whose root is unknown counts as malformed. An opener that fails to open has an empty `rule`, unless it wrongly had one of its own.
- `opens` paths containing a backslash are rejected.
- If an opened file's root also opens a file, both files' inner nodes share the `OPENER/` prefix. Any clash is a duplicate ID.

**Map**
- Token lines come from Acorn, while ranges count LF only. They can differ in files containing a lone CR, U+2028 or U+2029.
- Discovery does not follow symlinked directories, but it does report symlinked JavaScript files.
- `pin` does not require an anchor's file to be in scope; `audit` does.

**Evidence**
- Subject modules are reloaded on each audit, except those in `node_modules`, so repeated audits in one process see current code.
- Async and generator functions are malformed cases. A function that returns a promise fails.
- During `canon audit`, anything evidence prints to stdout goes to stderr, which keeps the JSON clean.

**Queries**
- Relative `why` paths resolve against the subject directory, not the working directory.
- `zoom` requires `DIR`. It fails if any definition needed for the page, including its rule counts, cannot be opened. Broken definitions elsewhere don't affect it.
- If the shown definition's root itself opens a file, `--all` lists that file's nodes first under `## Rules`.
- `zoom` trims whitespace around rule text to keep the blank-line spacing exact.