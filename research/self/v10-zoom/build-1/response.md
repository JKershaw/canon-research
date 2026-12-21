I haven't run this code: I had no execution tools in this session. Use the `sample` walkthrough at the end as the first check.

The build is one CommonJS file and a `package.json`. It provides both the full CLI and the synchronous `{audit, pin}` interface.

## `package.json`

```json
{
  "name": "canon",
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

// Available before CLI dispatch, so evidence can import a running engine.
module.exports = { audit, pin };

// ---------------------------------------------------------------- helpers

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function messageOf(error) {
  try {
    if (error && typeof error.message === 'string') return error.message;
    return String(error);
  } catch {
    return 'unknown error';
  }
}

function show(value) {
  const text = JSON.stringify(value);
  return text === undefined ? String(value) : text;
}

function toJson(value) {
  return JSON.stringify(value, null, 2) + '\n';
}

// ---------------------------------------------------- words: loading files

// Returns a function turning an ID local to one file into its joined ID.
function joiner(rootId, openerId) {
  if (openerId === null) return (id) => id;
  return (id) => (id === rootId ? openerId : `${openerId}/${id}`);
}

function opensProblem(value) {
  if (typeof value !== 'string' || value.trim() === '') {
    return '"opens" must be a nonempty relative path';
  }
  if (/^[\\/]/.test(value) || /^[A-Za-z]:/.test(value)) {
    return `"opens" must be a relative path, got ${show(value)}`;
  }
  if (value.includes('\\')) {
    return `"opens" must be written with "/", got ${show(value)}`;
  }
  return null;
}

// Loads one definition file and everything it opens as a tree.
// `problems` describe the file as a whole. Problems with individual nodes go
// directly to ctx.errors.
function loadDefinition(file, openerId, stack, ctx) {
  const def = {
    title: '', root: '', entries: [], byId: new Map(), rootEntry: null, problems: [],
  };
  const problem = (text) => def.problems.push(`${file}: ${text}`);

  let real;
  let text;
  try {
    real = fs.realpathSync(file);
    text = fs.readFileSync(file, 'utf8');
  } catch (error) {
    problem(`cannot read definition: ${messageOf(error)}`);
    return def;
  }
  if (stack.includes(real)) {
    problem('definition opens itself, directly or through others');
    return def;
  }

  let data;
  try {
    data = JSON.parse(text);
  } catch (error) {
    problem(`malformed JSON: ${messageOf(error)}`);
    return def;
  }
  if (!isObject(data)) {
    problem('definition must be an object');
    return def;
  }

  if (typeof data.title === 'string') def.title = data.title;
  else problem('"title" must be a string');
  if (typeof data.root === 'string') def.root = data.root;
  else problem('"root" must be a string');
  const rawNodes = Array.isArray(data.nodes) ? data.nodes : [];
  if (!Array.isArray(data.nodes)) problem('"nodes" must be an array');
  if (typeof data.root === 'string' && Array.isArray(data.nodes)) {
    const known = data.root.trim() !== ''
      && rawNodes.some((node) => isObject(node) && node.id === data.root);
    if (!known) problem(`unknown root ${show(data.root)}`);
  }
  // A malformed opened file contributes nothing. The subject's own file is
  // still checked as far as possible.
  if (openerId !== null && def.problems.length > 0) return def;

  const toId = joiner(def.root, openerId);
  const innerStack = [...stack, real];

  rawNodes.forEach((raw, position) => {
    if (!isObject(raw)) {
      ctx.errors.push(`${file}: node #${position + 1} must be an object`);
      return;
    }
    const validId = typeof raw.id === 'string' && raw.id.trim() !== '';
    const label = validId
      ? `Rule ${show(toId(raw.id))}`
      : `${file}: node #${position + 1}`;
    if (!validId) ctx.errors.push(`${label}: id must be a nonempty string`);
    const duplicate = validId && def.byId.has(raw.id);
    if (duplicate) ctx.errors.push(`${label}: duplicate ID in ${file}`);

    const entry = {
      raw, local: raw.id, rule: '', requires: [], def: null, failure: null,
    };
    if (typeof raw.rule === 'string') entry.rule = raw.rule;

    if (Array.isArray(raw.requires)) {
      for (const id of raw.requires) {
        if (typeof id === 'string') entry.requires.push(id);
        else ctx.errors.push(`${label}: "requires" contains a non-string value ${show(id)}`);
      }
    } else {
      ctx.errors.push(`${label}: "requires" must be an array of IDs`);
    }

    const hasOpens = Object.hasOwn(raw, 'opens');
    const hasRule = Object.hasOwn(raw, 'rule');
    if (hasRule || !hasOpens) {
      checkRuleText(raw.rule, label, `${real}\0${position}`, ctx);
    }

    if (hasOpens) {
      entry.failure = hasRule
        ? 'has both "rule" and "opens"'
        : opensProblem(raw.opens);
      if (entry.failure === null && validId && !duplicate) {
        const target = path.resolve(path.dirname(file), raw.opens);
        const opened = loadDefinition(target, toId(raw.id), innerStack, ctx);
        if (opened.problems.length > 0) entry.failure = opened.problems.join('; ');
        else entry.def = opened;
      }
      if (entry.failure !== null) ctx.errors.push(`${label}: ${entry.failure}`);
    }

    if (validId && !duplicate) {
      def.entries.push(entry);
      def.byId.set(raw.id, entry);
    }
  });

  def.rootEntry = def.byId.get(def.root) || null;
  return def;
}

