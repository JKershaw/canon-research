# How much has to be written down?

A definition does not have to say everything a system does. It has to say the things a good builder would otherwise get wrong. This trial measures how many of those there are for one small system, a work queue modelled on the public behaviour of Harbour’s dispatch queue.

Before any build we froze [33 decisions](decisions.mjs) that matter, each with one plain sentence, one probe and the intended answer. Three more were declared open. The [prediction](../PREDICTION.md) was committed at the same time. Every build is one fresh, tool-free request.

| Definition | Words of rules | Fresh builders | Decisions met |
| --- | ---: | ---: | ---: |
| [One sentence and the interface](round-1.md) | 0 | 5 | 137/165 |
| [The same, plus only the 8 decisions round 1 missed](round-2.md) | 106 | 5 new | **165/165** |
| [Every decision written down](everything.md) | 343 | 5 | 165/165 |

All five builders met 25 of the 33 decisions from one sentence and the interface. The second definition is chosen by script: it adds the frozen sentence for each decision that any build in round 1 missed. It matches the full definition with under a third of the rules. The 25 decisions that nobody wrote down stayed settled with five new builders.

## The eight that needed words

| Decision | Round 1 |
| --- | --- |
| Waiting items expire after 24 hours (three decisions) | Builders disagreed |
| Taken work is never handed out again | Builders disagreed |
| Finished items still accept messages | All five agreed, and were wrong |
| Credentials are masked | All five agreed, and were wrong |
| Taken items cannot be cancelled | All five agreed, and were wrong |
| One live item per task | All five agreed, and were wrong |

This is the useful warning. Comparing builds with each other finds half of these. The other half are places where the intent is unusual and every builder makes the same sensible, wrong choice. Only someone who knows the intent can see those.

## Limits

- One small system, one model vendor, five builders a round. A different builder has different defaults, so the set of rules worth writing depends on who builds.
- The author chose the decisions. A decision nobody thought to declare is not counted.
- The interface was given in full, and its status names give some decisions away.
- Round 2 could only be this exact because the probes already existed.

## Replay

```sh
node run.mjs observe builds/round-1/*
node run.mjs observe builds/round-2/*
node run.mjs observe builds/everything/*
```
