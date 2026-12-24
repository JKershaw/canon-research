# Working on Canon

This repository holds two things. The **Canon app** is what is used now: pages in `canon/tree/`, built into `made/`, published from `docs/`. To change it, start with [Working on Canon now](WORKING.md), and you need nothing else to begin. The **research** is what led there. The rest of this page is about how we do that, and its rules about evidence, licences, private things and hidden tests hold for the app too.

## The research

This is an experimental research repository, not a production platform. Read README.md, research/methodology.md and the relevant experiment record before working. Keep experiments bounded and the core minimal. Do not add an orchestration system, DSL, database or model runtime without a measured need.

Preserve reference source, upstream licenses, scope, original results, failed attempts and counterexamples. Do not edit historical snapshots in place; use a new experiment or revision. Record provenance, runtime versions, seeds, exact commands and costs where observable. Distinguish structural coverage, behavioural agreement, intent and semantic mapping correctness. Never claim full equivalence from a finite test corpus. Report missing evidence and negative results.

For independent reconstruction, isolate the implementer from oracle code, previous reconstructions, mappings, expected outputs and evaluator logs. Supply only the frozen spec and agreed interface/environment contract. Do not describe a same-context experiment as independent. Keep held-back tests out of revision work.

Before public commits, verify licenses and avoid secrets, private code and personal data. Use trusted test code only; bound resources and do not run known nonterminating inputs. Record deviations and reviewer decisions. Prefer small commits and reviewable experiments. Baseline import must be verified against research/baseline.md before running further experiments.