function checkRuleText(rule, label, origin, ctx) {
  if (typeof rule !== 'string') {
    ctx.errors.push(`${label}: rule must be a string`);
    return;
  }
  const text = rule.trim().replace(/\s+/g, ' ').toLowerCase();
  if (text === '') {
    ctx.errors.push(`${label}: rule is empty`);
    return;
  }
  const seen = ctx.texts.get(text);
  if (!seen) {
    ctx.texts.set(text, { label, origins: new Set([origin]) });
  } else if (!seen.origins.has(origin)) {
    // The same node of the same file, opened twice, shares one origin.
    seen.origins.add(origin);
    ctx.errors.push(`${label}: rule text duplicates ${seen.label}`);
  }
}

// The rule an entry presents to its surroundings.
function surfaceOf(entry, strict = false) {
  if (strict && entry.failure !== null) {
    throw new Error(`Cannot read the definition opened by ${show(entry.local)}: ${entry.failure}`);
  }
  return entry.def ? surfaceOf(entry.def.rootEntry, strict) : entry.rule;
}

// ---------------------------------------------------- words: joined graph

function loadWords(dir) {
  const ctx = { errors: [], texts: new Map() };
  const def = loadDefinition(path.join(dir, 'spec.json'), null, [], ctx);
  ctx.errors.push(...def.problems);

  const index = new Map(); // joined ID -> item, in declaration order
  const top = joiner(def.root, null);
  for (const entry of def.entries) addEntry(entry, def, top, null, [def]);
  return { def, index, errors: ctx.errors };

  function addEntry(entry, owner, toId, opener, chain) {
    const id = toId(entry.local);
    if (index.has(id)) {
      ctx.errors.push(`Duplicate joined ID ${show(id)}`);
      return;
    }
    const item = {
      id, entry, opener, chain, requires: [], deps: [], closure: new Set(), anchors: [],
    };
    index.set(id, item);
    addRequires(item, entry, owner, toId);
    if (entry.def) addInside(entry.def, item, chain);
  }

  function addInside(inner, opener, chain) {
    const innerChain = [...chain, inner];
    const toId = joiner(inner.root, opener.id);
    // An opened root may itself open a file. It shares its opener's ID.
    if (inner.rootEntry.def) addInside(inner.rootEntry.def, opener, innerChain);
    for (const entry of inner.entries) {
      if (entry !== inner.rootEntry) addEntry(entry, inner, toId, opener, innerChain);
    }
  }

  function addRequires(item, entry, owner, toId) {
    if (entry.def) {
      addRequires(item, entry.def.rootEntry, entry.def, joiner(entry.def.root, item.id));
    }
    for (const local of entry.requires) {
      const id = toId(local);
      item.requires.push(id);
      if (owner.byId.has(local)) item.deps.push(id);
      else ctx.errors.push(`Rule ${show(item.id)}: unknown dependency ${show(local)}`);
    }
  }
}

