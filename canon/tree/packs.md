# Packs

A pack is a page that many projects can reuse. It describes a programming language, a style, or something that software often needs to do.

- A pack can be one sentence, or a page that opens into many others.
- For every line, ask whether it would hold for other software too. If it would, it belongs in a pack. If it is true only here, it belongs on the project's own page. How to save something safely is a pack's. That a plant has a name and a date is the project's.
- Some packs are firm, such as an API that other programs call. Others leave most of the choices to the builder, such as a visual style.
- A pack about software that somebody else makes says which version it was tested with, and when. When it gives a number, it says how much was tried, and what happens beyond that. The tests are kept with it, because that software will change.
- A pack can carry finished code, for something that is hard to get right and would come out much the same every time, such as reading a file format. The page still comes first, and the code is one way of doing what it says. This is the one place where code is kept and mended. Whoever changes it changes the page first and runs the tests that come with it. The pack says where the code came from and what its licence is. A project uses it as it is, and whatever it has to change goes back into the pack.
- To have the same project written in another language or style, swap one pack for another. The rest of the description stays the same.
- The name of something well known also works. "Like WordPress" tells an AI a great deal.

## How they work together

- A pack can lead to others, with a "Made with" line of its own. Whoever takes the one gets the others as well.
- This list goes along with every builder. The packs that a page names count like the page. Where a page names none, the builder takes those that fit, and says in its notes which it took. So the words on the page don't have to match anything, and what comes after a pack's name in this list should say when somebody would want it.
- Naming a pack on a page keeps it. Until then the next builder may choose differently.
- When a pack gets better, everything made with it can be built again and gets better too. What one project finds out goes into the pack, and the others have it with their next build.

We tried it with three descriptions of one sentence each, in December 2026. For a page about houseplants, the builder took Static page, Storage, Calm page and Plain words. For a guest book it took Node, Storage, Calm page and Plain words, and wrote down why Logins didn't fit. For a command in Rust it took only Rust.

## Flavours: what it is written in

- [Node](packs/node.md): JavaScript, for servers and commands.
- [Rust](packs/rust.md): one fast program that needs nothing else installed.
- [Python](packs/python.md): scripts and small services.

## Looks: what it looks like

- [Calm page](packs/calm-page.md): warm, spacious and easy to read.
- [Fairground poster](packs/fairground-poster.md): huge letters and bright colours.
- [Till receipt](packs/till-receipt.md): a narrow strip of printed paper.
- [Clear picture](packs/clear-picture.md): a map, chart or diagram that explains itself.
- [Quiet tool](packs/quiet-tool.md): a tool that somebody works with for hours, with one coloured margin. It brings two fonts.

## Words: how it is written

- [Plain words](packs/plain-words.md): the way you would explain something to a friend.

## Behaviours: what it does

- [Static page](packs/static-page.md): a web page that needs no server.
- [Phone](packs/phone.md): anything with a screen that people also use on a phone, which is most things.
- [Blog](packs/blog.md): write posts and publish them.
- [Storage](packs/storage.md): save things without losing them.
- [Logins](packs/logins.md): accounts and passwords.
- [Background jobs](packs/background-jobs.md): work that carries on after the person has left.
- [Dispatch API](packs/dispatch-api.md): give work to AI agents and collect the results. Firm.
- [Reading from GitHub](packs/reading-from-github.md): get the files and the history of a project there without `git`, also from a web page.
- [Through a relay](packs/through-a-relay.md): let a web page talk to a service that refuses web pages, so that nobody in between can read it.
- [Building agent](packs/building-agent.md): have an AI build something by itself for hours, and get what was wanted.
- [Claude Code](packs/claude-code.md): have a coding agent on the same computer do some work.
