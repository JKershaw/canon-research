I had no command or file tools in this session, so **this code hasn't been run and nothing was written to disk**. Run the sample walkthrough below as the first check.

I implemented it in CommonJS JavaScript. One file provides both the `canon` CLI and the synchronous `{audit, pin}` interface.

## `canon/package.json`

```json
{
  "name": "canon-engine",
  "version": "9.0.0",
  "private": true,
  "description": "Canon v9 research engine",
  "main": "lab.cjs",
  "bin": { "canon": "lab.cjs" },
  "engines": { "node": ">=18" },
  "dependencies": { "acorn": "8.15.0" }
}
```

## `canon/lab.cjs`

```js
#!/usr/bin/env node
'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');
const acorn = require('acorn');

const USAGE = `Usage:
  canon audit [DIR]
  canon pin [DIR]
  canon why [DIR] FILE LINE
  canon where [DIR] ID`;

// ---------------------------------------------------------------- helpers

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isId = (v) => typeof v === 'string' && v.trim() !== '';
const show = (v) => JSON.stringify(v);

function describeError(error) {
  try {
    if (error && typeof error.message === 'string' && error.message) return error.message;
    return String(error);
  } catch {
    return 'unprintable thrown value';
  }
}

/** Normalize a subject-relative path; null means the path is not allowed. */
function normalizePath(input) {
  if (typeof input !== 'string' || input === '') return null;
  const raw = input.replace(/\\/g, '/');
  const normal = path.posix.normalize(raw);
  const rooted = (p) => p.startsWith('/') || /^[A-Za-z]:/.test(p);
  if (rooted(raw) || rooted(normal)) return null;
  if (normal === '.' || normal === './') return null;
  if (normal === '..' || normal.startsWith('../')) return null;
  return normal;
}

// ------------------------------------------------------------ fingerprint

const isRange = (lines) =>
  Array.isArray(lines) && lines.length === 2 && lines.every(Number.isInteger) &&
  lines[0] >= 1 && lines[0] <= lines[1];

/** Source text addressed by one-based, LF-delimited line numbers. */
class LineIndex {
  constructor(source) {
    this.source = source;
    this.starts = [0];
    for (let i = source.indexOf('\n'); i !== -1; i = source.indexOf('\n', i + 1)) {
      this.starts.push(i + 1);
    }
    this.count = this.starts.length;
    this.windows = new Map();
  }

  contains(lines) {
    return isRange(lines) && lines[1] <= this.count;
  }

  /** SHA-256 of the selected lines joined by LF, as lowercase hex. */
  digest(start, end) {
    const stop = end < this.count ? this.starts[end] - 1 : this.source.length;
    const text = this.source.slice(this.starts[start - 1], stop);
    return crypto.createHash('sha256').update(text, 'utf8').digest('hex');
  }

  /** Start lines of every range of `size` lines with this digest. */
  find(digest, size) {
    let index = this.windows.get(size);
    if (!index) {
      index = new Map();
      for (let start = 1; start + size - 1 <= this.count; start++) {
        const key = this.digest(start, start + size - 1);
        if (index.has(key)) index.get(key).push(start);
        else index.set(key, [start]);
      }
      this.windows.set(size, index);
    }
    return index.get(digest) || [];
  }
}

// ------------------------------------------------------------ definitions

function readJsonObject(dir, name, errors) {
  try {
    const value = JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8'));
    if (isObject(value)) return value;
    errors.push(`${name}: must contain a JSON object`);
  } catch (error) {
    errors.push(`${name}: cannot be read: ${describeError(error)}`);
  }
  return null;
}

/** Validate the nodes; returns declared node objects and the ID index. */
function readDefinitions(spec, errors) {
  const declared = [];
  const index = new Map(); // id -> { node, requires, leaf }
  if (!spec) return { declared, index };

  if (typeof spec.title !== 'string') errors.push('spec.json: title must be a string');
  if (typeof spec.root !== 'string') errors.push('spec.json: root must be a string');
  if (!Array.isArray(spec.nodes)) {
    errors.push('spec.json: nodes must be an array');
    return { declared, index };
  }

  const rules = new Map();
  spec.nodes.forEach((node, position) => {
    if (!isObject(node)) {
      errors.push(`spec.json: node at index ${position} must be an object`);
      return;
    }
    declared.push(node);
    const label = isId(node.id) ? `definition ${show(node.id)}` : `node at index ${position}`;

    if (typeof node.id !== 'string') errors.push(`${label}: id must be a string`);
    else if (!isId(node.id)) errors.push(`${label}: id is empty`);

    if (typeof node.rule !== 'string') {
      errors.push(`${label}: rule must be a string`);
    } else {
      const text = node.rule.trim().replace(/\s+/g, ' ').toLowerCase();
      if (text === '') errors.push(`${label}: rule is empty`);
      else if (rules.has(text)) errors.push(`${label}: duplicate rule text, same as ${rules.get(text)}`);
      else rules.set(text, label);
    }

    let requires = [];
    if (!Array.isArray(node.requires)) {
      errors.push(`${label}: requires must be an array of strings`);
    } else {
      requires = node.requires.filter((id) => typeof id === 'string');
      if (requires.length !== node.requires.length) {
        errors.push(`${label}: requires contains a value that is not a string`);
      }
    }

    if (!isId(node.id)) return;
    if (index.has(node.id)) {
      errors.push(`duplicate definition ID ${show(node.id)}`);
      return;
    }
    const leaf = Array.isArray(node.requires) && node.requires.length === 0;
    index.set(node.id, { node, requires, leaf });
  });
  return { declared, index };
}

// ---------------------------------------------------------------- closure

function computeClosures(spec, index, errors) {
  const closures = new Map();
  for (const id of index.keys()) {
    const seen = new Set([id]);
    // Set iteration also visits members added during the loop.
    for (const current of seen) {
      for (const next of index.get(current).requires) {
        if (index.has(next)) seen.add(next);
      }
    }
    closures.set(id, seen);
  }

  const inReportedCycle = new Set();
  for (const [id, { requires }] of index) {
    for (const next of new Set(requires)) {
      if (!index.has(next)) {
        errors.push(`definition ${show(id)}: requires unknown definition ${show(next)}`);
      }
    }
    if (inReportedCycle.has(id)) continue;
    if (requires.some((next) => closures.has(next) && closures.get(next).has(id))) {
      const members = [...closures.get(id)].filter((other) => closures.get(other).has(id));
      members.forEach((member) => inReportedCycle.add(member));
      errors.push(`dependency cycle among: ${members.map(show).join(', ')}`);
    }
  }

  if (spec && typeof spec.root === 'string') {
    const reachable = closures.get(spec.root);
    if (!reachable) {
      errors.push(`unknown root definition ${show(spec.root)}`);
    } else {
      for (const id of index.keys()) {
        if (!reachable.has(id)) {
          errors.push(`definition ${show(id)} is unreachable from root ${show(spec.root)}`);
        }
      }
    }
  }
  return closures;
}

// ------------------------------------------------------------------ scope

function readScope(map, errors) {
  const scope = new Set();
  if (!map) return scope;
  if (!Array.isArray(map.scope)) {
    errors.push('map.json: scope must be an array of relative file paths');
    return scope;
  }
  for (const entry of map.scope) {
    const name = normalizePath(entry);
    if (name === null) errors.push(`map.json: invalid scope path ${show(entry)}`);
    else scope.add(name);
  }
  return scope;
}

function readSourceTypes(map, scope, errors) {
  const types = new Map();
  if (!map || map.sourceTypes === undefined) return types;
  if (!isObject(map.sourceTypes)) {
    errors.push('map.json: sourceTypes must be an object');
    return types;
  }
  for (const [name, type] of Object.entries(map.sourceTypes)) {
    if (!scope.has(name)) {
      errors.push(`map.json: sourceTypes key ${show(name)} is not a normalized scoped path`);
    } else if (type !== 'script' && type !== 'module') {
      errors.push(`map.json: sourceTypes for ${show(name)} must be "script" or "module", got ${show(type)}`);
    } else {
      types.set(name, type);
    }
  }
  return types;
}

function discoverJavaScript(dir, errors) {
  const found = [];
  const pending = [''];
  while (pending.length) {
    const parent = pending.pop();
    let entries;
    try {
      entries = fs.readdirSync(path.join(dir, parent), { withFileTypes: true });
    } catch (error) {
      errors.push(`cannot read directory ${show(parent || '.')}: ${describeError(error)}`);
      continue;
    }
    for (const entry of entries) {
      const name = parent ? `${parent}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        pending.push(name);
      } else if (/\.(?:js|cjs|mjs)$/i.test(entry.name)) {
        if (entry.isSymbolicLink()) {
          try {
            if (fs.statSync(path.join(dir, name)).isDirectory()) continue;
          } catch {
            // A broken JavaScript link is still an undeclared file.
          }
        } else if (!entry.isFile()) {
          continue;
        }
        found.push(name);
      }
    }
  }
  return found.sort();
}

