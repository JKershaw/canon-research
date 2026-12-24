# Canon, or simply asking

24 December 2026. Does describing software and having it built from the description give a better result than asking an AI and then asking for changes? We hadn't compared the two until now.

**For one small program, hardly.** Canon's version did 36 of 38 things right and the other 35. Canon cost about ten times as much and took nine times as long.

## What we did

A flat of four wants a small web page that shows who owes whom. It gets [seven messages](messages.json), as somebody would write them: one that asks for the page, five with wishes that change what was said before, and a last one that turns everything round, from a server to a single file on a memory stick.

- **Asking:** one AI in one folder got the messages one after the other, with nothing added.
- **Canon:** the same AI with the same effort, through the Canon app 1.3 before its release. It put each message on the page, asked its questions, built, and checked every line that had changed. The owner was a script that always took the first answer.

Before anything was made, we wrote down [38 statements](holds.md) that have to be true at the end. A judge, who wasn't told how either was made, used both and [tried them all](answers.jsonl).

## What came out

|  | Asking | Canon |
| --- | --- | --- |
| Cost | $3.35 | $32.52 |
| Time | 17 minutes | 157 minutes |
| Questions to the owner | none | 71 |
| Not true, of 38 | 3 | 2 |
| What is left besides the program | nothing | a page of about 1,300 words that says how it behaves, and what was seen for each line |

One failure is counted twice on each side, because the last statement repeats the others. So it is one fault against two. Both record two payments when somebody presses twice quickly. The one that was asked for also shows old amounts while the flat settles up.

The judge would keep Canon's and was 60% sure. In it the debts are always current, part of a debt can be paid back, and it joins what two people wrote at the same time. The other is clearer to look at and forgives more, because nearly everything can be undone. For a flat in which one person does all the writing, the judge would take that one.

Canon's has a flaw that none of the 38 statements caught: a payment that was ticked in the old version arrives in the new one as €0.00. The amount itself is right in another entry.

## Where the money went

| Work | How often | Cost |
| --- | --- | --- |
| Building | 10 | $15.00 |
| Checking | 13 | $12.24 |
| Putting the message on the page | 6 | $2.14 |
| Finding out whether the words or the software are wrong | 6 | $2.90 |
| Reading the page before the first build | 2 | $0.24 |

Building alone cost four times as much as all of asking. An AI that stays in one conversation still has its work in front of it, and changes a few lines. Every builder of ours starts by reading. Checking cost nearly as much again, and the double press got past it.

71 questions are too many for a page like this. A person would have stopped answering.

## What we take from it

- **For something small that one person wants once, simply ask.** Canon isn't worth its price there, and its website and readme shouldn't suggest it.
- What Canon is for would have to show elsewhere: where nobody can keep the whole in one conversation, where it is built anew or by others, or where somebody has to know what is true. This trial says nothing about those.
- The checkers try each line as it is written. Pressing twice, going back and doing things out of order belong to what they try.
- One builder who stays for a row of small changes would save the most. The app already does this when it mends, and could when it changes something.

## What it doesn't show

- It is one program, made once on each side. Another try could come out the other way round.
- The owner was a script. A person would have looked at the first version after two minutes, and said more.
- All of them, the judge too, are AIs of one family.
- Nobody tried a real phone, a real memory stick or a browser other than Chromium.
- We wrote the seven messages ourselves. They change their mind more often than most people would, which should have helped Canon.
- The first start of the Canon side ended after 39 seconds, because our script didn't answer a question. We mended the script and began again.
