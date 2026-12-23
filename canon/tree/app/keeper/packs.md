# Packs in the app

Shows which [packs](../../packs.md) a project uses, finds others that fit, and keeps them all up to date.

- **The shelf** is every pack that this person has: Canon's own, which come with the app, those in the project's `canon/packs/`, and those taken from other places. Of two with the same name, the project's own counts.
- **A builder gets the whole shelf.** What the pages name, it follows. Where they name nothing, it takes what fits, also the packs that those lead to, and says which. So one sentence is enough to begin with. If the first page says "Made only with", it gets only those.
- **After a build** the app shows which packs were used, and which of them the builder chose by itself. If they weren't there the time before, or the page is new, there is one question about all of them [to decide](../work/decide.md): "It was made with Storage and Calm page. Keep it like that?" Yes puts their names on the page and copies into `canon/packs/`, and from then on every builder uses them. One that somebody doesn't want is put on the page as well, under "Made without".
- **A pack's own page** shows what it leads to, and which pages use it, here and in the other projects on the list. Before somebody changes it, the app says how many parts would then have to be built again.
- **Packs from elsewhere** are a page in another project: a folder, or the address of a repository. The app shows the pack, and puts it with those that it leads to on this person's shelf. It is copied into `canon/packs/` when somebody keeps it for a part, and `canon.json` then remembers where it came from. A pack tells an AI what to do on this computer, so the app shows it before it is used for the first time.
- When the original of a copied pack has changed, or Canon's own has with a new version of the app, the app says so and shows what is different. Taking it over is one press. It never does that by itself, and it doesn't touch what somebody has changed here.
