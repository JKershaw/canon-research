The implementation is below; I also saved it as `queue-slice.js`. I didn't test it. I ran one Node check of `warning()` at the 20-minute boundary, but no output came back, so I can't confirm the result. I found no jsdom or Chromium on this machine, so `mountQueue` and the DOM code have not been run at all.

```javascript
(function () {
  'use strict';

  var STALE_MS = 20 * 60 * 1000;
  var idCounter = 0;

  function nonEmpty(v) {
    return typeof v === 'string' && v.trim() !== '';
  }

  // ---- warning-policy / warning-clock -------------------------------------
  function warning(status, liveLastSeenAt, nowEpochMs) {
    if (status !== 'queued') return null;
    if (liveLastSeenAt === null || liveLastSeenAt === undefined) {
      return 'No runner has polled for work yet. This queued dispatch may wait until a runner is available.';
    }
    var now = typeof nowEpochMs === 'number' ? nowEpochMs : NaN;
    if (!isFinite(now)) return null;
    var seen;
    if (typeof liveLastSeenAt === 'string') {
      seen = liveLastSeenAt.trim() === '' ? NaN : Date.parse(liveLastSeenAt);
    } else if (liveLastSeenAt instanceof Date) {
      seen = liveLastSeenAt.getTime();
    } else if (typeof liveLastSeenAt === 'number') {
      seen = liveLastSeenAt;
    } else {
      seen = NaN;
    }
    if (!isFinite(seen)) return null; // invalid
    var elapsed = now - seen;
    if (elapsed < 0) return null; // future-dated
    if (elapsed > STALE_MS) {
      var shown = liveLastSeenAt instanceof Date ? liveLastSeenAt.toISOString() : String(liveLastSeenAt);
      return 'No runner has polled since ' + shown +
        ' (over 20 minutes ago). This queued dispatch may wait for a runner.';
    }
    return null; // recent
  }

  // ---- row field helpers --------------------------------------------------
  function rowTitle(row) {
    if (nonEmpty(row.issueTitle)) return row.issueTitle;
    if (nonEmpty(row.promptName)) return row.promptName;
    return 'Prompt';
  }

  function executionLabel(row, title) {
    var label = null;
    if (nonEmpty(row.promptName) && row.promptName !== 'Prompt') label = row.promptName;
    else if (nonEmpty(row.kind) && row.kind !== 'custom') label = row.kind;
    if (label === null || label === title) return null;
    return label;
  }

  function targetLabel(target) {
    if (target === null || target === undefined || target === '') return 'cli';
    if (target === 'local') return 'harbour';
    return String(target);
  }

  function promptPreview(prompt) {
    if (typeof prompt !== 'string') return null;
    var lines = prompt.split(/\r\n|\r|\n/);
    for (var i = 0; i < lines.length; i++) {
      var line = lines[i].trim();
      if (line === '') continue;
      if (line.length > 140) line = line.slice(0, 139).replace(/\s+$/, '') + '\u2026';
      return line;
    }
    return null;
  }

  function taskHref(workspace, identifier, source) {
    var href = '/workspace/' + encodeURIComponent(String(workspace)) +
      '/task/' + encodeURIComponent(String(identifier));
    if (nonEmpty(source)) href += '?source=' + encodeURIComponent(source);
    return href;
  }

  function formatLocal(iso) {
    var d = new Date(iso);
    return isNaN(d.getTime()) ? String(iso) : d.toLocaleString();
  }

  // ---- DOM ----------------------------------------------------------------
  function mountQueue(root, options) {
    var opts = options || {};
    var workspace = opts.workspace;
    var readQueue = opts.readQueue;
    var doc = root.ownerDocument || document;
    var mountId = 'queue-slice-' + (++idCounter);
    var rowSeq = 0;

    function el(tag, attrs, text) {
      var node = doc.createElement(tag);
      if (attrs) for (var k in attrs) if (Object.prototype.hasOwnProperty.call(attrs, k)) node.setAttribute(k, attrs[k]);
      if (text !== undefined && text !== null) node.textContent = String(text);
      return node;
    }

    while (root.firstChild) root.removeChild(root.firstChild);

    var container = el('section', { 'aria-labelledby': mountId + '-heading', style: 'font-family:sans-serif;max-width:60rem' });
    var heading = el('h2', { id: mountId + '-heading' }, 'Dispatch queue \u2014 ' + String(workspace));
    var statusEl = el('p', { role: 'status', 'aria-live': 'polite' }, 'Queue not loaded yet.');
    var errorEl = el('p', { role: 'alert', style: 'color:#a00;font-weight:bold' });
    errorEl.hidden = true;
    var list = el('ol', { 'aria-label': 'Queued dispatches', style: 'list-style:none;padding:0;margin:0' });
    container.appendChild(heading);
    container.appendChild(statusEl);
    container.appendChild(errorEl);
    container.appendChild(list);
    root.appendChild(container);

    function addMeta(dl, term, valueNode) {
      var wrap = el('div', { style: 'display:flex;gap:0.4rem' });
      wrap.appendChild(el('dt', { style: 'font-weight:bold' }, term + ':'));
      var dd = el('dd', { style: 'margin:0' });
      if (typeof valueNode === 'string') dd.textContent = valueNode;
      else dd.appendChild(valueNode);
      wrap.appendChild(dd);
      dl.appendChild(wrap);
    }

    function renderRow(row) {
      row = row || {};
      var li = el('li', { style: 'margin:0 0 0.75rem 0' });
      var titleId = mountId + '-row-' + (++rowSeq);
      var title = rowTitle(row);
      var region = el('section', {
        role: 'region',
        'aria-labelledby': titleId,
        style: 'border:1px solid #888;border-radius:6px;padding:0.6rem 0.8rem'
      });
      if (row.id !== undefined && row.id !== null) region.setAttribute('data-dispatch-id', String(row.id));
      region.appendChild(el('h3', { id: titleId, style: 'margin:0 0 0.4rem 0;font-size:1.05rem' }, title));

      // issue navigation
      if (nonEmpty(row.issueIdentifier)) {
        var nav = el('p', { style: 'margin:0 0 0.4rem 0;display:flex;gap:0.8rem;flex-wrap:wrap' });
        if (nonEmpty(row.issueUrl)) {
          nav.appendChild(el('a', { href: row.issueUrl, rel: 'noopener noreferrer' }, row.issueIdentifier));
        } else {
          nav.appendChild(el('span', null, row.issueIdentifier));
        }
        nav.appendChild(el('a', { href: taskHref(workspace, row.issueIdentifier, row.issueSource) },
          'Task page for ' + row.issueIdentifier));
        region.appendChild(nav);
      }

      // execution metadata
      var dl = el('dl', { style: 'margin:0 0 0.4rem 0;display:flex;flex-wrap:wrap;gap:0.2rem 1.2rem;font-size:0.9rem' });
      if (row.dispatchedAt !== undefined && row.dispatchedAt !== null && row.dispatchedAt !== '') {
        addMeta(dl, 'Dispatched', el('time', { datetime: String(row.dispatchedAt) }, formatLocal(row.dispatchedAt)));
      }
      addMeta(dl, 'Target', targetLabel(row.target));
      var exec = executionLabel(row, title);
      if (exec !== null) addMeta(dl, 'Run', exec);
      if (nonEmpty(row.repo)) addMeta(dl, 'Repository', row.repo);
      if (nonEmpty(row.model)) addMeta(dl, 'Model', row.model);
      if (nonEmpty(row.harness)) addMeta(dl, 'Harness', row.harness);
      if (row.followUpTo !== undefined && row.followUpTo !== null && row.followUpTo !== '' && row.followUpTo !== false) {
        addMeta(dl, 'Follow-up', row.followUpTo === true ? 'yes' : 'to ' + String(row.followUpTo));
      }
      if (row.force === true) addMeta(dl, 'Force', 'yes');
      region.appendChild(dl);

      var preview = promptPreview(row.prompt);
      if (preview !== null) {
        region.appendChild(el('p', { style: 'margin:0 0 0.4rem 0;font-family:monospace;color:#333' }, preview));
      }

      if (nonEmpty(row.consumerPollWarning)) {
        region.appendChild(el('p', {
          role: 'note',
          style: 'margin:0;padding:0.3rem 0.5rem;background:#fff4cc;border-left:4px solid #c90'
        }, row.consumerPollWarning));
      }

      li.appendChild(region);
      return li;
    }

    function clearList() {
      while (list.firstChild) list.removeChild(list.firstChild);
    }

    function applySuccess(rows) {
      clearList();
      errorEl.hidden = true;
      errorEl.textContent = '';
      if (rows.length === 0) {
        statusEl.textContent = 'The queue is empty.';
        return;
      }
      for (var i = 0; i < rows.length; i++) list.appendChild(renderRow(rows[i]));
      statusEl.textContent = rows.length === 1 ? '1 dispatch queued.' : rows.length + ' dispatches queued.';
    }

    function applyFailure(err) {
      clearList();
      statusEl.textContent = '';
      var detail = err && err.message ? ': ' + err.message : '.';
      errorEl.textContent = 'Could not load the dispatch queue' + detail;
      errorEl.hidden = false;
    }

    // Each call starts its own read immediately; outcomes are applied in
    // settlement order (last to settle wins). No cancel/skip/debounce.
    return async function refresh() {
      var pending;
      try {
        pending = Promise.resolve(readQueue(workspace));
      } catch (e) {
        pending = Promise.reject(e);
      }
      try {
        var rows = await pending;
        if (!Array.isArray(rows)) throw new Error('queue read did not return a list');
        applySuccess(rows);
      } catch (e) {
        applyFailure(e);
      }
    };
  }

  var api = { warning: warning, mountQueue: mountQueue };
  if (typeof module === 'object' && module && module.exports) {
    module.exports = api;
  } else {
    globalThis.QueueSlice = api;
  }
})();
```

