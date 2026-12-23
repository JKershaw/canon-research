# Packs

A pack is a page that many projects can reuse. It describes a programming language, a style, or something that software often needs to do.

- A pack can be one sentence, or a page that opens into many others.
- For every line, ask whether it would hold for other software too. If it would, it belongs in a pack. If it is true only here, it belongs on the project's own page. How to save something safely is a pack's. That a plant has a name and a date is the project's.
- Some packs are firm, such as an API that other programs call. Others leave most of the choices to the builder, such as a visual style.
- A pack about software that somebody else makes says which version it was tested with, and when. When it gives a number, it says how much was tried, and what happens beyond that. The tests are kept with it, because that software will change.
- A pack can carry finished code, for something that is hard to get right and would come out much the same every time, such as reading a file format. The page still comes first, and the code is one way of doing what it says. This is the one place where code is kept and mended. Whoever changes it changes the page first and runs the tests that come with it. The pack says where the code came from and what its licence is. A project uses it as it is, and whatever it has to change goes back into the pack.
- To have the same project written in another language or style, swap one pack for another. The rest of the description stays the same.
- The name of something well known also works. "Like WordPress" tells an AI a great deal.

## Flavours: what it is written in

- [Node](packs/node.md): JavaScript.
- [Rust](packs/rust.md)
- [Python](packs/python.md)

## Looks: what it looks like

- [Calm page](packs/calm-page.md): warm, spacious and easy to read.
- [Fairground poster](packs/fairground-poster.md): huge letters and bright colours.
- [Till receipt](packs/till-receipt.md): a narrow strip of printed paper.

## Words: how it is written

- [Plain words](packs/plain-words.md): the way you would explain something to a friend.

## Behaviours: what it does

- [Static page](packs/static-page.md): a web page that needs no server.
- [Blog](packs/blog.md): write posts and publish them.
- [Storage](packs/storage.md): save things without losing them.
- [Logins](packs/logins.md): accounts and passwords.
- [Background jobs](packs/background-jobs.md): work that carries on after the person has left.
- [Dispatch API](packs/dispatch-api.md): give work to AI agents and collect the results. Firm.
- [Claude Code](packs/claude-code.md): have a coding agent on the same computer do some work.
