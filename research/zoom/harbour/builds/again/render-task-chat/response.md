```js
/**
 * Server-side markup for the experimental "talk to a task" chat: the standalone
 * page and the compact fold embedded in the task page.
 *
 * Markup only. All behaviour lives in public/task-chat.js, which finds its
 * elements through the data-task-chat* attributes emitted here.
 */

import { escapeHtml } from './utils/html.js';
import { renderFrame } from './components/frame.js';
import { renderSection } from './components/section.js';
import { renderEmptyState } from './components/empty-state.js';

const STYLESHEETS = ['/style.css', '/common-actions.css', '/chat.css', '/task-chat.css'];

// Order matters: purify before marked, and both before task-chat.js.
const SCRIPTS = ['/common.js', '/chat.js', '/purify.min.js', '/marked.min.js', '/task-chat.js'];

const QUESTION_MAX_LENGTH = 2000;
const TASK_ID_MAX_LENGTH = 64;

/** Missing values become '' so that null never reaches the markup or the client. */
function text(value) {
  return value == null ? '' : String(value);
}

function esc(value) {
  return escapeHtml(text(value));
}

/** Client options as JSON, escaped for a double-quoted attribute. */
function optsAttr(opts) {
  return `data-task-chat-opts="${escapeHtml(JSON.stringify(opts))}"`;
}

/**
 * Closed fold for asking the page's own task a question. It carries no
 * data-task-chat-auto: public/task-page.js mounts it through TaskChat.init.
 * It has no ids, so it cannot collide with the page that embeds it.
 *
 * @param {{ urlKey: string, identifier: string, source?: string|null }} params
 * @returns {string} HTML fragment
 */
export function renderTaskChatFold({ urlKey, identifier, source = null }) {
  const opts = {
    urlKey: text(urlKey),
    savedChatsAvailable: false,
    defaultTask: text(identifier),
    defaultSource: text(source),
    propose: true,
  };

  return `<details class="task-chat-fold" data-testid="task-page-chat-fold" data-task-chat-root ${optsAttr(opts)}>
  <summary class="task-chat-fold-head">Ask about this task</summary>
  <div class="task-chat-fold-body">
    <input type="hidden" data-task-chat="id" value="${esc(identifier)}">
    <ul class="task-chat-transcript chat-thread" data-task-chat="transcript" data-testid="task-page-chat-transcript"></ul>
    <p class="task-chat-empty" data-task-chat="empty">○ ask a question. A change the answer proposes is staged in the run control for you to apply; nothing starts on its own.</p>
    <div class="task-chat-ask chat-composer chat-composer--inline">
      <input type="text" class="task-chat-input task-chat-input-wide" data-task-chat="question" data-testid="task-page-chat-question" placeholder="ask about this task…" maxlength="${QUESTION_MAX_LENGTH}" autocomplete="off" aria-label="ask about this task">
      <button type="button" class="action-btn save" data-task-chat="send" data-testid="task-page-chat-send">ask</button>
    </div>
  </div>
</details>`;
}

function renderTaskSection({ defaultTask, aiConfigured }) {
  // Informational only: the inputs and the send button stay enabled.
  const warning = aiConfigured
    ? ''
    : `
  <p class="task-chat-warning" data-ai-unconfigured>⚠ AI is not configured on the server (connect OpenRouter in settings or set <code>OPENROUTER_API_KEY</code>). The conversation needs it.</p>`;

  const body = `<div class="tree">
  <p class="task-chat-experimental">⚗ Experimental — open a task and ask it questions. It answers in the first person, grounded only in its own description, comments, and subtasks.</p>${warning}
  <div class="task-chat-field">
    <label class="task-chat-label" for="task-chat-id">task:</label>
    <input type="text" id="task-chat-id" class="task-chat-input" data-task-chat="id" value="${esc(defaultTask)}" placeholder="e.g. LIN-123" maxlength="${TASK_ID_MAX_LENGTH}" autocomplete="off">
  </div>
</div>`;

  return renderSection({
    boxed: true,
    className: 'task-chat-section task-chat-setup',
    titleClass: 'section-header',
    title: 'Task',
    body,
  });
}

function renderConversationSection({ defaultRun, savedChatsAvailable }) {
  const saveButton = savedChatsAvailable
    ? `
  <button type="button" id="task-chat-save" class="action-btn save hidden" data-task-chat="save" data-testid="task-chat-save">save chat</button>`
    : '';

  // Without a run there is no value attribute at all, not an empty one.
  const questionValue = defaultRun ? ` value="${esc(`About run ${defaultRun}: `)}"` : '';

  const emptyState = renderEmptyState({
    tag: 'p',
    className: 'task-chat-empty',
    id: 'task-chat-empty',
    attrs: 'data-task-chat="empty"',
    text: '○ enter a task above, then ask it anything — "where do you stand?", "what is blocking you?", "where would I start?"',
  });

  const body = `<div class="task-chat-convo-head">
  <span id="task-chat-active-label" class="task-chat-active-label" data-task-chat="active-label"></span>${saveButton}
  <button type="button" id="task-chat-reset" class="task-chat-reset-btn hidden" data-task-chat="reset">reset</button>
