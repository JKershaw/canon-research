#!/bin/sh
# Build one changed description with the cheapest builder, twice. Usage: C=.. change.sh FOLDER...   each has description.md in it
set -eu; here=$(cd "$(dirname "$0")" && pwd); export here C
for f in "$@"; do for i in 1 2; do echo $f $i; done; done | xargs -P 8 -n 2 sh -c '
d=$1/$2; test -f "$d/queue.mjs" && exit 0; mkdir -p "$d"; { sed "/^---$/,\$d" "$here/../zoom/queue/framing.txt"; cat "$1/description.md"; } > "$d/message.md"
sh "$here/ai.sh" "$C" low < "$d/message.md" > "$d/raw.json" || { echo "FAILED $d"; exit 0; }
node -e "const fs=require(\"fs\"),d=process.argv[1],r=JSON.parse(fs.readFileSync(d+\"/raw.json\"));fs.writeFileSync(d+\"/answer.md\",r.text);fs.writeFileSync(d+\"/cost.json\",JSON.stringify({cost:r.cost})+\"\n\");const b=[...r.text.matchAll(/^\`\`\`[^\n]*\n([\s\S]*?)^\`\`\`/gm)].map(m=>m[1]).sort((x,y)=>y.length-x.length)[0];if(b)fs.writeFileSync(d+\"/queue.mjs\",b);fs.unlinkSync(d+\"/raw.json\")" "$d"' _