function checkGraph(words, errors) {
  const { def, index } = words;
  for (const item of index.values()) {
    const pending = [item.id];
    while (pending.length > 0) {
      const id = pending.pop();
      if (item.closure.has(id)) continue;
      item.closure.add(id);
      for (const dep of index.get(id).deps) {
        if (index.has(dep) && !item.closure.has(dep)) pending.push(dep);
      }
    }
  }

  const reported = new Set();
  for (const item of index.values()) {
    if (reported.has(item.id)) continue;
    const members = [...item.closure].filter((id) => index.get(id).closure.has(item.id));
    if (members.length > 1 || item.deps.includes(item.id)) {
      members.forEach((id) => reported.add(id));
      errors.push(`Dependency cycle among: ${members.map(show).join(', ')}`);
    }
  }

  if (def.rootEntry) {
    const reachable = index.get(def.root).closure;
    for (const id of index.keys()) {
      if (!reachable.has(id)) {
        errors.push(`Rule ${show(id)} is unreachable from root ${show(def.root)}`);
      }
    }
  }
}

// -------------------------------------------------------------------- map

function normalizePath(value) {
  if (typeof value !== 'string') return { error: 'path must be a string' };
  const slashed = value.replace(/\\/g, '/');
  if (slashed === '') return { error: 'path is empty' };
  if (slashed.startsWith('/') || /^[A-Za-z]:/.test(slashed)) {
    return { error: `path ${show(value)} must be relative` };
  }
  const name = path.posix.normalize(slashed);
  if (name === '.' || name === './') {
    return { error: `path ${show(value)} names the subject directory itself` };
  }
  if (name === '..' || name.startsWith('../')) {
    return { error: `path ${show(value)} escapes the subject directory` };
  }
  return { name };
}

function wellFormedRange(lines) {
  return Array.isArray(lines) && lines.length === 2
    && Number.isInteger(lines[0]) && Number.isInteger(lines[1])
    && lines[0] >= 1 && lines[0] <= lines[1];
}

function fingerprint(lines, start, end) {
  return crypto.createHash('sha256')
    .update(lines.slice(start - 1, end).join('\n'), 'utf8')
    .digest('hex');
}

function readMap(dir) {
  const file = path.join(dir, 'map.json');
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (error) {
    throw new Error(`Cannot read map.json: ${messageOf(error)}`);
  }
  let map;
  try {
    map = JSON.parse(text);
  } catch (error) {
    throw new Error(`Malformed map.json: ${messageOf(error)}`);
  }
  if (!isObject(map)) throw new Error('Malformed map.json: expected an object');
  return map;
}

function readScope(map, errors) {
  const scope = new Set();
  if (!Array.isArray(map.scope)) {
    errors.push('map.json: "scope" must be an array of paths');
    return scope;
  }
  for (const entry of map.scope) {
    const { name, error } = normalizePath(entry);
    if (error) errors.push(`map.json scope: ${error}`);
    else scope.add(name);
  }
  return scope;
}

function readSourceTypes(map, scope, errors) {
  const result = new Map();
  if (!Object.hasOwn(map, 'sourceTypes')) return result;
  if (!isObject(map.sourceTypes)) {
    errors.push('map.json: "sourceTypes" must be an object');
    return result;
  }
  for (const [name, type] of Object.entries(map.sourceTypes)) {
    if (!scope.has(name)) {
      errors.push(`map.json sourceTypes: ${show(name)} is not a normalized scoped path`);
    } else if (type !== 'script' && type !== 'module') {
      errors.push(`map.json sourceTypes: ${show(name)} has invalid value ${show(type)}`);
    } else {
      result.set(name, type);
    }
  }
  return result;
}

function discover(dir, errors) {
  const found = [];
  const pending = [''];
  while (pending.length > 0) {
    const prefix = pending.pop();
    let entries;
    try {
      entries = fs.readdirSync(path.join(dir, prefix), { withFileTypes: true });
    } catch (error) {
      errors.push(`Cannot list directory ${show(prefix || '.')}: ${messageOf(error)}`);
      continue;
    }
    for (const entry of entries) {
      const name = prefix + entry.name;
      if (entry.isDirectory()) {
        pending.push(`${name}/`);
      } else if (/\.(?:js|cjs|mjs)$/i.test(entry.name)) {
        if (entry.isSymbolicLink()) {
          try {
            if (fs.statSync(path.join(dir, name)).isDirectory()) continue;
          } catch {
            // A broken link still names an undeclared JavaScript file.
          }
        }
        found.push(name);
      }
    }
  }
  return found.sort();
}

