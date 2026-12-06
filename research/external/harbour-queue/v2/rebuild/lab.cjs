/* lab.cjs: Dispatch queue reconstruction (read-only slice). Dependency-free. */
(function (factory) {
  "use strict";
  var api = factory();
  if (typeof module === "object" && module && typeof module.exports === "object") {
    module.exports = api;
  } else {
    globalThis.QueueSlice = api;
  }
})(function () {
  "use strict";

  var STALE_MS = 20 * 60 * 1000;
  var PREVIEW_LIMIT = 140;
  var idCounter = 0;

  function nonEmpty(v) {
    return typeof v === "string" && v.length > 0;
  }

  /* warning-policy + warning-clock */
  function warning(status, liveLastSeenAt, nowEpochMs) {
    if (status !== "queued") return null;
    if (liveLastSeenAt === null) {
      return "No runner has polled for work yet. This queued dispatch may wait until a runner connects.";
    }
    var seen;
    if (typeof liveLastSeenAt === "number") seen = liveLastSeenAt;
    else if (typeof liveLastSeenAt === "string") seen = Date.parse(liveLastSeenAt);
    else if (liveLastSeenAt instanceof Date) seen = liveLastSeenAt.getTime();
    else return null;
    var now = Number(nowEpochMs);
    if (!isFinite(seen) || !isFinite(now)) return null;
    var elapsed = now - seen;
    if (elapsed < 0) return null; // future-dated
    if (elapsed > STALE_MS) {
      return "No runner has polled since " + String(liveLastSeenAt) +
        ". This queued dispatch may wait for a runner.";
    }
    return null;
  }

  /* title */
  function rowTitle(row) {
    if (nonEmpty(row.issueTitle)) return row.issueTitle;
    if (nonEmpty(row.promptName)) return row.promptName;
    return "Prompt";
  }

  /* execution label */
  function executionLabel(row, title) {
    var label = null;
    if (nonEmpty(row.promptName) && row.promptName !== "Prompt") label = row.promptName;
    else if (nonEmpty(row.kind) && row.kind !== "custom") label = row.kind;
    if (label === null || label === title) return null;
    return label;
  }

  function targetLabel(target) {
    if (target === undefined || target === null || target === "") return "cli";
    if (target === "local") return "harbour";
    return String(target);
  }

  /* prompt-preview */
  function promptPreview(prompt) {
    if (typeof prompt !== "string") return null;
    var lines = prompt.split(/\r\n|\r|\n/);
    for (var i = 0; i < lines.length; i++) {
      var line = lines[i].trim();
      if (line.length > 0) {
        if (line.length > PREVIEW_LIMIT) {
          line = line.slice(0, PREVIEW_LIMIT - 1).replace(/\s+$/, "") + "\u2026";
        }
        return line;
      }
    }
    return null;
  }

  function taskHref(workspace, identifier, source) {
    var href = "/workspace/" + encodeURIComponent(workspace) +
      "/task/" + encodeURIComponent(identifier);
    if (nonEmpty(source)) href += "?source=" + encodeURIComponent(source);
    return href;
  }

  function formatTime(iso) {
    var d = new Date(iso);
    if (isNaN(d.getTime())) return String(iso);
    return d.toLocaleString();
  }

  function el(doc, tag, text) {
    var node = doc.createElement(tag);
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function addMeta(doc, dl, term, value) {
    var wrap = el(doc, "div");
    wrap.className = "dq-meta-item";
    wrap.appendChild(el(doc, "dt", term));
    var dd = el(doc, "dd");
    if (value && typeof value === "object" && value.nodeType) dd.appendChild(value);
    else dd.textContent = String(value);
    wrap.appendChild(dd);
    dl.appendChild(wrap);
  }

  function renderRow(doc, row, workspace) {
    var li = el(doc, "li");
    li.className = "dq-item";
    var section = el(doc, "section");
    section.className = "dq-card";
    var title = rowTitle(row);
    var titleId = "dq-title-" + (++idCounter);
    section.setAttribute("aria-labelledby", titleId);

    var heading = el(doc, "h3", title);
    heading.id = titleId;
    section.appendChild(heading);

    /* warning-display: placed directly under title, always visible */
    if (nonEmpty(row.consumerPollWarning)) {
      var warn = el(doc, "p");
      warn.className = "dq-warning";
      warn.appendChild(el(doc, "strong", "Runner warning: "));
      warn.appendChild(doc.createTextNode(row.consumerPollWarning));
      section.appendChild(warn);
    }

    /* issue-links */
    if (nonEmpty(row.issueIdentifier)) {
      var nav = el(doc, "nav");
      nav.setAttribute("aria-label", "Issue " + row.issueIdentifier);
      nav.className = "dq-issue";
      if (nonEmpty(row.issueUrl)) {
        var ext = el(doc, "a", row.issueIdentifier);
        ext.href = row.issueUrl;
        ext.rel = "noopener noreferrer";
        ext.target = "_blank";
        nav.appendChild(ext);
      } else {
        nav.appendChild(el(doc, "span", row.issueIdentifier));
      }
      nav.appendChild(doc.createTextNode(" \u00b7 "));
      var task = el(doc, "a", "Task page for " + row.issueIdentifier);
      task.href = taskHref(workspace, row.issueIdentifier, row.issueSource);
      nav.appendChild(task);
      section.appendChild(nav);
    }

    /* execution */
    var dl = el(doc, "dl");
    dl.className = "dq-meta";
    var time = el(doc, "time", formatTime(row.dispatchedAt));
    if (row.dispatchedAt) time.setAttribute("datetime", String(row.dispatchedAt));
    addMeta(doc, dl, "Dispatched", time);
    addMeta(doc, dl, "Target", targetLabel(row.target));
    var label = executionLabel(row, title);
    if (label !== null) addMeta(doc, dl, "Runs", label);
    if (nonEmpty(row.repo)) addMeta(doc, dl, "Repository", row.repo);
    if (nonEmpty(row.model)) addMeta(doc, dl, "Model", row.model);
    if (nonEmpty(row.harness)) addMeta(doc, dl, "Harness", row.harness);
    if (row.followUpTo !== undefined && row.followUpTo !== null && row.followUpTo !== "") {
      addMeta(doc, dl, "Follow-up to", row.followUpTo);
    }
    if (row.force === true) addMeta(doc, dl, "Force", "Forced dispatch");
    section.appendChild(dl);

    /* prompt-preview */
    var preview = promptPreview(row.prompt);
    if (preview !== null) {
      var bq = el(doc, "blockquote");
      bq.className = "dq-prompt";
      bq.setAttribute("aria-label", "Prompt preview");
      bq.appendChild(el(doc, "p", preview));
      section.appendChild(bq);
    }

    li.appendChild(section);
    return li;
  }

  function mountQueue(root, options) {
    var opts = options || {};
    var workspace = opts.workspace;
    var readQueue = opts.readQueue;
    var doc = root.ownerDocument || document;

    while (root.firstChild) root.removeChild(root.firstChild);

    var container = el(doc, "div");
    container.className = "dq-board";
    var header = el(doc, "header");
    header.appendChild(el(doc, "h2", "Dispatch queue"));
    header.appendChild(el(doc, "p", "Workspace: " + String(workspace)));
    container.appendChild(header);

    var statusEl = el(doc, "p");
    statusEl.className = "dq-status";
    statusEl.setAttribute("role", "status");
    statusEl.setAttribute("aria-live", "polite");
    statusEl.textContent = "Queue not loaded yet.";
    container.appendChild(statusEl);

    var errorEl = el(doc, "p");
    errorEl.className = "dq-error";
    errorEl.setAttribute("role", "alert");
    errorEl.hidden = true;
    container.appendChild(errorEl);

    var list = el(doc, "ol");
    list.className = "dq-list";
    list.setAttribute("aria-label", "Queued dispatches");
    container.appendChild(list);

    root.appendChild(container);

    function clearList() {
      while (list.firstChild) list.removeChild(list.firstChild);
    }

    return async function refresh() {
      var rows;
      try {
        rows = await readQueue(workspace);
        if (!Array.isArray(rows)) throw new Error("Queue reader returned a non-array result");
      } catch (err) {
        clearList();
        statusEl.textContent = "";
        errorEl.textContent = "Failed to load the dispatch queue." +
          (err && err.message ? " " + err.message : "");
        errorEl.hidden = false;
        return;
      }
      errorEl.textContent = "";
      errorEl.hidden = true;
      clearList();
      if (rows.length === 0) {
        statusEl.textContent = "The queue is empty. No dispatches are waiting.";
        return;
      }
      statusEl.textContent = rows.length + (rows.length === 1 ? " dispatch" : " dispatches") + " waiting.";
      var frag = doc.createDocumentFragment();
      for (var i = 0; i < rows.length; i++) {
        frag.appendChild(renderRow(doc, rows[i] || {}, workspace));
      }
      list.appendChild(frag);
    };
  }

  return { warning: warning, mountQueue: mountQueue };
});
