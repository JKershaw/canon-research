# Packs in the app

Shows which [packs](../packs.md) a project uses, finds others that fit, and keeps them all up to date.

- **The shelf** is every pack that this person has: Canon's own, which come with the app, those in the project's `canon/packs/`, and those taken from other places. Of two with the same name, the project's own counts.
- **A builder gets the whole shelf.** What the pages name, it follows. Where they name nothing, it takes what fits, also the packs that those lead to, and says which. So one sentence is enough to begin with.
- **After a build** the app shows which packs were used, and which of them the builder chose by itself. Next to each of those is **Keep**, which puts its name on the page and a copy into `canon/packs/`. From then on every builder uses it. **Not this one** puts on the page that it isn't to be used.
- **A pack's own page** shows what it leads to, and which pages use it, here and in the other projects on the list. Before somebody changes it, the app says how many parts would then have to be built again.
- **Packs from elsewhere** are a page in another project: a folder, or the address of a repository. The app copies the pack with those that it leads to, and remembers where it came from. A pack tells an AI what to do on this computer, so the app shows it before it is used for the first time.
- When the original of a copied pack has changed, or Canon's own has with a new version of the app, the app says so and shows what is different. Taking it over is one press. It never does that by itself, and it doesn't touch what somebody has changed here.
