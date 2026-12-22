```javascript
// Command-line argument parser (minimist-style), ES module with no dependencies.

const NUMBER_RE = /^[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?$/;
const HEX_RE = /^0x[0-9a-fA-F]+$/;
const LETTER_RE = /\p{L}/u;
const WORD_RE = /[\p{L}0-9_]/u;
const DIGIT_END_RE = /[0-9]\.?$/;
// One or two dashes followed by a non-dash: such a word is an option, not a value.
const OPTION_LIKE_RE = /^--?[^-]/;
const UNSAFE_KEYS = new Set(['__proto__', 'constructor']);

const toList = (v) =>
  typeof v === 'string' ? [v] : Array.isArray(v) ? v.map(String) : [];
const hasOwn = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);
const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const convert = (s) => (NUMBER_RE.test(s) || HEX_RE.test(s) ? Number(s) : s);
const copyValue = (v) => (Array.isArray(v) ? [...v] : v);

// Sets a dotted name as a nested path. Paths containing unsafe keys are ignored.
function setPath(target, name, value) {
  const parts = name.split('.');
  if (parts.some((p) => UNSAFE_KEYS.has(p))) return;
  let cur = target;
  for (const part of parts.slice(0, -1)) {
    if (!isPlainObject(cur[part])) cur[part] = {};
    cur = cur[part];
  }
  cur[parts[parts.length - 1]] = value;
}

export default function parse(args = [], opts = {}) {
  const o = opts || {};
  const input = Array.from(args ?? [], String);
  const strings = new Set(toList(o.string));
  const booleans = new Set(toList(o.boolean));
  const allBoolean = o.boolean === true;
  const stopEarly = o.stopEarly === true;
  const keepTerminated = o['--'] === true;
  const unknown = typeof o.unknown === 'function' ? o.unknown : null;
  const defaults = o.default || {};
  const aliasMap = o.alias || {};

  // Alias graph: every name that is known to the parser.
  const known = new Set([...strings, ...booleans]);
  const links = new Map();
  const link = (a, b) => {
    for (const [x, y] of [[a, b], [b, a]]) {
      if (!links.has(x)) links.set(x, new Set());
      links.get(x).add(y);
    }
  };
  for (const [name, targets] of Object.entries(aliasMap)) {
    known.add(name);
    for (const target of toList(targets)) {
      known.add(target);
      link(name, target);
    }
  }

  // Each option is a group of names that share one value.
  const groups = new Map();
  const groupOf = (name) => {
    if (groups.has(name)) return groups.get(name);
    const seen = new Set([name]);
    const queue = [name];
    while (queue.length) {
      for (const next of links.get(queue.pop()) ?? []) {
        if (!seen.has(next)) {
          seen.add(next);
          queue.push(next);
        }
      }
    }
    const group = { members: [...seen].sort() };
    for (const member of group.members) groups.set(member, group);
    return group;
  };

  const isBoolean = (name) => groupOf(name).members.some((m) => booleans.has(m));
  const isString = (name) => groupOf(name).members.some((m) => strings.has(m));

  const values = new Map(); // group -> value

  const setOption = (name, value) => {
    const group = groupOf(name);
    if (!values.has(group)) {
      values.set(group, value);
      return;
    }
    const current = values.get(group);
    if (isBoolean(name) || typeof current === 'boolean') {
      values.set(group, value);
    } else if (Array.isArray(current)) {
      current.push(value);
    } else {
      values.set(group, [current, value]);
    }
  };

  const textValue = (name, text) => (isString(name) ? text : convert(text));
  const emptyValue = (name) => (isString(name) ? '' : true);

  // Returns { value } if the next word is taken as this option's value, else null.
  const takeNext = (name, word, short) => {
    if (word === undefined || word === '--' || OPTION_LIKE_RE.test(word)) return null;
    if (short && word === '') return null;
    if (isString(name)) return { value: word };
    if (isBoolean(name) || (!short && allBoolean)) {
      if (word === 'true') return { value: true };
      if (word === 'false') return { value: false };
      return null;
    }
    return { value: convert(word) };
  };

  // True when unknown() rejects this word or option. unknown is called only for unknown names.
  const rejected = (isKnown, word) =>
    !isKnown && unknown !== null && unknown(word) === false;

  const keepUnderscoreText = strings.has('_');
  const positional = [];
  let terminated = false;
  let stopped = false;
  let i = 0;

  while (i < input.length) {
    const word = input[i];
    const next = i + 1 < input.length ? input[i + 1] : undefined;

    // Terminator: everything after it is raw text.
    if (word === '--') {
      i++;
      terminated = true;
      break;
    }

    // Long option: --name, --name=value, --no-name.
    if (word.startsWith('--')) {
      const body = word.slice(2);
      const eq = body.indexOf('=');

      if (eq !== -1) {
        const name = body.slice(0, eq);
        const text = body.slice(eq + 1);
        if (!rejected(known.has(name), word)) {
          const value = booleans.has(name) ? text !== 'false' : textValue(name, text);
          setOption(name, value);
        }
        i++;
        continue;
      }

      let name = body;
      let negated = false;
      if (body.startsWith('no-') && body.length > 3 && !known.has(body)) {
        name = body.slice(3);
        negated = true;
      }
      const isKnown = allBoolean || known.has(name);

      if (negated) {
        if (!rejected(isKnown, word)) setOption(name, false);
        i++;
        continue;
      }

      const taken = takeNext(name, next, false);
      if (!rejected(isKnown, word)) {
        setOption(name, taken ? taken.value : emptyValue(name));
      }
      i += taken ? 2 : 1;
      continue;
    }

    // Short group: -abc, -n5, -a=x, -5. A lone "-" is a plain word.
    if (word.startsWith('-') && word !== '-') {
      const chars = Array.from(word.slice(1));
      let used = 0;

      for (let j = 0; j < chars.length; j++) {
        const ch = chars[j];
        const isKnown = known.has(ch);

        // The last character may take the next word as its value.
        if (j === chars.length - 1) {
          const taken = takeNext(ch, next, true);
          if (!rejected(isKnown, word)) {
            setOption(ch, taken ? taken.value : emptyValue(ch));
          }
          used = taken ? 1 : 0;
          break;
        }

        // The rest of the group becomes this option's value, ending the group.
        const after = chars.slice(j + 1).join('');
        let ended = null;
        if (LETTER_RE.test(ch) && after.startsWith('=')) {
          ended = after.slice(1);
        } else if (LETTER_RE.test(ch) && DIGIT_END_RE.test(after)) {
          ended = after;
        } else if (after === '-') {
          ended = after;
        } else if (!WORD_RE.test(chars[j + 1])) {
          ended = after;
        }

        if (ended !== null) {
          if (!rejected(isKnown, word)) setOption(ch, textValue(ch, ended));
          break;
        }

        // Earlier characters never take a value.
        if (!rejected(isKnown, word)) setOption(ch, emptyValue(ch));
      }

      i += 1 + used;
      continue;
    }

    // Plain word.
    if (!rejected(false, word)) {
      positional.push(keepUnderscoreText ? word : convert(word));
    }
    i++;
    if (stopEarly) {
      stopped = true;
      break;
    }
  }

  // Words after the terminator (or the raw tail after stopEarly).
  let tail = input.slice(i);
  if (stopped) {
    // With stopEarly, the first "--" still acts as the terminator.
    const k = tail.indexOf('--');
    if (k === -1) {
      positional.push(...tail);
      tail = [];
    } else {
      positional.push(...tail.slice(0, k));
      tail = tail.slice(k + 1);
      terminated = true;
    }
  }

  let dashDashWords = [];
  if (terminated) {
    if (keepTerminated) dashDashWords = tail;
    else positional.push(...tail);
  }

  const result = {};

  // Given options, under every name in their group.
  for (const [group, value] of values) {
    for (const member of group.members) setPath(result, member, copyValue(value));
  }

  // Defaults fill in options that were not given.
  const handled = new Set(values.keys());
  const candidates = [...booleans, ...Object.keys(defaults)];
  for (const name of candidates) {
    const group = groupOf(name);
    if (handled.has(group)) continue;
    handled.add(group);

    let value;
    if (group.members.some((m) => booleans.has(m))) {
      // Boolean options default to false unless a default is set under a listed name.
      const listed = group.members.find((m) => booleans.has(m) && hasOwn(defaults, m));
      value = listed !== undefined ? defaults[listed] : false;
    } else {
      const found = group.members.find((m) => hasOwn(defaults, m));
      if (found === undefined) continue;
      value = defaults[found];
    }
    for (const member of group.members) setPath(result, member, copyValue(value));
  }

  result._ = positional;
  if (keepTerminated) result['--'] = dashDashWords;
  return result;
}
```