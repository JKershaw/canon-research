# Canon

You describe the software that you want in plain English, on pages that link to each other. An AI on your own computer builds it, and another one tries every line and says whether it is true. If something is wrong or missing, you change the words, not the code.

    # Tea timer

    A web page that tells me when my tea is ready.

    - One big button starts three minutes.
    - When the time is up, it rings until somebody presses the button.

## Try it

You need [Node](https://nodejs.org) 22 or newer, and Claude Code or another agent that can be started with a command.

    npm install -g https://www.jkershaw.com/canon-research/canon-app.tgz
    cd my-project
    canon

The window opens in your browser. In an empty folder it asks what you would like to make. Writing it down costs nothing, and everything that costs money asks first, with the most that it can cost.

## The window

It shows a project in two ways, and one switch goes from one to the other and stays at the same page.

- **Plain** is for every day: what is yours to decide, what is going on, all pages with a field to search in, and one page to read and change. Under each line that isn't true stands what was seen.
- **Picture** shows the whole project from above, with the parts as circles and the links as roads.

Everything can also be done in a terminal. `canon help` lists the commands, and `canon guide` is for an AI that is to work with a project.

## New in 1.4

- The plain view, which the window opens with from now on. It remembers for each project which view you used last.
- One line can be changed where it stands, and put back afterwards.
- A round whose result is worse than what is in use is on the list of what is yours to decide.
- What doesn't start isn't put in use.
- Most of what somebody found untrue in 1.3 is mended.
- `canon review` shows how a project stands as one snapshot, also as one page to send, and `canon compare` puts two versions side by side.

## What nobody has tried

It is an experiment, and we have used it on small projects. This version was tried with a pretend worker, in Chromium on Linux. Nobody has tried it on Windows or a Mac, with a real phone, or in another browser yet.

The descriptions, the research and all the results are on [GitHub](https://github.com/JKershaw/canon-research). The licence is MIT.