function readSourceFile(dir, name, sourceType, errors) {
  let source;
  try {
    source = fs.readFileSync(path.join(dir, name), 'utf8');
  } catch (error) {
    errors.push(`scoped file ${show(name)} cannot be read: ${describeError(error)}`);
    return null;
  }

  const options = { ecmaVersion: 'latest', sourceType, locations: true };
  try {
    acorn.parse(source, options);
  } catch (error) {
    errors.push(`${name}: syntax error in ${sourceType} mode: ${describeError(error)}`);
  }

  const tokens = [];
  try {
    const tokenizer = acorn.tokenizer(source, options);
    for (;;) {
      const token = tokenizer.getToken();
      if (token.type === acorn.tokTypes.eof) break;
      tokens.push({ start: token.loc.start.line, end: token.loc.end.line, owners: new Set() });
    }
  } catch (error) {
    errors.push(`${name}: cannot be fully tokenized in ${sourceType} mode: ${describeError(error)}`);
  }
  return { name, source, lines: new LineIndex(source), tokens };
}

// ---------------------------------------------------------------- anchors

/** Accept an anchor and record token ownership, or return a problem string. */
function acceptAnchor(id, anchor, files) {
  if (!isObject(anchor)) return { problem: 'anchor must be an object' };
  const name = normalizePath(anchor.file);
  if (name === null) return { problem: `invalid file path ${show(anchor.file)}` };
  const file = files.get(name);
  if (!file) return { problem: `${show(name)} is not a readable scoped file` };
  const at = `${name}:${show(anchor.lines)}`;
  if (!file.lines.contains(anchor.lines)) {
    return { problem: `${at} is not a valid line range (file has ${file.lines.count} lines)` };
  }
  const [start, end] = anchor.lines;
  if (anchor.sha256 === undefined || anchor.sha256 === '') {
    return { problem: `${at} is not pinned: sha256 is empty` };
  }
  if (anchor.sha256 !== file.lines.digest(start, end)) {
    return { problem: `${at} is stale: sha256 does not match the source` };
  }

  const inside = [];
  for (const token of file.tokens) {
    if (token.end < start || token.start > end) continue;
    if (token.start < start || token.end > end) {
      return { problem: `${at} cuts through a token on lines ${token.start}-${token.end}` };
    }
    inside.push(token);
  }
  if (inside.length === 0) return { problem: `${at} contains no complete token` };
  for (const token of inside) token.owners.add(id);
  return { accepted: { file: name, lines: [start, end], sha256: anchor.sha256 } };
}

