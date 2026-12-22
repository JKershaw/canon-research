# Storage

When it says something is saved, it is saved, even if the machine stops a moment later.

- Stopping halfway through a save leaves the old version or the new one, never a mixture.
- Damaged data is reported and left alone. It is never treated as empty.
- What it has saved outlives the code. The next build can read it.
