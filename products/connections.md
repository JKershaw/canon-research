# Connections

How Canon, Harbour and Harbour OS can be used together. These are examples, and none of them is needed: without a connection, each product works as before, and what one of them owns isn't counted in another's description.

## Canon sends work to Harbour

For an owner who has a Harbour workspace and wants its workers to build and check instead of a worker on their own computer.

- In the project's `canon/canon.json`, the owner chooses Harbour for building and checking: `"workers": { "build": { "kind": "harbour" }, "check": { "kind": "harbour" } }`. This is the owner's own setting and needn't be committed.
- The owner names a spool outside the project as `CANON_HARBOUR_SPOOL`, and runs `canon relay --workspace FILE` from a computer where their own Harbour client is signed in, as [Workers](../canon/tree/app/work/workers.md#the-owners-relay) says. Canon never holds a Harbour credential.
- What is Canon's: the frozen job, what it receives, what comes back and whether it counts. What is Harbour's: sending it, watching it, stopping it, and what it used.
- Without Harbour, `canon build` and `canon check` use a worker on this computer, and nothing else changes.

## Canon in Harbour OS

For somebody who wants to try Canon without installing anything on their own computer.

- In Harbour OS, the Store has Canon among its Projects. Installing it fetches `https://www.jkershaw.com/canon-research/canon-app.tgz`, the same package as everywhere else. In its terminal, `npm install -g https://www.jkershaw.com/canon-research/canon-app.tgz` does the same.
- Opened there, Canon starts in the home folder. **See how Canon stood on itself** opens the example that came with the package: a dated copy of Canon's own Review, for looking only.
- What is Canon's: the window, the description, the review. What is Harbour OS's: the tab, the files, the terminal and keeping programs apart.
- Without Harbour OS, the same package works with Node on a computer.

## Harbour and Harbour OS

They can be used together as well, and that isn't Canon's to describe.
