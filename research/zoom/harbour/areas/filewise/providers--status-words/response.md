## Surface

The single shared list of free-text status names that mean "backlog" and "canceled", plus the normaliser to run a name through before comparing it. It exists so that every provider that reads meaning from a status name (currently Jira) uses the same idea of what those names are.

It is an ES module with three named exports and no default export:

- `BACKLOG_STATUS_WORDS`: frozen array of strings. The normalised status names that mean backlog.
- `CANCELED_STATUS_WORDS`: frozen array of strings. The normalised status names that mean canceled.
- `normalizeStatusName(name: unknown): string`: returns the comparable form of a status name, for looking up in the two lists.

The module imports nothing, and reads and writes nothing outside itself.

## Rules

- `BACKLOG_STATUS_WORDS` is exactly, in this order: `backlog`, `triage`, `icebox`.
- `CANCELED_STATUS_WORDS` is exactly, in this order: `cancelled`, `canceled`, `not planned`, `won't do`, `wont do`, `abandoned`. The apostrophe in `won't do` is the straight one (U+0027).
- The lists are meant for whole-name matching against a normalised name, never substring matching. "Selected for Development" and "Backlog Grooming Done" must not read as backlog. The module exports no matching function; callers do the comparison themselves.
- `normalizeStatusName` trims leading and trailing whitespace, lowercases, and turns every curly single quote, both ’ (U+2019) and ‘ (U+2018), into a straight apostrophe, so "Won’t Do" becomes `won't do`.
- `normalizeStatusName` changes nothing else: inner whitespace, hyphens and other punctuation are kept as they are.
- `normalizeStatusName` returns `''` for anything that is not a string, including null, undefined and numbers. It neither throws nor converts the value to a string.
- The file starts with the licence line `// SPDX-License-Identifier: AGPL-3.0-or-later`.