## Surface

This module supplies two texts an agent reads before it has any Harbour context. One is the onboarding guide, served at `/getting-started.md` and `/getting-started`. The other is the landing prompt that a person copies from the sign-in page at `/`.

It is an ES module with named exports only. It imports nothing from elsewhere in the project.

**Reads and writes outside itself**
- Reads `docs/agent-onboarding.md` (UTF-8) from the repository root, located relative to this module's own file, not the working directory.
- Writes to `console.error` when the guide cannot be loaded.
- Reads no environment variables and makes no requests. The caller supplies the origin, sign-in doors and free-tier flag.

**Exports**
- `GUIDE_PATH: string`: the absolute path of `docs/agent-onboarding.md`.
- `LANDING_AGENT_PROMPT_TEMPLATE: string`: the landing prompt with its `{{BASE_URL}}` slots unfilled.
- `parseAgentOnboardingTemplate(raw: string): string`: takes the raw guide file and returns the servable template, placeholders still in place. Throws on unknown placeholders.
- `agentOnboardingFallback(baseUrl: string): string`: returns the short markdown used when the guide cannot be loaded.
- `createAgentOnboardingBuilder({ guidePath = GUIDE_PATH } = {}): build`: returns a synchronous builder over one guide file, with its own cache. It is exported for tests.
- `build({ baseUrl: string, doors?: { label: string, href: string }[], freeTierEnabled?: boolean }): string`: the function returned above. It returns the guide as markdown with every placeholder filled. `doors` defaults to `[]` and `freeTierEnabled` to `false`.
- `buildAgentOnboarding`: the production `build` function, made with the default path.
- `renderLandingAgentPrompt({ baseUrl: string }): string`: returns the landing prompt filled for a deployment origin.

## Rules

**Parsing the guide**
- The served text is everything after the first line that equals `---` once surrounding whitespace is trimmed. Later `---` lines are kept as content.
- If there is no such line, the whole file is served.
- The result is trimmed at both ends and then ends with exactly one newline.
- A placeholder is `{{NAME}}`, where NAME is one or more uppercase letters, digits or underscores, with no inner spaces. Any other brace text is left untouched.
- The only names allowed in the guide are `BASE_URL`, `SIGN_IN_DOORS` and `FREE_TIER_SENTENCE`.
- Unknown names in the served part throw an error with the message `unknown placeholder(s): A, B`, listing each name once, in order of first appearance. Placeholders above the divider are not checked.

**Building the guide**
- A missing or empty `baseUrl` throws `buildAgentOnboarding requires a baseUrl`, including when `build` is called with no argument. This is never turned into the fallback.
- All trailing slashes are stripped from `baseUrl` before use, including in the fallback that `build` returns.
- The file is read on the first build, not at import. The parsed template is then cached for the life of the builder, while placeholder values are filled afresh on every call.
- If reading or parsing fails, including because of an unknown placeholder, `build` does not throw. It calls `console.error` with two arguments, `Failed to build the agent onboarding guide:` and the error's message, then returns the fallback.
- A failure is not cached, so the next call tries the file again.
- `SIGN_IN_DOORS` becomes one line per door, in the order given, formatted `- [label](href)` and joined by single newlines. With no doors it becomes an empty string.
- A door `href` starting with `/` is prefixed with the stripped base URL. Any other `href` is used as given.
- `FREE_TIER_SENTENCE` when the free tier is enabled: `This deployment has a free tier, so no OpenRouter key is needed to start.`
- `FREE_TIER_SENTENCE` otherwise: `This deployment has no free tier, so writing prompts needs the person's own OpenRouter key.`
- Inserted values are literal text and are not scanned again for placeholders.
- No token or credential is ever placed in either text.

**Fallback text**
- `agentOnboardingFallback` uses `baseUrl` exactly as passed, without stripping slashes. It returns this text, with the line break inside the paragraph kept and one trailing newline, where `<baseUrl>` is the argument:

```
# Harbour onboarding

The onboarding guide could not be loaded. Ask the person to open <baseUrl>/llms.txt
instead, and to say what they want from Harbour before you do anything else.
```

**Landing prompt**
- The template is exactly these three paragraphs, each a single line, separated by one blank line, with no trailing newline:

```
I want to set up Harbour, the control plane for AI-assisted software work at {{BASE_URL}}, for my work. Before you do anything else, fetch the onboarding guide at {{BASE_URL}}/getting-started.md, read all of it, and follow it.

Ask me what I want from Harbour, and whether I already keep my work in a task tracker, before you pick a path or create anything. Some steps need me to sign in or click in my browser. The guide says which.

If you cannot fetch that address, ask me to open {{BASE_URL}}/getting-started in my browser and paste the page here.
```

- `renderLandingAgentPrompt` strips all trailing slashes from `baseUrl` and fills every `{{BASE_URL}}`.
- A missing or empty `baseUrl` throws `renderLandingAgentPrompt requires a baseUrl`.

**Project conventions**
- The file begins with the comment `// SPDX-License-Identifier: AGPL-3.0-or-later`.
- Keep the template handling inside this module. It deliberately resembles `lib/prompts/runner-kickoff.js` without sharing a helper, and extraction should wait for a third user.