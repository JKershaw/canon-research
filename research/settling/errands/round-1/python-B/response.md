`errand_board.py` is below. I haven't run it, because I had no way to execute code here.

```python
#!/usr/bin/env python3
"""Errand board: hands tasks to AI agents over HTTP and remembers what they said.

Run:  PORT=8080 TOKEN=secret TASKS=tasks.json DATA=./data python3 errand_board.py
Needs Python 3.10+ on Linux or macOS.

Task file (edited by people, only ever read here, re-read on every dispatch):
    [{"id": "a", "title": "...", "prompt": "...", "priority": 5, "after": ["b"]}]
  * "id" and "prompt" are required. The rest may be left out.
  * A higher "priority" goes first (default 0). Ties go in file order.
  * "after" is a task id, or a list of ids, that must have succeeded first.

Queue items move like this:
    waiting -> taken -> reported
    waiting or taken -> cancelled
  * One report ends an item. It succeeded if "outcome" is one of SUCCESS.
  * A task that has succeeded is never dispatched again.
  * A failed task is retried only when asked for by name.
  * A cancelled task may be picked again.

Saved data is DATA/state.json:
    {"version": 1, "items": [{id, task, title, prompt, priority, state, worker,
                              report, queued_at, taken_at, ended_at}]}
where "report" is null or {worker, text, outcome, key}.
"""

import fcntl
import hmac
import json
import math
import os
import sys
import threading
import traceback
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

FORMAT_VERSION = 1
SUCCESS = {"done", "success", "succeeded", "completed", "ok"}
STATES = {"waiting", "taken", "reported", "cancelled"}
MAX_BODY = 10 * 1024 * 1024


class Refusal(Exception):
    """A request we will not carry out, with the HTTP status that says why."""

    def __init__(self, message, status=409):
        super().__init__(message)
        self.status = status


class DamagedData(Exception):
    """Our saved data cannot be trusted. It is reported and left alone."""


def now():
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def is_id(value):
    if isinstance(value, bool):
        return False
    return isinstance(value, int) or (isinstance(value, str) and value != "")


def is_number(value):
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return False
    return isinstance(value, int) or math.isfinite(value)


def succeeded(item):
    return item["state"] == "reported" and item["report"]["outcome"].lower() in SUCCESS


# The task file

def read_tasks(path):
    """Return {id as text: task}, in file order. Any mistake refuses the whole file."""
    try:
        with open(path, encoding="utf-8-sig") as file:
            entries = json.load(file)
    except (OSError, ValueError, RecursionError) as error:
        raise Refusal(f"cannot read the task file: {error}") from error
    if not isinstance(entries, list):
        raise Refusal("the task file must hold a list")

    tasks = {}
    for number, entry in enumerate(entries, start=1):
        where = f"task file, entry {number}"
        if not isinstance(entry, dict):
            raise Refusal(f"{where}: not an object")
        if not is_id(entry.get("id")):
            raise Refusal(f"{where}: 'id' must be text or a whole number")
        if str(entry["id"]) in tasks:
            raise Refusal(f"{where}: the id {entry['id']!r} is used twice")

        prompt = entry.get("prompt")
        title = entry.get("title", "")
        priority = entry.get("priority", 0)
        after = entry.get("after")
        if after is None:
            after = []
        elif not isinstance(after, list):
            after = [after]

        if not isinstance(prompt, str) or not prompt.strip():
            raise Refusal(f"{where}: 'prompt' must be non-empty text")
        if not isinstance(title, str):
            raise Refusal(f"{where}: 'title' must be text")
        if not is_number(priority):
            raise Refusal(f"{where}: 'priority' must be a number")
        if not all(is_id(other) for other in after):
            raise Refusal(f"{where}: 'after' must name task ids")

        tasks[str(entry["id"])] = {
            "id": entry["id"],
            "title": title,
            "prompt": prompt,
            "priority": priority,
            "after": [str(other) for other in after],
        }
    return tasks


# Storage

def sync_directory(path):
    descriptor = os.open(path, os.O_RDONLY)
    try:
        os.fsync(descriptor)
    finally:
        os.close(descriptor)


def check_item(item):
    """Raise unless a saved item has everything this code relies on."""
    valid = (
        isinstance(item, dict)
        and isinstance(item.get("id"), str)
        and is_id(item.get("task"))
        and isinstance(item.get("title"), str)
        and isinstance(item.get("prompt"), str)
        and is_number(item.get("priority"))
        and item.get("state") in STATES
    )
    if valid and item["state"] == "taken":
        valid = isinstance(item.get("worker"), str)
    if valid and item["state"] == "reported":
        report = item.get("report")
        valid = isinstance(report, dict) and all(
            isinstance(report.get(name), str) for name in ("outcome", "key")
        )
    if not valid:
        raise DamagedData(f"an item is malformed: {item!r:.200}")


class Store:
    """One JSON file, replaced as a whole. The caller must not run two calls at once."""

    def __init__(self, folder):
        self.folder = os.path.abspath(folder)
        self.path = os.path.join(self.folder, "state.json")
        os.makedirs(self.folder, exist_ok=True)
        sync_directory(os.path.dirname(self.folder))

        # Held for the life of the process, so two servers cannot share the data.
        self.lock_file = open(os.path.join(self.folder, "lock"), "a")
        try:
            fcntl.flock(self.lock_file, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            raise SystemExit(f"another server is already using {self.folder}")

        if not os.path.lexists(self.path):
            self.save([])
        self.load()  # Refuse to start on damaged data.

    def load(self):
        try:
            # Makes sure that whatever we are about to read will survive a crash,
            # even if an earlier save failed just after replacing the file.
            sync_directory(self.folder)
            with open(self.path, encoding="utf-8") as file:
                state = json.load(file)
            if not isinstance(state, dict) or state.get("version") != FORMAT_VERSION:
                raise DamagedData("not a version this code understands")
            items = state.get("items")
            if not isinstance(items, list):
                raise DamagedData("'items' is not a list")
            for item in items:
                check_item(item)
            if len({item["id"] for item in items}) != len(items):
                raise DamagedData("two items share an id")
        except (OSError, ValueError, RecursionError, DamagedData) as error:
            raise DamagedData(f"cannot use {self.path}: {error}") from error
        return items

    def save(self, items):
        temporary = self.path + ".tmp"
        with open(temporary, "w", encoding="utf-8") as file:
            json.dump({"version": FORMAT_VERSION, "items": items}, file, indent=1)
            file.flush()
            os.fsync(file.fileno())
        os.replace(temporary, self.path)
        sync_directory(self.folder)


# What the requests do. Each returns (answer, whether the items changed).

def find_item(items, item_id):
    for item in items:
        if item["id"] == item_id:
            return item
    raise Refusal("no such item", 404)


def required_text(body, name, may_be_empty=False):
    value = body.get(name)
    if not isinstance(value, str) or (value == "" and not may_be_empty):
        raise Refusal(f"'{name}' must be text")
    return value


def dispatch(items, body, tasks_path):
    wanted = body.get("task")
    if wanted is not None and not is_id(wanted):
        raise Refusal("'task' must be a task id")
    tasks = read_tasks(tasks_path)

    done = {str(item["task"]) for item in items if succeeded(item)}
    latest = {str(item["task"]): item for item in items}  # Later items win.

    def state_of(key):
        return latest[key]["state"] if key in latest else None

    def unmet(task):
        return [other for other in task["after"] if other not in done]

    if wanted is None:
        ready = [
            task for key, task in tasks.items()
            if key not in done
            # "reported" but not done means it failed.
            and state_of(key) not in ("waiting", "taken", "reported")
            and not unmet(task)
        ]
        if not ready:
            raise Refusal("no task is ready")
        task = max(ready, key=lambda candidate: candidate["priority"])
    else:
        key = str(wanted)
        if key not in tasks:
            raise Refusal("no such task", 404)
        task = tasks[key]
        if key in done:
            raise Refusal("that task is already done")
        if state_of(key) in ("waiting", "taken"):
            raise Refusal(f"that task is already {state_of(key)}")
        if unmet(task):
            raise Refusal("that task is waiting for: " + ", ".join(unmet(task)))

    item = {
        "id": str(len(items) + 1),  # Items are never removed, so this is unique.
        "task": task["id"],
        "title": task["title"],
        "prompt": task["prompt"],
        "priority": task["priority"],
        "state": "waiting",
        "worker": None,
        "report": None,
        "queued_at": now(),
        "taken_at": None,
        "ended_at": None,
    }
    items.append(item)
    return {"id": item["id"], "task": item["task"]}, True


def queue(items):
    waiting = [item for item in items if item["state"] == "waiting"]
    waiting.sort(key=lambda item: -item["priority"])  # Stable: oldest first on ties.
    return {"items": waiting}, False


def take(items, item_id, body):
    item = find_item(items, item_id)
    worker = required_text(body, "worker")
    # A worker that lost our answer may ask again and get the same item.
    if item["state"] == "taken" and item["worker"] == worker:
        return {"item": item}, False
    if item["state"] != "waiting":
        raise Refusal(f"that item is {item['state']}")
    item.update(state="taken", worker=worker, taken_at=now())
    return {"item": item}, True


def report(items, item_id, body):
    item = find_item(items, item_id)
    new_report = {
        "worker": required_text(body, "worker"),
        "text": required_text(body, "text", may_be_empty=True),
        "outcome": required_text(body, "outcome"),
        "key": required_text(body, "key"),
    }
    # Keys belong to their item, so agents may reuse them across items.
    if item["report"] and item["report"]["key"] == new_report["key"]:
        return {"ok": True}, False
    if item["state"] != "taken":
        raise Refusal(f"that item is {item['state']}")
    if item["worker"] != new_report["worker"]:
        raise Refusal("another worker has that item")
    item.update(state="reported", report=new_report, ended_at=now())
    return {"ok": True}, True


def cancel(items, item_id):
    item = find_item(items, item_id)
    if item["state"] == "cancelled":
        return {"ok": True}, False
    if item["state"] == "reported":
        raise Refusal("that item has already been reported")
    item.update(state="cancelled", ended_at=now())
    return {"ok": True}, True


# HTTP

def parse_object(raw):
    def not_json(constant):
        raise ValueError(f"{constant} is not JSON")

    try:
        body = json.loads(raw.decode("utf-8"), parse_constant=not_json)
    except (ValueError, RecursionError):
        body = None
    if not isinstance(body, dict):
        raise Refusal("the body must be a JSON object", 400)
    return body


class Board(ThreadingHTTPServer):
    daemon_threads = True
    request_queue_size = 128

    def __init__(self, port, token, tasks_path, store):
        self.expected_header = f"Bearer {token}".encode("utf-8", "surrogateescape")
        self.tasks_path = tasks_path
        self.store = store
        self.lock = threading.Lock()
        super().__init__(("127.0.0.1", port), Handler)

    def route(self, method, path, raw):
        """Find what was asked for, then do it while nothing else can."""
        match method, path.split("/"):
            case "POST", ["", "api", "dispatch"]:
                body = parse_object(raw)
                action = lambda items: dispatch(items, body, self.tasks_path)
            case "GET", ["", "api", "queue"]:
                action = queue
            case "POST", ["", "api", "queue", item_id, "take"]:
                body = parse_object(raw)
                action = lambda items: take(items, item_id, body)
            case "POST", ["", "api", "queue", item_id, "report"]:
                body = parse_object(raw)
                action = lambda items: report(items, item_id, body)
            case "POST", ["", "api", "queue", item_id, "cancel"]:
                if raw:  # No body is needed, but a bad one is still refused.
                    parse_object(raw)
                action = lambda items: cancel(items, item_id)
            case _:
                raise Refusal("no such path", 404)

        with self.lock:
            items = self.store.load()
            answer, changed = action(items)
            if changed:
                self.store.save(items)
        return answer


class Handler(BaseHTTPRequestHandler):
    timeout = 30  # A client that stalls does not keep its thread for ever.

    def respond(self):
        try:
            # Read first: closing with a body unread can lose our answer.
            raw = self.read_body()
            given = self.headers.get("Authorization", "").encode("latin-1", "replace")
            if not hmac.compare_digest(given, self.server.expected_header):
                raise Refusal("missing or wrong token", 401)
            path = self.path.split("?", 1)[0]
            status, answer = 200, self.server.route(self.command, path, raw)
        except Refusal as refusal:
            status, answer = refusal.status, {"error": str(refusal)}
        except TimeoutError:
            raise
        except DamagedData as error:
            self.log_error("%s", error)
            status, answer = 500, {"error": "saved data is damaged; see the server log"}
        except Exception:
            traceback.print_exc()
            status, answer = 500, {"error": "the server failed; see its log"}
        self.send_json(status, answer)

    do_GET = do_POST = do_PUT = do_PATCH = do_DELETE = respond
    do_HEAD = do_OPTIONS = respond

    def read_body(self):
        bad = Refusal("the body could not be read", 400)
        try:
            if "chunked" in self.headers.get("Transfer-Encoding", "").lower():
                return self.read_chunks(bad)
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            raise bad
        if not 0 <= length <= MAX_BODY:
            raise bad
        raw = self.rfile.read(length)
        if len(raw) != length:
            raise bad
        return raw

    def read_chunks(self, bad):
        raw = bytearray()
        while True:
            size = int(self.rfile.readline(1024).split(b";")[0].strip(), 16)
            if not 0 <= size <= MAX_BODY - len(raw):
                raise bad
            if size == 0:
                break
            chunk = self.rfile.read(size)
            if len(chunk) != size or self.rfile.readline(3) not in (b"\r\n", b"\n"):
                raise bad
            raw += chunk
        while self.rfile.readline(1024) not in (b"\r\n", b"\n", b""):
            pass  # Skip trailers.
        return bytes(raw)

    def send_json(self, status, answer):
        data = json.dumps(answer).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(data)

    def send_error(self, code, message=None, explain=None):
        """The library's own refusals (bad request line, odd method) as JSON."""
        status = 404 if code == 501 else code
        self.send_json(status, {"error": message or "bad request"})


def main():
    missing = [name for name in ("PORT", "TOKEN", "TASKS", "DATA") if not os.environ.get(name)]
    if missing:
        sys.exit("set these environment variables: " + ", ".join(missing))
    try:
        port = int(os.environ["PORT"])
        store = Store(os.environ["DATA"])
        server = Board(port, os.environ["TOKEN"], os.environ["TASKS"], store)
    except (ValueError, OverflowError, OSError, DamagedData) as error:
        sys.exit(f"cannot start: {error}")

    try:
        read_tasks(server.tasks_path)
    except Refusal as warning:
        # Not fatal: the file is re-read, so it can be fixed while we run.
        print(f"warning: {warning}", file=sys.stderr)

    print(f"listening on http://127.0.0.1:{server.server_port}", file=sys.stderr)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
```

**Choices I made where the pages were silent**

Check these against what your agents expect:

- **Priority:** a higher number goes first.
- **Outcome:** `done`, `success`, `succeeded`, `completed` or `ok` count as success, in any letter case. Anything else is a failure.
- **Reports:** the first report ends the item, so there are no progress reports.
- **Retries:** a failed task runs again only if you dispatch it by name. A cancelled task can be picked automatically again.
- **Repeated take:** the worker already holding an item gets it again, in case the first answer was lost. Every running agent therefore needs its own `worker` name.
- **Bad task file:** dispatch is refused with a 409 that says what's wrong. The other requests keep working.
- **Damaged saved data:** the server won't start. If the damage happens while it's running, requests that use the data get a 500. The file isn't overwritten in either case.
- **Reading reports:** the API has no endpoint for this, so read them in `DATA/state.json`.