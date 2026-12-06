'use strict';
(function () {
  var STALE_MS = 20 * 60 * 1000;
  var PREVIEW_MAX = 140;
  var WAIT_TEXT = 'this queued dispatch may wait until a runner is available.';
  var mountCount = 0;

  function warning(status, liveLastSeenAt, nowEpochMs) {
    if (status !== 'queued') return null;
    if (liveLastSeenAt === null || liveLastSeenAt === undefined) {
      return 'No runner has polled for work yet; ' + WAIT_TEXT;
    }
    var now = Number(nowEpochMs);
    if (typeof nowEpochMs !== 'number' || !isFinite(now)) return null;
    var seen;
    if (typeof liveLastSeenAt === 'string') {
      if (liveLastSeenAt.trim() === '') return null;
      seen = Date.parse(liveLastSeenAt);
    } else if (typeof liveLastSeenAt === 'number') {
      seen = liveLastSeenAt;
    } else if (liveLastSeenAt instanceof Date) {
      seen = liveLastSeenAt.getTime();
    } else {
      return null;
    }
    if (!isFinite(seen)) return null;
    var elapsed = now - seen;
    if (elapsed < 0) return null;
    if (elapsed > STALE_MS) {
      return 'The last runner poll was at ' + String(liveLastSeenAt) +
        ', more than 20 minutes ago; ' + WAIT_TEXT;
    }
    return null;
  }

  function hasText(v) {
    return typeof v === 'string' && v.trim() !== '';
  }

  function rowTitle(row) {
    if (hasText(row.issueTitle)) return row.issueTitle;
    if (hasText(row.promptName)) return row.promptName;
    return 'Prompt';
  }

  function promptPreview(prompt) {
    if (typeof prompt !== 'string') return null;
    var lines = prompt.split(/\r\n|\r|\n/);
    for (var i = 0; i < lines.length; i++) {
      var line = lines[i].trim();
      if (line !== '') {
        if (line.length > PREVIEW_MAX) line = line.slice(0, PREVIEW_MAX - 1).trimEnd() + '\u2026';
        return line;
      }
    }
    return null;
  }

  function taskHref(workspace, row) {
    var href = '/workspace/' + encodeURIComponent(String(workspace)) +
      '/task/' + encodeURIComponent(String(row.issueIdentifier));
    if (hasText(row.issueSource)) href += '?source=' + encodeURIComponent(row.issueSource);
    return href;
  }

  function targetLabel(target) {
    if (target === null || target === undefined || target === '') return 'cli';
    if (target === 'local') return 'harbour';
    return String(target);
  }

  function localTime(iso) {
    var d = new Date(iso);
    return isNaN(d.getTime()) ? String(iso) : d.toLocaleString();
  }

  function mountQueue(root, options) {
    var opts = options || {};
    var workspace = opts.workspace;
    var readQueue = opts.readQueue;
    var doc = root.ownerDocument || document;
    var prefix = 'qs' + (++mountCount) + '-';
    var generation = 0;

    function el(tag, text) {
      var node = doc.createElement(tag);
      if (text !== undefined) node.textContent = text;
      return node;
    }

    while (root.firstChild) root.removeChild(root.firstChild);
    var wrapper = el('section');
    wrapper.setAttribute('aria-labelledby', prefix + 'heading');
    var heading = el('h2', 'Dispatch queue');
    heading.id = prefix + 'heading';
    var status = el('p');
    status.setAttribute('role', 'status');
    var errorBox = el('p');
    errorBox.setAttribute('role', 'alert');
    errorBox.hidden = true;
    var list = el('ol');
    list.setAttribute('aria-label', 'Queued dispatches');
    list.style.listStyle = 'none';
    list.style.padding = '0';
    wrapper.appendChild(heading);
    wrapper.appendChild(status);
    wrapper.appendChild(errorBox);
    wrapper.appendChild(list);
    root.appendChild(wrapper);

    function addMeta(dl, term, value, node) {
      dl.appendChild(el('dt', term));
      var dd = el('dd');
      if (node) dd.appendChild(node); else dd.textContent = value;
      dl.appendChild(dd);
    }

    function renderRow(row, index) {
      var li = el('li');
      var card = el('section');
      var titleId = prefix + 'row-' + index;
      card.setAttribute('aria-labelledby', titleId);
      card.style.border = '1px solid currentColor';
      card.style.margin = '0.5em 0';
      card.style.padding = '0.5em';
      var title = rowTitle(row);
      var h = el('h3', title);
      h.id = titleId;
      card.appendChild(h);

      if (hasText(row.consumerPollWarning)) {
        var w = el('p', row.consumerPollWarning);
        w.setAttribute('role', 'note');
        w.setAttribute('data-part', 'warning');
        card.appendChild(w);
      }

      if (hasText(row.issueIdentifier)) {
        var nav = el('nav');
        nav.setAttribute('aria-label', 'Issue navigation for ' + title);
        var issueNode;
        if (hasText(row.issueUrl)) {
          issueNode = el('a', row.issueIdentifier);
          issueNode.href = row.issueUrl;
          issueNode.rel = 'noopener noreferrer';
        } else {
          issueNode = el('span', row.issueIdentifier);
        }
        nav.appendChild(issueNode);
        nav.appendChild(doc.createTextNode(' \u00b7 '));
        var task = el('a', 'Task page for ' + row.issueIdentifier);
        task.setAttribute('href', taskHref(workspace, row));
        nav.appendChild(task);
        card.appendChild(nav);
      }

      var dl = el('dl');
      if (row.dispatchedAt) {
        var t = el('time', localTime(row.dispatchedAt));
        t.setAttribute('datetime', String(row.dispatchedAt));
        addMeta(dl, 'Dispatched', null, t);
      }
      addMeta(dl, 'Target', targetLabel(row.target));
      var label = hasText(row.promptName) ? row.promptName
        : (hasText(row.kind) && row.kind !== 'custom' ? row.kind : null);
      if (label !== null && label !== title) addMeta(dl, 'Prompt', label);
      if (hasText(row.repo)) addMeta(dl, 'Repository', row.repo);
      if (hasText(row.model)) addMeta(dl, 'Model', row.model);
      if (hasText(row.harness)) addMeta(dl, 'Harness', row.harness);
      if (row.followUpTo !== null && row.followUpTo !== undefined && row.followUpTo !== '') {
        addMeta(dl, 'Follow-up to', String(row.followUpTo));
      }
      if (row.force === true) addMeta(dl, 'Force', 'Forced');
      card.appendChild(dl);

      var preview = promptPreview(row.prompt);
      if (preview !== null) {
        var p = el('p', preview);
        p.setAttribute('data-part', 'prompt-preview');
        card.appendChild(p);
      }

      li.appendChild(card);
      return li;
    }

    function clearList() {
      while (list.firstChild) list.removeChild(list.firstChild);
    }

    status.textContent = 'Not loaded yet.';

    return async function refresh() {
      var mine = ++generation;
      var rows;
      try {
        rows = await readQueue(workspace);
        if (!Array.isArray(rows)) throw new Error('Queue reader did not return an array');
      } catch (err) {
        if (mine !== generation) return;
        clearList();
        status.textContent = '';
        errorBox.textContent = 'Failed to load the dispatch queue.';
        errorBox.hidden = false;
        return;
      }
      if (mine !== generation) return;
      clearList();
      errorBox.textContent = '';
      errorBox.hidden = true;
      if (rows.length === 0) {
        status.textContent = 'The dispatch queue is empty.';
        return;
      }
      var frag = doc.createDocumentFragment();
      for (var i = 0; i < rows.length; i++) frag.appendChild(renderRow(rows[i] || {}, i));
      list.appendChild(frag);
      status.textContent = rows.length + (rows.length === 1 ? ' dispatch queued.' : ' dispatches queued.');
    };
  }

  var api = { warning: warning, mountQueue: mountQueue };
  if (typeof module === 'object' && module && module.exports) {
    module.exports = api;
  } else {
    globalThis.QueueSlice = api;
  }
})();
