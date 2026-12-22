#!/bin/sh
# One fresh, tool-free AI request for the engine. Usage: ai.sh MODEL EFFORT < message   prints {"text","cost"}
timeout 600 claude -p --model "$1" --effort "$2" --tools "" --strict-mcp-config --disable-slash-commands --no-session-persistence --setting-sources "" --system-prompt "You are a software engineer." --output-format json |
node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const r=JSON.parse(s);if(r.is_error)throw Error(r.result);console.log(JSON.stringify({text:r.result,cost:r.total_cost_usd}))})'
