"""Run on the operator host through Harbour, with a packet hash and Base64 packet."""

import base64
import gzip
import hashlib
import io
import json
import os
import pathlib
import re
import shutil
import subprocess
import sys
import tempfile
import urllib.parse
import urllib.request
import zipfile

FRAMING = "Implement the supplied definition and interface contract. Return lab.cjs in one JavaScript code fence followed by brief assumptions."
TASK = "canon-receipt-c5"
NAMES = ("INSTRUCTIONS.md", "spec.json")


def sha(data):
    return hashlib.sha256(data).hexdigest()


def block_bytes(value):
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":")).encode()


def send(base, name, data):
    text = base64.urlsafe_b64encode(gzip.compress(data, mtime=0)).decode()
    parts = [text[start:start + 6500] for start in range(0, len(text), 6500)]
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    for i, part in enumerate(parts, 1):
        body = {"taskIdentifier": TASK, "action": "research", "status": "completed",
                "summary": f"CANON-RECEIPT {name} {i}/{len(parts)} {sha(data)} {part}"}
        dispatch = os.environ.get("HARBOUR_ITEM_ID")
        if dispatch:
            body["dispatchId"] = dispatch
        request = urllib.request.Request(base + "/api/proxy/agent/status", data=json.dumps(body).encode(),
                                         headers={"Content-Type": "application/json", "X-Harbour-Intent": "write"})
        with opener.open(request, timeout=15) as response:
            if not json.load(response)["success"]:
                raise RuntimeError(f"Transfer refused for {name}")
    print(f"Transferred {name}, {len(data)} bytes, SHA-256 {sha(data)}", flush=True)


def run(packet_sha, encoded):
    base = os.environ["HARBOUR_LOCAL_BASE"].rstrip("/")
    address = urllib.parse.urlsplit(base)
    assert address.scheme == "http" and address.hostname in {"127.0.0.1", "localhost", "::1"}
    assert not (address.username or address.password or address.path or address.query or address.fragment)
    claude = shutil.which("claude")
    assert claude
    packet = base64.b64decode(encoded, validate=True)
    assert sha(packet) == packet_sha
    with zipfile.ZipFile(io.BytesIO(packet)) as zip_file:
        assert sorted(zip_file.namelist()) == sorted(NAMES)
        inputs = {name: zip_file.read(name) for name in NAMES}
    text = b"\n".join(b"## " + name.encode() + b"\n" + inputs[name] for name in NAMES)
    work = pathlib.Path(tempfile.mkdtemp(prefix="canon-receipt-c5-"))
    raw = work / "capture"
    cwd = work / "cwd"
    raw.mkdir()
    cwd.mkdir()
    print("Packet verified. Starting one clean Claude request.", flush=True)
    env = {name: os.environ[name] for name in ("HOME", "USER", "LOGNAME", "PATH", "SHELL", "TERM", "LANG", "LC_ALL", "TMPDIR") if name in os.environ}
    env.update({
        "CLAUDE_CODE_ENABLE_TELEMETRY": "1", "OTEL_LOG_RAW_API_BODIES": f"file:{raw}",
        "OTEL_LOGS_EXPORTER": "console", "OTEL_METRICS_EXPORTER": "none", "OTEL_TRACES_EXPORTER": "none",
        "CLAUDE_CODE_DISABLE_AUTO_MEMORY": "1", "ENABLE_CLAUDEAI_MCP_SERVERS": "false",
    })
    child = subprocess.run(
        [claude, "-p", "--model", "claude-opus-5-5", "--no-session-persistence", "--tools", "",
         "--strict-mcp-config", "--mcp-config", '{"mcpServers":{}}', "--disable-slash-commands",
         "--setting-sources", "", "--system-prompt", FRAMING, "--output-format", "json"],
        env=env, cwd=cwd, input=text, capture_output=True, timeout=270,
    )
    (work/"cli-result.json").write_bytes(child.stdout)
    (work/"cli-stderr.txt").write_bytes(child.stderr)
    if child.returncode != 0:
        raise RuntimeError(f"Claude exit {child.returncode}; private logs at {work}")
    request_files = list(raw.glob("*.request.json"))
    response_files = list(raw.glob("*.response.json"))
    assert len(request_files) == len(response_files) == 1, "Expected one request and response"
    request_bytes, response_bytes = request_files[0].read_bytes(), response_files[0].read_bytes()
    request, response = json.loads(request_bytes), json.loads(response_bytes)
    messages = request["messages"]
    roles = [entry["role"] for entry in messages]
    assert roles.count("user") == 1 and all(role in {"user", "system"} for role in roles)
    user_content = next(entry for entry in messages if entry["role"] == "user")["content"]
    user_blocks = user_content if isinstance(user_content, list) else [{"text": user_content}]
    matches = [block for block in user_blocks if block.get("text", "").encode() == text]
    assert len(matches) == 1, "Exact joined packet text was not observed"
    system = request.get("system", [])
    system_blocks = system if isinstance(system, list) else [{"text": system}]
    framing = [block for block in system_blocks if block.get("text") == FRAMING]
    assert len(framing) == 1, "Fixed framing was not observed"
    context = ([{"location": "user", "sha256": sha(block_bytes(block))} for block in user_blocks if block != matches[0]]
               + [{"location": "system-prompt", "sha256": sha(block_bytes(block))} for block in system_blocks if block != framing[0]]
               + [{"location": "system-message", "sha256": sha(block_bytes(message))} for message in messages if message["role"] == "system"])
    controls = {"messages", "system", "model", "tools", "max_tokens", "temperature", "top_p",
                "top_k", "stop_sequences", "stream", "thinking", "output_config", "previous_message_ids"}
    earlier = request.get("previous_message_ids") or []
    receipt = {
        "version": 1,
        "inputs": {name: sha(content) for name, content in inputs.items()},
        "request": {
            "capture": "messages-request-response", "bodySha256": sha(request_bytes),
            "userTextSha256": sha(matches[0]["text"].encode()), "framingSha256": sha(framing[0]["text"].encode()),
            "roles": roles, "toolCount": len(request.get("tools") or []),
            "previousMessageCount": len(earlier), "context": context,
            "transportFields": sorted(set(request) - controls),
        },
        "response": {"bodySha256": sha(response_bytes), "model": response["model"]},
    }
    assert request["model"] == response["model"]
    assert receipt["request"]["toolCount"] == receipt["request"]["previousMessageCount"] == 0
    response_text = "".join(block["text"] for block in response["content"] if block["type"] == "text")
    fence = chr(96) * 3
    code_pattern = "^" + fence + r"(?:javascript|js|cjs)?[ \t]*\r?\n(.*?)^" + fence + r"[ \t]*$"
    blocks = re.findall(code_pattern, response_text, re.M | re.S)
    assert len(blocks) == 1 and blocks[0].strip(), "Raw response did not contain one source block"
    data = blocks[0].encode()
    private = re.compile(r"\b(?:hbp_|hpx_|ghp_|github_pat_|sk-ant-)[A-Za-z0-9_-]+|\b[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}\b")
    assert not private.search(blocks[0]), "Source needs privacy review before transfer"
    receipt["source"] = {"sha256": sha(data), "bytes": len(data)}
    evidence = (json.dumps(receipt, indent=2) + "\n").encode()
    (work/"lab.cjs").write_bytes(data)
    (work/"receipt.json").write_bytes(evidence)
    send(base, "lab.cjs", data)
    send(base, "receipt.json", evidence)
    print(f"Both artifacts frozen and returned; private raw captures at {work}", flush=True)


if __name__ == "__main__":
    run(sys.argv[1], sys.argv[2])
