## Surface

Converts between Jira's ADF (Atlassian Document Format) and Markdown, and decides whether a stored ADF document can safely be read, edited and rewritten. It is used only by `lib/providers/jira/index.js`. All functions are pure and never throw, and the module does no outside reads or writes.

**Exports**

- `adfToMarkdown(doc) → string`: renders an ADF document (or null/undefined) to trimmed Markdown.
- `markdownToAdf(markdown) → { type: 'doc', version: 1, content: Array }`: parses Markdown (or null/undefined) into ADF. Anything unsupported becomes plain text.
- `adfHasUnrenderableContent(doc) → boolean`: the write gate. True means `markdownToAdf(adfToMarkdown(doc))` would not reproduce `doc`, so the caller must refuse the overwrite (422). It is never used to refuse a read.

**Import**, from `'../../utils/markdown-escapes.js'`:

- `ASCII_PUNCTUATION`: a regex source string matching one ASCII punctuation character. It is embedded in a `RegExp` to test whether a single character is escapable.
- `markdownEscapeRegex()`: returns a global regex matching a backslash plus one ASCII punctuation character, with that character as capture group 1. It is used to unescape inline text by replacing with `$1`.

**ADF emitted by the writer**

- Blocks: `paragraph`, `heading` (`attrs: {level}`), `bulletList`, `orderedList` (no attrs), `listItem`, `codeBlock`, `blockquote`, `rule`.
- Inline: `text` and `hardBreak`. A text node has a `marks` key only when marked, and then exactly one mark: `strong`, `em`, `strike`, `code`, or `link` with `attrs: {href}`.

## Rules

### ADF to Markdown

- A non-object `doc` (including an array) gives `''`. Only `doc.content` is read; the wrapper's `type` is ignored, so a bare `{content: [...]}` works. Non-array `content` counts as empty, and non-object nodes render as nothing.
- Every block ends with exactly two newlines, and the final result is trimmed.
- An unknown node type renders as its children, concatenated. Unknown marks are ignored.
- Heading level is truncated and clamped to 1–6; a missing or non-numeric level is 1.
- Bullets use `- `. Ordered lists always number from `1. `, whatever `attrs.order` says. Items are separated by one newline.
- `hardBreak` is a bare `\n`. `rule` is `---`.
- A blockquote's rendered content is trimmed, then every line, including blank ones, is prefixed with `> `.
- `mention` renders `attrs.text`, else `@` plus `attrs.id`, else nothing. `emoji` renders `attrs.text`, else `attrs.shortName`, else nothing. `inlineCard` renders `attrs.url` or nothing; `blockCard` does the same as a block. None of these values is inline-escaped.
- A code block is a triple-backtick fence with the language directly after it. The body is the plain text of all descendants, unescaped, with trailing newlines removed. An empty body renders as the opening fence line directly followed by the closing fence line, with no blank line between.
- `strong` is `**`, `em` is `_` (never `*`), `strike` is `~~`, and `link` is `[text](href)`. A `code` mark is always innermost, wherever it sits in the array: the code span is made from the raw text first, and the other marks go around it. So `x` with `strong` and `code`, in either order, is ``**`x`**``, and with `link` and `code` it is ``[`x`](href)``. The marks other than `code` are applied in array order, the first innermost. A link with a non-string href gets an empty href.
- In non-code text, always backslash-escape every one of `\ [ ] ` `` ` `` ` * _ ~`, even where no markup could result. `foo_bar` showing as `foo\_bar` is accepted.
- In hrefs, backslash-escape exactly `\`, `(` and `)`.
- Code-marked text is never escaped. Its fence is one backtick longer than the longest backtick run inside. Add one space on each side if the text starts or ends with a backtick, or if it both starts and ends with a space and contains a character other than space or newline.
- Every line of a paragraph, not just the first, is neutralised if it would open a block. For digits, `.` and whitespace, the first `.` is escaped (`1\. x`). Otherwise the backslash goes directly before the first non-whitespace character, after any indentation. The other forms are:
  - 1–6 `#` at column 0 followed by whitespace or the end of the line, so a line of only hashes counts
  - a line that is a rule
  - optional indent, `>`, whitespace
  - optional indent, `-` or `*`, whitespace
