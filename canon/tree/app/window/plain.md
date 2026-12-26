# Plain view

The project as lists and text, for every day: what there is to do, all pages, and one page to read and change.

It is what the window opens with. [The picture](../picture.md) shows the same project from above, for looking around and for seeing where something is missing. One switch at the top, **Plain** and **Picture**, stands in the same place in both. It keeps the place: whoever reads a page and switches is at that page in the picture, and the other way round. The app remembers for each project which of them was used last, and still opens every project that has a description on Review. (S1) A [copy to show](copy.md) opens with Review in the plain view as well, and the picture is one press away.

It has four places. On a phone they are a row at the bottom, each with its name. In a wide window **Review**, **Overview** and **Say it** are at the top of a column at the left, and the pages, with their search field, always stand below them.

- **Review**, where it opens, for every project that has a description. It is described [below](#review).

- **Overview**, one press from Review. From the top, before anything else in it: the project's name, one sentence about how it stands and the button for the [next step](../window.md); if that is something [to decide](../work/decide.md), the first three stand right below as rows that can be pressed, and how many more there are; then what is going on right now, with **Stop**; the parts, one row for each, with its sign, how many of its lines are true, also when some aren't, such as "1 of 4 lines are true, 3 aren't", and when it was built; and the last five things that happened, with their day and what they cost. What is empty isn't there. As long as nobody has tried anything, it says how many lines there are, such as "928 lines, and nobody has tried one yet", because "0 of 928 are true" sounds as if they were wrong.
- **Pages.** All pages as a tree, with a field that finds names and words. On a phone it is at the bottom, above the three places. Each row has the page's name, its sign and how many lines below it aren't true or couldn't be told, if there are any. Pressing a row opens the page, and the small arrow beside it opens and closes what belongs to it. At first only the page about the whole is open, with what belongs to it. What was open stays open as long as the window is.
- **Say it**, for what somebody has [noticed](../work/say.md).

![The overview on a phone and in a wide window](plain-overview.jpg)

## Review

How the project stands, from the `review` of [Asking and doing](../service.md), the same snapshot that `canon review --json` and `canon review --page` give, as [Review](../keeper/review.md) says. (S1, S4)

- From the top: the project's name, its revision as 12 characters, with "not committed changes" if there are any, the first 12 characters of the snapshot's `id`, and when it was taken. A project that isn't in git says so instead of a revision. (S1, S4)
- Then the totals as buttons: how many lines work, fail, conflict, nobody could tell, weren't tried and are stale, and how many there are in all. Each says its state in words, not only by colour. (S1, S2)
- Pressing a total opens its lines right below it, and pressing it again closes them. Each line has its words, its page, and its observations, each with its answer, who, where it came from, the revision, when, why it counts and what was seen, with "not recorded" for what isn't known and "superseded" where it is. A line without any says that nobody has tried it and that there is no evidence. (S1, U2)
- Each line in such a list has **Open the line**, which goes to that line on its page, where Edit, an answer, Build and Check are as always. So the editor and every control are reached from Review. (S1)
- Then the gaps, at most five, each a line as above, and then what is open for the owner: each decision with its question, its answers, the one that is recommended with its reason, or that none is, with the reason that the sorter gave for that, and what can go on without an answer, or, when the sorter gave a reason and named nothing that can go on, that nothing can; when nobody sorted it, that this isn't said. And the lines it is about. Pressing one opens it in [Yours to decide](../work/decide.md), where it can be answered. (S3, U4)
- Then the work that is going on, what was spent as the workers report it, and what is unknown, as the snapshot says. (S1, B5)
- Then **Compare**, which puts two versions side by side: the agreed description, the proposed one, an earlier revision from [what has changed](../keeper/projects.md#what-has-changed), or, in a copy, the side that it was made with. It shows what each side is, its revision and snapshot, how many lines were added, removed, edited and are unchanged, the lines themselves with their old and new words, what behaves or is known differently, the disagreements and what is unknown. A side that isn't built says that it is a proposal without a build. Neither side is replaced. (S2, D2, E2)
- Reading Review changes nothing. It is taken again when something changes, and says when it was taken. (U1, S4)
- On a phone it is one column, nothing is cut off, and nothing scrolls sideways. (S1)
- The total or list that somebody opened stays open when they look elsewhere and come back, and after the window was closed and opened again. (O5)

## A page

It reads like any good page of text, with a heading, paragraphs and lists, in one column that isn't wider than 85 letters.

- Above the heading stands where the page is, as names one can press. Under it is one sentence about how it stands, and one button for what comes next, if there is anything. **Edit** is always in view, on a phone in the row at the bottom. **Build**, **Check** and **Is it clear?** stand at the end of the page, each with a sentence that says what it does.
- Every line that can be true has its sign at its left edge: true, not true, nobody could tell, changed since it was tried, or nothing if it was never tried. Red and the word "Not true" stand only where something isn't.
- Under a line that isn't true, or that nobody could tell, stands what was seen, without pressing. Pressing a line opens it on the spot, with the picture and what one can do about it, which is what [an answer](../window.md) has. Pressing it again closes it. The rest of the page stays where it was.
- A link opens the page it leads to. On a phone **Back** goes to the page before and to the place where one was reading. The browser's own way back does the same, and in a wide window it is the only one.
- A table fits the column. What stands in it goes on to the next line, no column gets narrower than its longest word needs, and nothing is cut off, also while one of its rows is open. Only a table with more columns than fit that way moves sideways by itself.
- At the end stand the pages that belong to this one, and those that lead here.
- Editing happens in the same place, with **Save** and **Cancel** in view. **Change the line** turns only that line into a field. **Edit** turns the whole page into plain text, and begins where somebody was reading. After saving, the changed line shows what it said before, and **Put it back**. **Cancel** doesn't ask, and offers **Bring it back**.

![A line that isn't true, opened on a phone, and the same page in a wide window](plain-reading.jpg)

![One line being changed, and the whole page as plain text](plain-editing.jpg)

The drawings show a made-up bike hire shop. They are firm for what stands where and for how it feels, and their words are examples.

## Rules

- Whatever one can do in the picture one can do here, in the same words. Only holding the whole project to the light at once needs the picture.
- Everything can be reached with the keyboard, and read out by a screen reader. Headings, lists and buttons are what they look like.
- Nothing moves by itself, and nothing opens over what somebody is reading, except a question before money is spent.
- A project with 100 pages and 2,000 lines is as quick as a small one.
