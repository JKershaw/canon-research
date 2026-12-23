# Storage

Saves things so that they are still there if the machine stops suddenly.

- It says something is saved only when it is.
- Stopping halfway through a save leaves the old version or the new one, never a mixture.
- Damaged data is reported and left alone. It is never treated as empty.
- What it has saved outlives the code. It lies outside the folder that the code is in, where `DATA_DIR` says if that is set, and the page about it says in what form. So the next build can read it.
- It is tried with as much as anybody is likely to keep, and not only with a small example.
- In a browser, large things go into IndexedDB as a `Blob`. Chromium refuses any other single value of more than 133 MB (tried with version 159 in December 2026).