function readAnchors(map, index, files, errors) {
  const anchors = new Map([...index.keys()].map((id) => [id, []]));
  if (!map) return anchors;
  if (!isObject(map.links)) {
    errors.push('map.json: links must be an object');
    return anchors;
  }
  for (const [id, list] of Object.entries(map.links)) {
    if (!index.has(id)) {
      errors.push(`map.json: links refer to unknown definition ${show(id)}`);
      continue;
    }
    if (!Array.isArray(list)) {
      errors.push(`map.json: links for ${show(id)} must be an array`);
      continue;
    }
    for (const anchor of list) {
      const { accepted, problem } = acceptAnchor(id, anchor, files);
      if (accepted) anchors.get(id).push(accepted);
      else errors.push(`anchor for ${show(id)}: ${problem}`);
    }
  }
  return anchors;
}

// --------------------------------------------------------------- evidence

/**
 * Run with the subject's modules reloaded from disk, then restore the caller's
 * module cache. The engine, main program and modules still loading are kept so
 * evidence can import the engine that is auditing it.
 */
function withFreshModules(dir, run) {
  const cache = require.cache;
  let root = dir;
  try {
    root = fs.realpathSync(dir);
  } catch {
    // Loading will report the missing directory.
  }
  const prefix = root.endsWith(path.sep) ? root : root + path.sep;
  const reloadable = (file) => {
    const loaded = cache[file];
    return file.startsWith(prefix) && file !== __filename && !file.endsWith('.node') &&
      Boolean(loaded) && loaded !== require.main && loaded.loaded !== false;
  };
  const saved = new Map();
  for (const file of Object.keys(cache)) {
    if (reloadable(file)) {
      saved.set(file, cache[file]);
      delete cache[file];
    }
  }
  try {
    return run();
  } finally {
    for (const file of Object.keys(cache)) {
      if (reloadable(file)) delete cache[file];
    }
    for (const [file, loaded] of saved) cache[file] = loaded;
  }
}

