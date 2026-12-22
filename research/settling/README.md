# Finding out what a description leaves out

If you have the same description built many times, the results differ wherever the description left something out. This trial asks whether that can be measured, whether answering questions about the differences makes them go away, and what happens when the description changes.

The [prediction](PREDICTION.md) was written in stages, each before the builds it is about. The method is now a page of Canon, called [Settling](../../canon/tree/process/settling.md).

## Results

How often two builds of the same description give different answers, on questions that were not used to improve the description:

| Description | At first | After one round | After the next step |
| --- | ---: | ---: | ---: |
| [Work queue](queue/settled-1.md), 20 builds a round, 44 questions | 31.8% | 3.0% | 1.2%, after adding a feature |
| [Web server](errands/project-3.md) in Node and Python, 8 builds a round, 24 questions | 26.2% | 6.1% | 2.1%, after a second round |

- **The questions were real.** Three AI readers wrote 68 questions about the queue, and two wrote 48 about the server. Each came with a script to run on the five builds the reader had seen. All 116 behaved as the reader said.
- **They found things nobody had written down.** For example, both readers of the server pointed out that it stores what workers say but gives nobody a way to read it.
- **A new line can cause a problem somewhere else.** We wrote that any task can be dispatched again by name. All 11 of the builds then running started tasks that should have been waiting for another task. They agreed with each other, so only a comparison with the previous round showed it. The Settling page now says to make that comparison.
- **An answer can cause a problem too.** We decided that a quiet worker keeps its item for ever and that taken items cannot be cancelled. A reader then asked what happens when a worker crashes: nobody can ever free the task.
- **Adding a feature to the settled queue disturbed nothing old.** Of the 33 decisions, 32 still came out right in all 20 builds. The new differences were mostly about the new feature.
- **The same description worked in three languages.** Every server that ran passed all [11 checks](errands/firm.mjs) of what the description says outright. One of 32 did not compile, in Rust, in the first round.

## What did not work

- **A mix of AI models does not show the assumptions they share.** This was the main prediction and it failed. Four decisions had been wrong in every earlier build. [Thirty-six new builds](queue/one-sentence.json), from four models and with four kinds of extra instruction, agreed with each other on three of them, and one build differed on the fourth. A mixed set of five showed 0.25 of the four on average.
- **Reading the builds helped, but not completely.** The readers asked directly about two of those four, and about something close to the third. Nobody asked whether passwords and tokens should be hidden in messages. Only the owner could have known.
- **Saying that something is left open tends to close it.** For three choices that we listed as open on purpose in the queue, the commonest answer had come from 11 to 14 of 20 builds. Afterwards it came from 18 to 20.

## Limits

- Two small programs, and AI models from one company.
- One person's AI assistant wrote the descriptions, stood in for the owner and ran the comparison.
- The questions kept back for measuring overlap with the ones that were answered, because different readers notice many of the same things. The percentages say how far the same questions settled. They do not say how many questions are still to be found.
- The questions were written to find differences in the first builds, so the first percentage is higher than it would be for random questions.
- The third round of the server left out Rust to save money. The table compares the same eight places in every round.
- Two mistakes in our own checks were corrected after the first server builds: a file name that stopped some Node programs from starting, and a report sent without an `outcome`, which the description did not allow at the time.

## Run it again

```sh
cd research/settling/queue
node measure.mjs one-sentence
node wobble.mjs readers/B,readers/D one-sentence settled-1 disturbed
cd ../errands
node check.mjs /tmp/firm.json round-3
node ../../../canon/compare.mjs readers-1/D/response.md runner.mjs round-3/*
```

The builds and readers cost about $28 at list prices. The four AI models are called A, B, C and D in the results.
