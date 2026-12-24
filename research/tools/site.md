# Site

Puts the text of every page of `canon/tree` into Canon's website, so that its explorer always shows the latest pages.

`node canon/site.mjs BUILT OUT`

- It reads the website in `BUILT`, fills the empty slot that [Explorer](../../canon/tree/website/explorer.md) describes, and writes the result to `OUT`. It changes nothing else. Pages are in alphabetical order of path.
- No page can break out of the slot, whatever its text contains.
- It writes nothing, says why and exits with 1 if there is not exactly one empty slot, or if any page has a relative link to a file that does not exist. The links are checked from the folder of the page they are on.
- Otherwise it prints how many pages it put in.

It lives in `canon/`, next to the `tree` folder that holds the pages. Made with [Node](../../canon/tree/packs/node.md).