function tokenize(name, source, sourceType, errors) {
  const base = { ecmaVersion: 'latest', sourceType, locations: true };
  const compact = (token) => ({
    start: token.loc.start.line, end: token.loc.end.line, owners: new Set(),
  });

  const parserTokens = [];
  let parsed = false;
  try {
    acorn.parse(source, {
      ...base,
      onToken: (token) => {
        if (token.type !== acorn.tokTypes.eof) parserTokens.push(compact(token));
      },
    });
    parsed = true;
  } catch (error) {
    errors.push(`${name}: syntax error (${sourceType}): ${messageOf(error)}`);
  }

  const tokens = [];
  try {
    const tokenizer = acorn.tokenizer(source, base);
    for (;;) {
      const token = tokenizer.getToken();
      if (token.type === acorn.tokTypes.eof) break;
      tokens.push(compact(token));
    }
  } catch (error) {
    // The standalone tokenizer guesses between regex and division. If it
    // guesses wrongly in a valid program, the parser's tokens are right.
    if (parsed) return parserTokens;
    errors.push(`${name}: cannot tokenize (${sourceType}): ${messageOf(error)}`);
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
      errors.push(`Cannot read scoped file ${show(name)}: ${messageOf(error)}`);
      continue;
    }
    const tokens = tokenize(name, source, sourceTypes.get(name) || 'script', errors);
    files.set(name, { name, source, lines: source.split('\n'), tokens });
  }
  return files;
}

// Tokens are ordered, so their end lines never decrease.
function firstTokenEndingAtOrAfter(tokens, line) {
  let low = 0;
  let high = tokens.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (tokens[middle].end < line) low = middle + 1;
    else high = middle;
  }
  return low;
}

// Returns a rejection reason, or null after recording an accepted anchor.
function acceptAnchor(item, anchor, scope, files) {
  if (!isObject(anchor)) return 'anchor must be an object';
  const { name, error } = normalizePath(anchor.file);
  if (error) return error;
  if (!scope.has(name)) return `file ${show(name)} is not in scope`;
  const file = files.get(name);
  if (!file) return `file ${show(name)} is not readable`;
  if (!wellFormedRange(anchor.lines) || anchor.lines[1] > file.lines.length) {
    return `invalid line range ${show(anchor.lines)} in ${name} (${file.lines.length} lines)`;
  }
  const [start, end] = anchor.lines;
  const at = `${name}:${start}-${end}`;
  if (anchor.sha256 === undefined || anchor.sha256 === '') {
    return `${at} has no digest; pin the map`;
  }
  if (anchor.sha256 !== fingerprint(file.lines, start, end)) {
    return `stale anchor at ${at}: digest does not match`;
  }

  const inside = [];
  for (let i = firstTokenEndingAtOrAfter(file.tokens, start); i < file.tokens.length; i++) {
    const token = file.tokens[i];
    if (token.start > end) break;
    if (token.start < start || token.end > end) {
      return `${at} cuts through a token on lines ${token.start}-${token.end}`;
    }
    inside.push(token);
  }
  if (inside.length === 0) return `${at} contains no complete token`;

  inside.forEach((token) => token.owners.add(item.id));
  item.anchors.push({ file: name, lines: [start, end], sha256: anchor.sha256 });
  return null;
}

function linkAnchors(map, index, scope, files, errors) {
  if (!isObject(map.links)) {
    errors.push('map.json: "links" must be an object');
    return;
  }
  for (const [id, anchors] of Object.entries(map.links)) {
    const item = index.get(id);
    if (!item) {
      errors.push(`map.json links: unknown definition ${show(id)}`);
      continue;
    }
    if (!Array.isArray(anchors)) {
      errors.push(`map.json links: ${show(id)} must have an array of anchors`);
      continue;
    }
    anchors.forEach((anchor, position) => {
      const reason = acceptAnchor(item, anchor, scope, files);
      if (reason) errors.push(`Anchor #${position + 1} of ${show(id)}: ${reason}`);
    });
  }
}

