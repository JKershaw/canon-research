# Yours to decide

The one list of what waits for the owner. Everything on it can be answered with one press, because the change to the page is written already.

- **First, what has happened**: three or four sentences since somebody last looked. What was built and tried, what can be done now that couldn't before, what was true and isn't any more, and what it cost. The app writes this from what it knows, without asking anybody.
- **Then one thing after another**, at most ten, those that matter most first. What a sorter names beyond the ten is never dropped: it is kept, waits below the list, is counted in the sentence that says how many more wait for the owner, and `canon decide --all` shows it. Each says in a sentence or two what it is about, shows what was seen, with the picture if there is one, and has the answers to choose from. Lost work and broken firm lines come before everything else, and matters of taste last. What has the same cause is one thing.
- **What can be on it:**
  - a line that isn't true, when it isn't plain whether the words are wrong or the software
  - a line that nobody could tell, because only a person can judge it
  - what a builder had to decide, if its owner may well want it otherwise, or if it can't be changed later without losing something: "Yes, keep that" or "No, rather …". At most three of these are on the list at a time, the first ones that the sorter names. All others, also those that don't fit among the ten, are one sentence below, "Eight more things were decided for you", which opens them. In a terminal that sentence says how many more there are and that `canon decide --all` shows them, also below the list that a check, a read or a say prints. Only what a builder decided and nobody has put to the owner counts in it. What still has answers to choose, such as a builder's choice that the sorter named with its own answers, is never said to be decided for the owner: when it doesn't fit, a sentence of its own says how many more wait for the owner, "Two more wait for you", and `--all` shows them as well
  - two lines that contradict each other, side by side
  - a sentence for something that others understood differently, from the [workbench](../workbench.md)
  - what came of something that somebody [said in their own words](say.md)
  - a round whose result is worse than what is in use: what is worse, and whether the old one stays or the new one takes its place
- **What needs no decision isn't on it.** Parts that only have to be built again are one sentence below, with one button for all of them. A line that isn't true and that the sorter says the page is clear about is such a mend: the button, and `canon build` with the part's name or without one, builds it, and the owner agrees to that with its cost as to any build.
- **After an answer the next one stands in its place**, seen from its beginning. The picture's signs for what is to decide go one by one, and not all with the first answer.
- An answer goes onto the page, or is remembered. Each has the words that belong to it: whoever chooses "20 seconds are enough" gets that onto the page, and not what another answer would have written.
  - The old words and the new ones stand beside each answer that would change something, so choosing it agrees to them, and they can be changed before.
  - An answer without words of its own changes no page, and says so. "Yes, write that down" puts onto the page what the software does already.
  - "Show them as ☐ and ☑" wants something new of it, and then the part needs building.
  - The app keeps the two apart, and says after an answer which it was.
  - If the page has changed in the meantime, it shows the words again as they are now.
  - If the new words are there already, there is nothing left to do, and the answer is taken. Any of them can be left for later, or thrown away.
- Each has a number that it keeps, and its answers have letters. In a terminal, `canon decide 3 b` gives the second answer to the third thing, `later` or `drop` do as they say, and other words in quotes are an answer of one's own.
- **A decision lasts.** Whoever has accepted a line, or has said that it is right, isn't asked again while the words are the same and what was seen is still the same.
  - The sorter compares the two, because "not true" can be a shade of colour one time and an empty page the next.
  - If something else was seen, or if the line is firm, it is shown again after a new build, with the reason that was given, and doesn't count as accepted until then.
  - Without a sorter the answer alone decides, and the app says that it was carried over.

## Who makes it

After a check, an AI goes through everything that came of it: the lines that aren't true, those that nobody could tell, what the builders decided and wrote down, and what somebody said. It finds the causes, as [Faults](../../process/faults.md) says, and writes for each what to change on which page. This is the **sorter**. What it can cost is named with the check, and agreed to together with it. If nobody has sorted yet, the list holds what the app knows by itself, in the order above, without suggestions.

- For each thing it puts to the owner, the sorter also names the answer it recommends, why in a sentence, and what can go on without an answer, or says that it recommends none. The app keeps them beside the thing in `decide.json`, shows them wherever the thing is shown, and never makes them up. (S3, U4)

The sorter changes nothing. It only suggests, and it can be wrong.
