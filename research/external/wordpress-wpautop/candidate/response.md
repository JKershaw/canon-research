```js
// autop.mjs: paragraph and line-break formatter (wpautop-style), no dependencies.

const WS = '[ \\t\\n\\x0B\\f\\r]';

const BLOCKS =
  '(?:table|thead|tfoot|caption|col|colgroup|tbody|tr|td|th|div|dl|dd|dt|ul|ol|li|pre|form|map|area|blockquote|address|style|p|h1|h2|h3|h4|h5|h6|hr|fieldset|legend|section|article|aside|hgroup|header|footer|nav|figure|figcaption|details|menu|summary)';

const LOOSE = `<\\/?${BLOCKS}[^>]*>`;

const re = (src, flags = 'g') => new RegExp(src, flags);

// Precompiled patterns
const R_BR_PAIRS = re(`<br${WS}*\\/?>${WS}*<br${WS}*\\/?>`);
const R_STRICT_OPEN = re(`(<${BLOCKS}[ \\t\\n\\x0B\\f\\r\\/>])`);
const R_CLOSE = re(`(<\\/${BLOCKS}>)`);
const R_HR = re(`(<hr${WS}*\\/?>)`);

const R_OPT1 = re(`${WS}*<option`);
const R_OPT2 = re(`<\\/option>${WS}*`);
const R_OBJ1 = re(`(<object[^>]*>)${WS}*`);
const R_OBJ2 = re(`${WS}*<\\/object>`);
const R_OBJ3 = re(`${WS}*(<\\/?(?:param|embed)[^>]*>)${WS}*`);
const R_AV1 = re(`([<\\[](?:audio|video)[^>\\]]*[>\\]])${WS}*`);
const R_AV2 = re(`${WS}*([<\\[]\\/(?:audio|video)[>\\]])`);
const R_AV3 = re(`${WS}*(<(?:source|track)[^>]*>)${WS}*`);
const R_FIG1 = re(`${WS}*(<figcaption[^>]*>)`);
const R_FIG2 = re(`<\\/figcaption>${WS}*`);

const R_MULTI_NL = /\n\n+/g;
const R_SEP = re(`\\n${WS}*\\n`, '');

const R_P_EMPTY = re(`<p>${WS}*<\\/p>`);
const R_P_DIV = /<p>([^<]+)<\/(div|address|form)>/g;
const R_P_LOOSE_WRAP = re(`<p>${WS}*(${LOOSE})${WS}*<\\/p>`);
const R_P_LI = /<p>(<li[^\n]+?)<\/p>/g;
const R_P_BQ = /<p><blockquote((?:[^>"']|"[^"]*"|'[^']*')*)>/gi;
const R_P_BEFORE_LOOSE = re(`<p>${WS}*(${LOOSE})`);
const R_LOOSE_BEFORE_PCLOSE = re(`(${LOOSE})${WS}*<\\/p>`);

const R_RAW = /<(script|style|svg|math)[\s\S]*?<\/\1>/g;
const R_BR_NORM = /<br\/?>/g;
const R_LINEBREAK = re(`(?<!<br \\/>)${WS}*\\n`);

const R_LOOSE_BR = re(`(${LOOSE})${WS}*<br \\/>`);
const R_BR_BEFORE = re(`<br \\/>(${WS}*<\\/?(?:p|li|div|dl|dd|dt|th|pre|td|ul|ol)[^>]*>)`);
const R_END_P = /\n<\/p>(\n?)$/;

const NL_PH = ' <!-- nl --> ';

function trimEmptySet(s) {
  const isT = (c) =>
    c === ' ' || c === '\t' || c === '\n' || c === '\r' || c === '\0' || c === '\x0B';
  let a = 0, b = s.length;
  while (a < b && isT(s[a])) a++;
  while (b > a && isT(s[b - 1])) b--;
  return s.slice(a, b);
}

function tagNewlines(text) {
  let out = '';
  let i = 0;
  const n = text.length;
  while (i < n) {
    const lt = text.indexOf('<', i);
    if (lt === -1) {
      out += text.slice(i);
      break;
    }
    out += text.slice(i, lt);
    let end;
    if (text.startsWith('<!--', lt)) {
      const k = text.indexOf('-->', lt + 2);
      end = k === -1 ? n : k + 3;
    } else if (text.startsWith('<![CDATA[', lt)) {
      const k = text.indexOf(']]>', lt + 9);
      end = k === -1 ? n : k + 3;
    } else {
      const k = text.indexOf('>', lt + 1);
      end = k === -1 ? n : k + 1;
    }
    out += text.slice(lt, end).split('\n').join(NL_PH);
    i = end;
  }
  return out;
}

export default function autop(text, br = true) {
  // autop.empty
  text = trimEmptySet(text);
  if (text === '') return '';

  // autop.pad
  text += '\n';

  // autop.pre.extract
  const saved = [];
  if (text.includes('<pre')) {
    const parts = text.split('</pre>');
    const last = parts.pop();
    let out = '';
    for (const part of parts) {
      const s = part.indexOf('<pre');
      if (s === -1) {
        out += part;
        continue;
      }
      out += part.slice(0, s) + `<pre slot-${saved.length}></pre>`;
      saved.push(part.slice(s) + '</pre>');
    }
    text = out + last;
  }

  // autop.br.pairs
  text = text.replace(R_BR_PAIRS, '\n\n');

  // autop.block.space
  text = text.replace(R_STRICT_OPEN, '\n\n$1');
  text = text.replace(R_CLOSE, '$1\n\n');
  text = text.replace(R_HR, '$1\n\n');

  // autop.newline.normalise
  text = text.split('\r\n').join('\n').split('\r').join('\n');

  // autop.tag.newlines
  text = tagNewlines(text);

  // autop.collapse
  if (text.includes('<option')) {
    text = text.replace(R_OPT1, '<option');
    text = text.replace(R_OPT2, '</option>');
  }
  if (text.includes('</object>')) {
    text = text.replace(R_OBJ1, '$1');
    text = text.replace(R_OBJ2, '</object>');
    text = text.replace(R_OBJ3, '$1');
  }
  if (text.includes('<source') || text.includes('<track')) {
    text = text.replace(R_AV1, '$1');
    text = text.replace(R_AV2, '$1');
    text = text.replace(R_AV3, '$1');
  }
  if (text.includes('<figcaption')) {
    text = text.replace(R_FIG1, '$1');
    text = text.replace(R_FIG2, '</figcaption>');
  }

  // autop.paragraphs
  text = text.replace(R_MULTI_NL, '\n\n');
  {
    const pieces = text.split(R_SEP).filter((p) => p !== '');
    let out = '';
    for (const p of pieces) {
      let a = 0, b = p.length;
      while (a < b && p[a] === '\n') a++;
      while (b > a && p[b - 1] === '\n') b--;
      out += '<p>' + p.slice(a, b) + '</p>\n';
    }
    text = out;
  }

  // autop.p.repair
  text = text.replace(R_P_EMPTY, '');
  text = text.replace(R_P_DIV, '<p>$1</p></$2>');
  text = text.replace(R_P_LOOSE_WRAP, '$1');
  text = text.replace(R_P_LI, '$1');
  text = text.replace(R_P_BQ, (_m, a) => '<blockquote' + a + '><p>');
  text = text.split('</blockquote></p>').join('</p></blockquote>');
  text = text.replace(R_P_BEFORE_LOOSE, '$1');
  text = text.replace(R_LOOSE_BEFORE_PCLOSE, '$1');

  // autop.linebreaks
  if (br) {
    text = text.replace(R_RAW, (m) => m.split('\n').join('<KEEP-NL />'));
    text = text.replace(R_BR_NORM, '<br />');
    text = text.replace(R_LINEBREAK, '<br />\n');
    text = text.split('<KEEP-NL />').join('\n');
  }

  // autop.br.cleanup
  text = text.replace(R_LOOSE_BR, '$1');
  text = text.replace(R_BR_BEFORE, '$1');
  text = text.replace(R_END_P, '</p>$1');

  // autop.pre.restore
  for (let i = 0; i < saved.length; i++) {
    text = text.split(`<pre slot-${i}></pre>`).join(saved[i]);
  }

  // autop.tag.restore
  if (text.includes('<!-- nl -->')) {
    text = text.split(NL_PH).join('\n').split('<!-- nl -->').join('\n');
  }

  return text;
}
```

Assumptions:
- Whitespace is matched with an explicit class `[ \t\n\x0B\f\r]` rather than JS `\s`. This keeps U+00A0, U+2028 and other Unicode spaces as ordinary text.
- "No `\n`" in `autop.p.repair` (4) is written as `[^\n]`, not `.`. JS `.` would also exclude U+2028 and U+2029.
- "Ends with" in `autop.br.cleanup` (3) means the true end of the string. That uses JS `$` without the `m` flag, plus an optional trailing `\n`.
- Placeholder restoration and the other literal replacements use `split`/`join`. This keeps `$` sequences in saved `<pre>` content from being read as replacement patterns.
- The tokeniser for `autop.tag.split` is a hand-written scan that follows the comment, CDATA and tag end rules exactly as stated. For example, a comment's `-->` search starts at the character right after `<!`.