function checkMapped(index, errors, warnings) {
  for (const item of index.values()) {
    if ([...item.closure].some((id) => index.get(id).anchors.length > 0)) continue;
    let enclosing = item.opener;
    while (enclosing && enclosing.anchors.length === 0) enclosing = enclosing.opener;
    if (enclosing) {
      warnings.push(`Rule ${show(item.id)} has no anchor of its own; `
        + `it is mapped only through enclosing rule ${show(enclosing.id)}`);
    } else {
      errors.push(`Rule ${show(item.id)} has no accepted anchor in its dependency closure`);
    }
  }
}

function measure(file, errors) {
  const missing = new Set();
  let covered = 0;
  let shared = 0;
  for (const token of file.tokens) {
    if (token.owners.size === 0) missing.add(token.start);
    else covered++;
    if (token.owners.size > 1) shared++;
  }
  const lines = [...missing].sort((a, b) => a - b);
  if (lines.length > 0) {
    errors.push(`${file.name}: uncovered tokens starting on lines ${lines.join(', ')}`);
  }
  return {
    name: file.name,
    source: file.source,
    tokens: file.tokens.length,
    covered,
    shared,
    missing: lines,
  };
}

// --------------------------------------------------------------- evidence

function loadCases(dir) {
  const file = fs.realpathSync(path.join(dir, 'cases.cjs'));
  // Repeated audits in one process must see current subject code. Keep this
  // engine's own module, which may live inside the subject.
  const prefixes = [fs.realpathSync(dir), path.dirname(file)]
    .map((base) => (base.endsWith(path.sep) ? base : base + path.sep));
  for (const key of Object.keys(require.cache)) {
    if (key !== __filename && prefixes.some((prefix) => key.startsWith(prefix))) {
      delete require.cache[key];
    }
  }
  return require(file);
}

function caseProblem(tuple) {
  if (!Array.isArray(tuple) || tuple.length !== 3) return 'expected [ids, name, fn]';
  const [ids, name, fn] = tuple;
  if (!Array.isArray(ids) || !ids.every((id) => typeof id === 'string')) {
    return 'ids must be an array of strings';
  }
  if (typeof name !== 'string') return 'name must be a string';
  if (typeof fn !== 'function') return 'fn must be a function';
  if (types.isAsyncFunction(fn) || types.isGeneratorFunction(fn)) {
    return 'fn must be a synchronous function';
  }
  return null;
}

function runEvidence(dir, index, errors, warnings) {
  const evidence = [];
  let cases = [];
  try {
    const loaded = loadCases(dir);
    if (Array.isArray(loaded)) cases = loaded;
    else errors.push('cases.cjs must export an array');
  } catch (error) {
    errors.push(`Cannot load cases.cjs: ${messageOf(error)}`);
  }

  const passing = new Set();
  for (let i = 0; i < cases.length; i++) {
    const problem = caseProblem(cases[i]);
    if (problem) {
      errors.push(`cases.cjs: malformed case #${i + 1}: ${problem}`);
      continue;
    }
    const [linked, name, fn] = cases[i];
    const ids = [...linked];
    for (const id of ids) {
      if (!index.has(id)) errors.push(`Test ${show(name)} references unknown ID ${show(id)}`);
    }
    try {
      const result = fn();
      if (result && typeof result.then === 'function') {
        result.then(undefined, () => {});
        throw new Error('evidence returned a promise; it must be synchronous');
      }
      evidence.push({ ids, name, pass: true });
      ids.forEach((id) => passing.add(id));
    } catch (error) {
      const text = messageOf(error);
      evidence.push({ ids, name, pass: false, error: text });
      errors.push(`Test failed: ${show(name)}: ${text}`);
    }
  }

  for (const item of index.values()) {
    if (item.requires.length === 0 && !passing.has(item.id)) {
      warnings.push(`Leaf ${show(item.id)} has no passing test linked to it`);
    }
  }
  return evidence;
}

// --------------------------------------------------------- audit and pin

