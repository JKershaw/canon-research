#!/bin/sh
# Build one page of the tree. Usage: build.sh OUT_DIR "WHAT TO RETURN" PAGE...   PAGE is a path in canon/tree without .md, the page to build first.
set -eu; here=$(cd "$(dirname "$0")" && pwd); tree=$here/../../../canon/tree; out=$1; ask=$2; shift 2; mkdir -p "$out"
{ printf '%s\n\n---\n\n' "$ask"; for p in "$@"; do printf '`%s.md`\n\n' "$p"; cat "$tree/$p.md"; printf '\n---\n\n'; done; } > "$out/prompt.md"
sh "$here/../build.sh" "$out" "$out/prompt.md"
node -e 'const fs=require("fs"),d=process.argv[1],r=fs.readFileSync(d+"/response.md","utf8"),b=[...r.matchAll(/^```[^\n]*\n([\s\S]*?)^```/gm)].map(m=>m[1]).sort((a,b)=>b.length-a.length)[0];fs.writeFileSync(d+"/index.html",b)' "$out"
