The spec points to `data-task-chat*` attributes "listed under Rules", but no Rules section came through. **I chose the attribute names below myself, so check them against `public/task-chat.js` before using this.** They're all in the markup, plus the JSON keys in `data-task-chat-options`.

```js
// Server-side markup for the experimental "talk to a task" chat.
//
// This module only builds HTML. All behaviour lives in public/task-chat.js,
// which finds its elements through the data-task-chat* attributes used here.

import { escapeHtml } from './utils/html.js';
import { renderFrame } from './components/frame.js';
import { renderSection } from './components/section.js';
import { renderEmptyState } from './components/empty-state.js';

const STYLESHEETS = ['/style.css', '/common-actions.css', '/chat.css', '/task-chat.css'];

// Order matters: task-chat.js relies on everything before it.
const SCRIPTS = ['/common.js', '/chat.js', '/purify.min.js', '/marked.min.js', '/task-chat.js'];

/** Escape any value for use in HTML text or a double-quoted attribute. */
function esc(value) {
  return escapeHtml(String(value ?? ''));
}

/** Root attributes: the mount hook plus the JSON options the browser reads. */
function rootAttrs(options) {
  return `data-task-chat data-task-chat-options="${esc(JSON.stringify(options))}"`;
}

function renderMessages(emptyText) {
  const empty = renderEmptyState({
    tag: 'p',
    className: 'task-chat-empty',
    attrs: 'data-task-chat-empty',
    text: emptyText,
  });

  return `
    <div class="task-chat-messages" data-task-chat-messages role="log" aria-live="polite" aria-label="Conversation">
      ${empty}
    </div>
    <p class="task-chat-status" data-task-chat-status role="status"></p>`;
}

// The textarea has no name, so a submit without JavaScript cannot put the
// question in the URL.
function renderComposer({ inputId, label, placeholder, rows, disabled = false }) {
  const disabledAttr = disabled ? ' disabled' : '';

  return `
      <label class="task-chat-label" for="${esc(inputId)}">${esc(label)}</label>
      <textarea id="${esc(inputId)}" class="task-chat-input" data-task-chat-input rows="${esc(rows)}" placeholder="${esc(placeholder)}" required${disabledAttr}></textarea>
      <div class="task-chat-actions">
        <button type="submit" class="task-chat-send" data-task-chat-send${disabledAttr}>Ask</button>
        <button type="button" class="task-chat-stop" data-task-chat-stop hidden>Stop</button>
      </div>`;
}

/**
 * Compact, closed fold for asking a task page's own task a question.
 * public/task-page.js mounts it with TaskChat.init.
 *
 * @param {{ urlKey: string, identifier: string, source?: string|null }} params
 * @returns {string} HTML fragment
 */
export function renderTaskChatFold({ urlKey, identifier, source = null }) {
  const options = {
    mode: 'fold',
    urlKey,
    task: identifier,
    source: source || null,
  };

  return `
<details class="task-chat-fold" data-task-chat-fold>
  <summary class="task-chat-fold-summary">Ask this task a question</summary>
  <div class="task-chat task-chat--fold" ${rootAttrs(options)}>
    ${renderMessages(`Ask anything about ${identifier}.`)}
    <form class="task-chat-form" data-task-chat-form autocomplete="off">
      ${renderComposer({
        inputId: 'task-chat-fold-input',
        label: `Question about ${identifier}`,
        placeholder: 'What is left to do?',
        rows: 2,
      })}
    </form>
  </div>