function audit(dir = '.', { runTests = true } = {}) {
  const base = path.resolve(dir);
  const warnings = [];
  const words = loadWords(base);
  const { def, index, errors } = words;
  checkGraph(words, errors);

  let map = { scope: [], links: {} };
  try {
    map = readMap(base);
  } catch (error) {
    errors.push(messageOf(error));
  }
  const scope = readScope(map, errors);
  const sourceTypes = readSourceTypes(map, scope, errors);
  for (const name of discover(base, errors)) {
    if (name !== 'cases.cjs' && !scope.has(name)) {
      errors.push(`JavaScript file ${show(name)} is not declared in scope`);
    }
  }
  const sources = readSources(base, scope, sourceTypes, errors);
  linkAnchors(map, index, scope, sources, errors);
  checkMapped(index, errors, warnings);
  const files = [...sources.values()].map((file) => measure(file, errors));

  const evidence = runTests ? runEvidence(base, index, errors, warnings) : [];
  const nodes = [...index.values()].map((item) => ({
    ...item.entry.raw,
    id: item.id,
    rule: surfaceOf(item.entry),
    requires: item.requires,
    anchors: item.anchors,
    closure: [...item.closure],
  }));
  const sum = (list, value) => list.reduce((total, entry) => total + value(entry), 0);

  return {
    title: def.title,
    root: def.root,
    nodes,
    scope: [...scope],
    stats: {
      nodes: nodes.length,
      anchors: sum(nodes, (node) => node.anchors.length),
      tokens: sum(files, (file) => file.tokens),
      covered: sum(files, (file) => file.covered),
      shared: sum(files, (file) => file.shared),
      tests: evidence.length,
      passed: evidence.filter((entry) => entry.pass).length,
    },
    files,
    evidence,
    errors,
    warnings,
  };
}

function pin(dir = '.') {
  const base = path.resolve(dir);
  const map = readMap(base);
  const cache = new Map();

  const open = (value) => {
    const { name, error } = normalizePath(value);
    if (error) return null;
    if (!cache.has(name)) {
      let file = null;
      try {
        const source = fs.readFileSync(path.join(base, name), 'utf8');
        file = { lines: source.split('\n'), windows: new Map() };
      } catch {
        // An unreadable file leaves its anchors for the audit to report.
      }
      cache.set(name, file);
    }
    return cache.get(name);
  };

  // All ranges of one length, as digest -> start lines.
  const windowsOf = (file, count) => {
    if (!file.windows.has(count)) {
      const byDigest = new Map();
      for (let start = 1; start + count - 1 <= file.lines.length; start++) {
        const digest = fingerprint(file.lines, start, start + count - 1);
        if (byDigest.has(digest)) byDigest.get(digest).push(start);
        else byDigest.set(digest, [start]);
      }
      file.windows.set(count, byDigest);
    }
    return file.windows.get(count);
  };

  const pinAnchor = (anchor) => {
    if (!isObject(anchor) || !wellFormedRange(anchor.lines)) return;
    const file = open(anchor.file);
    if (!file) return;
    const [start, end] = anchor.lines;
    const inBounds = end <= file.lines.length;
    if (anchor.sha256 === undefined || anchor.sha256 === '') {
      if (inBounds) anchor.sha256 = fingerprint(file.lines, start, end);
      return;
    }
    if (typeof anchor.sha256 !== 'string') return;
    if (inBounds && fingerprint(file.lines, start, end) === anchor.sha256) return;
    const count = end - start + 1;
    const matches = windowsOf(file, count).get(anchor.sha256) || [];
    if (matches.length === 1) anchor.lines = [matches[0], matches[0] + count - 1];
  };

  if (isObject(map.links)) {
    for (const anchors of Object.values(map.links)) {
      if (Array.isArray(anchors)) anchors.forEach(pinAnchor);
    }
  }
  fs.writeFileSync(path.join(base, 'map.json'), toJson(map));
  return map;
}

// ---------------------------------------------------------------- queries

function findScopedFile(base, value, files) {
  const absolute = path.isAbsolute(value)
    ? path.resolve(value)
    : path.resolve(base, value.replace(/\\/g, '/'));
  const relative = path.relative(base, absolute).split(path.sep).join('/');
  const direct = files.find((file) => file.name === relative);
  if (direct) return direct;
  try {
    const real = fs.realpathSync(absolute);
    return files.find((file) => fs.realpathSync(path.join(base, file.name)) === real);
  } catch {
    return undefined;
  }
}

