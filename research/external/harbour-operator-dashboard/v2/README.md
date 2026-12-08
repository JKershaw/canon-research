# Harbour snapshot dashboard v2 (Canon V1 trial 2b)

Revision for one real finding from trial 2: the live `GET /api/proxy/dispatch` page listed 20 of 36 items with `truncated: false`, so queued or blocked work outside the page was invisible. v1 is preserved unchanged in [../v1](../v1).

## Change (definition first)

[definition.md](definition.md) (sha256 `ac1f0d6c…07aaf9`) adds an optional `workspaceTotals` object to the same `harbour-dashboard-snapshot/1` contract: its own `capturedAt` and nonnegative integer `queued`, `taken`, `blocked`, each the envelope `total` of `GET /api/proxy/dispatch?status=<s>&limit=1`. Workspace counts are labelled separately from listed counts and are per exact `status` (not regrouped). Coverage is `workspace`, `partial-totals` or `list-only`; absent or invalid totals are `unavailable`, never an error. A workspace all-clear is allowed only when workspace queued and blocked are both available and 0; otherwise a partial list shows a "may exist, not counted" note. Old snapshots stay valid (list-only). The page still makes no network requests.

## Operator command

Run where `HARBOUR_LOCAL_BASE` points at the local broker (it adds the existing credential; GET only):

```sh
captured=$(date -u +%Y-%m-%dT%H:%M:%SZ)
curl -sf "$HARBOUR_LOCAL_BASE/api/proxy/dispatch" > dispatch.json
curl -sf "$HARBOUR_LOCAL_BASE/api/proxy/heartbeats" > heartbeats.json
for s in queued taken blocked; do
  curl -sf "$HARBOUR_LOCAL_BASE/api/proxy/dispatch?status=$s&limit=1" > "total-$s.json" || echo null > "total-$s.json"
done
wcaptured=$(date -u +%Y-%m-%dT%H:%M:%SZ)
jq -n --arg t "$captured" --arg w "$wcaptured" --slurpfile d dispatch.json --slurpfile h heartbeats.json \
  --slurpfile q total-queued.json --slurpfile k total-taken.json --slurpfile b total-blocked.json \
  'def n(x): (x[0] | if type=="object" then .total else null end) | if type=="number" and . >= 0 and . == floor then . else null end;
   {format:"harbour-dashboard-snapshot/1",capturedAt:$t,dispatch:$d[0],heartbeats:$h[0],
    workspaceTotals:{capturedAt:$w,queued:n($q),taken:n($k),blocked:n($b)}}' > snapshot.json
```

Open [index.html](index.html) and choose `snapshot.json`. Keep the snapshot private.

## Build

One fresh tool-free Opus 5.5 call from the frozen definition only ([receipt](receipt.json)); returned page kept byte for byte, sha256 `6675623e…78191c`, 20766 bytes, not patched.

## Results

- [check.mjs](check.mjs): all 71 v1 checks replayed with unchanged expectations (no label superseded; the new definition supersedes none), plus 41 synthetic workspace checks and 7 live checks: old snapshot → list-only with coverage note; synthetic page of 20 completed items with 0 listed queued/blocked but workspace totals 2 queued / 1 blocked → unlisted warning, no all-clear; real all-clear from 0/0 totals; partial and invalid totals (wrong type, bad time, negative/fractional/boolean) → unavailable, valid file, no all-clear; invalid file shows no workspace counts; 390 px overflow. Candidate: **119/119** ([evaluation](evaluation.json)), 0 network requests, 0 page errors; static scan found no innerHTML/eval/fetch/storage/links/URLs. The v1 page, as a negative control, scores 91/112 synthetic (passes all 71 v1 checks, fails 21 workspace checks).
- One evaluator bug fixed before the final run: v2 fixture `badTime.json` collided with v1 `badtime.json` on a case-insensitive filesystem; renamed with a `wt` prefix. The candidate was not changed.
- Live (private snapshot, aggregates only): listed 20 of 37; workspace queued 0, taken 1, blocked 0; coverage `workspace`; listed waiting 0, blocked 0; all-clear shown (from totals); no unlisted warning; 7 live checks against an independent count passed. `?status=done&limit=1` returned 36 and an unknown status 0, so the filter is honoured.

## Answer

With workspace totals present, the dashboard answers "is anything queued or blocked?" for the whole workspace despite a partial list, evidenced by the synthetic hidden-work case and the live 0/0 totals. Without totals (or with `stepState`/`runState`-only blocking, `pending` items, or quiet work outside the page) it answers only for the listed items and says so.

## Limitations

Same operator wrote definition, evaluator and command and saw the live envelope; default Claude Code framing; not an independent rebuild. Totals and list are two requests seconds apart, not atomic. Workspace blocked counts `status` only.