</div>
<ul id="task-chat-transcript" class="task-chat-transcript chat-thread" data-task-chat="transcript"></ul>
${emptyState}
<div class="task-chat-ask chat-composer chat-composer--inline">
  <input type="text" id="task-chat-question" class="task-chat-input task-chat-input-wide" data-task-chat="question"${questionValue} placeholder="ask the task…" maxlength="${QUESTION_MAX_LENGTH}" autocomplete="off">
  <button type="button" id="task-chat-send" class="action-btn save" data-task-chat="send">ask</button>
</div>`;

  return renderSection({
    boxed: true,
    className: 'task-chat-section task-chat-live',
    titleClass: 'section-header',
    title: 'Conversation',
    body,
  });
}

function renderSavedChatsBody(savedChatsAvailable) {
  if (!savedChatsAvailable) {
    return renderEmptyState({
      tag: 'p',
      className: 'task-chat-saved-unavailable',
      id: 'task-chat-saved-unavailable',
      attrs: 'data-testid="task-chat-saved-unavailable"',
      text: '○ saved chats need a Linear-authenticated session — they are unavailable for this workspace.',
    });
  }

  const emptyState = renderEmptyState({
    tag: 'p',
    className: 'task-chat-saved-empty',
    id: 'task-chat-saved-empty',
    attrs: 'data-task-chat="saved-empty"',
    text: '○ no saved chats yet — save a conversation to view or resume it later, even on another device.',
  });

  return `<ul id="task-chat-saved-list" class="task-chat-saved-list" data-task-chat="saved-list" data-testid="task-chat-saved-list"></ul>
${emptyState}`;
}

function renderSavedChatsSection({ savedChatsAvailable }) {
  return renderSection({
    boxed: true,
    className: 'task-chat-section task-chat-saved',
    titleClass: 'section-header',
    title: 'Saved chats',
    body: renderSavedChatsBody(savedChatsAvailable),
    attrs: 'data-testid="task-chat-saved-section"',
  });
}

/**
 * The standalone chat page.
 *
 * @param {object} data
 * @param {string} [data.defaultTask] identifier to prefill, from ?task=
 * @param {string} [data.defaultSource] resolved provider hint, from ?source=
 * @param {string} [data.defaultRun] run id the chat is about, from ?run=
 * @param {boolean} [data.aiConfigured] whether an OpenRouter key is available
 * @param {boolean} [data.savedChatsAvailable] whether chats can be saved
 * @param {object} [options] frame options
 * @returns {string} complete HTML document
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

  const clientOpts = {
    urlKey: text(urlKey),
    savedChatsAvailable: Boolean(savedChatsAvailable),
    defaultTask: text(defaultTask),
    defaultSource: text(defaultSource),
    // The key is absent, not empty, when the chat is not about a run.
    ...(defaultRun ? { defaultRun: text(defaultRun) } : {}),
  };

  const content = `<div class="task-chat-page" data-url-key="${esc(urlKey)}" data-task-chat-root data-task-chat-auto ${optsAttr(clientOpts)}>
${renderTaskSection({ defaultTask, aiConfigured })}
${renderConversationSection({ defaultRun, savedChatsAvailable })}
${renderSavedChatsSection({ savedChatsAvailable })}
</div>`;

  // No title: the frame takes the page name from the place registry.
  return renderFrame({
    place: 'task-chat',
    subtitle: 'Ask a task about itself, and follow up.',
    urlKey,
    workspaces,
    featureFlags,
    openRouterSource,
    deployInfo,
    stylesheets: [...STYLESHEETS],
    scripts: [...SCRIPTS],
    content,
  });
}
```

I haven't run this, and I couldn't see the component files, so check two assumptions:

- **Empty-state text:** I pass `text` to `renderEmptyState` unescaped, assuming the component escapes it. If it doesn't, the only effect is literal `"` characters in the text, which is still valid HTML.
- **`attrs` strings:** I pass these without a leading space, assuming `renderSection` and `renderEmptyState` add the separator themselves.

The page's question input has only a placeholder, because the definition gives an `aria-label` for the fold's input but not for this one. Adding one would be a small accessibility improvement if you're happy to extend the spec.