</details>`.trim();
}

function renderUnavailableNotice() {
  return renderEmptyState({
    tag: 'p',
    className: 'task-chat-unavailable',
    attrs: 'data-task-chat-unavailable',
    text: 'Chat needs an OpenRouter key. Add one, then reload this page.',
  });
}

function renderRunContext(run) {
  if (!run) return '';
  return `<p class="task-chat-run" data-task-chat-run>About run <code>${esc(run)}</code></p>`;
}

function renderChatSection({ task, run, aiConfigured }) {
  const disabledAttr = aiConfigured ? '' : ' disabled';

  const body = `
    <noscript><p class="task-chat-noscript">This chat needs JavaScript.</p></noscript>
    ${aiConfigured ? '' : renderUnavailableNotice()}
    ${renderRunContext(run)}
    <form class="task-chat-form" data-task-chat-form autocomplete="off">
      <div class="task-chat-field">
        <label class="task-chat-label" for="task-chat-task">Task</label>
        <input type="text" id="task-chat-task" class="task-chat-task" name="task" data-task-chat-task value="${esc(task)}" placeholder="ABC-123" autocapitalize="characters" spellcheck="false" required${disabledAttr}>
      </div>
      ${renderMessages(
        task
          ? `Ask anything about ${task}.`
          : 'Enter a task identifier, then ask it a question.'
      )}
      ${renderComposer({
        inputId: 'task-chat-input',
        label: 'Question',
        placeholder: 'What is this task waiting on?',
        rows: 3,
        disabled: !aiConfigured,
      })}
      <button type="button" class="task-chat-new" data-task-chat-new hidden>New chat</button>
    </form>`;

  return renderSection({
    boxed: true,
    className: 'task-chat-section',
    titleClass: 'task-chat-title',
    title: 'Talk to a task',
    body,
  });
}

function renderSavedChatsSection() {
  const empty = renderEmptyState({
    tag: 'p',
    className: 'task-chat-saved-empty',
    attrs: 'data-task-chat-saved-empty',
    text: 'No saved chats yet.',
  });

  return renderSection({
    boxed: true,
    className: 'task-chat-saved',
    titleClass: 'task-chat-saved-title',
    title: 'Saved chats',
    attrs: 'data-task-chat-saved',
    body: `
    ${empty}
    <ul class="task-chat-saved-list" data-task-chat-saved-list hidden></ul>`,
  });
}

/**
 * Complete HTML document for the standalone chat page.
 *
 * @param {{
 *   defaultTask?: string,
 *   defaultSource?: string,
 *   defaultRun?: string,
 *   aiConfigured?: boolean,
 *   savedChatsAvailable?: boolean,
 * }} data
 * @param {{
 *   deployInfo?: object,
 *   urlKey?: string,
 *   openRouterSource?: string|null,
 *   workspaces?: object[],
 *   featureFlags?: object,
 * }} [options]
 * @returns {string} HTML document
 */
export function renderTaskChatPage(data, options = {}) {
  const {
    defaultTask = '',
    defaultSource = '',
    defaultRun = '',
    aiConfigured = true,
    savedChatsAvailable = false,
  } = data;

  const {
    deployInfo = {},
    urlKey = '',
    openRouterSource = null,
    workspaces = [],
    featureFlags = {},
  } = options;

  const clientOptions = {
    mode: 'page',
    urlKey,
    task: defaultTask || null,
    source: defaultSource || null,
    run: defaultRun || null,
    aiConfigured: Boolean(aiConfigured),
    savedChatsAvailable: Boolean(savedChatsAvailable),
  };

  const content = `
<div class="task-chat task-chat--page" ${rootAttrs(clientOptions)}>
  ${renderChatSection({ task: defaultTask, run: defaultRun, aiConfigured })}
  ${savedChatsAvailable ? renderSavedChatsSection() : ''}
</div>`.trim();

  return renderFrame({
    place: 'task-chat',
    subtitle: 'Talk to a task',
    urlKey,
    workspaces,
    featureFlags,
    openRouterSource,
    deployInfo,
    stylesheets: STYLESHEETS,
    scripts: SCRIPTS,
    content,
  });
}
```

I haven't run this, and I couldn't see the rest of the project. These assumptions also need checking:

- **`place: 'task-chat'`**: this is a guess. If `renderFrame` only accepts known place names, swap in the right one.
- **Escaping in the components**: I pass plain text to `renderEmptyState` (`text`) and `renderSection` (`title`), assuming they escape it. This matters most for `text`, which can include the `?task=` value. If `renderEmptyState` doesn't escape it, that's an XSS hole, and those values need wrapping in `esc()`.
- **`escapeHtml`**: it must escape double quotes, because the JSON options sit inside a double-quoted attribute.
- **Mounting**: the fold's root also has `data-task-chat`. If `task-chat.js` mounts every such element automatically, the fold could be initialised twice, since `task-page.js` mounts it too.

If you paste the Rules section, I can match the attributes and any other requirements to it exactly.