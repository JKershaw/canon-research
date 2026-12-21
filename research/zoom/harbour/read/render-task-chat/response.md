## Surface

Server-side HTML renderer for the experimental "talk to a task" chat. It produces the standalone chat page and a compact fold embedded in the task page. It only builds markup: it fetches nothing, reads no environment variables or files, and leaves all chat behaviour to the browser script `public/task-chat.js`, which finds elements through the `data-task-chat*` attributes listed under Rules.

**Exports (named, ES module)**

- `renderTaskChatFold({ urlKey, identifier, source = null }) → string`
  - `urlKey: string`, `identifier: string`, `source?: string|null` (provider hint).
  - Returns an HTML fragment: a closed `details` fold for asking the page's own task a question. `public/task-page.js` mounts it in the browser via `TaskChat.init`.
- `renderTaskChatPage(data, options = {}) → string`
  - Returns the complete HTML document for the chat page.
  - `data` (required object):
    - `defaultTask = ''`: identifier to prefill, from `?task=`.
    - `defaultSource = ''`: resolved provider hint, from `?source=`.
    - `defaultRun = ''`: run id the chat is about, from `?run=`.
    - `aiConfigured = true`: whether an OpenRouter key is available.
    - `savedChatsAvailable = false`: whether a user identity exists, so that chats can be saved.
  - `options`: `deployInfo = {}`, `urlKey = ''`, `openRouterSource = null`, `workspaces = []`, `featureFlags = {}`.

**Imports from the project**

- `./utils/html.js`: `escapeHtml(string)`, used on every interpolated value, including the JSON options placed in attributes.
- `./components/frame.js`: `renderFrame({...})` returns the full document. It is called with `place`, `subtitle`, `urlKey`, `workspaces`, `featureFlags`, `openRouterSource`, `deployInfo`, `stylesheets` (array of paths), `scripts` (array of paths) and `content` (HTML string).
- `./components/section.js`: `renderSection({ boxed, className, titleClass, title, body, attrs })` returns a section's HTML. `body` is HTML; `attrs` is a raw attribute string and is optional.
- `./components/empty-state.js`: `renderEmptyState({ tag, className, id, attrs, text })` returns an empty-state element. `attrs` is a raw attribute string.

**Client assets referenced by the page**

- Stylesheets: `/style.css`, `/common-actions.css`, `/chat.css`, `/task-chat.css`.
- Scripts: `/common.js`, `/chat.js`, `/purify.min.js`, `/marked.min.js`, `/task-chat.js`.

## Rules

**Client options**

- Client options travel as HTML-escaped JSON in a `data-task-chat-opts` attribute on the root element, which also carries a bare `data-task-chat-root`. Do not emit a page-wide global or inline script.
- The page's options have the keys `urlKey`, `savedChatsAvailable` (coerced to a boolean), `defaultTask` and `defaultSource`, in that order. `defaultRun` is appended only when a run id was given; otherwise the key is absent.
- The fold's options have the keys `urlKey`, `savedChatsAvailable: false`, `defaultTask` (the identifier), `defaultSource` (the source) and `propose: true`, in that order.
- Missing or null strings in the options become `''`, never null.

**Fold**

- The root is a `details` element, closed by default, with class `task-chat-fold` and `data-testid="task-page-chat-fold"`. It must not carry `data-task-chat-auto`.
- Its summary has class `task-chat-fold-head` and the text `Ask about this task`. The remaining content sits in a div with class `task-chat-fold-body`.
- The task is fixed, so the identifier is a hidden input with `data-task-chat="id"` and the identifier as its value, with no visible field.
- The transcript is an empty `ul` with classes `task-chat-transcript chat-thread`, `data-task-chat="transcript"` and `data-testid="task-page-chat-transcript"`.
- The empty state is a plain `p` with class `task-chat-empty` and `data-task-chat="empty"`. Its text is: `○ ask a question. A change the answer proposes is staged in the run control for you to apply; nothing starts on its own.`
- The composer is a div with classes `task-chat-ask chat-composer chat-composer--inline`.
- The question is a text input with classes `task-chat-input task-chat-input-wide`, `data-task-chat="question"`, `data-testid="task-page-chat-question"`, placeholder `ask about this task…`, maxlength 2000, autocomplete off and aria-label `ask about this task`.
- The send button has type `button`, classes `action-btn save`, `data-task-chat="send"`, `data-testid="task-page-chat-send"` and the label `ask`.
- The fold's elements have no `id` attributes, and it has no save, reset, active-label or saved-chats elements.

