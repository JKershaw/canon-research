# Storage

Saves things so that they are still there if the machine stops suddenly.

- It says something is saved only when it is.
- Stopping halfway through a save leaves the old version or the new one, never a mixture.
- Damaged data is reported and left alone. It is never treated as empty.
- What it has saved outlives the code. It lies outside the folder that the code is in, where `DATA_DIR` says if that is set, and the next build finds it there.
- The form in which it is saved belongs to the project. The builder chooses the first one and writes it down in its notes. As soon as somebody has saved something that they want to keep, that form goes onto the project's page and is firm.
- It is tried with as much as anybody is likely to keep, and not only with a small example.
- In a browser, large things go into IndexedDB as a `Blob`. Chromium refuses any other single value of more than 133 MB (tried with version 159 in December 2026).
