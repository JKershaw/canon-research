# Durable state handoff trial

The [v4 definition](definition.md) uses the [durable-state pack](../../definition-packs/packs/durable-state-v1.md) through a single named state rule. The pack defines the shared handshake. Stock Tally supplies its logical state, the operator commands and a [compatibility description](adoption.md) of the actual v2 file and the earlier v1 file. The handoff snapshot carries totals and retry keys while leaving the live storage implementation open.

The candidate is pending a fresh Harbour build. On Node 24, run `python3 check.py --fixture-only` to confirm the historical service writes the expected state. Once a candidate is present, `python3 check.py` exercises adoption, restart, retry, filtering and export/import. Replay the existing v1, v2 and v3 filter checks against its source before accepting it.
