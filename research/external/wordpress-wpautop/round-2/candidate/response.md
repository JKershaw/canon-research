```js
// autop.mjs — paragraph and line-break formatter for hand-written HTML text.

const WS = '[ \\t\\n\\x0B\\f\\r]';
const BLOCKS =
  'table|thead|tfoot|caption|col|colgroup|tbody|tr|td|th|div|dl|dd|dt|ul|ol|li|pre|form|map|area|' +
  'blockquote|address|style|p|h1|h2|h3|h4|h5|h6|hr|fieldset|legend|section|article|aside|hgroup|' +
  'header|footer|nav|figure|figcaption|details|menu|summary';

const STRICT_OPEN = new RegExp(`<(?:${BLOCKS})[ \\t\\n\\x0B\\f\\r/>]`, 'g');
const CLOSING = new RegExp(`</(?:${BLOCKS})>`, 'g');
const LOOSE = `<\\/?(?:${BLOCKS})[^>]*>`;

const NL_PH = ' <!-- nl --> ';

function splitAll(text, search, replacement) {
  return text.split(search).join(replacement);
}

function protectTagNewlines(text) {
  const len = text.length;
  let out = '';
  let i = 0;
  while (i < len) {
    const lt = text.indexOf('<', i);
    if (lt < 0) {
      out += text.slice(i);
      break;
    }
    out += text.slice(i, lt);
    let end;
    if (text.startsWith('!--', lt + 1)) {
      const k = text.indexOf('-->', lt + 2);
      end = k < 0 ? len : k + 3;
    } else if (text.startsWith('![CDATA[', lt + 1)) {
      const k = text.indexOf(']]>', lt + 9);
      end = k < 0 ? len : k + 3;
    } else {
      const k = text.indexOf('>', lt + 1);
      end = k < 0 ? len : k + 1;
    }
    out += splitAll(text.slice(lt, end), '\n', NL_PH);
    i = end;
  }
  return out;
}

export default function autop(text, br = true) {
  // autop.empty
  if (text.replace(/^[ \t\n\r\0\x0B]+|[ \t\n\r\0\x0B]+$/g, '') === '') return '';

  // autop.pad
  let t = text + '\n';

  // autop.pre.extract
  const saved = [];
  if (t.includes('<pre')) {
    const parts = t.split('</pre>');
    const last = parts.pop();
    let out = '';
    for (const part of parts) {
      const s = part.indexOf('<pre');
      if (s < 0) {
        out += part;
        continue;
      }
      const n = saved.length;
      out += part.slice(0, s) + `<pre slot-${n}></pre>`;
      saved.push(part.slice(s) + '</pre>');
    }
    t = out + last;
  }

  // autop.br.pairs
  t = t.replace(new RegExp(`<br${WS}*\\/?>${WS}*<br${WS}*\\/?>`, 'g'), '\n\n');

  // autop.block.space
  t = t.replace(STRICT_OPEN, '\n\n$&');
  t = t.replace(CLOSING, '$&\n\n');
  t = t.replace(new RegExp(`<hr${WS}*\\/?>`, 'g'), '$&\n\n');

  // autop.newline.normalise
  t = splitAll(t, '\r\n', '\n');
  t = splitAll(t, '\r', '\n');

  // autop.tag.newlines
  t = protectTagNewlines(t);

  // autop.collapse
  if (t.includes('<option')) {
    t = t.replace(new RegExp(`${WS}*<option`, 'g'), '<option');
    t = t.replace(new RegExp(`</option>${WS}*`, 'g'), '</option>');
  }
  if (t.includes('</object>')) {
    t = t.replace(new RegExp(`(<object[^>]*>)${WS}*`, 'g'), '$1');
    t = t.replace(new RegExp(`${WS}*</object>`, 'g'), '</object>');
    t = t.replace(new RegExp(`${WS}*(<\\/?(?:param|embed)[^>]*>)${WS}*`, 'g'), '$1');
  }
  if (t.includes('<source') || t.includes('<track')) {
    t = t.replace(new RegExp(`([<\\[](?:audio|video)[^>\\]]*[>\\]])${WS}*`, 'g'), '$1');
    t = t.replace(new RegExp(`${WS}*([<\\[]\\/(?:audio|video)[>\\]])`, 'g'), '$1');
    t = t.replace(new RegExp(`${WS}*(<(?:source|track)[^>]*>)${WS}*`, 'g'), '$1');
  }
  if (t.includes('<figcaption')) {
    t = t.replace(new RegExp(`${WS}*(<figcaption[^>]*>)`, 'g'), '$1');
    t = t.replace(new RegExp(`</figcaption>${WS}*`, 'g'), '</figcaption>');
  }

  // autop.paragraphs
  t = t.replace(/\n\n+/g, '\n\n');
  {
    const pieces = t.split(new RegExp(`\\n${WS}*\\n`));
    let out = '';
    for (const piece of pieces) {
      if (piece === '') continue;
      out += '<p>' + piece.replace(/^\n+|\n+$/g, '') + '</p>\n';
    }
    t = out;
  }

  // autop.p.repair
  t = t.replace(new RegExp(`<p>${WS}*</p>`, 'g'), '');
  t = t.replace(/<p>([^<]+)<\/(div|address|form)>/g, '<p>$1</p></$2>');
  t = t.replace(new RegExp(`<p>${WS}*(${LOOSE})${WS}*</p>`, 'g'), '$1');
  t = t.replace(/<p>(<li[^\n]+?)<\/p>/g, '$1');
  t = t.replace(/<p><blockquote((?:[^>"']|"[^"]*"|'[^']*')*)>/gi, '<blockquote$1><p>');
  t = splitAll(t, '</blockquote></p>', '</p></blockquote>');
  t = t.replace(new RegExp(`<p>${WS}*(${LOOSE})`, 'g'), '$1');
  t = t.replace(new RegExp(`(${LOOSE})${WS}*</p>`, 'g'), '$1');

  // autop.linebreaks
  if (br) {
    t = t.replace(/<(script|style|svg|math)[^]*?<\/\1>/g, (m) => splitAll(m, '\n', '<KEEP-NL />'));
    t = t.replace(/<br\/?>/g, '<br />');
    t = t.replace(new RegExp(`(?<!<br />)${WS}*\\n`, 'g'), '<br />\n');
    t = splitAll(t, '<KEEP-NL />', '\n');
  }

  // autop.br.cleanup
  t = t.replace(new RegExp(`(${LOOSE})${WS}*<br />`, 'g'), '$1');
  t = t.replace(
    new RegExp(`<br />(${WS}*<\\/?(?:p|li|div|dl|dd|dt|th|pre|td|ul|ol)[^>]*>)`, 'g'),
    '$1'
  );
  if (t.endsWith('\n</p>')) {
    t = t.slice(0, -5) + '</p>';
  } else if (t.endsWith('\n</p>\n')) {
    t = t.slice(0, -6) + '</p>\n';
  }

  // autop.pre.restore
  for (let n = 0; n < saved.length; n++) {
    t = splitAll(t, `<pre slot-${n}></pre>`, saved[n]);
  }

  // autop.tag.restore
  if (t.includes('<!-- nl -->')) {
    t = splitAll(t, NL_PH, '\n');
    t = splitAll(t, '<!-- nl -->', '\n');
  }

  return t;
}
```

Assumptions:
- Whitespace is the explicit class `[ \t\n\x0B\f\r]`. I avoided JS `\s` because it also matches Unicode spaces. Likewise "any character except `\n`" is written as `[^\n]` instead of `.`, because `.` also excludes U+2028 and U+2029.
- `br` defaults to `true` when it is omitted (`undefined`).
- br.cleanup step 2 follows WordPress's `wpautop` behaviour. Each match consumes the `<br />` and the following tag, keeps the tag, and does not rescan the consumed tag.
- The step that turns "ends with `\n</p>` or `\n</p>\n`" into `</p>` is applied once, at the end of the text only.
- Literal replacements use split/join, so `$` characters in user text or in saved `<pre>` spans are never treated as replacement patterns.