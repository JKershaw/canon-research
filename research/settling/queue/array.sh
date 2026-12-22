#!/bin/sh
# Build one definition with the whole array. Usage: A=.. B=.. C=.. D=.. array.sh DEFINITION OUT_DIR PLAIN_REPEATS
set -eu; here=$(cd "$(dirname "$0")" && pwd); export here def=$1 out=$2 A B C D
for b in A B C D; do for i in $(seq "$3"); do echo $b plain $i; done; for s in 1 2 3 4; do echo $b stance $s; done; done > "/tmp/jobs.$$"
xargs -P 16 -n 3 sh -c '
d=$out/$1-$2-$3; test -f "$d/receipt.json" && exit 0; st=$(mktemp); if [ "$2" = stance ]; then { sed -n "$3p" "$here/stances.txt"; echo; } > "$st"; fi
eval "BUILDER=\$$1"; export BUILDER; sh "$here/../build.sh" "$d" "$st" "$here/../../zoom/queue/framing.txt" "$def" || echo "FAILED $d"; rm "$st"' _ < "/tmp/jobs.$$"; rm "/tmp/jobs.$$"
