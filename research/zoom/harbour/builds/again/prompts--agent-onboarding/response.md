```js
// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The two texts an agent reads before it has any Harbour context:
 *
 * - the onboarding guide, served at /getting-started.md and /getting-started
 * - the landing prompt a person copies from the sign-in page at /
 *
 * Both are public, so no token or credential may ever be placed in them.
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

/**
 * Fills placeholders in a single pass. The replacer function keeps values
 * literal: `$&` and the like are not expanded, and placeholders inside a value
 * are not filled.
 */
function fillTemplate(template, values) {
  return template.replace(PLACEHOLDER, (_match, name) => values[name]);
}

function formatDoors(doors, origin) {
  return doors
    .map(({ label, href }) => `- [${label}](${href.startsWith('/') ? origin + href : href})`)
    .join('\n');
}

/**
 * Turns the raw guide file into the servable template, placeholders still in
 * place. Everything up to and including the first `---` line is a note to
 * maintainers and is dropped.
 *
 * @param {string} raw
 * @returns {string}
 * @throws {Error} if the served part uses an unknown placeholder
 */
export function parseAgentOnboardingTemplate(raw) {
  const lines = raw.split('\n');
  // With no divider, findIndex gives -1 and the slice keeps the whole file.
  const divider = lines.findIndex((line) => line.trim() === '---');
  const template = `${lines.slice(divider + 1).join('\n').trim()}\n`;

  const names = new Set(Array.from(template.matchAll(PLACEHOLDER), (match) => match[1]));
  const unknown = [...names].filter((name) => !GUIDE_PLACEHOLDERS.has(name));
  if (unknown.length > 0) {
    throw new Error(`unknown placeholder(s): ${unknown.join(', ')}`);
  }

  return template;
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
 * Returns a synchronous builder over one guide file, with its own cache.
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
   * @throws {Error} if `baseUrl` is missing or empty
   */
  return function build({ baseUrl, doors = [], freeTierEnabled = false } = {}) {
    if (!baseUrl) {
      throw new Error('buildAgentOnboarding requires a baseUrl');
    }
    const origin = stripTrailingSlashes(baseUrl);

    // Only loading is guarded, so a caller's mistake is not hidden by the
    // fallback. A failure leaves the cache empty and the next call retries.
    if (cachedTemplate === null) {
      try {
        cachedTemplate = parseAgentOnboardingTemplate(readFileSync(guidePath, 'utf8'));
      } catch (error) {
        console.error('Failed to build the agent onboarding guide:', error.message);
        return agentOnboardingFallback(origin);
      }
    }

    return fillTemplate(cachedTemplate, {
      BASE_URL: origin,
      SIGN_IN_DOORS: formatDoors(doors, origin),
      FREE_TIER_SENTENCE: freeTierEnabled
        ? FREE_TIER_ENABLED_SENTENCE
        : FREE_TIER_DISABLED_SENTENCE,
    });
  };
}

export const buildAgentOnboarding = createAgentOnboardingBuilder();

/**
 * The landing prompt filled for a deployment origin.
 *
 * @param {{ baseUrl: string }} options
 * @returns {string}
 * @throws {Error} if `baseUrl` is missing or empty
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

I haven't run this or tested it against the project. Two behaviours to know about:

- **Malformed doors:** only reading and parsing the guide trigger the fallback. A bad `doors` entry, such as one with no `href`, throws to the caller.
- **Protocol-relative links:** a door `href` like `//example.com` starts with `/`, so it gets the base URL prefix, as the rule is written.