function why(dir, fileArgument, lineArgument) {
  const base = path.resolve(dir);
  const report = audit(base, { runTests: false });
  const result = { direct: [], dependent: [], errors: report.errors };

  const file = findScopedFile(base, fileArgument, report.files);
  if (!file) {
    result.errors.push(`Query: ${show(fileArgument)} is not a readable scoped file`);
    return result;
  }
  const line = /^[0-9]+$/.test(lineArgument) ? Number(lineArgument) : NaN;
  const count = file.source.split('\n').length;
  if (!(line >= 1 && line <= count)) {
    result.errors.push(`Query: line ${show(lineArgument)} is not within 1-${count} of ${file.name}`);
    return result;
  }

  const direct = new Set();
  for (const node of report.nodes) {
    const spans = node.anchors.some((anchor) => anchor.file === file.name
      && anchor.lines[0] <= line && line <= anchor.lines[1]);
    if (spans) {
      direct.add(node.id);
      result.direct.push([node.id, node.rule]);
    }
  }
  for (const node of report.nodes) {
    if (node.closure.some((id) => direct.has(id))) result.dependent.push([node.id, node.rule]);
  }
  return result;
}

function where(dir, id) {
  const report = audit(dir, { runTests: false });
  const target = report.nodes.find((node) => node.id === id);
  if (!target) throw new Error(`Unknown ID ${show(id)}; run audit for other findings`);
  const closure = new Set(target.closure);
  return report.nodes
    .filter((node) => closure.has(node.id))
    .map((node) => ({ id: node.id, rule: node.rule, anchors: node.anchors }));
}

// Counts every node inside a definition at any depth, excluding its root,
// which is the opening node itself.
function countInside(def) {
  let count = 0;
  for (const entry of def.entries) {
    surfaceOf(entry, true);
    if (entry !== def.rootEntry) count++;
    if (entry.def) count += countInside(entry.def);
  }
  return count;
}

function zoom(dir, id, all) {
  const words = loadWords(path.resolve(dir));
  if (words.def.problems.length > 0) throw new Error(words.def.problems.join('; '));

  let shown = words.def;
  let item = null;
  if (id !== undefined) {
    item = words.index.get(id);
    if (!item) throw new Error(`Unknown ID ${show(id)}`);
    if (item.entry.failure !== null) {
      throw new Error(`Cannot open ${show(id)}: ${item.entry.failure}`);
    }
    if (!item.entry.def) throw new Error(`${show(id)} does not open a definition`);
    shown = item.entry.def;
  }

  const blocks = [];
  const add = (text) => {
    if (text !== '') blocks.push(text);
  };
  const surface = (entry) => surfaceOf(entry, true).trim();

  add(`# ${shown.title}`);
  add(surface(shown.rootEntry));

  if (item) {
    add('## Part of');
    for (const enclosing of item.chain) {
      add(`### ${enclosing.title}`);
      add(surface(enclosing.rootEntry));
    }
  }

  const addRules = (def, relative) => {
    const openInside = (entry) => {
      const prefix = relative(entry.local);
      addRules(entry.def, joiner(entry.def.root, prefix));
    };
    if (all && def.rootEntry.def) openInside(def.rootEntry);
    for (const entry of def.entries) {
      if (entry === def.rootEntry) continue;
      add(`### \`${relative(entry.local)}\``);
      add(surface(entry));
      const last = [];
      if (entry.requires.length > 0) {
        last.push(`Requires ${entry.requires.map((dep) => `\`${relative(dep)}\``).join(', ')}.`);
      }
      if (entry.def && !all) {
        const count = countInside(entry.def);
        last.push(`Opens into ${count} ${count === 1 ? 'rule' : 'rules'}.`);
      }
      add(last.join(' '));
      if (all && entry.def) openInside(entry);
    }
  };
  const beforeRules = blocks.length;
  addRules(shown, joiner(shown.root, null));
  if (blocks.length > beforeRules) blocks.splice(beforeRules, 0, '## Rules');

  if (item) {
    const enclosing = item.chain[item.chain.length - 1];
    const required = item.entry.requires.filter((dep) => enclosing.byId.has(dep));
    if (required.length > 0) add('## Relies on');
    for (const dep of required) {
      add(`### \`${dep}\``);
      add(surface(enclosing.byId.get(dep)));
    }
  }
  return blocks.join('\n\n') + '\n';
}

// -------------------------------------------------------------------- CLI

