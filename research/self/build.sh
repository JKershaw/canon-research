#!/bin/sh
# One fresh, tool-free builder request in an empty directory.
# Usage: build.sh OUT_DIR FILE...   The user message is the files joined in order.
set -eu
out=$1; shift; mkdir -p "$out"; out=$(cd "$out" && pwd)
cat "$@" > "$out/prompt.txt"
room=$(mktemp -d); cd "$room"
claude -p --tools "" --strict-mcp-config --disable-slash-commands --no-session-persistence --setting-sources "" \
  --system-prompt "You are a software engineer." --output-format json < "$out/prompt.txt" > "$out/raw.json"
test -z "$(ls -A "$room")"; rmdir "$room"
node -e '
const fs=require("fs"),c=require("crypto"),o=process.argv[1],h=t=>c.createHash("sha256").update(t).digest("hex");
const r=JSON.parse(fs.readFileSync(o+"/raw.json")),p=fs.readFileSync(o+"/prompt.txt");
fs.writeFileSync(o+"/response.md",r.result);
fs.writeFileSync(o+"/receipt.json",JSON.stringify({client:process.argv[2],promptSha256:h(p),promptBytes:p.length,isError:r.is_error,durationMs:r.duration_ms,inputTokens:(r.usage.input_tokens||0)+(r.usage.cache_creation_input_tokens||0)+(r.usage.cache_read_input_tokens||0),outputTokens:r.usage.output_tokens,thinkingTokens:r.usage.output_tokens_details?.thinking_tokens,listCostUsd:r.total_cost_usd,responseSha256:h(r.result),isolation:"empty working directory, no tools, MCP servers, settings, memory or repository context"},null,2)+"\n");
fs.rmSync(o+"/raw.json");fs.rmSync(o+"/prompt.txt")' "$out" "$(claude --version)"
