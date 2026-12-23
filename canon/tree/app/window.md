# Window

Where somebody reads a description, changes it, and sees how far it is true.

- **How it stands** comes first when a project is opened: what it is, in the words of its first page, how much of it is built, how many lines are true, not true and not tried, what is new since last time, and what it has cost.
- **The next step** is always in sight, as one sentence with one button. For example: "Two lines aren't true. Look at the first one.", "You changed three lines since this was built. Build it again." or "Everything is true. Use it, and write down what you miss." In a project that is only for looking: "Five pages are new since Monday. Read them."
- **The pages are a tree**, and on a wide screen the whole tree is always in sight. Beside each page a small sign says how it stands: never built, changed since it was built, perhaps changed because the page about the whole did, built and not checked, something not true, something to look at yourself, or done. Done means that every line is true or that the owner has accepted it. The signs and the words of a page always count everything below it.
- **A page is shown as text to read**, with its links working. Each line that can be checked has its answer beside it: true, not true, can't tell, or not tried since it was changed. Opening an answer shows what was tried and what was seen, and what can be done about it: change the line, build the part again, or accept it as it is, with a reason. That is for "can't tell" as well.
- **Changing a page** happens in the same place, as plain text, with **Edit** and **Save**. Adding a page is done by writing a link to it. A link to a [pack](packs.md) from the shelf that isn't in the folder yet offers to copy it there. A link that leads nowhere is marked, and opening it offers to write that page. The file is there once it has been saved.
- **Build** and **Check** are for the page in view, if it is a part or the whole, and for everything that needs it. Pressing one shows which parts, by which worker and which model, about the most it can cost and what it cost last time, with a button **Start**. The worker and the model can be changed there. If there is no Claude Code, it says how to get it, and another command can be typed instead. It is remembered for the next time.
- **Work that is going on** can be seen from everywhere: which part, how long so far, which files it has written and how long ago the last one was, what it has cost if the worker tells, and **Stop**. When it failed, it says why and what to do next, for example that Claude Code isn't signed in.
- **After a build**, the builder's notes are shown with its part, because most new lines for the pages come from them. **Open** starts what was made. The first time, it shows the command that the builder has named and asks, because an AI wrote it.
- **What it has cost** is always there: each build, and all together. Wherever an amount is shown before or after work, it says right there that this is what the worker reports, and that for somebody with a subscription it counts towards that and isn't charged.

## Starting with nothing

In an empty folder there is one question, "What would you like to make?", with room for a sentence or two. That becomes the first page. The next thing to press is Build.

Beside it, for somebody who has never heard of Canon, it says in three short lines what happens here: you write down what you want, an AI builds it, and every line then shows whether it is true. If something isn't as you like it, you change the words and not the code. An example can be opened to look at.

Started in a folder that has nothing to do with software, such as one's home folder, `canon` shows the list of [projects](projects.md) and the question which folder to use.

In a folder that has software and no description, it says that first, and that nothing which is there will be touched. The question is the same.

## How it looks

A quiet tool that can stay open all day. The words of the page come first, and everything around them is small. It is light or dark as the computer is, and works on a narrow screen, where the tree opens over the page. Everything can be reached with the keyboard.

## Safe

All of this is firm.

- Only this computer can reach it. It listens on `127.0.0.1` and refuses requests whose `Host` isn't `localhost` or `127.0.0.1`. Whatever changes something or costs money also needs a secret word that only its own page was given, because other websites in the same browser can send requests to it. The word is new at every start, and isn't in a cookie. Commands find it in a file outside all projects that only this person can read.
- What was built never runs on the app's own address, because it could press the app's buttons there. It gets a port of its own, as `PORT` in its environment. If it is only a web page, the app serves it there.
- A page, a note or an answer is shown as text. Nothing in it can run.
