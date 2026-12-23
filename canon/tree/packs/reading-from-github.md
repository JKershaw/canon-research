# Reading from GitHub

Gets the files and the history of a project on GitHub without `git`, also from inside a web page. Tried on 23 December 2026.

- `https://api.github.com/repos/OWNER/NAME` has `default_branch` and `private`.
- `https://api.github.com/repos/OWNER/NAME/commits?sha=BRANCH&path=FOLDER&per_page=100` lists what was changed, the newest first, with `sha` and `commit`, which has the message, the author and the date. The same address with `/commits/SHA` has `files`, each with `filename`, `status` and `patch`.
- `https://api.github.com/repos/OWNER/NAME/git/trees/SHA?recursive=1` lists every file in one answer, as `tree` with `path`, `type` and `size`. `truncated` is true if there were too many.
- `https://raw.githubusercontent.com/OWNER/NAME/SHA/PATH` is a file. With a branch in place of `SHA` it can be five minutes old.
- Web pages may ask all of these. A project of 3,700 files, 50 of which were wanted, took two seconds from inside a browser.
- Without signing in, `api.github.com` answers 60 times in an hour, for everybody behind the same address. `X-RateLimit-Remaining` says how many are left and `X-RateLimit-Reset` when it begins again. The files themselves don't count.
- A private project needs a token, as `Authorization: Bearer TOKEN`. Without one it looks as if it didn't exist. We haven't tried that part.
