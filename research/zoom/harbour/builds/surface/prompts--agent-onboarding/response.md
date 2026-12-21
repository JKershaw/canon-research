```js
// Texts an agent reads before it has any Harbour context:
//   - the onboarding guide, served at /getting-started.md and /getting-started
//   - the landing prompt a person copies from the sign-in page at /
//
// The guide's prose lives in docs/agent-onboarding.md. This module validates it
// and fills in the parts that vary by deployment. Callers supply those values;
// nothing here reads the environment.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const GUIDE_PATH = fileURLToPath(
  new URL('../../docs/agent-onboarding.md', import.meta.url),
);

// Matches anything in double braces, so that typos such as {{base_url}} are
// rejected at load time instead of being served to an agent.
const PLACEHOLDER = /\{\{\s*([^{}]*?)\s*\}\}/g;

// Every placeholder the guide may use, with the function that fills it.
const GUIDE_PLACEHOLDERS = new Map([
  ['BASE_URL', ({ baseUrl }) => baseUrl],
  ['SIGN_IN_DOORS', renderDoors],
  ['FREE_TIER', renderFreeTier],
]);

export const LANDING_AGENT_PROMPT_TEMPLATE = `I'd like you to help me get started with Harbour, which is running at {{BASE_URL}}.

Before doing anything else, fetch and read the onboarding guide:
{{BASE_URL}}/getting-started.md

Then follow it. Some steps, such as signing in, may need me: when you reach one, tell me exactly what to do and wait for me to confirm. Don't guess at URLs, commands or credentials that the guide doesn't give you, and don't repeat any secrets back in your replies.

If you can't fetch the guide, tell me so and I'll paste it in.`;

/**
 * Turn the raw guide file into the servable template, placeholders intact.
 *
 * Front matter and HTML comments at the very top of the file are treated as
 * notes for maintainers and removed. Comments further down are left alone, as
 * they may be part of a code sample.
 *
 * @param {string} raw
 * @returns {string}
 * @throws {Error} if the guide is empty or uses an unknown placeholder
 */
export function parseAgentOnboardingTemplate(raw) {
  const body = raw
    .replace(/^\uFEFF/, '')
    .replace(/\r\n?/g, '\n')
    .replace(/^---[ \t]*\n(?:[\s\S]*?\n)?---[ \t]*(?:\n|$)/, '')
    .replace(/^(?:\s*<!--[\s\S]*?-->)+/, '')
    .trim();

  if (!body) {
    throw new Error('Agent onboarding guide is empty');
  }

  const unknown = new Set();
  for (const [token, name] of body.matchAll(PLACEHOLDER)) {
    if (!GUIDE_PLACEHOLDERS.has(name)) unknown.add(token);
  }
  if (unknown.size > 0) {
    const known = [...GUIDE_PLACEHOLDERS.keys()].map((name) => `{{${name}}}`);
    throw new Error(
      `Unknown placeholder(s) in agent onboarding guide: ${[...unknown].join(', ')} ` +
        `(known: ${known.join(', ')})`,
    );
  }

  return `${body}\n`;
}

/**
 * Short markdown served when the guide cannot be loaded. It says only what is
 * certain without the guide, so an agent doesn't improvise the rest.
 *
 * @param {string} baseUrl
 * @returns {string}
 */
export function agentOnboardingFallback(baseUrl) {
  const origin = trimTrailingSlashes(baseUrl);
  return `# Getting started with Harbour

The full onboarding guide is temporarily unavailable on this deployment.

- Try the guide again shortly: ${origin}/getting-started.md
- A person can sign in at: ${origin}/

If you are an agent, tell the person you are working with that the guide could
not be loaded. Don't guess at endpoints, commands or credentials in the meantime.
`;
}

/**
 * Create a synchronous builder over one guide file, with its own cache.
 *
 * A successfully parsed guide is cached for the life of the builder. Failures
 * are not cached, so a guide that becomes readable is picked up on the next
 * call. A repeated identical failure is logged only once.
 *
 * @param {{ guidePath?: string }} [options]
 */
export function createAgentOnboardingBuilder({ guidePath = GUIDE_PATH } = {}) {
  let template = null;
  let lastFailure = null;

  function loadTemplate() {
    if (template !== null) return template;
    try {
      template = parseAgentOnboardingTemplate(readFileSync(guidePath, 'utf8'));
    } catch (error) {
      if (error.message !== lastFailure) {
        lastFailure = error.message;
        console.error(
          `[agent-onboarding] Could not load ${guidePath}; serving the fallback:`,
          error,
        );
      }
    }
    return template;
  }

  /**
   * @param {{
   *   baseUrl: string,
   *   doors?: { label: string, href: string }[],
   *   freeTierEnabled?: boolean,
   * }} options
   * @returns {string} the guide as markdown, or the fallback if it can't load
   */
  return function build({ baseUrl, doors = [], freeTierEnabled = false }) {
    const loaded = loadTemplate();
    if (loaded === null) return agentOnboardingFallback(baseUrl);

    const context = {
      baseUrl: trimTrailingSlashes(baseUrl),
      doors,
      freeTierEnabled,
    };
    // One pass with a replacer function: "$" in a value stays literal, and
    // braces inside a value are never expanded again.
    return loaded.replace(PLACEHOLDER, (_token, name) =>
      GUIDE_PLACEHOLDERS.get(name)(context),
    );
  };
}

export const buildAgentOnboarding = createAgentOnboardingBuilder();

/**
 * The landing prompt, filled for a deployment origin.
 *
 * @param {{ baseUrl: string }} options
 * @returns {string}
 */
export function renderLandingAgentPrompt({ baseUrl }) {
  return LANDING_AGENT_PROMPT_TEMPLATE.replaceAll('{{BASE_URL}}', () =>
    trimTrailingSlashes(baseUrl),
  );
}

function renderDoors({ baseUrl, doors }) {
  if (doors.length === 0) {
    return `No sign-in options are listed for this deployment. Ask the person you are working with to open ${baseUrl}/ and check.`;
  }
  return doors
    .map(({ label, href }) => `- ${label}: ${absoluteUrl(href, baseUrl)}`)
    .join('\n');
}

function renderFreeTier({ freeTierEnabled }) {
  return freeTierEnabled
    ? 'This deployment has a free tier.'
    : 'This deployment does not advertise a free tier. Check with the person you are working with before doing anything that could cost money.';
}

// An agent reading the guide as plain text has no page to resolve a relative
// link against, so root-relative hrefs are made absolute.
function absoluteUrl(href, baseUrl) {
  return href.startsWith('/') && !href.startsWith('//')
    ? `${baseUrl}${href}`
    : href;
}

function trimTrailingSlashes(url) {
  return url.replace(/\/+$/, '');
}
```

I haven't run this, and I couldn't see the existing file or `docs/agent-onboarding.md`. Check these points before you merge:

- **Placeholder names:** the definition only names `{{BASE_URL}}`. I chose `{{SIGN_IN_DOORS}}` and `{{FREE_TIER}}` for the other two. If your guide uses different names, it will be rejected and the fallback served, with the unknown names logged. To fix that, change the keys in `GUIDE_PLACEHOLDERS`.
- **Placeholder placement:** `{{SIGN_IN_DOORS}}` becomes a bulleted list, so it needs its own line. `{{FREE_TIER}}` becomes one or two full sentences.
- **Wording:** the landing prompt, fallback and free-tier text are my own. I kept them generic so they don't make claims about Harbour that I couldn't verify.
- **Caching:** a guide that loads successfully is cached until the process restarts, so later edits to the file need a restart. Failed loads are retried on each call.