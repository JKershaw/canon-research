Implement the following frozen definition and interface contract.

## Base definition (spec.json)

{
  "title": "Dispatch queue and runner visibility",
  "root": "queue-display",
  "nodes": [
    {
      "id": "queue-display",
      "rule": "Display the current dispatch queue for one workspace so a reader can see what is waiting, identify the related issue and see any live runner warning.",
      "requires": [
        "refresh",
        "list",
        "row",
        "warning-policy"
      ]
    },
    {
      "id": "warning-policy",
      "rule": "For a queued row, distinguish never having polled from the most recent live poll being over 20 minutes old. Return a warning explaining a queued dispatch may wait for a runner, or null if recent, future-dated, invalid, or the status is anything other than queued.",
      "requires": [
        "warning-clock"
      ]
    },
    {
      "id": "warning-clock",
      "rule": "Compare the supplied live poll time with the supplied clock. The stale boundary is strictly greater than 20 elapsed minutes. For a stale poll include its supplied timestamp in the warning. A null live poll is the never-polled case.",
      "requires": []
    },
    {
      "id": "refresh",
      "rule": "Each refresh reads the current workspace queue once using the injected reader and replaces the previous result. A rejected read shows a visible load failure and lets the next refresh recover.",
      "requires": [
        "list"
      ]
    },
    {
      "id": "list",
      "rule": "Show one row per dispatch in the reader’s order. A successful empty read visibly reports an empty queue and clears all earlier rows and errors.",
      "requires": [
        "row"
      ]
    },
    {
      "id": "row",
      "rule": "Present each dispatch as a distinct visible group with its title, metadata, navigation, prompt preview and runner warning when available.",
      "requires": [
        "title",
        "issue-links",
        "execution",
        "prompt-preview",
        "warning-display"
      ]
    },
    {
      "id": "title",
      "rule": "Use the issue title when present, then the prompt name, then Prompt.",
      "requires": []
    },
    {
      "id": "issue-links",
      "rule": "Show the issue identifier when present. It links to the source issue when a URL is available. Provide a separate link to that issue’s task page in this workspace, preserving the provider selector if supplied. Omit issue navigation for an issueless row.",
      "requires": []
    },
    {
      "id": "execution",
      "rule": "Show dispatch time in browser local time, target, and any repository, model, harness, follow-up and force indications. Display target local as harbour and a missing target as cli. For the execution label, use a non-empty prompt name other than the exact placeholder Prompt. Otherwise use a non-empty kind other than custom. Omit the execution label if it matches the displayed row title, or if neither choice supplies a label.",
      "requires": []
    },
    {
      "id": "prompt-preview",
      "rule": "Show only the first non-empty trimmed prompt line, as plain text. If it exceeds 140 UTF-16 code units, take the first 139, trim trailing whitespace and append an ellipsis. Ignore later lines and omit an absent or blank preview.",
      "requires": []
    },
    {
      "id": "warning-display",
      "rule": "Present the server-supplied warning as plain text when non-empty. Leave it absent otherwise. Keep the warning and metadata visible without expanding the row.",
      "requires": []
    }
  ]
}

## Definition extension (spec-extension.json)

{
  "title": "Overlapping queue refresh compatibility",
  "extends": "https://github.com/JKershaw/canon-research/blob/afade9199e6d723864e2a0033452f8e83716c3f4/research/external/harbour-queue/v2/spec.json",
  "status": "compatibility capture of observed upstream behaviour; not a product decision",
  "nodes": [
    {
      "id": "refresh-overlap",
      "rule": "A refresh may start while earlier refreshes are still reading. Each refresh call starts its own read immediately; do not cancel, skip, queue, merge or debounce reads. Apply each read's outcome to the display when that read settles, in settlement order rather than request order, using the existing refresh and list rules. The display therefore shows the outcome of the read that settled last, even when that read was requested before a read that settled earlier.",
      "refines": "refresh",
      "requires": [
        "refresh",
        "list"
      ]
    }
  ]
}

## Interface contract (INSTRUCTIONS.md)

# Dispatch queue reconstruction with overlapping refreshes

Use a single dependency-free JavaScript file that runs as a classic browser script in Chromium and as CommonJS on Node.js. Publish the API as `globalThis.QueueSlice` in the browser and `module.exports` in Node. The API has `warning(status, liveLastSeenAt, nowEpochMs)` returning a string or null, and `mountQueue(root, { workspace, readQueue })` returning an async zero-argument refresh function. Mount sets up the display. The host may call refresh again before an earlier call has settled, so several reads can be outstanding at once; each returned promise settles after its own read's outcome has been applied. The async read function accepts the raw workspace string and resolves to an array of rows, or rejects. The UI uses the warning already on each row. Only the host decides when to refresh.

Row fields are `id`, `issueTitle`, `promptName`, `issueIdentifier`, `issueUrl` (trusted HTTPS URL), `issueSource`, `target`, `repo`, `dispatchedAt` (valid ISO string), `prompt`, `consumerPollWarning`, `kind`, `model`, `harness`, `followUpTo` and `force`. Optional fields may be absent. Internal task links take the form `/workspace/{workspace}/task/{issueIdentifier}` with an optional `?source={issueSource}`. URL-encode each dynamic piece. The queue input is already scoped and ordered.

Use a visibly distinct layout with flows and information matching the definition. A row must be an accessible region named by its visible title so a host can find the row without knowing its layout. External and internal issue links must be ordinary accessible links. Use ordinary browser APIs. All reads go through the injected function. This scope is read-only. Omit original styles, destructive actions, polling timers and host authentication. Supply one JavaScript source block followed by any assumptions.
