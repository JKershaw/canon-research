```python
#!/usr/bin/env python3
"""Errand board: hands queued tasks to AI agents over HTTP and keeps what they report.

Environment:
    PORT   port to listen on, on 127.0.0.1
    TOKEN  bearer token every request must carry
    TASKS  path to the hand-edited JSON task list; only ever read
    DATA   folder for the server's own saved state

Choices the spec left open:
    * A higher priority number is more important. Ties go to the earlier task.
    * A report's text may be at most 16000 characters. A body may be at most 1 MiB.
    * Cancelling an item that is already cancelled answers ok again.
      Cancelling a finished item (done or failed) is refused with 409.
    * A task list with a bad entry (wrong type, duplicate id, unknown `after`)
      is refused as a whole. Missing `title`, `priority` or `after` take defaults.
    * Only one server process should use a given DATA folder at a time.
"""

import hmac
import json
import math
import os
import re
import sys
import tempfile
import threading
import traceback
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlsplit

MAX_BODY = 1 << 20
MAX_TEXT = 16_000
MAX_KEY = 200
MAX_NAME = 200
FORMAT_VERSION = 1
STATE_FILE = "queue.json"
OUTCOMES = ("done", "failed")
STATUSES = ("queued", "taken", "done", "failed", "cancelled")
STATE_DAMAGED = "stored state is damaged; it has been left untouched"


class ApiError(Exception):
    def __init__(self, status, message):
        super().__init__(message)
        self.status = status
        self.message = message


# ---------------------------------------------------------------- helpers

def now():
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def log(message):
    print(message, file=sys.stderr, flush=True)


def is_int(value):
    return isinstance(value, int) and not isinstance(value, bool)


def reject_constant(name):
    raise ValueError(f"{name} is not allowed in JSON here")


def parse_json(raw):
    try:
        return json.loads(raw.decode("utf-8"), parse_constant=reject_constant)
    except RecursionError:
        raise ValueError("nested too deeply")


def text_field(body, name, limit, required):
    value = body.get(name)
    if value is None and not required:
        return None
    if not isinstance(value, str) or len(value) > limit or (required and not value.strip()):
        kind = "non-empty string" if required else "string"
        raise ApiError(400, f"'{name}' must be a {kind} of at most {limit} characters")
    return value


# ---------------------------------------------------------------- task list

def parse_task(index, entry):
    if not isinstance(entry, dict):
        raise ApiError(409, f"task {index} is not an object")
    task_id = entry.get("id")
    if not isinstance(task_id, str) or not task_id:
        raise ApiError(409, f"task {index} needs a non-empty string id")

    title = entry.get("title")
    if title is None:
        title = task_id
    if not isinstance(title, str):
        raise ApiError(409, f"task {task_id!r}: title must be a string")

    prompt = entry.get("prompt")
    if not isinstance(prompt, str) or not prompt.strip():
        raise ApiError(409, f"task {task_id!r}: prompt must be a non-empty string")

    priority = entry.get("priority")
    if priority is None:
        priority = 0
    if isinstance(priority, bool) or not isinstance(priority, (int, float)):
        raise ApiError(409, f"task {task_id!r}: priority must be a number")
    if isinstance(priority, float) and not math.isfinite(priority):
        raise ApiError(409, f"task {task_id!r}: priority must be finite")

    after = entry.get("after")
    if after is None:
        after = []
    if not isinstance(after, list) or not all(isinstance(dep, str) for dep in after):
        raise ApiError(409, f"task {task_id!r}: after must be a list of ids")

    return {"id": task_id, "title": title, "prompt": prompt,
            "priority": priority, "after": after}


def load_tasks(path):
    """Read the hand-edited task list. Any problem is a refusal; nothing is written."""
    try:
        with open(path, "rb") as handle:
            data = parse_json(handle.read())
    except (OSError, ValueError):
        raise ApiError(409, "task list cannot be read")
    if not isinstance(data, list):
        raise ApiError(409, "task list must be a JSON array")

    tasks = [parse_task(index, entry) for index, entry in enumerate(data)]

    ids = set()
    for task in tasks:
        if task["id"] in ids:
            raise ApiError(409, f"task id {task['id']!r} appears twice")
        ids.add(task["id"])
    for task in tasks:
        for dep in task["after"]:
            if dep not in ids:
                raise ApiError(409, f"task {task['id']!r} is after unknown task {dep!r}")
    return tasks


def ready_tasks(tasks, items):
    """Tasks never dispatched whose `after` tasks are all done (latest item done)."""
    latest = latest_by_task(items)
    ready = []
    for task in tasks:
        if task["id"] in latest:
            continue
        if all(latest.get(dep, {}).get("status") == "done" for dep in task["after"]):
            ready.append(task)
    return ready


def best_ready(ready):
    best = None
    for task in ready:
        if best is None or task["priority"] > best["priority"]:
            best = task
    return best


def latest_by_task(items):
    latest = {}
    for item in sorted(items, key=lambda i: i["id"]):
        latest[item["task"]] = item
    return latest


def find_item(state, item_id):
    for item in state["items"]:
        if item["id"] == item_id:
            return item
    raise ApiError(404, "no such item")


# ---------------------------------------------------------------- storage

def check_state(state):
    """Raise ValueError unless the saved state has the shape this version writes."""
    if not isinstance(state, dict) or state.get("version") != FORMAT_VERSION:
        raise ValueError("unknown format version")
    next_id = state.get("next_id")
    items = state.get("items")
    if not is_int(next_id) or next_id < 1 or not isinstance(items, list):
        raise ValueError("bad header")

    seen = set()
    for item in items:
        if not isinstance(item, dict):
            raise ValueError("item is not an object")
        item_id = item.get("id")
        if not is_int(item_id) or item_id < 1 or item_id >= next_id or item_id in seen:
            raise ValueError(f"bad item id {item_id!r}")
        seen.add(item_id)
        for field in ("task", "title", "prompt", "created", "updated"):
            if not isinstance(item.get(field), str):
                raise ValueError(f"item {item_id}: bad {field}")
        if item.get("status") not in STATUSES:
            raise ValueError(f"item {item_id}: bad status")
        worker = item.get("worker")
        if worker is not None and not isinstance(worker, str):
            raise ValueError(f"item {item_id}: bad worker")
        messages = item.get("messages")
        if not isinstance(messages, list):
            raise ValueError(f"item {item_id}: bad messages")
        for message in messages:
            if not isinstance(message, dict):
                raise ValueError(f"item {item_id}: message is not an object")
            if not all(isinstance(message.get(f), str) for f in ("at", "worker", "text")):
                raise ValueError(f"item {item_id}: bad message fields")
            if message.get("outcome") not in (None,) + OUTCOMES:
                raise ValueError(f"item {item_id}: bad message outcome")
            key = message.get("key")
            if key is not None and not isinstance(key, str):
                raise ValueError(f"item {item_id}: bad message key")


class Store:
    """Saves are atomic: a crash leaves the old file or the new one, never a mix."""

    def __init__(self, folder):
        self.folder = folder
        self.path = os.path.join(folder, STATE_FILE)
        self.lock = threading.Lock()
        os.makedirs(folder, exist_ok=True)

    def _load(self):
        try:
            with open(self.path, "rb") as handle:
                raw = handle.read()
        except FileNotFoundError:
            # First run: there is nothing saved yet.
            return {"version": FORMAT_VERSION, "next_id": 1, "items": []}
        except OSError as exc:
            log(f"state unreadable, left untouched: {exc}")
            raise ApiError(500, STATE_DAMAGED)
        try:
            state = parse_json(raw)
            check_state(state)
        except ValueError as exc:
            log(f"state damaged, left untouched: {exc}")
            raise ApiError(500, STATE_DAMAGED)
        return state

    def _save(self, state):
        data = json.dumps(state, indent=2, sort_keys=True).encode("utf-8") + b"\n"
        fd, tmp = tempfile.mkstemp(dir=self.folder, prefix=".queue.", suffix=".tmp")
        try:
            with os.fdopen(fd, "wb") as handle:
                handle.write(data)
                handle.flush()
                os.fsync(handle.fileno())
            os.replace(tmp, self.path)
        except BaseException:
            try:
                os.unlink(tmp)
            except OSError:
                pass
            raise
        self._sync_folder()

    def _sync_folder(self):
        try:
            fd = os.open(self.folder, os.O_RDONLY)
        except OSError:
            return
        try:
            os.fsync(fd)
        except OSError:
            pass
        finally:
            os.close(fd)

    def read(self, work):
        with self.lock:
            return work(self._load())

    def change(self, work):
        """Run work on the state. If work raises, nothing is saved."""
        with self.lock:
            state = self._load()
            result = work(state)
            self._save(state)
            return result


# ---------------------------------------------------------------- the API

ROUTES = (
    ("POST", re.compile(r"/api/dispatch"), "dispatch", True),
    ("GET", re.compile(r"/api/queue"), "list_queue", False),
    ("GET", re.compile(r"/api/queue/([0-9]+)"), "get_item", False),
    ("POST", re.compile(r"/api/queue/([0-9]+)/take"), "take", True),
    ("POST", re.compile(r"/api/queue/([0-9]+)/report"), "report", True),
    ("POST", re.compile(r"/api/queue/([0-9]+)/cancel"), "cancel", False),
)


class App:
    def __init__(self, token, tasks_path, store):
        self.token = token
        self.tasks_path = tasks_path
        self.store = store

    def route(self, verb, path):
        for route_verb, pattern, name, takes_body in ROUTES:
            if route_verb != verb:
                continue
            match = pattern.fullmatch(path)
            if match:
                args = [int(group) for group in match.groups()]
                return getattr(self, name), args, takes_body
        raise ApiError(404, "no such path")

    def dispatch(self, body):
        name = text_field(body, "task", MAX_NAME, required=False)
        if name == "":
            raise ApiError(400, "'task' must not be empty when given")
        tasks = load_tasks(self.tasks_path)
        by_id = {task["id"]: task for task in tasks}

        def work(state):
            items = state["items"]
            if name is None:
                task = best_ready(ready_tasks(tasks, items))
                if task is None:
                    raise ApiError(409, "nothing is ready")
            else:
                task = by_id.get(name)
                if task is None:
                    raise ApiError(404, "no such task")
                if any(i["task"] == name and i["status"] in ("queued", "taken")
                       for i in items):
                    raise ApiError(409, "task is already waiting or taken")

            item_id = state["next_id"]
            state["next_id"] += 1
            stamp = now()
            items.append({
                "id": item_id,
                "task": task["id"],
                "title": task["title"],
                "prompt": task["prompt"],
                "status": "queued",
                "worker": None,
                "created": stamp,
                "updated": stamp,
                "messages": [],
            })
            return {"id": item_id, "task": task["id"]}

        return self.store.change(work)

    def list_queue(self):
        def work(state):
            waiting = [i for i in state["items"] if i["status"] == "queued"]
            return {"items": waiting}
        return self.store.read(work)

    def get_item(self, item_id):
        return self.store.read(lambda state: {"item": find_item(state, item_id)})

    def take(self, item_id, body):
        worker = text_field(body, "worker", MAX_NAME, required=True)

        def work(state):
            item = find_item(state, item_id)
            if item["status"] != "queued":
                raise ApiError(409, f"item is {item['status']}, not waiting")
            item["status"] = "taken"
            item["worker"] = worker
            item["updated"] = now()
            return {"item": item}

        return self.store.change(work)

    def report(self, item_id, body):
        worker = text_field(body, "worker", MAX_NAME, required=True)
        text = text_field(body, "text", MAX_TEXT, required=True)
        outcome = body.get("outcome")
        if outcome is not None and outcome not in OUTCOMES:
            raise ApiError(400, "'outcome' must be 'done', 'failed' or absent")
        key = text_field(body, "key", MAX_KEY, required=False)

        def work(state):
            item = find_item(state, item_id)
            if item["worker"] != worker:
                raise ApiError(409, "only the worker who took this item may report on it")
            if key is not None and any(m["key"] == key for m in item["messages"]):
                return {"ok": True}  # same key again: nothing changes

            stamp = now()
            item["messages"].append({
                "at": stamp,
                "worker": worker,
                "text": text,
                "outcome": outcome,
                "key": key,
            })
            item["updated"] = stamp
            # The first outcome stands; a cancelled item stays cancelled.
            if outcome is not None and item["status"] == "taken":
                item["status"] = outcome
            return {"ok": True}

        return self.store.change(work)

    def cancel(self, item_id):
        def work(state):
            item = find_item(state, item_id)
            if item["status"] in ("done", "failed"):
                raise ApiError(409, f"item is already {item['status']}")
            if item["status"] != "cancelled":
                item["status"] = "cancelled"
                item["updated"] = now()
            return {"ok": True}

        return self.store.change(work)


# ---------------------------------------------------------------- HTTP

class Handler(BaseHTTPRequestHandler):
    server_version = "ErrandBoard/1"
    sys_version = ""

    def do_GET(self):
        self._serve("GET")

    def do_POST(self):
        self._serve("POST")

    def _serve(self, verb):
        try:
            if not self._authorized():
                raise ApiError(401, "missing or wrong token")
            fn, args, takes_body = self.server.app.route(verb, urlsplit(self.path).path)
            if takes_body:
                args.append(self._read_body())
            status, payload = 200, fn(*args)
        except ApiError as exc:
            status, payload = exc.status, {"error": exc.message}
        except Exception:
            log(traceback.format_exc())
            status, payload = 500, {"error": "internal error"}
        self._send(status, payload)

    def _authorized(self):
        scheme, _, token = self.headers.get("Authorization", "").partition(" ")
        token = token.strip()
        if scheme.lower() != "bearer" or not token:
            return False
        expected = self.server.app.token.encode("utf-8")
        return hmac.compare_digest(token.encode("utf-8"), expected)

    def _read_body(self):
        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            raise ApiError(400, "bad Content-Length")
        if length < 0:
            raise ApiError(400, "bad Content-Length")
        if length > MAX_BODY:
            raise ApiError(400, "body is too large")
        raw = self.rfile.read(length) if length else b""
        try:
            body = parse_json(raw)
        except ValueError:
            raise ApiError(400, "body is not JSON")
        if not isinstance(body, dict):
            raise ApiError(400, "body must be a JSON object")
        return body

    def _send(self, status, payload):
        data = json.dumps(payload).encode("utf-8")
        try:
            self.send_response(status)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(data)))
            self.send_header("Cache-Control", "no-store")
            if status == 401:
                self.send_header("WWW-Authenticate", "Bearer")
            self.end_headers()
            self.wfile.write(data)
        except (BrokenPipeError, ConnectionResetError):
            pass


# ---------------------------------------------------------------- startup

def env(name):
    value = os.environ.get(name)
    if not value:
        sys.exit(f"errand board: environment variable {name} is required")
    return value


def main():
    port_text = env("PORT")
    try:
        port = int(port_text)
    except ValueError:
        sys.exit("errand board: PORT must be a number")
    if not 0 <= port <= 65535:
        sys.exit("errand board: PORT must be between 0 and 65535")

    token = env("TOKEN")
    tasks_path = env("TASKS")
    data_dir = env("DATA")

    store = Store(data_dir)
    server = ThreadingHTTPServer(("127.0.0.1", port), Handler)
    server.app = App(token, tasks_path, store)
    log(f"errand board listening on http://127.0.0.1:{server.server_port}")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
```