# Storage

Saves things so that they are still there if the machine stops suddenly.

- It says something is saved only when it is.
- Stopping halfway through a save leaves the old version or the new one, never a mixture.
- Damaged data is reported and left alone. It is never treated as empty.
- What it has saved outlives the code. The next build can read it.
