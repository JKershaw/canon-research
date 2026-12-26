# Window

Where somebody reads a description, changes it, and sees how far it is true.

- It has two views of the same project: the **[plain view](window/plain.md)**, with lists and text, which it opens with, on [Review](window/plain.md#review), and **[the picture](picture.md)**. One switch goes from one to the other and stays at the same place.
- In the picture view, the picture fills the window, and the words of a page are read in it, on their sheet. It is a part of its own, and the window uses it as it is.
- **Beside the picture** stand where somebody is, one sentence about how that stands, and one button for the next step. They are about what is in view, and don't repeat what the picture says. On a phone they are a strip at the bottom, which shrinks to one row while somebody reads.
- **The next step** is what somebody who was away needs first: work that failed, then what has been built and not opened yet, then what is [theirs to decide](work/decide.md), then what others have changed, then what to build or check, then what is loose in the light.
  - For example: "App is built. Open it.", "Three things are yours to decide. Look at the first one." or "You changed three lines since this was built. Build it again." The button goes there, and to the next one.
  - If a part's software was there before the app, because somebody made it another way, the next step is to check it and not to build it: "Runtime is there already, and nobody has tried it yet. Check it." Building it again is somebody's own choice. A sentence about more than three parts counts them and doesn't name them: "All 16 parts are there already, and nobody has tried them yet." While something is being built, it is the next of these that doesn't have to wait for it.
  - When nothing is left, it says "Everything is true. Use it, and say what you miss." Nothing is left only when somebody has also looked at what nobody could tell.
  - About a page that no part is made from, it says that too, and only its words can be looked at.
- **Is it clear?** is the button that holds what is in view to the light, and pressing it again puts the light out. It isn't called Light, because that would be taken for a switch between light and dark.
  - From far away that is the picture's own light. At a page, the [workbench](workbench.md) opens with it: beside the picture on a wide screen, and over it on a phone.
  - Touching a line on the bench lights it up in the picture, and in the picture each line has the button **On the bench**.
  - If nobody has looked at this page yet, it says in one sentence what this is and what it costs, with a button.
  - A sentence that somebody chooses there is put on the page, where they can still change it before it is saved.
  - If the software is what is wrong, the next step is to build that part again.
  - If no line speaks of it yet, the sentence goes onto the page first, because the next builder wouldn't know.
  - The button next to it goes to the next loose page.
- **Find** shows the lines that have certain words, and lights them up in the picture. With nothing typed it is the tree of all pages.
  - Beside each page a small sign says how it stands: never built, changed since it was built, perhaps changed because the page about the whole did or a finished part that it uses, built and not checked, something not true, something to look at yourself, or done.
  - Done means that every line is true or that the owner has accepted it. The signs always count everything below a page.
- **[Say it](work/say.md)** takes what somebody has noticed, in their own words.
- **The project's name** opens everything else. First what is [yours to decide](work/decide.md), one thing after another with what has happened above it, then the parts and how many of their lines are true, [what has changed](keeper/projects.md), the [packs](keeper/packs.md), the work and what it cost, the last explanation, and the other projects. What is nought isn't mentioned.
- **An answer** shows what was tried and what was seen, and asks whether the words are right or the software: build the part again, change the line, or accept it as it is, with a reason. What was seen is in view together with the line. That is for "can't tell" as well.
- **Changing a page**: **Edit** stands at the top of its sheet, and opens the words as plain text over the picture, with **Save**.
  - From a line's own button it opens at that line, and in the plain view only that line turns into a field. Adding a page is done by writing a link to it.
  - Beside **Edit** stands what else the page needs: **Write "Prices"** for a link that leads nowhere, and **Copy Storage here** for a pack from the shelf that isn't in the folder yet.
  - The file is there once it has been saved. A page can be renamed, moved into another one or thrown away. Then the links that led to it are changed too, and the app shows which ones.
  - A change that isn't saved stays when somebody looks at something else, also after the window was closed, and one can see that there is one.
- **Build** and **Check** stand where somebody is in a part, or in the whole, and name it: "Build App".
  - Whoever sees such a button for the first time is afraid that it costs money at once. So beside it stands that it asks first, with the most it can cost.
  - Pressing one shows which parts, whether each is [changed or made anew](keeper/files.md#what-needs-building-and-checking), with the other to choose, by which worker and which model, about the most it can cost, how long it can take, and what both were last time, with a button **Start**. For a check that has been done already there is also **Look for what was missed**. There one can also choose to have it done **until it's right**, which is [a whole round](work/round.md), and by how many builders.
  - The worker and the model can be changed there. If there is no Claude Code, it says how to get it, and another command can be typed instead. It is remembered for the next time.
- **Work that is going on** can be seen from everywhere: which part, how long so far, which files it has written and how long ago the last one was, what it has cost if the worker tells, whether the window can be closed meanwhile, and **Stop**. When it failed, it says why and what to do next, for example that Claude Code isn't signed in.
- **After a build**, **Open** starts what was made.
  - If that has no address, because it is a command or has ended, the window shows what it printed and what to type in a terminal, and it counts as opened.
  - Beside it are **What is different**, which opens the one before as well and says which lines were true there and aren't now, and **Put the earlier one back**, with its day.
  - The builder's notes are shown with its part.
  - The first time that a command is started in a project, the app says in one plain sentence what is about to run and that an AI wrote it, and asks.
  - What is only a web page opens at once, because in a browser it can't read or change the files on this computer.
- **As it was.** Every version of a page that was saved can be looked at by its day and put back, also without git. The pages and the software of one day can be put back together, as long as that build is still kept.
- Wherever an amount is shown before or after work, it says right there that this is what the worker reports, and that for somebody with a subscription it counts towards that and isn't charged.

The project's menu says at its end how to remove the app: "To take Canon off this computer, type `canon remove`."

## Starting with nothing

In an empty folder there is one question, "What would you like to make?", with room for a sentence or two, and one button, which says that writing it down costs nothing. That becomes the first page, named after the folder. Below it is **Open a project**, because somebody may have started the app only to look at one. The next thing to press is Build. Lists, signs and costs appear when there is something in them.

Under it, for somebody who has never heard of Canon, it says in three short lines what happens here: you write down what you want, an AI builds it, and every line then shows whether it is true. If something isn't as you like it, you change the words and not the code. Canon's own description, which came with the app, can be opened as an example, and the button says that this is what it opens.

Started in a folder that has nothing to do with software, such as one's home folder, `canon` shows [what can be opened](keeper/projects.md) and two ways: **Start something new**, which asks for a name and makes the folder, and **Choose a folder…**. Canon's own project, which comes with the app, is called "Canon itself" there, so that nobody takes it for one of theirs. In a window of 640 by 480 the first three of them and both ways are in view without scrolling.

When the app came with an example, which is a [copy to show](window/copy.md) of Canon on itself at `/example/`, this start, the empty folder and the list of projects have **See how Canon stood on itself**, in each of them right after "Canon itself" where that is shown, also when other projects are listed, with the day and revision of that example. It opens the example, which is for looking only, needs no network and starts nothing. (S1, O5, O1)

In a folder that has pages lying loose and not in `canon/`, which is any Markdown file but a readme or a licence, it says which it found: "There are pages here: Bakery and Opening hours. Are they your description?" **Use them** copies them into `canon/`, with their folders, and leaves the old ones where they are. Then it says once that from now on the pages in `canon/` are the ones that count. It never says that there is no description when somebody has written one.

In a folder that has software and no description, it says that first, and that nothing which is there will be touched. The question is what this software is for, in one sentence. That becomes the first page. After that it never says that this was not built. It says: "Your own Snake stays as it is. Building makes a second one beside it, from these pages alone, so that you can see whether they say everything." And it leads to how to go on from there: Canon's page on [existing software](../process/existing.md).

## How it looks

It looks as the pack [Quiet tool](../packs/quiet-tool.md) says, in both views, with the same signs, colours and words. In the picture view the picture is the book, and the window is its margin. That one is like this, each wide and on a phone: [just opened](window/open.jpg), [a line that isn't true](window/read.jpg), [on the workbench](window/light.jpg), [the project's name pressed](window/menu.jpg) and [an empty folder](window/empty.jpg). They are drawings with invented data. Where they differ from the words here, the words win.

- The margin has the colour of the part that somebody is in, as the picture gives it, only softer, and that of sand at the whole.
- From the top there is the project's name, the way back and where one is, one sentence, and the button. **Find**, **Say it** and **Is it clear?** are at the bottom, and work that is going on is above them.
- On a phone the one row that stays while somebody reads has the way back, a short sentence and the button. Pressing the sentence brings back the rest.
- Red means not true, or that the words and the software don't match. Yellow is what the light, or somebody's finger, has lit up.
- When the window is low, the margin can be moved up and down, and nothing in it lies on anything else.

## How it is used

All of this is firm.

- It is a folder of plain files with an `index.html`, which any server can serve at any address. It knows the project only through [Asking and doing](service.md), over the network, with the secret word that stands behind the `#` in its address. It keeps the word for as long as the tab is open, and takes it out of the address.
- The [picture](picture.md) lies beside it in `picture/` and the [workbench](workbench.md) in `workbench/`. It uses them as they are. They aren't in its own folder, because the server puts them there.
- If the app has ended, the window says so, and what to type, and goes on by itself when it is back.
- An answer that isn't from the app counts as none. With WebContainers, an address whose program is busy or gone answers with a web page and the status 200. Then the window goes on trying, and only after 5 seconds without an answer does it say quietly, where it says how things stand, that Canon isn't answering. It never shows the words of a program's error, such as "Unexpected token".
- A message never lies over a button or over the sentence that tells the next step, on a phone either. The same message isn't shown twice, but once, for as long as it holds.
- Beside `project.json` it is [a copy to show](window/copy.md).
- A page, a note or an answer is shown as text. Nothing in it can run.

Before a build is agreed to, the window shows what goes out: the pages, the packs and the neighbours, the message and the limits, which other parts are built in the same round, and whether the worker is on this computer or Harbour. When Stop has been asked of Harbour, it says "asked" until Harbour has confirmed it, also when that comes later. A Harbour job shows which dispatch it is linked to, or that it isn't yet, and while nothing that came back has been taken in, "Not this dispatch" refuses that link.