const USAGE = `Usage:
  canon audit [DIR]
  canon pin [DIR]
  canon why [DIR] FILE LINE
  canon where [DIR] ID
  canon zoom DIR [ID] [--all]`;

// Keeps anything evidence prints out of the JSON on stdout.
function withStdoutOnStderr(action) {
  const original = process.stdout.write;
  process.stdout.write = (...args) => process.stderr.write(...args);
  try {
    return action();
  } finally {
    process.stdout.write = original;
  }
}

function main(argv) {
  const [command, ...args] = argv;
  const expect = (minimum, maximum) => {
    if (args.length < minimum || args.length > maximum) {
      throw new Error(`Invalid arguments for ${command}\n${USAGE}`);
    }
  };

  switch (command) {
    case 'audit': {
      expect(0, 1);
      const report = withStdoutOnStderr(() => audit(args[0]));
      const files = report.files.map(({ source, ...rest }) => rest);
      process.stdout.write(toJson({ ...report, files }));
      return report.errors.length > 0 ? 1 : 0;
    }
    case 'pin':
      expect(0, 1);
      pin(args[0]);
      return 0;
    case 'why': {
      expect(2, 3);
      const [file, line] = args.slice(-2);
      const result = why(args.length === 3 ? args[0] : '.', file, line);
      process.stdout.write(toJson(result));
      return result.errors.length > 0 ? 1 : 0;
    }
    case 'where':
      expect(1, 2);
      process.stdout.write(toJson(where(args.length === 2 ? args[0] : '.', args.at(-1))));
      return 0;
    case 'zoom': {
      const positional = args.filter((arg) => arg !== '--all');
      if (positional.length < 1 || positional.length > 2) {
        throw new Error(`Invalid arguments for zoom\n${USAGE}`);
      }
      const all = positional.length !== args.length;
      process.stdout.write(zoom(positional[0], positional[1], all));
      return 0;
    }
    default:
      throw new Error(command === undefined
        ? USAGE
        : `Unknown command ${show(command)}\n${USAGE}`);
  }
}

if (require.main === module) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (error) {
    process.stderr.write(`canon: ${messageOf(error)}\n`);
    process.exitCode = 1;
  }
}
```

## Dependencies

| Dependency | Version |
| --- | --- |
| Node.js | 18 or later |
| `acorn` | exactly 8.15.0 |

Only installation needs the network. Every command runs offline.

## Install and run

Put both files in one directory, then:

```sh
npm install
npm link        # optional: puts `canon` on your PATH

canon pin sample
canon audit sample
canon where sample stock
canon why sample stock.cjs 1
canon zoom sample
```

Without `npm link`, replace `canon` with `node lab.cjs`. From CommonJS:

```js
const { audit, pin } = require('./lab.cjs');
pin('sample');
const report = audit('sample', { runTests: true });
```

**First check:** after pinning, the `sample` audit should exit 0. Its `stats` should show 2 nodes, 1 anchor, 6 tokens, 6 covered, 0 shared, 1 test and 1 passed.

## Assumptions

**Source and map**
- Token lines are Acorn's, while anchor lines split on LF only. They can differ in files containing a lone CR, U+2028 or U+2029.
- Tokens come from Acorn's standalone tokenizer. If it throws on a program that parses, the parser's own tokens are used.
- Discovery doesn't follow symlinked directories. Symlinked JavaScript files do count.
- `pin` doesn't require an anchor's file to be in scope, only readable and inside the subject. `audit` enforces scope.
- Relative `FILE` arguments to `why` resolve against the subject directory.

**Definitions**
- An opened file whose `root` names no node counts as malformed. If an opening node fails to open, its `rule` is reported as an empty string.
- An `opens` path containing a backslash is rejected.

**Evidence**
- Async and generator functions are malformed cases, and returning a promise fails the test.
- A case that references an unknown ID adds an error but still runs.
- Cached modules inside the subject are reloaded on each audit, except the engine itself.
- In the CLI, anything evidence writes through `process.stdout` goes to stderr, so the JSON stays valid.

**Zoom**
- The `Requires` and `Opens into` line is its own paragraph, after a blank line.
- Only unreadable definitions that the page needs make it fail.
- If a shown definition's root itself opens a file, `--all` lists that inside first, with IDs prefixed by the root's local ID.