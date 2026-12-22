#!/bin/sh
# One fresh, tool-free request in an empty directory. Usage: BUILDER=name build.sh OUT_DIR FILE...   The message is the files joined in order.
set -eu
out=$1; shift; mkdir -p "$out"; out=$(cd "$out" && pwd); raw=$(mktemp); prompt=$(mktemp); cat "$@" > "$prompt"; room=$(mktemp -d); cd "$room"
timeout 900 claude -p --model "$BUILDER" --tools "" --strict-mcp-config --disable-slash-commands --no-session-persistence --setting-sources "" \
  --system-prompt "You are a software engineer." --output-format json < "$prompt" > "$raw"
test -z "$(ls -A "$room")"; rmdir "$room"
node -e '
const fs=require("fs"),c=require("crypto"),[,o,raw,prompt]=process.argv,h=t=>c.createHash("sha256").update(t).digest("hex"),r=JSON.parse(fs.readFileSync(raw)),p=fs.readFileSync(prompt);
if(r.is_error)throw Error(r.result);fs.writeFileSync(o+"/response.md",r.result);
fs.writeFileSync(o+"/receipt.json",JSON.stringify({promptSha256:h(p),durationMs:r.duration_ms,outputTokens:r.usage.output_tokens,listCostUsd:r.total_cost_usd,responseSha256:h(r.result)})+"\n")' "$out" "$raw" "$prompt"; rm "$raw" "$prompt"
