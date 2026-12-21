```js
// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The two texts an agent reads before it has any Harbour context: the
 * onboarding guide (served at /getting-started.md and /getting-started) and the
 * landing prompt a person copies from the sign-in page.
 *
 * Both are public, so no token or credential may ever be placed in either.
 *
 * The template handling deliberately resembles lib/prompts/runner-kickoff.js
 * without sharing a helper. Extract one when a third user appears.
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const GUIDE_PATH = fileURLToPath(
  new URL('../../docs/agent-onboarding.md', import.meta.url),
);

export const LANDING_AGENT_PROMPT_TEMPLATE = [
  'I want to set up Harbour, the control plane for AI-assisted software work at {{BASE_URL}}, for my work. Before you do anything else, fetch the onboarding guide at {{BASE_URL}}/getting-started.md, read all of it, and follow it.',
  'Ask me what I want from Harbour, and whether I already keep my work in a task tracker, before you pick a path or create anything. Some steps need me to sign in or click in my browser. The guide says which.',
  'If you cannot fetch that address, ask me to open {{BASE_URL}}/getting-started in my browser and paste the page here.',
].join('\n\n');

const PLACEHOLDER = /\{\{([A-Z0-9_]+)\}\}/g;

const GUIDE_PLACEHOLDERS = new Set(['BASE_URL', 'SIGN_IN_DOORS', 'FREE_TIER_SENTENCE']);

const FREE_TIER_ENABLED_SENTENCE =
  'This deployment has a free tier, so no OpenRouter key is needed to start.';
const FREE_TIER_DISABLED_SENTENCE =
  "This deployment has no free tier, so writing prompts needs the person's own OpenRouter key.";

function stripTrailingSlashes(url) {
  return url.replace(/\/+$/, '');
}

// One pass with a replacer function, so inserted values stay literal: they are
// not rescanned for placeholders, and `$&`-style patterns have no effect.
function fillTemplate(template, values) {
  return template.replace(PLACEHOLDER, (_match, name) => values[name]);
}

function renderDoors(doors, origin) {
  return doors
    .map(({ label, href }) => `- [${label}](${href.startsWith('/') ? origin + href : href})`)
    .join('\n');
}

/**
 * Turns the raw guide file into the servable template, placeholders unfilled.
 * Everything up to and including the first `---` line is a note to maintainers
 * and is dropped. Without such a line, the whole file is served.
 *
 * @param {string} raw
 * @returns {string}
 * @throws {Error} if the served part uses a placeholder this module cannot fill
 */
export function parseAgentOnboardingTemplate(raw) {
  const lines = raw.split('\n');
  const divider = lines.findIndex((line) => line.trim() === '---');
  // With no divider the index is -1, so the slice keeps every line.
  const served = lines.slice(divider + 1).join('\n').trim();

  const names = new Set(Array.from(served.matchAll(PLACEHOLDER), (match) => match[1]));
  const unknown = [...names].filter((name) => !GUIDE_PLACEHOLDERS.has(name));
  if (unknown.length > 0) {
    throw new Error(`unknown placeholder(s): ${unknown.join(', ')}`);
  }

  return `${served}\n`;
}

/**
 * The short markdown served when the guide cannot be loaded. Uses `baseUrl`
 * exactly as passed.
 *
 * @param {string} baseUrl
 * @returns {string}
 */
export function agentOnboardingFallback(baseUrl) {
  return `# Harbour onboarding

The onboarding guide could not be loaded. Ask the person to open ${baseUrl}/llms.txt
instead, and to say what they want from Harbour before you do anything else.
`;
}

/**
 * Creates a synchronous builder over one guide file, with its own cache.
 * Exported for tests; production code uses `buildAgentOnboarding`.
 *
 * @param {{ guidePath?: string }} [options]
 */
export function createAgentOnboardingBuilder({ guidePath = GUIDE_PATH } = {}) {
  let cachedTemplate = null;

  /**
   * @param {{
   *   baseUrl: string,
   *   doors?: { label: string, href: string }[],
   *   freeTierEnabled?: boolean,
   * }} options
   * @returns {string} the guide as markdown, or the fallback if it cannot be loaded
   */
  return function build({ baseUrl, doors = [], freeTierEnabled = false } = {}) {
    // A missing origin is a caller bug, so it throws rather than falling back.
    if (!baseUrl) {
      throw new Error('buildAgentOnboarding requires a baseUrl');
    }
    const origin = stripTrailingSlashes(baseUrl);

    if (cachedTemplate === null) {
      try {
        cachedTemplate = parseAgentOnboardingTemplate(readFileSync(guidePath, 'utf8'));
      } catch (error) {
        // The cache stays empty, so the next call tries the file again.
        console.error('Failed to build the agent onboarding guide:', error.message);
        return agentOnboardingFallback(origin);
      }
    }

    return fillTemplate(cachedTemplate, {
      BASE_URL: origin,
      SIGN_IN_DOORS: renderDoors(doors, origin),
      FREE_TIER_SENTENCE: freeTierEnabled
        ? FREE_TIER_ENABLED_SENTENCE
        : FREE_TIER_DISABLED_SENTENCE,
    });
  };
}

export const buildAgentOnboarding = createAgentOnboardingBuilder();

/**
 * The landing prompt, filled for a deployment origin.
 *
 * @param {{ baseUrl: string }} options
 * @returns {string}
 */
export function renderLandingAgentPrompt({ baseUrl } = {}) {
  if (!baseUrl) {
    throw new Error('renderLandingAgentPrompt requires a baseUrl');
  }
  return fillTemplate(LANDING_AGENT_PROMPT_TEMPLATE, {
    BASE_URL: stripTrailingSlashes(baseUrl),
  });
}
```

I haven't run this or tested it against your project.

I made two choices where the definition was open:

- **Malformed doors:** only read and parse failures lead to the fallback. A bad `doors` entry, such as one with no `href`, throws to the caller, because it isn't a problem with the guide file.
- **No argument to `renderLandingAgentPrompt`:** calling it with nothing throws the same `requires a baseUrl` error, matching `build`.