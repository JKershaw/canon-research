# Window

Where somebody reads a description, changes it, and sees how far it is true.

- **[The picture](picture.md)** fills the window when a project is opened, and the words of a page are read in it, on their sheet. It is a part of its own, and the window uses it as it is. A description of one page opens with its words.
- **Beside the picture** stand where somebody is, one sentence about how that stands, and one button for the next step. They are about what is in view, and don't repeat what the picture says. On a phone they are a strip at the bottom, which shrinks to one row while somebody reads.
- **The next step** is what somebody who was away needs first: work that failed, then a line that isn't true, then what is new, then what to build or check, then what is loose in the light. For example: "Two lines in App aren't true. Look at the first one.", "Five pages are new since Monday. Read them." or "You changed three lines since this was built. Build it again." If a part's software was there before the app, because somebody made it another way, the next step is to check it and not to build it: "Runtime is there already, and nobody has tried it yet. Check it." Building it again is somebody's own choice. The button goes there, and to the next one. While something is being built, it is the next of these that doesn't have to wait for it. When nothing is left, it says "Everything is true. Use it, and write down what you miss." About a page that no part is made from, it says that too, and only its words can be looked at.
- **Is it clear?** is the button that holds what is in view to the light, and pressing it again puts the light out. It isn't called Light, because that would be taken for a switch between light and dark. From far away that is the picture's own light. At a page, the [workbench](workbench.md) opens with it: beside the picture on a wide screen, and over it on a phone. Touching a line in one lights up what belongs to it in the other. If nobody has looked at this page yet, it says in one sentence what this is and what it costs, with a button. A sentence that somebody chooses there is put on the page, where they can still change it before it is saved. If the software is what is wrong, the next step is to build that part again. The button next to it goes to the next loose page.
- **Find** shows the lines that have certain words, and lights them up in the picture. With nothing typed it is the tree of all pages. Beside each page a small sign says how it stands: never built, changed since it was built, perhaps changed because the page about the whole did, built and not checked, something not true, something to look at yourself, or done. Done means that every line is true or that the owner has accepted it. The signs always count everything below a page.
- **The project's name** opens everything else: the parts and how many of their lines are true, [what has changed](projects.md), the [packs](packs.md), the work and what it cost, the last explanation, and the other projects. What is nought isn't mentioned.
- **An answer** shows what was tried and what was seen, and asks whether the words are right or the software: build the part again, change the line, or accept it as it is, with a reason. What was seen is in view together with the line. That is for "can't tell" as well.
- **Changing a page** happens where it is read, as plain text, with **Edit** and **Save**. Adding a page is done by writing a link to it. A link to a pack from the shelf that isn't in the folder yet offers to copy it there. A link that leads nowhere is marked, and opening it offers to write that page. The file is there once it has been saved. A change that isn't saved stays when somebody looks at something else, also after the window was closed, and one can see that there is one.
- **Build** and **Check** stand where somebody is in a part, or in the whole, and name it: "Build App". Pressing one shows which parts, by which worker and which model, about the most it can cost and what it cost last time, with a button **Start**. The worker and the model can be changed there. If there is no Claude Code, it says how to get it, and another command can be typed instead. It is remembered for the next time.
- **Work that is going on** can be seen from everywhere: which part, how long so far, which files it has written and how long ago the last one was, what it has cost if the worker tells, and **Stop**. When it failed, it says why and what to do next, for example that Claude Code isn't signed in.
- **After a build**, the builder's notes are shown with its part, because most new lines for the pages come from them. **Open** starts what was made. The first time, it shows the command that the builder has named and asks, because an AI wrote it.
- Wherever an amount is shown before or after work, it says right there that this is what the worker reports, and that for somebody with a subscription it counts towards that and isn't charged.

The project's menu says at its end how to remove the app: "To take Canon off this computer, type `canon remove`."

## Starting with nothing

In an empty folder there is one question, "What would you like to make?", with room for a sentence or two, and one button. That becomes the first page. Below it is **Open a project**, because somebody may have started the app only to look at one. The next thing to press is Build. Lists, signs and costs appear when there is something in them.

Under it, for somebody who has never heard of Canon, it says in three short lines what happens here: you write down what you want, an AI builds it, and every line then shows whether it is true. If something isn't as you like it, you change the words and not the code. Canon's own description, which came with the app, can be opened as an example, and the button says that this is what it opens.

Started in a folder that has nothing to do with software, such as one's home folder, `canon` shows [what can be opened](projects.md) and the question which folder to use. In a window of 640 by 480 the first three of them and **Choose a folder…** are in view without scrolling.

In a folder that has pages lying loose and not in `canon/`, which is any Markdown file but a readme or a licence, it says which it found: "There are pages here: Bakery and Opening hours. Are they your description?" **Use them** copies them into `canon/`, with their folders, and leaves the old ones where they are. Then it says once that from now on the pages in `canon/` are the ones that count. It never says that there is no description when somebody has written one.

In a folder that has software and no description, it says that first, and that nothing which is there will be touched. The question is what this software is for, in one sentence. That becomes the first page. After that it never says that this was not built. It says: "Your own Snake stays as it is. Building makes a second one beside it, from these pages alone, so that you can see whether they say everything." And it leads to how to go on from there: Canon's page on [existing software](../process/existing.md).

## How it looks

A quiet tool that can stay open all day. The picture is the book, and the window is its margin. Like this, each wide and on a phone: [just opened](window/open.jpg), [a line that isn't true](window/read.jpg), [on the workbench](window/light.jpg), [the project's name pressed](window/menu.jpg) and [an empty folder](window/empty.jpg). They are drawings with invented data. Where they differ from the words here, the words win.

- The margin has the flat colour of the part that somebody is in, as it is in the picture, and that of sand at the whole. It changes slowly on the way from one to the other. There is no line, bar or frame around the picture.
- On a wide screen the margin is on the left, 328 wide. From the top there is the project's name, the way back and where one is, one sentence, and the button. The buttons for finding and for the light are at the bottom, and work that is going on is in a white box above them.
- On a phone it is the strip at the bottom. While somebody reads, it is one row: back, a short sentence and the button. Pressing the sentence opens the rest.
- What the app itself says is in Vollkorn, 26 high, or 21 on a phone. All else is in Inter, 16 or 14. Both fonts are free and come with the app.
- One button in view is filled with ink, the one for the next step. Others have a thin edge. All are 44 high.
- Distances are 8, 16, 24 or 40, and corners are 9 for a button and 12 for a surface.
- Red only means not true, or that the words and the software don't match. Yellow is what is lit up.
- A surface slides in from the edge that it belongs to, in a third of a second.
- It is light or dark as the computer is. Everything can be reached with the keyboard.

## Safe

All of this is firm.

- Only this computer can reach it. It listens on `127.0.0.1` and refuses requests whose `Host` isn't `localhost` or `127.0.0.1`. Whatever changes something or costs money also needs a secret word that only its own page was given, because other websites in the same browser can send requests to it. The word is new at every start, and isn't in a cookie. Commands find it in a file outside all projects that only this person can read.
- What was built never runs on the app's own address, because it could press the app's buttons there. It gets a port of its own, as `PORT` in its environment. If it is only a web page, the app serves it there.
- A page, a note or an answer is shown as text. Nothing in it can run.
