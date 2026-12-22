#!/bin/sh
# Six new builds of one finished description: two by each of three models, at high effort, with no start. Usage: A=.. B=.. C=.. evaluate.sh DESCRIPTION FILE OUT_DIR
set -eu; here=$(cd "$(dirname "$0")" && pwd); export here desc=$1 file=$2 out=$3 A B C
for i in 1 2; do for m in C B A; do echo $m $i; done; done | xargs -P 8 -n 2 sh -c '
d=$out/$1-$2; test -f "$d/$file" && exit 0; mkdir -p "$d"; eval "M=\$$1"
{ sed "/^---$/,\$d" "$here/../zoom/queue/framing.txt"; cat "$desc"; } > "$d/message.md"
sh "$here/ai.sh" "$M" high < "$d/message.md" > "$d/raw.json" || { echo "FAILED $d"; exit 0; }
node -e "const fs=require(\"fs\"),d=process.argv[1],r=JSON.parse(fs.readFileSync(d+\"/raw.json\"));fs.writeFileSync(d+\"/answer.md\",r.text);fs.writeFileSync(d+\"/cost.json\",JSON.stringify({cost:r.cost})+\"\n\");const b=[...r.text.matchAll(/^\`\`\`[^\n]*\n([\s\S]*?)^\`\`\`/gm)].map(m=>m[1]).sort((x,y)=>y.length-x.length)[0];if(b)fs.writeFileSync(d+\"/\"+process.argv[2],b);fs.unlinkSync(d+\"/raw.json\")" "$d" "$file"' _
