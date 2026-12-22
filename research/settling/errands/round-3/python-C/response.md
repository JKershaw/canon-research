```python
#!/usr/bin/env python3
"""Errand board: hands queued work to AI agents over HTTP and remembers what they said.

Environment:
  PORT   port to listen on (always 127.0.0.1)
  TOKEN  bearer token every request must carry
  TASKS  path of the hand-edited JSON list of tasks (read only, never written)
  DATA   folder for the board's own saved state (state.json)

Choices where the brief left things open:
  * A report's text may be at most 20,000 characters. A request body may be at
    most 1 MiB.
  * A task without "title" uses its id, without "priority" it gets 0, and
    without "after" it has no prerequisites. A single "after" string is taken
    as a one-item list. Anything else wrong with the tasks list (missing id or
    prompt, duplicate ids, unknown or circular "after") refuses the request
    with 409 and names the problem, rather than guessing.
  * The tasks list is read on every dispatch, so hand edits take effect at once.
    Each queued item keeps its own copy of title, prompt and priority from the
    moment it was dispatched, so later edits never change work already handed out.
  * Cancelling an item that is already cancelled answers ok and changes nothing.
    Cancelling an item that has finished (done or failed) is refused.
  * Saved state that cannot be read or is malformed is reported on stderr. Every
    request that needs it is refused with 409 and the file is never overwritten.
"""

import copy
import hmac
import json
import os
import sys
import tempfile
import threading
import traceback
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import unquote, urlsplit

STATE_VERSION = 1
STATE_FILE = "state.json"
MAX_BODY_BYTES = 1024 * 1024
MAX_TEXT_CHARS = 20_000
MAX_NAME_CHARS = 200
ITEM_STATUSES = ("queued", "taken", "done", "failed", "cancelled")
OUTCOMES = ("done", "failed")


class ApiError(Exception):
    def __init__(self, status, message, headers=None):
        super().__init__(message)
        self.status = status
        self.message = message
        self.headers = headers or {}


def now():
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


# ---------------------------------------------------------------------------
# Tasks list: hand-edited, read only
# ---------------------------------------------------------------------------

def load_tasks(path):
    try:
        with open(path, "rb") as f:
            data = json.loads(f.read())
    except (OSError, ValueError) as e:
        raise ApiError(409, f"tasks list cannot be read: {e}")
    if not isinstance(data, list):
        raise ApiError(409, "tasks list must be a JSON array")

    tasks, seen = [], set()
    for i, entry in enumerate(data):
        if not isinstance(entry, dict):
            raise ApiError(409, f"tasks[{i}] must be an object")
        tid = entry.get("id")
        if not isinstance(tid, str) or not tid:
            raise ApiError(409, f"tasks[{i}] needs a non-empty string id")
        if tid in seen:
            raise ApiError(409, f"task {tid!r} appears more than once")
        seen.add(tid)

        prompt = entry.get("prompt")
        if not isinstance(prompt, str) or not prompt.strip():
            raise ApiError(409, f"task {tid!r} needs a non-empty string prompt")
        title = entry.get("title", tid)
        if not isinstance(title, str):
            raise ApiError(409, f"task {tid!r} title must be a string")
        priority = entry.get("priority", 0)
        if isinstance(priority, bool) or not isinstance(priority, (int, float)):
            raise ApiError(409, f"task {tid!r} priority must be a number")
        after = entry.get("after", [])
        if isinstance(after, str):
            after = [after]
        if not isinstance(after, list) or not all(isinstance(a, str) for a in after):
            raise ApiError(409, f"task {tid!r} after must be a list of task ids")

        tasks.append({"id": tid, "title": title, "prompt": prompt,
                      "priority": priority, "after": list(after)})

    for t in tasks:
        for a in t["after"]:
            if a == t["id"]:
                raise ApiError(409, f"task {t['id']!r} comes after itself")
            if a not in seen:
                raise ApiError(409, f"task {t['id']!r} comes after unknown task {a!r}")

    # A circle would never become ready, so say so instead of waiting forever.
    remaining = {t["id"]: set(t["after"]) for t in tasks}
    while remaining:
        free = [k for k, deps in remaining.items() if not deps.intersection(remaining)]
        if not free:
            names = ", ".join(repr(k) for k in sorted(remaining))
            raise ApiError(409, f"tasks come after each other in a circle: {names}")
        for k in free:
            del remaining[k]
    return tasks


# ---------------------------------------------------------------------------
# Saved state: atomic writes, damage reported and left alone
# ---------------------------------------------------------------------------

def empty_state():
    return {"version": STATE_VERSION, "next_id": 1, "items": []}


def check_state(state):
    if not isinstance(state, dict):
        raise ValueError("top level is not an object")
    if state.get("version") != STATE_VERSION:
        raise ValueError(f"unknown version {state.get('version')!r}")
    nxt = state.get("next_id")
    if not isinstance(nxt, int) or isinstance(nxt, bool) or nxt < 1:
        raise ValueError("next_id is missing or invalid")
    items = state.get("items")
    if not isinstance(items, list):
        raise ValueError("items is not a list")
    for i, item in enumerate(items):
        if (not isinstance(item, dict)
                or not isinstance(item.get("id"), str)
                or not isinstance(item.get("task"), str)
                or item.get("status") not in ITEM_STATUSES
                or not isinstance(item.get("messages"), list)):
            raise ValueError(f"item at position {i} is malformed")


def load_state(data_dir):
    path = os.path.join(data_dir, STATE_FILE)
    try:
        with open(path, "rb") as f:
            raw = f.read()
    except FileNotFoundError:
        return empty_state(), None
    except OSError as e:
        return None, f"cannot read {path}: {e}"
    try:
        state = json.loads(raw)
        check_state(state)
    except ValueError as e:
        return None, f"{path} is damaged ({e})"
    return state, None


def save_state(data_dir, state):
    """Write the whole state to a temp file, flush it to disk, then rename it
    over the old file. A crash leaves either the old file or the new one."""
    path = os.path.join(data_dir, STATE_FILE)
    payload = json.dumps(state, indent=2, sort_keys=True).encode("utf-8")
    fd, tmp = tempfile.mkstemp(dir=data_dir, prefix=".state-", suffix=".tmp")
    try:
        with os.fdopen(fd, "wb") as f:
            f.write(payload)
            f.flush()
            os.fsync(f.fileno())
        os.replace(tmp, path)
    except BaseException:
        try:
            os.unlink(tmp)
        except OSError:
            pass
        raise
    dir_fd = os.open(data_dir, os.O_RDONLY)
    try:
        os.fsync(dir_fd)
    finally:
        os.close(dir_fd)


# ---------------------------------------------------------------------------
# Rules over the saved state
# ---------------------------------------------------------------------------

def find_item(state, item_id):
    for item in state["items"]:
        if item["id"] == item_id:
            return item
    raise ApiError(404, "no such queue item")


def latest_item(state, task_id):
    for item in reversed(state["items"]):
        if item["task"] == task_id:
            return item
    return None


def is_done(state, task_id):
    return any(i["task"] == task_id and i["status"] == "done" for i in state["items"])


def unmet(state, task):
    return [a for a in task["after"] if not is_done(state, a)]


def pick_best(state, tasks):
    """Most important task that has never been dispatched and whose
    prerequisites are all done. Ties go to the earlier task in the file."""
    best = None
    for t in tasks:
        if latest_item(state, t["id"]) is not None or unmet(state, t):
            continue
        if best is None or t["priority"] > best["priority"]:
            best = t
    return best


def _text(body, key, limit):
    value = body.get(key)
    if value is None:
        raise ApiError(400, f"missing {key}")
    if not isinstance(value, str) or not value.strip():
        raise ApiError(400, f"{key} must be a non-empty string")
    if len(value) > limit:
        raise ApiError(400, f"{key} is longer than {limit} characters")
    return value


# ---------------------------------------------------------------------------
# The board
# ---------------------------------------------------------------------------

class Board:
    def __init__(self, tasks_path, data_dir):
        self.tasks_path = tasks_path
        self.data_dir = data_dir
        self.lock = threading.Lock()
        os.makedirs(data_dir, exist_ok=True)
        self.state, self.damage = load_state(data_dir)
        if self.damage:
            print(f"errand board: {self.damage}. Requests that need it will be "
                  f"refused and the file left alone.", file=sys.stderr)

    def _usable(self):
        if self.damage:
            raise ApiError(409, f"saved state is damaged and was left untouched: {self.damage}")

    def _change(self, change):
        """Apply change(draft) to a copy. Only when the copy is saved does it
        become the current state, so a failed save changes nothing."""
        with self.lock:
            self._usable()
            draft = copy.deepcopy(self.state)
            result, modified = change(draft)
            if modified:
                try:
                    save_state(self.data_dir, draft)
                except OSError as e:
                    raise ApiError(500, f"could not save, so nothing was recorded: {e}")
                self.state = draft
            return result

    def queue(self):
        with self.lock:
            self._usable()
            items = [copy.deepcopy(i) for i in self.state["items"] if i["status"] == "queued"]
        return {"items": items}

    def get_item(self, item_id):
        with self.lock:
            self._usable()
            return {"item": copy.deepcopy(find_item(self.state, item_id))}

    def dispatch(self, body):
        wanted = body.get("task")
        if wanted is not None:
            wanted = _text(body, "task", MAX_NAME_CHARS)

        def change(draft):
            tasks = load_tasks(self.tasks_path)
            if wanted is None:
                chosen = pick_best(draft, tasks)
                if chosen is None:
                    raise ApiError(409, "nothing is ready to dispatch")
            else:
                chosen = next((t for t in tasks if t["id"] == wanted), None)
                if chosen is None:
                    raise ApiError(404, "no such task")
                latest = latest_item(draft, wanted)
                if latest is not None and latest["status"] in ("queued", "taken"):
                    raise ApiError(409, "task is already queued or in progress")
                waiting = unmet(draft, chosen)
                if waiting:
                    raise ApiError(409, "task waits for: " + ", ".join(waiting))

            item_id = str(draft["next_id"])
            draft["next_id"] += 1
            ts = now()
            draft["items"].append({
                "id": item_id,
                "task": chosen["id"],
                "title": chosen["title"],
                "prompt": chosen["prompt"],
                "priority": chosen["priority"],
                "status": "queued",
                "worker": None,
                "outcome": None,
                "messages": [],
                "created": ts,
                "updated": ts,
            })
            return {"id": item_id, "task": chosen["id"]}, True

        return self._change(change)

    def take(self, item_id, body):
        worker = _text(body, "worker", MAX_NAME_CHARS)

        def change(draft):
            item = find_item(draft, item_id)
            if item["status"] != "queued":
                raise ApiError(409, f"item is not waiting (status: {item['status']})")
            item["status"] = "taken"
            item["worker"] = worker
            item["updated"] = now()
            return {"item": copy.deepcopy(item)}, True

        return self._change(change)

    def report(self, item_id, body):
        worker = _text(body, "worker", MAX_NAME_CHARS)
        text = _text(body, "text", MAX_TEXT_CHARS)
        outcome = body.get("outcome")
        if outcome is not None and outcome not in OUTCOMES:
            raise ApiError(400, 'outcome must be "done" or "failed" when given')
        key = body.get("key")
        if key is not None:
            key = _text(body, "key", MAX_NAME_CHARS)

        def change(draft):
            item = find_item(draft, item_id)
            if item["worker"] is None or item["worker"] != worker:
                raise ApiError(409, "only the worker who took this item can report on it")
            if key is not None and any(m.get("key") == key for m in item["messages"]):
                return {"ok": True}, False
            ts = now()
            item["messages"].append({
                "at": ts,
                "worker": worker,
                "text": text,
                "outcome": outcome,
                "key": key,
            })
            # The first outcome stands, and a cancelled item stays cancelled.
            if outcome is not None and item["status"] == "taken":
                item["status"] = outcome
                item["outcome"] = outcome
            item["updated"] = ts
            return {"ok": True}, True

        return self._change(change)

    def cancel(self, item_id):
        def change(draft):
            item = find_item(draft, item_id)
            if item["status"] == "cancelled":
                return {"ok": True}, False
            if item["status"] in ("done", "failed"):
                raise ApiError(409, f"item is already {item['status']}")
            item["status"] = "cancelled"
            item["updated"] = now()
            return {"ok": True}, True

        return self._change(change)


# ---------------------------------------------------------------------------
# HTTP
# ---------------------------------------------------------------------------

class Handler(BaseHTTPRequestHandler):
    server_version = "ErrandBoard/1.0"

    def do_GET(self):
        self._serve("GET")

    def do_POST(self):
        self._serve("POST")

    def _serve(self, method):
        status, payload, headers = 500, {"error": "internal error"}, {}
        try:
            self._check_token()
            parts = [unquote(p) for p in urlsplit(self.path).path.split("/") if p]
            body = self._read_body() if method == "POST" else {}
            status, payload = self._route(method, parts, body)
        except ApiError as e:
            status, payload, headers = e.status, {"error": e.message}, e.headers
        except Exception:
            traceback.print_exc()
            status, payload = 500, {"error": "internal error"}
        self._send(status, payload, headers)

    def _check_token(self):
        scheme, _, value = self.headers.get("Authorization", "").partition(" ")
        given = value.strip().encode("utf-8")
        expected = self.server.token.encode("utf-8")
        if scheme.lower() != "bearer" or not hmac.compare_digest(given, expected):
            raise ApiError(401, "missing or wrong token", {"WWW-Authenticate": "Bearer"})

    def _read_body(self):
        if self.headers.get("Transfer-Encoding"):
            raise ApiError(400, "chunked bodies are not supported; send Content-Length")
        try:
            length = int(self.headers.get("Content-Length") or 0)
        except ValueError:
            raise ApiError(400, "Content-Length must be a number")
        if length < 0 or length > MAX_BODY_BYTES:
            raise ApiError(400, "body is too large or has a bad length")
        raw = self.rfile.read(length) if length else b""
        if not raw.strip():
            return {}
        try:
            body = json.loads(raw)
        except ValueError:
            raise ApiError(400, "body is not valid JSON")
        if not isinstance(body, dict):
            raise ApiError(400, "body must be a JSON object")
        return body

    def _route(self, method, parts, body):
        board = self.server.board
        if parts == ["api", "dispatch"] and method == "POST":
            return 200, board.dispatch(body)
        if parts == ["api", "queue"] and method == "GET":
            return 200, board.queue()
        if len(parts) == 3 and parts[:2] == ["api", "queue"] and method == "GET":
            return 200, board.get_item(parts[2])
        if len(parts) == 4 and parts[:2] == ["api", "queue"] and method == "POST":
            item_id, action = parts[2], parts[3]
            if action == "take":
                return 200, board.take(item_id, body)
            if action == "report":
                return 200, board.report(item_id, body)
            if action == "cancel":
                return 200, board.cancel(item_id)
        raise ApiError(404, "not found")

    def _send(self, status, payload, headers):
        data = json.dumps(payload).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        for name, value in headers.items():
            self.send_header(name, value)
        self.end_headers()
        self.wfile.write(data)


def main():
    try:
        port = int(os.environ["PORT"])
        token = os.environ["TOKEN"]
        tasks_path = os.environ["TASKS"]
        data_dir = os.environ["DATA"]
    except KeyError as e:
        sys.exit(f"errand board: environment variable {e.args[0]} is required")
    except ValueError:
        sys.exit("errand board: PORT must be a number")
    if not token:
        sys.exit("errand board: TOKEN must not be empty")

    board = Board(tasks_path, data_dir)
    server = ThreadingHTTPServer(("127.0.0.1", port), Handler)
    server.board = board
    server.token = token
    print(f"errand board listening on 127.0.0.1:{server.server_address[1]}", file=sys.stderr)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
```