function caseProblem(entry) {
  if (!Array.isArray(entry) || entry.length !== 3) return 'must be an [ids, name, fn] tuple';
  const [ids, name, fn] = entry;
  if (!Array.isArray(ids) || !ids.every((id) => typeof id === 'string')) {
    return 'ids must be an array of strings';
  }
  if (typeof name !== 'string') return 'name must be a string';
  if (typeof fn !== 'function') return 'fn must be a function';
  if (/Async|Generator/.test(Object.prototype.toString.call(fn))) {
    return 'fn must be an ordinary synchronous function';
  }
  return null;
}

function runCase(fn) {
  try {
    const result = fn();
    if (result && typeof result.then === 'function') {
      // Handle a later rejection so it cannot crash the audit process.
      result.then(() => {}, () => {});
      return 'evidence must be synchronous but returned a promise';
    }
    return null;
  } catch (error) {
    return describeError(error);
  }
}

function runEvidence(dir, index, errors, warnings) {
  const evidence = [];
  withFreshModules(dir, () => {
    let cases;
    try {
      const file = path.join(dir, 'cases.cjs');
      cases = createRequire(file)(file);
    } catch (error) {
      errors.push(`cases.cjs: cannot be loaded: ${describeError(error)}`);
      return;
    }
    if (!Array.isArray(cases)) {
      errors.push('cases.cjs: must export an array of [ids, name, fn] tuples');
      return;
    }
    for (let i = 0; i < cases.length; i++) {
      const problem = caseProblem(cases[i]);
      if (problem) {
        errors.push(`cases.cjs: case at index ${i}: ${problem}`);
        continue;
      }
      const [ids, name, fn] = cases[i];
      for (const id of new Set(ids)) {
        if (!index.has(id)) {
          errors.push(`cases.cjs: case ${show(name)} refers to unknown definition ${show(id)}`);
        }
      }
      const record = { ids: [...ids], name, pass: true };
      const failure = runCase(fn);
      if (failure !== null) {
        record.pass = false;
        record.error = failure;
        errors.push(`evidence ${show(name)} failed: ${failure}`);
      }
      evidence.push(record);
    }
  });

  const proven = new Set(evidence.filter((e) => e.pass).flatMap((e) => e.ids));
  for (const [id, { leaf }] of index) {
    if (leaf && !proven.has(id)) {
      warnings.push(`leaf definition ${show(id)} has no passing linked evidence`);
    }
  }
  return evidence;
}

// ------------------------------------------------------------------ audit

function audit(dir = '.', { runTests = true } = {}) {
  const base = path.resolve(dir);
  const errors = [];
  const warnings = [];

  const spec = readJsonObject(base, 'spec.json', errors);
  const map = readJsonObject(base, 'map.json', errors);
  const { declared, index } = readDefinitions(spec, errors);
  const closures = computeClosures(spec, index, errors);

  const scope = readScope(map, errors);
  const sourceTypes = readSourceTypes(map, scope, errors);
  const files = new Map();
  for (const name of scope) {
    const file = readSourceFile(base, name, sourceTypes.get(name) || 'script', errors);
    if (file) files.set(name, file);
  }
  for (const name of discoverJavaScript(base, errors)) {
    if (name !== 'cases.cjs' && !scope.has(name)) {
      errors.push(`undeclared JavaScript file ${show(name)}`);
    }
  }

  const anchors = readAnchors(map, index, files, errors);
  for (const [id, closure] of closures) {
    if (![...closure].some((member) => anchors.get(member).length > 0)) {
      errors.push(`definition ${show(id)} has no accepted anchor in its dependency closure`);
    }
  }

  const fileReports = [];
  for (const { name, source, tokens } of files.values()) {
    const uncovered = tokens.filter((token) => token.owners.size === 0);
    const missing = [...new Set(uncovered.map((token) => token.start))].sort((a, b) => a - b);
    if (missing.length) {
      errors.push(`${name}: ${uncovered.length} uncovered token(s) starting on line(s) ${missing.join(', ')}`);
    }
    fileReports.push({
      name,
      source,
      tokens: tokens.length,
      covered: tokens.length - uncovered.length,
      shared: tokens.filter((token) => token.owners.size > 1).length,
      missing,
    });
  }

  const evidence = runTests ? runEvidence(base, index, errors, warnings) : [];
  const total = (key) => fileReports.reduce((sum, file) => sum + file[key], 0);

  return {
    title: spec && spec.title !== undefined ? spec.title : null,
    root: spec && spec.root !== undefined ? spec.root : null,
    nodes: declared.map((node) => ({
      ...node,
      anchors: (anchors.get(node.id) || []).map((a) => ({ ...a, lines: [...a.lines] })),
      closure: [...(closures.get(node.id) || [])],
    })),
    scope: [...scope],
    stats: {
      nodes: index.size,
      anchors: [...anchors.values()].reduce((sum, list) => sum + list.length, 0),
      tokens: total('tokens'),
      covered: total('covered'),
      shared: total('shared'),
      tests: evidence.length,
      passed: evidence.filter((e) => e.pass).length,
    },
    files: fileReports,
    evidence,
    errors,
    warnings,
  };
}