- A list item without a direct child list is rendered and trimmed whole.
- In a list item with a direct child list, children stay in order and only the part before the first list is trimmed. From the first list on:
  - Each child loses trailing newlines only, never spaces.
  - Its non-empty lines are indented by the width of the item's marker (2 for `- `, 3 for `1. `, 4 for `10. `).
  - A list child is preceded by one newline, and a non-list child by a blank line.

### Markdown to ADF: blocks

- Non-string or whitespace-only input gives empty `content`. Otherwise the whole input is trimmed, then split only on runs of two or more literal `\n`. A line containing only spaces does not split, and this applies inside code fences too.
- Each block is tested in this order: code fence, heading, rule, blockquote, list, paragraph.
- **Fence:** the block must start with three backticks at column 0 and have at least one more line.
  - The trimmed remainder of the first line is the language. Omit `attrs` when it is empty.
  - The fence closes only if the block's last line is three backticks, optionally followed by whitespace or a CR. Earlier backtick lines are body text.
  - A missing closing line is allowed, and the rest is still code.
  - An immediately closed fence has `content: []`. Otherwise the body is one verbatim text node.
  - A lone fence line is ordinary text.
- **Heading:** 1–6 `#` at column 0, whitespace, then text. The whole block is the heading. The whitespace may be a newline, and newlines inside the text stay as `\n` in text nodes, not `hardBreak`. Trailing hashes are kept.
- **Rule:** a single line of three or more `-`, with whitespace allowed on either side. `***` and `___` are not rules.
- **Blockquote:** every line must be optional whitespace, `>`, and one whitespace character. That prefix is removed and all lines form one paragraph. Nothing nests inside.
- **List:** markers are `-` or `*`, or digits plus `.`, with optional indent before and at least one whitespace character after. `+` and `1)` are not markers. The starting number is discarded.
- A block is a list only if every line at every depth is a list item and the top level forms exactly one list. Mixed kinds at the top level, or any continuation line, make the whole block a paragraph.
- An item's content column is its indent, plus the marker, plus the whitespace after it, counting at most 5 such characters. Following lines indented at least that far lose that many characters and are parsed as nested lists, to any depth. A less-indented marker line is a sibling. A tab counts as one character.
- Consecutive nested items of one kind form one list; a change of kind starts another list in the same item.
- Item content is a paragraph holding the text after the marker and all its following whitespace, then any nested lists.
- In paragraphs and blockquotes every `\n` becomes a `hardBreak`, and each line is parsed separately, so inline markup never spans lines there.

### Markdown to ADF: inline

