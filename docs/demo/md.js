// Markdown, as far as Canon pages use it. Shared by the app (Node) and its window (browser),
// so that both agree on what a line is.
(function (root) {
  'use strict';

  const ITEM = /^( {0,3})([-*+]|\d{1,3}[.)])(\s+|$)/;
  const HEADING = /^(#{1,6})\s+(.*)$/;
  const FENCE = /^ {0,3}(```+|~~~+)/;

  const startsBlock = (l) => HEADING.test(l) || FENCE.test(l) || /^\s*\|/.test(l) || /^ {0,3}>/.test(l) || ITEM.test(l);

  // Blocks: {type, start, end (source lines, end exclusive), raw, quote}
  function parse(text) {
    const lines = String(text).replace(/\r\n?/g, '\n').split('\n');
    const blocks = [];
    walk(lines, 0, 0, blocks);
    return blocks;
  }

  function walk(lines, offset, quote, out) {
    let i = 0;
    const push = (type, from, to, more) => out.push(Object.assign({ type, start: offset + from, end: offset + to, quote }, more));
    while (i < lines.length) {
      const l = lines[i];
      let m;
      if (!l.trim()) { i++; continue; }
      if ((m = l.match(HEADING))) {
        push('heading', i, i + 1, { level: m[1].length, raw: m[2].trim() }); i++; continue;
      }
      if ((m = l.match(FENCE))) {
        let j = i + 1;
        while (j < lines.length && !lines[j].trim().startsWith(m[1])) j++;
        const end = Math.min(j + 1, lines.length);
        push('code', i, end, { raw: lines.slice(i, end).join('\n'), code: lines.slice(i + 1, j).join('\n') });
        i = end; continue;
      }
      if (/^\s*\|/.test(l)) {
        let j = i;
        while (j < lines.length && /^\s*\|/.test(lines[j])) j++;
        const sep = j - i > 1 && /^\s*\|[\s|:-]+$/.test(lines[i + 1]);
        const header = sep ? cells(lines[i]) : [];
        for (let k = sep ? i + 2 : i; k < j; k++) {
          push('row', k, k + 1, { raw: lines[k].trim(), cells: cells(lines[k]), header });
        }
        if (sep && j === i + 2) push('tablehead', i, j, { raw: lines[i].trim(), header });
        i = j; continue;
      }
      if (/^ {0,3}>/.test(l)) {
        let j = i;
        while (j < lines.length && /^ {0,3}>/.test(lines[j])) j++;
        walk(lines.slice(i, j).map((x) => x.replace(/^ {0,3}> ?/, '')), offset + i, quote + 1, out);
        i = j; continue;
      }
      if ((m = l.match(ITEM))) {
        const indent = m[1].length;
        let j = i + 1;
        let fence = null;
        while (j < lines.length) {
          const n = lines[j];
          const lead = n.length - n.trimStart().length;
          if (fence) { if (n.trim().startsWith(fence)) fence = null; j++; continue; }
          if (!n.trim()) {
            let k = j + 1;
            while (k < lines.length && !lines[k].trim()) k++;
            if (k < lines.length && lines[k].length - lines[k].trimStart().length >= indent + 2) { j = k; continue; }
            break;
          }
          if (lead >= indent + 2) { const f = n.trim().match(/^(```+|~~~+)/); if (f) fence = f[1]; j++; continue; }
          if (startsBlock(n)) break;
          j++; // a line that carries on without being indented
        }
        const own = lines.slice(i, j);
        const width = m[0].length;
        const body = [own[0].slice(width)].concat(own.slice(1).map((x) => x.replace(new RegExp('^ {0,' + width + '}'), '')));
        push('item', i, j, { raw: body.join('\n').replace(/[ \t]+$/gm, '').trim(), ordered: /\d/.test(m[2]), marker: m[2] });
        i = j; continue;
      }
      let j = i + 1;
      while (j < lines.length && lines[j].trim() && !startsBlock(lines[j])) j++;
      push('paragraph', i, j, { raw: lines.slice(i, j).map((x) => x.trim()).join('\n') });
      i = j;
    }
  }

  function cells(row) {
    const s = row.trim().replace(/^\|/, '').replace(/\|$/, '');
    return s.split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, '|'));
  }

  const noCode = (s) => s.replace(/(```[\s\S]*?```|`[^`\n]*`)/g, ' ');
  const LINK = /\[((?:[^\[\]]|\[[^\]]*\])*)\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)/g;

  function links(s) {
    const out = [];
    for (const m of noCode(s).matchAll(LINK)) out.push({ text: m[1], href: m[2] });
    return out;
  }

  const onlyPacks = (raw) => /^made with\b/i.test(raw) && links(raw).length > 0 &&
    noCode(raw).replace(LINK, '').replace(/^made with/i, '').replace(/\band\b|[\s,.;]/g, '') === '';

  // Is this block a line that can be checked?
  function checkable(b) {
    if (b.type === 'item' || b.type === 'row' || b.type === 'code') return true;
    return b.type === 'paragraph' && !onlyPacks(b.raw);
  }

  // The exact text that an answer belongs to.
  const lineText = (b) => b.raw.replace(/[ \t]+$/gm, '');

  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  // Inline Markdown to safe HTML. link(href, innerHtml) returns the HTML of a link.
  function inline(s, link) {
    const keep = [];
    const hold = (h) => '\u0000' + (keep.push(h) - 1) + '\u0000';
    let t = String(s).replace(/\u0000/g, '');
    t = t.replace(/`([^`]+)`/g, (_, c) => hold('<code>' + esc(c) + '</code>'));
    t = t.replace(LINK, (_, text, href) => hold(link(href, inline(text, () => esc(text)))));
    t = esc(t);
    t = t.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>').replace(/(^|[^*\w])\*([^*\s][^*]*)\*/g, '$1<em>$2</em>');
    let prev;
    do { prev = t; t = t.replace(/\u0000(\d+)\u0000/g, (_, n) => keep[+n]); } while (t !== prev);
    return t;
  }

  // Small blocks of Markdown (the inside of a list point, notes) to HTML.
  function html(text, link) {
    const blocks = parse(text);
    let out = '';
    let list = null;
    let table = false;
    const close = () => {
      if (list) out += '</' + list + '>';
      if (table) out += '</tbody></table>';
      list = null; table = false;
    };
    for (const b of blocks) {
      if (b.type === 'item') {
        const tag = b.ordered ? 'ol' : 'ul';
        if (list !== tag) { close(); out += '<' + tag + '>'; list = tag; }
        out += '<li>' + itemHtml(b.raw, link) + '</li>';
        continue;
      }
      if (b.type === 'row') {
        if (!table) { close(); out += '<table><thead><tr>' + b.header.map((c) => '<th>' + inline(c, link) + '</th>').join('') + '</tr></thead><tbody>'; table = true; }
        out += '<tr>' + b.cells.map((c) => '<td>' + inline(c, link) + '</td>').join('') + '</tr>';
        continue;
      }
      close();
      if (b.type === 'heading') out += '<h' + Math.min(6, b.level + 1) + '>' + inline(b.raw, link) + '</h' + Math.min(6, b.level + 1) + '>';
      else if (b.type === 'code') out += '<pre><code>' + esc(b.code) + '</code></pre>';
      else if (b.type === 'paragraph') out += '<p>' + inline(b.raw, link) + '</p>';
    }
    close();
    return out;
  }

  function itemHtml(raw, link) {
    const lines = raw.split('\n');
    let i = 1;
    while (i < lines.length && lines[i].trim() && !startsBlock(lines[i]) && !startsBlock(lines[i].trim())) i++;
    const head = inline(lines.slice(0, i).join('\n'), link);
    const rest = lines.slice(i).join('\n');
    return head + (rest.trim() ? html(rest, link) : '');
  }

  const api = { parse, links, checkable, onlyPacks, lineText, inline, html, itemHtml, esc };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.md = api;
})(this);
