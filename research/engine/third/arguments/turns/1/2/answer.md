```javascript
// argv.js: parse command-line words into an object.
//
// Where the spec left room, these choices were made:
// - A name listed in both `boolean` and `string` is treated as boolean.
// - Aliases form connected groups, so a<->b and b<->c make a, b and c one group.
// - A dotted name that runs into an existing non-object on the command line
//   replaces that value with an object. Defaults never overwrite anything.
// - `--name` followed by a bare `--` takes `--` as its value, because the
//   value rule only excludes `--` followed by a non-dash.

const NUMBER_RE = /^[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?$/;
const HEX_RE = /^0x[0-9a-fA-F]+$/;
const OPTION_LIKE_RE = /^--?[^-]/; // "-x", "--x", "-5" match; "-", "--", "---x" do not
const UNSAFE_PARTS = new Set(['__proto__', 'constructor']);

const hasOwn = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);
const isContainer = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const namesOf = (x) => (Array.isArray(x) ? x : [x]).filter((s) => typeof s === 'string');

function numify(text) {
  return NUMBER_RE.test(text) || HEX_RE.test(text) ? Number(text) : text;
}

function pathParts(name) {
  const parts = name.split('.');
  return parts.some((p) => UNSAFE_PARTS.has(p)) ? null : parts;
}

function getPath(obj, name) {
  const parts = pathParts(name);
  if (!parts) return undefined;
  let cur = obj;
  for (const p of parts) {
    if (!isContainer(cur) || !hasOwn(cur, p)) return undefined;
    cur = cur[p];
  }
  return cur;
}

// True if `name` can be stored without replacing an existing non-object.
function canNest(obj, name) {
  const parts = pathParts(name);
  if (!parts) return false;
  let cur = obj;
  for (const p of parts.slice(0, -1)) {
    if (!hasOwn(cur, p)) return true;
    if (!isContainer(cur[p])) return false;
    cur = cur[p];
  }
  return true;
}

function setPath(obj, name, value) {
  const parts = pathParts(name);
  if (!parts) return;
  let cur = obj;
  for (const p of parts.slice(0, -1)) {
    if (!hasOwn(cur, p) || !isContainer(cur[p])) cur[p] = {};
    cur = cur[p];
  }
  cur[parts[parts.length - 1]] = value;
}

export default function parse(args, opts) {
  const options = opts ?? {};
  const argv = Array.from(args ?? [], String);

  const stringNames = new Set(namesOf(options.string));
  const booleanNames = new Set(namesOf(options.boolean));
  const allBoolean = options.boolean === true;
  const stopEarly = options.stopEarly === true;
  const collectDashes = options['--'] === true;
  const unknown = typeof options.unknown === 'function' ? options.unknown : null;
  const defaults = options.default ?? {};
  const plainKeepsText = stringNames.has('_');

  // Alias graph: undirected. A group is a connected component.
  const edges = new Map();
  const link = (a, b) => {
    for (const [from, to] of [[a, b], [b, a]]) {
      if (!edges.has(from)) edges.set(from, new Set());
      edges.get(from).add(to);
    }
  };
  for (const [name, targets] of Object.entries(options.alias ?? {})) {
    for (const target of namesOf(targets)) link(name, target);
  }

  const groupCache = new Map();
  const groupOf = (name) => {
    let group = groupCache.get(name);
    if (!group) {
      const seen = new Set([name]);
      const stack = [name];
      while (stack.length > 0) {
        for (const next of edges.get(stack.pop()) ?? []) {
          if (!seen.has(next)) {
            seen.add(next);
            stack.push(next);
          }
        }
      }
      group = [...seen];
      groupCache.set(name, group);
    }
    return group;
  };

  const isBoolean = (name) => groupOf(name).some((n) => booleanNames.has(n));
  const isText = (name) => groupOf(name).some((n) => stringNames.has(n));
  const isKnown = (name) =>
    stringNames.has(name) || booleanNames.has(name) || edges.has(name);
  // Value for an option given without a value of its own.
  const emptyValue = (name) => (isText(name) && !isBoolean(name) ? '' : true);
  // Text for string options, number conversion for everything else.
  const typed = (name, text) => (isText(name) ? text : numify(text));
  // unknown() rejects only when it returns exactly false.
  const rejects = (known, arg) => !known && unknown !== null && unknown(arg) === false;

  const result = {};

  // Store a value under every name in the option's alias group.
  // Repeated options collect into an array unless the option is boolean
  // or its current value is a boolean.
  const assign = (name, value) => {
    const current = getPath(result, name);
    let next;
    if (current === undefined || typeof current === 'boolean' || isBoolean(name)) {
      next = value;
    } else if (Array.isArray(current)) {
      next = [...current, value];
    } else {
      next = [current, value];
    }
    for (const n of groupOf(name)) {
      setPath(result, n, Array.isArray(next) ? [...next] : next);
    }
  };

  const positional = [];
  const dashArgs = [];
  let dashSeen = false;
  let stopped = false;

  for (let i = 0; i < argv.length; i++) {
    const word = argv[i];

    if (dashSeen) {
      (collectDashes ? dashArgs : positional).push(word);
      continue;
    }
    if (word === '--') {
      dashSeen = true;
      continue;
    }
    if (stopped) {
      positional.push(word);
      continue;
    }

    // Long options: --name=value, --no-name, --name
    if (word.startsWith('--')) {
      const eq = word.indexOf('=');
      if (eq !== -1) {
        const name = word.slice(2, eq);
        const raw = word.slice(eq + 1);
        // Only a name listed in `boolean` converts to a boolean here.
        const value = booleanNames.has(name) ? raw !== 'false' : typed(name, raw);
        if (!rejects(isKnown(name), word)) assign(name, value);
      } else if (word.length > 5 && word.startsWith('--no-')) {
        const name = word.slice(5);
        if (!rejects(allBoolean || isKnown(name), word)) assign(name, false);
      } else {
        const name = word.slice(2);
        const next = argv[i + 1];
        let value;
        let took = false;
        if (isBoolean(name) || allBoolean) {
          if (next === 'true' || next === 'false') {
            value = next === 'true';
            took = true;
          } else {
            value = emptyValue(name);
          }
        } else if (next !== undefined && !OPTION_LIKE_RE.test(next)) {
          value = typed(name, next);
          took = true;
        } else {
          value = emptyValue(name);
        }
        if (took) i++;
        if (!rejects(allBoolean || isKnown(name), word)) assign(name, value);
      }
      continue;
    }

    // Single-dash groups: -abc, -n5, -5, -a=x, -a/b
    if (word.length > 1 && word.startsWith('-')) {
      const chars = Array.from(word.slice(1));
      const lastIndex = chars.length - 1;
      for (let j = 0; j < chars.length; j++) {
        const ch = chars[j];
        const rest = chars.slice(j + 1).join('');
        const isLetter = /^[A-Za-z]$/.test(ch);

        // The rest of the group becomes this character's value in these cases.
        let inline;
        if (j < lastIndex) {
          if (isLetter && rest[0] === '=') inline = rest.slice(1);
          else if (isLetter && /\d\.?$/.test(rest)) inline = rest;
          else if (rest === '-') inline = rest;
          else if (!/[A-Za-z0-9_]/.test(rest[0]) && j + 1 < lastIndex) inline = rest;
        }

        let value;
        let took = false;
        if (inline !== undefined) {
          value = typed(ch, inline);
        } else if (j < lastIndex) {
          // Characters before the last never take a value.
          value = emptyValue(ch);
        } else {
          // The last character may take the next word, but never an empty one.
          const next = argv[i + 1];
          if (isBoolean(ch)) {
            if (next === 'true' || next === 'false') {
              value = next === 'true';
              took = true;
            } else {
              value = emptyValue(ch);
            }
          } else if (next !== undefined && next !== '' && !OPTION_LIKE_RE.test(next)) {
            value = typed(ch, next);
            took = true;
          } else {
            value = emptyValue(ch);
          }
        }

        if (took) i++;
        if (!rejects(isKnown(ch), word)) assign(ch, value);
        if (inline !== undefined) break;
      }
      continue;
    }

    // A plain word. It is kept unless unknown() rejects it.
    if (stopEarly) stopped = true;
    if (unknown === null || unknown(word) !== false) {
      positional.push(plainKeepsText ? word : numify(word));
    }
  }

  // Defaults fill only what was not given, and never overwrite anything.
  const fill = (name, value) => {
    if (value === undefined || getPath(result, name) !== undefined) return;
    for (const n of groupOf(name)) {
      if (canNest(result, n)) setPath(result, n, value);
    }
  };

  // Boolean options default to false unless a default under their own name says otherwise.
  for (const name of booleanNames) {
    const given = hasOwn(defaults, name) ? defaults[name] : undefined;
    fill(name, given === undefined ? false : given);
  }
  // Defaults under an alias of a boolean are ignored.
  for (const name of Object.keys(defaults)) {
    if (name === '_' || booleanNames.has(name) || isBoolean(name)) continue;
    fill(name, defaults[name]);
  }

  result._ = positional;
  if (collectDashes) result['--'] = dashArgs;
  return result;
}
```