**Assumptions**

- **Overlapping refreshes:** each call reads immediately, before its first `await`. Its result is applied when that read settles, so whichever read settles last decides what is shown. Every promise returned by refresh resolves (never rejects) once its outcome has been applied. A read that throws synchronously, or resolves to something that isn't an array, counts as a failed read.
- **Failed read:** this replaces the previous result. Earlier rows are cleared and an error message is shown. The next successful read clears the error.
- **Empty queue:** a successful empty read shows "The queue is empty." in a status area. Before the first refresh, that area says "Queue not loaded yet."
- **Missing live poll:** `undefined` is treated the same as `null` (never polled).
- **Invalid poll time:** an empty or unparseable timestamp, or a clock value that isn't a finite number, returns `null`.
- **Exactly 20 minutes elapsed:** counts as recent and returns `null`.
- **Stale warning text:** includes the supplied timestamp string exactly as given.
- **"Present" and "non-empty":** these mean a string that isn't blank after trimming. Comparisons against `Prompt`, `custom` and the row title use the raw value.
- **Target:** a missing, `null` or empty target shows as `cli`. `local` shows as `harbour`. Any other value is shown unchanged.
- **Follow-up and force:** `followUpTo` shows as "to {value}", or "yes" if it is `true`. Force is shown only when it is exactly `true`.
- **Issue links:** with no `issueUrl`, the issue identifier is plain text. The internal task link is labelled "Task page for {identifier}" so its accessible name differs from the external link.
- **Row structure:** each row is a `<section role="region">` labelled by its `<h3>` title, inside an `<ol>`. The dispatch `id` is exposed as `data-dispatch-id`.
- **Display:** the dispatch time uses `toLocaleString()` in a `<time>` element. Minimal inline styles keep each row visibly separate, and all metadata and warnings are always visible.
- **Node:** the code uses `root.ownerDocument`, so it can run against a DOM such as jsdom.