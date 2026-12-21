# WordPress from the top down

Start with one sentence and see how much of WordPress a builder already supplies. Real WordPress 7.2 answers every question, through [a small adapter](oracle/ask.php) that calls it in PHP on SQLite. Every build is one fresh, tool-free request for a JavaScript module, and none was edited.

| Page given to five builders | Added words | 73 behaviours, form a | Same behaviours, held-back form b | 45 unseen behaviours |
| --- | ---: | ---: | ---: | ---: |
| [One page that never mentions WordPress](round-1.md) | 0 | 278/365 (76%) | 283/365 (78%) | 200/225 (89%) |
| [The same with 19 rules](round-2.md) | 349 | 354/365 (97%) | 358/365 (98%) | 205/225 (91%) |
| [One page plus one sentence naming WordPress](named-1.md) | 14 | 330/365 (90%) | 340/365 (93%) | 214/225 (95%) |
| [That sentence with 5 rules](named-2.md) | 137 | **365/365** | **365/365** | **223/225 (99%)** |

Both rounds of the main questions, their answers and [the prediction](PREDICTION.md) were committed before the builds they judge. [Rules](rules.mjs) were written from form a only. The [45 unseen questions](fresh.mjs) were written after every build existed, committed, then put to the builds unchanged.

## What we learned

- **A shared name works as a definition.** Fourteen words closed most of the gap that otherwise took 19 rules. Its effect also reaches behaviours nobody wrote down. The 19 rules barely moved the unseen questions, from 89% to 91%.
- **What is left is what builders remember wrongly.** With the name given, all five programs gave the same 134 right answers and shared the same 12 mistakes. The five rules correct those. Creating an item, for example, does not start its history.
- **A new rule can unsettle its neighbours.** Every round 1 build refused a repeated comment without being told. After we added a rule about commenting too quickly, none of the five round 2 builds did. When a definition says something about a topic, builders seem to read it as everything there is to say.

## How the predictions did

| Prediction | Result |
| --- | --- |
| 50 to 65% from the unnamed page | Wrong. It was 77% |
| About 85% with the name | Low. It was 92% |
| At least 95% on form b after round 2, either way | Right. 98% and 100% |
| Fewer than half as many rules when named | Right. 5 against 19 |

## Limits

- This is the logic of posts, pages, comments, roles, tags and revisions. It is not the admin screens, themes, plugins, blocks or the database.
- WordPress is among the best-known programs there are. A name works only as well as the builder knows what it names, so a private system gets no such help.
- One model vendor. Questions were chosen by the author, and both forms of a question test the same behaviour.
- The interface was given in full, and its status names give some decisions away.
- The prediction says 74 behaviours. There are 73.
- The adapter first escaped comment text twice, which spoiled one unseen answer. After the fix the 146 main answers were unchanged.

No WordPress code is stored here. The builders may well have seen WordPress, which is the point of the named arm.

## Replay

```sh
sh oracle/setup.sh /tmp/wp
node run.mjs wordpress /tmp/wp/wordpress /tmp/wp/db
node run.mjs observe builds/named-2/*
SET=fresh node run.mjs observe builds/named-2/*
```