- Scan left to right; the leftmost construct wins. Constructs do not nest: inner text is only unescaped. Adjacent literal text merges into one node.
- Empty inline input gives one text node with `text: ''`.
- A backslash before ASCII punctuation yields that character literally. Any other backslash is kept, so `C:\Users` survives.
- **Link:** the text ends at the first unescaped `]`, which must be followed immediately by `(`. The href ends at the first unescaped `)`. Titles are not recognised. Empty text and empty href are allowed. In the href, only `\\`, `\(` and `\)` are unescaped.
- **Code span:** opens with the whole run of N backticks and closes at the next run of exactly N. Nothing inside is unescaped. Strip one space from each side when both are present and the content has a character other than space or newline. With no closer, the entire opening run is literal and scanning resumes after it.
- `**` is strong, `~~` is strike, and `_` or `*` is em. `**` takes precedence over `*`. If a delimiter fails, one character becomes literal and scanning resumes at the next.
- An empty delimited run is literal. A strong run fails if a lone unescaped `*` comes before its closer, and a strike run fails on a lone unescaped `~`.
- `_text_` has no word-boundary or whitespace conditions, so an unescaped `foo_bar_baz` does produce em. `__` is not strong.
- `*text*` is stricter, because it will later be shown as `_text_`. It stays literal in any of these cases:
  - The content starts or ends with whitespace.
  - An unescaped `[`, `` ` ``, `_` or `~` appears before the closer.
  - The UTF-16 code unit just outside either delimiter is anything other than whitespace, Unicode punctuation, a Unicode symbol or the string edge. Half a surrogate pair counts as word text, so `2*3*4` and `😀*x*` stay literal.

### The write gate

- A non-object `doc` returns false. Only `doc.content` is checked, and the wrapper's type and attrs are ignored. A document with no child nodes at all returns false. A document that has children but renders to nothing gets no such pass: every rule below still applies to it.
- The gate follows what the writer can emit, not what the reader can show. Mentions, emoji, cards, unknown nodes and unknown marks are therefore refused.
- Allowed children are listed below. Anything else, including a non-object child, is refused.

| Node | Children |
|---|---|
| document | `paragraph`, `heading`, `bulletList`, `orderedList`, `codeBlock`, `blockquote`, `rule` |
| `paragraph` | `text`, `hardBreak` |
| `heading` | `text` only |
| `bulletList`, `orderedList` | one or more `listItem` |
| `listItem` | one `paragraph` first, then only lists |
| `blockquote` | exactly one `paragraph` |
| `codeBlock` | zero or one `text` |
| `rule`, `text`, `hardBreak` | none |

- **Attrs** are refused on any node or mark, even as an empty object, apart from these:
  - `heading` requires `level`, an integer 1–6.
  - `codeBlock` may have `language`: a non-empty, already trimmed string with no newline.
  - `orderedList` may have `{}` or `order` exactly `1`. Any other order is refused.
  - `link` requires `href`, a string with no newline. An empty string is fine.
  - A `localId` key is ignored on any node or mark, and attrs holding only `localId` are accepted unless a required key is missing.
  - Attrs that are present but not an object, including null, are refused.
- **Text runs:** more than one mark is refused. Empty text with a mark is refused, except for a link. A non-string `text` counts as empty, and non-object marks are ignored.
- **Adjacent runs:** in paragraphs and headings, two neighbouring unmarked runs, or two neighbouring code runs, are refused. Other neighbouring marked runs are fine.
- **Paragraph:** refused if any run contains `\n`, or if its rendered form has a blank line, starts or ends with a newline, or would read back as a code fence (possible when a code span starts a multi-line paragraph). The rendered form here excludes the two newlines that end the block.
- **Heading:** refused if its rendered content is empty, has edge whitespace or contains a blank line. A single `\n` inside is allowed.
- **List item:** refused if its paragraph renders with a newline or edge whitespace, or if two neighbouring nested lists are the same kind. Also refused if a nested list's first item has an empty paragraph: that would round-trip, but the dashboard renderer (`marked`) would show the parent as a heading.
- **Blockquote:** refused if its rendered paragraph has edge whitespace.
- **Code block:** no run at all is accepted. A run is refused if it is marked, empty, contains a blank line, or starts or ends with a newline. Single newlines are fine.
- **Document edges:** take the concatenated rendering of all blocks before the final trim, including the two newlines that end each block. The two edges are judged differently:
  - Start: refused if it starts with any whitespace, newlines included. An empty paragraph renders as just its two newlines, so a document that begins with one, or consists only of one, is refused. This holds whether the paragraph has no content or a single empty unmarked text run.
  - End: trailing newlines are disregarded, and it is refused if what remains ends with whitespace. An empty paragraph after other content is therefore accepted.
- Exactly four losses are deliberately accepted (gate returns false though the round trip differs):
  - an empty unmarked text run beside a marked run
  - an ordered list's `{}` or `{order: 1}`
  - `localId`
  - a top-level empty paragraph in the middle or at the end of the document, with other content before it; never a leading or sole one
- Prose that merely looks like Markdown (`- not a list`, `foo_bar_baz`, a literal fence) is never refused for that reason, because the reader escapes it.

## Causes

- slip: both failures share one cause, a document whose only block is an empty paragraph (no content, or one empty text run) being accepted. The definition said plainly that a leading or sole empty paragraph is refused. Nearby wording may have invited the mistake: "an empty document returns false" could be stretched to a document that renders to nothing, and a sole paragraph is also "at the end of the document". I tightened both phrases and spelled out the start and end edge checks separately.