// -------------------------------------------------------------------- pin

function pinAnchor(anchor, readLines) {
  if (!isObject(anchor) || !isRange(anchor.lines)) return;
  const name = normalizePath(anchor.file);
  const lines = name === null ? null : readLines(name);
  if (!lines) return;

  const [start, end] = anchor.lines;
  const valid = lines.contains(anchor.lines);
  if (anchor.sha256 === undefined || anchor.sha256 === '') {
    if (valid) anchor.sha256 = lines.digest(start, end);
    return;
  }
  if (typeof anchor.sha256 !== 'string') return;
  if (valid && lines.digest(start, end) === anchor.sha256) return;

  const size = end - start + 1;
  const matches = lines.find(anchor.sha256, size);
  if (matches.length === 1) anchor.lines = [matches[0], matches[0] + size - 1];
}

function pin(dir = '.') {
  const base = path.resolve(dir);
  const mapFile = path.join(base, 'map.json');
  let map;
  try {
    map = JSON.parse(fs.readFileSync(mapFile, 'utf8'));
  } catch (error) {
    throw new Error(`map.json: cannot be read: ${describeError(error)}`);
  }
  if (!isObject(map)) throw new Error('map.json: must contain a JSON object');
  if (!isObject(map.links)) throw new Error('map.json: links must be an object');

  const cache = new Map();
  const readLines = (name) => {
    if (!cache.has(name)) {
      let lines = null;
      try {
        lines = new LineIndex(fs.readFileSync(path.join(base, name), 'utf8'));
      } catch {
        // Unreadable files leave their anchors for the next audit to report.
      }
      cache.set(name, lines);
    }
    return cache.get(name);
  };

  for (const list of Object.values(map.links)) {
    if (Array.isArray(list)) list.forEach((anchor) => pinAnchor(anchor, readLines));
  }
  fs.writeFileSync(mapFile, `${JSON.stringify(map, null, 2)}\n`);
  return map;
}

// ---------------------------------------------------------------- queries

/** First validly identified node for each ID, in declaration order. */
function indexedNodes(report) {
  const nodes = new Map();
  for (const node of report.nodes) {
    if (isId(node.id) && !nodes.has(node.id)) nodes.set(node.id, node);
  }
  return nodes;
}

function findScopedFile(base, input, files) {
  const target = path.isAbsolute(input)
    ? path.resolve(input)
    : path.resolve(base, input.replace(/\\/g, '/'));
  const relative = path.relative(base, target).split(path.sep).join('/');
  const direct = files.find((file) => file.name === relative);
  if (direct) return direct;
  // The same file may be spelled through a symbolic link.
  try {
    const real = fs.realpathSync(target);
    return files.find((file) => fs.realpathSync(path.join(base, file.name)) === real);
  } catch {
    return undefined;
  }
}

function why(dir, fileArg, lineArg) {
  const base = path.resolve(dir);
  const report = audit(base, { runTests: false });
  const result = { direct: [], dependent: [], errors: report.errors };

  const file = findScopedFile(base, fileArg, report.files);
  if (!file) {
    result.errors.push(`query: ${show(fileArg)} is not a readable scoped file`);
    return result;
  }
  const line = /^[0-9]+$/.test(lineArg) ? Number(lineArg) : NaN;
  const { count } = new LineIndex(file.source);
  if (!(line >= 1 && line <= count)) {
    result.errors.push(`query: line ${show(lineArg)} is invalid for ${file.name} (expected 1-${count})`);
    return result;
  }

  const nodes = [...indexedNodes(report).values()];
  const direct = new Set(
    nodes
      .filter((node) => node.anchors.some(
        (a) => a.file === file.name && a.lines[0] <= line && line <= a.lines[1]))
      .map((node) => node.id));
  const pairs = (list) => list.map((node) => [node.id, node.rule]);
  result.direct = pairs(nodes.filter((node) => direct.has(node.id)));
  result.dependent = pairs(nodes.filter((node) => node.closure.some((id) => direct.has(id))));
  return result;
}

