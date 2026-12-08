// OUTER CONTROL, same author as the definition (not independent). Written from spec.json
// to check the definition against the fixed set before freezing. Not shown to the child.
const WS = '[ \\t\\n\\v\\f\\r]';
const B = '(?:table|thead|tfoot|caption|col|colgroup|tbody|tr|td|th|div|dl|dd|dt|ul|ol|li|pre|form|map|area|blockquote|address|style|p|h[1-6]|hr|fieldset|legend|section|article|aside|hgroup|header|footer|nav|figure|figcaption|details|menu|summary)';
const LOOSE = `</?${B}[^>]*>`;
const re = (s, f = 'g') => new RegExp(s, f);

function splitTags(t) {
  const out = []; let i = 0, last = 0;
  while (i < t.length) {
    if (t[i] !== '<') { i++; continue; }
    let end;
    if (t.startsWith('!--', i + 1)) { const k = t.indexOf('-->', i + 2); end = k < 0 ? t.length : k + 3; }
    else if (t.startsWith('![CDATA[', i + 1)) { const k = t.indexOf(']]>', i + 9); end = k < 0 ? t.length : k + 3; }
    else { const k = t.indexOf('>', i + 1); end = k < 0 ? t.length : k + 1; }
    out.push(t.slice(last, i), t.slice(i, end)); last = i = end;
  }
  out.push(t.slice(last));
  return out;
}

export default function autop(text, br = true) {
  if (text.replace(/^[ \t\n\r\0\v]+|[ \t\n\r\0\v]+$/g, '') === '') return '';
  text += '\n';
  const pre = [];
  if (text.includes('<pre')) {
    const parts = text.split('</pre>'); const lastPart = parts.pop(); text = '';
    for (const part of parts) {
      const s = part.indexOf('<pre');
      if (s < 0) { text += part; continue; }
      const name = `<pre slot-${pre.length}></pre>`;
      pre.push([name, part.slice(s) + '</pre>']);
      text += part.slice(0, s) + name;
    }
    text += lastPart;
  }
  text = text.replace(re(`<br${WS}*/?>${WS}*<br${WS}*/?>`), '\n\n');
  text = text.replace(re(`(<${B}[ \\t\\n\\v\\f\\r/>])`), '\n\n$1');
  text = text.replace(re(`(</${B}>)`), '$1\n\n');
  text = text.replace(re(`(<hr${WS}*/?>)`), '$1\n\n');
  text = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  text = splitTags(text).map((p, i) => (i % 2 ? p.split('\n').join(' <!-- nl --> ') : p)).join('');
  if (text.includes('<option')) text = text.replace(re(`${WS}*<option`), '<option').replace(re(`</option>${WS}*`), '</option>');
  if (text.includes('</object>')) {
    text = text.replace(re(`(<object[^>]*>)${WS}*`), '$1').replace(re(`${WS}*</object>`), '</object>');
    text = text.replace(re(`${WS}*(</?(?:param|embed)[^>]*>)${WS}*`), '$1');
  }
  if (text.includes('<source') || text.includes('<track')) {
    text = text.replace(re(`([<\\[](?:audio|video)[^>\\]]*[>\\]])${WS}*`), '$1');
    text = text.replace(re(`${WS}*([<\\[]/(?:audio|video)[>\\]])`), '$1');
    text = text.replace(re(`${WS}*(<(?:source|track)[^>]*>)${WS}*`), '$1');
  }
  if (text.includes('<figcaption')) text = text.replace(re(`${WS}*(<figcaption[^>]*>)`), '$1').replace(re(`</figcaption>${WS}*`), '</figcaption>');
  text = text.replace(/\n\n+/g, '\n\n');
  text = text.split(re(`\\n${WS}*\\n`)).filter(Boolean).map(p => '<p>' + p.replace(/^\n+|\n+$/g, '') + '</p>\n').join('');
  text = text.replace(re(`<p>${WS}*</p>`), '');
  text = text.replace(/<p>([^<]+)<\/(div|address|form)>/g, '<p>$1</p></$2>');
  text = text.replace(re(`<p>${WS}*(${LOOSE})${WS}*</p>`), '$1');
  text = text.replace(/<p>(<li[^\n]+?)<\/p>/g, '$1');
  text = text.replace(/<p><blockquote((?:[^>"']|"[^"]*"|'[^']*')*)>/gi, '<blockquote$1><p>');
  text = text.split('</blockquote></p>').join('</p></blockquote>');
  text = text.replace(re(`<p>${WS}*(${LOOSE})`), '$1');
  text = text.replace(re(`(${LOOSE})${WS}*</p>`), '$1');
  if (br) {
    text = text.replace(/<(script|style|svg|math)[^]*?<\/\1>/g, m => m.split('\n').join('<KEEP-NL />'));
    text = text.split('<br>').join('<br />').split('<br/>').join('<br />');
    text = text.replace(re(`(?<!<br />)${WS}*\\n`), '<br />\n');
    text = text.split('<KEEP-NL />').join('\n');
  }
  text = text.replace(re(`(${LOOSE})${WS}*<br />`), '$1');
  text = text.replace(re(`<br />(${WS}*</?(?:p|li|div|dl|dd|dt|th|pre|td|ul|ol)[^>]*>)`), '$1');
  text = text.replace(/\n<\/p>(?=\n?$)/, '</p>');
  for (const [name, saved] of pre) text = text.split(name).join(saved);
  if (text.includes('<!-- nl -->')) text = text.split(' <!-- nl --> ').join('\n').split('<!-- nl -->').join('\n');
  return text;
}
