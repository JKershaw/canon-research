# Website

One page that explains Canon to somebody who has never heard of it and shows it working.

- A visitor who reads only the first screen can say what Canon is.
- On a computer, the introduction and the working example are both in view as soon as the page opens, down to a window of 1280 by 800. The visitor can add a line and see the website change without having scrolled. On a phone the example comes straight after the introduction.
- It has five parts, in this order: the introduction, the [example](website/example.md), [try it](website/try-it.md), the [app](website/app.md) and the [explorer](website/explorer.md), whose pages come from [a small command](website/site.md). A visitor can jump between them from anywhere on the page.
- All of this is firm. The builder uses the wording below exactly, and adds only the short labels and messages that the controls need. Those follow [Plain words](packs/plain-words.md).

Made with [Static page](packs/static-page.md), [Calm page](packs/calm-page.md) and [Plain words](packs/plain-words.md).

## Wording: the introduction

Heading: Canon

> Canon is a way to make software. You describe what you want in plain English, and an AI writes the code.
>
> You save the description. When you want to change the software, you edit the description, and the AI changes the code or writes it again.
>
> You need some text files and an AI that can write code. There is also an app that makes it easier.

Under it are two buttons: Demo, which opens the [app's demo](website/app.md), and Get the app, which goes to that part of the page.

## Wording: after the example

Heading: Why work this way?

> A description is much shorter than the code. We described a small web server in about 520 words. An AI turned that into 478 lines of JavaScript, 480 lines of Python and 1,374 lines of Rust. All three passed the same tests.
>
> You also don't need to know how to program to read a description, spot a mistake in it or suggest a change.
>
> At its smallest, this is the same as saving a prompt. The difference comes when the description grows. You can split it into pages, reuse a page in another project, or swap the page about Python for one about Rust.

Heading: What goes wrong?

> The AI has to guess anything you leave out, and it guesses differently each time. Some of its guesses are bad. A detail you liked can also change the next time the code is written, unless you add it to the description. To find those details, we have the same description built several times and compare the results.
>
> This is an experiment. We have used it on small projects like the ones on this page, and we don't know yet how well it works on large ones. The code and all the results are on [GitHub](https://github.com/JKershaw/canon-research).