function where(dir, id) {
  const nodes = indexedNodes(audit(dir, { runTests: false }));
  if (!nodes.has(id)) throw new Error(`unknown definition ID ${show(id)}`);
  const closure = new Set(nodes.get(id).closure);
  return [...nodes.values()]
    .filter((node) => closure.has(node.id))
    .map(({ id: nodeId, rule, anchors }) => ({ id: nodeId, rule, anchors }));
}

// -------------------------------------------------------------------- cli

/** Send evidence output to stderr so stdout carries only the JSON report. */
function withStdoutOnStderr(run) {
  const original = process.stdout.write;
  process.stdout.write = (...args) => process.stderr.write(...args);
  try {
    return run();
  } finally {
    process.stdout.write = original;
  }
}

function main(argv) {
  const [command, ...args] = argv;
  const print = (value) => process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);
  // Number of required arguments that follow the optional directory.
  const required = new Map([['audit', 0], ['pin', 0], ['why', 2], ['where', 1]]).get(command);
  if (required === undefined || args.length < required || args.length > required + 1) {
    process.stderr.write(`canon: invalid invocation\n${USAGE}\n`);
    return 1;
  }
  const dir = args.length > required ? args.shift() : '.';

  try {
    if (command === 'audit') {
      const report = withStdoutOnStderr(() => audit(dir));
      print({ ...report, files: report.files.map(({ source, ...file }) => file) });
      return report.errors.length ? 1 : 0;
    }
    if (command === 'pin') {
      pin(dir);
      return 0;
    }
    if (command === 'why') {
      const result = why(dir, args[0], args[1]);
      print(result);
      return result.errors.length ? 1 : 0;
    }
    print(where(dir, args[0]));
    return 0;
  } catch (error) {
    process.stderr.write(`canon: ${describeError(error)}\n`);
    return 1;
  }
}

// Exported before dispatch so evidence can import the engine mid-audit.
module.exports = { audit, pin };

if (require.main === module) process.exitCode = main(process.argv.slice(2));
```

## Install and run

Save both files in a directory called `canon`, next to `sample`. Then, from the parent directory:

```sh
(cd canon && npm install)      # needs network once; the engine then runs offline

node canon/lab.cjs pin sample
node canon/lab.cjs audit sample
node canon/lab.cjs where sample stock
node canon/lab.cjs why sample stock.cjs 1
```

For a literal `canon` command, run `chmod +x canon/lab.cjs && (cd canon && npm link)`.

To use it from CommonJS:

```js
const { audit, pin } = require('./canon/lab.cjs');
pin('sample');
const report = audit('sample', { runTests: true });
```

## Dependencies

| Dependency | Version |
| --- | --- |
| Node.js | 18 or later |
| `acorn` | 8.15.0 exactly |

## Assumptions

**Source and scope**
- **Line numbering:** token lines come from Acorn, while ranges and fingerprints split only on LF. The two can differ in files containing a lone CR, U+2028 or U+2029.
- **Tokenizing:** I use Acorn's standalone tokenizer. If it fails partway, the audit reports an error and keeps the tokens read so far.
- **Discovery:** symlinked JavaScript files are reported if undeclared, but symlinked directories aren't followed. Keep the engine's `node_modules` outside audited subjects, or those files will be reported as undeclared.

**Definitions and pinning**
- **Duplicate IDs:** every declared node object stays in `nodes`. Graph checks and queries use the first one, and duplicates show that ID's anchors and closure.
- **Unknown root:** this produces one error, without also listing every node as unreachable.
- **Pinning:** `pin` doesn't require an anchor's file to be in scope, because `audit` enforces that. It fails without writing if `map.json` or its `links` value isn't an object.

**Evidence and queries**
- **Unknown evidence IDs:** the audit reports the error but still runs the case.
- **Asynchronous evidence:** async and generator functions are rejected as malformed. An ordinary function that returns a promise counts as a failed test.
- **Module loading:** each audit reloads the subject's CommonJS modules, then restores the caller's module cache. The running engine is never reloaded.
- **Evidence output:** in the CLI, anything evidence writes through `process.stdout` during the audit goes to stderr, so stdout stays valid JSON.
- **`why` paths:** relative paths resolve against the subject directory, not the current directory.