**Page frame**

- The frame's `place` is `task-chat` and its subtitle is `Ask a task about itself, and follow up.` Pass no title, because the frame takes the page name from the place registry.
- Stylesheets and scripts are passed in exactly the order listed under Surface. Purify must come before marked, and both before `/task-chat.js`.
- The content root is a div with class `task-chat-page`, `data-url-key` (the escaped url key), `data-task-chat-root`, a bare `data-task-chat-auto`, and `data-task-chat-opts`.
- It holds three sections in this order: `Task`, `Conversation`, `Saved chats`. All are boxed with title class `section-header`. Their class names are `task-chat-section task-chat-setup`, `task-chat-section task-chat-live` and `task-chat-section task-chat-saved`.
- Only the Saved chats section gets extra attributes: `data-testid="task-chat-saved-section"`. It is always rendered, even when saved chats are unavailable.

**Task section**

- The body is wrapped in a div with class `tree` and contains the experimental note, then the AI warning if any, then the task field.
- The note is a `p` with class `task-chat-experimental` and the text: `⚗ Experimental — open a task and ask it questions. It answers in the first person, grounded only in its own description, comments, and subtasks.`
- When `aiConfigured` is falsy, show a `p` with class `task-chat-warning` and a bare `data-ai-unconfigured`. Its text is `⚠ AI is not configured on the server (connect OpenRouter in settings or set OPENROUTER_API_KEY). The conversation needs it.`, with `OPENROUTER_API_KEY` in a `code` element. The inputs and send button stay enabled.
- The field is a div with class `task-chat-field`. It holds a label with class `task-chat-label` and text `task:`, tied to a text input with id `task-chat-id`, class `task-chat-input`, `data-task-chat="id"`, the default task as its value, placeholder `e.g. LIN-123`, maxlength 64 and autocomplete off.

**Conversation section**

- The header is a div with class `task-chat-convo-head` containing, in order, the active label, the save button and the reset button.
- The active label is an empty span with id and class `task-chat-active-label` and `data-task-chat="active-label"`.
- The save button is present only when saved chats are available. It has type `button`, id `task-chat-save`, classes `action-btn save hidden`, `data-task-chat="save"`, `data-testid="task-chat-save"` and the label `save chat`.
- The reset button is always present. It has type `button`, id `task-chat-reset`, classes `task-chat-reset-btn hidden`, `data-task-chat="reset"` and the label `reset`.
- Save and reset both start with the `hidden` class; the client reveals them.
- The transcript is an empty `ul` with id `task-chat-transcript`, classes `task-chat-transcript chat-thread` and `data-task-chat="transcript"`.
- The empty state follows it, made with the shared component: tag `p`, class and id `task-chat-empty`, attribute `data-task-chat="empty"`. Its text is: `○ enter a task above, then ask it anything — "where do you stand?", "what is blocking you?", "where would I start?"`
- The composer div has the same classes as the fold's.
- The question is a text input with id `task-chat-question`, classes `task-chat-input task-chat-input-wide`, `data-task-chat="question"`, placeholder `ask the task…`, maxlength 2000 and autocomplete off.
- The send button has type `button`, id `task-chat-send`, classes `action-btn save`, `data-task-chat="send"` and the label `ask`.
- With a run id, the question input is prefilled with `About run <id>: `, including the trailing space. Without one, the input has no `value` attribute at all, so the page output is byte-identical to one that knows nothing of runs.

**Saved chats section**

- When available, it shows an empty `ul` with id and class `task-chat-saved-list`, `data-task-chat="saved-list"` and `data-testid="task-chat-saved-list"`. The client fills it.
- An empty state follows the list: tag `p`, class and id `task-chat-saved-empty`, attribute `data-task-chat="saved-empty"`. Its text is: `○ no saved chats yet — save a conversation to view or resume it later, even on another device.`
- When unavailable, there is no list, only an empty state: tag `p`, class and id `task-chat-saved-unavailable`, attribute `data-testid="task-chat-saved-unavailable"`. Its text is: `○ saved chats need a Linear-authenticated session — they are unavailable for this workspace.`