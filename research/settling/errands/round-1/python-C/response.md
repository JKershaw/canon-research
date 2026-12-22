```python
#!/usr/bin/env python3
"""Errand board: hands queued tasks to AI agents over HTTP and remembers what they reported.

Environment:
  PORT   TCP port to listen on (bound to 127.0.0.1 only)
  TOKEN  bearer token every request must carry
  TASKS  path to the hand-edited JSON file: [{id, title, prompt, priority, after}, ...]
  DATA   folder the server keeps its own state in (queue.json)

Design notes:
  * The TASKS file is only ever read. It is re-read on every dispatch, so hand edits
    take effect without a restart. A broken file is reported (HTTP 500) and never
    treated as empty.
  * A queue item copies title, prompt and priority when it is queued, so editing the
    task file later does not change work that was already handed out.
  * Queue state lives in DATA/queue.json. Every change is written to a temporary file,
    fsynced, and atomically renamed over the old file, then the directory is fsynced.
    The in-memory state is replaced only after the write succeeded, so a 200 response
    always means the change is on disk.
  * Damaged queue state found at startup stops the server with an error. The file is
    left untouched.
  * Priority: higher numbers are handed out first. Ties go to the order in the file.
  * after: a list of task ids. A task is ready when it has not finished, has no live
    item (queued or taken), and every task in its `after` list has finished.
    A task has finished once one of its items was reported with outcome "done".
  * A report whose key was already used on that item changes nothing and returns ok.
"""

import copy
import hmac
import json
import math
import os
import re
import sys
import threading
import traceback
import uuid
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlsplit

STATE_VERSION = 1
STATE_FILE = "queue.json"
MAX_BODY = 4 * 1024 * 1024
OUTCOMES = ("done", "failed")
LIVE = ("queued", "taken")
ITEM_STATUSES = ("queued", "taken", "done", "failed", "cancelled")


class ConfigError(Exception):
    """A file the server depends on is missing or damaged. Reported, never repaired."""


class Refused(Exception):
    """A request is refused with an HTTP status and a message."""

    def __init__(self, status, message):
        super().__init__(message)
        self.status = status
        self.message = message


def now_iso():
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


# ---------------------------------------------------------------- tasks (read only)

def load_tasks(path):
    try:
        with open(path, "r", encoding="utf-8") as f:
            raw = json.load(f)
    except OSError as e:
        raise ConfigError(f"cannot read tasks file {path}: {e}") from None
    except (UnicodeDecodeError, json.JSONDecodeError) as e:
        raise ConfigError(f"tasks file {path} is not valid JSON, left untouched: {e}") from None

    if not isinstance(raw, list):
        raise ConfigError("tasks file must hold a JSON array")

    tasks = []
    ids = set()
    for i, t in enumerate(raw):
        where = f"tasks[{i}]"
        if not isinstance(t, dict):
            raise ConfigError(f"{where} must be an object")

        tid = t.get("id")
        if not isinstance(tid, str) or not tid:
            raise ConfigError(f"{where}.id must be a non-empty string")
        if tid in ids:
            raise ConfigError(f"duplicate task id {tid!r}")
        ids.add(tid)

        title = t.get("title")
        if not isinstance(title, str):
            raise ConfigError(f"{where}.title must be a string")

        prompt = t.get("prompt")
        if not isinstance(prompt, str) or not prompt:
            raise ConfigError(f"{where}.prompt must be a non-empty string")

        priority = t.get("priority")
        if (isinstance(priority, bool) or not isinstance(priority, (int, float))
                or not math.isfinite(priority)):
            raise ConfigError(f"{where}.priority must be a finite number")

        after = t.get("after")
        if after is None:
            after = []
        if not isinstance(after, list) or not all(isinstance(a, str) for a in after):
            raise ConfigError(f"{where}.after must be a list of task ids")

        tasks.append({"id": tid, "title": title, "prompt": prompt,
                      "priority": priority, "after": after})

    for t in tasks:
        for a in t["after"]:
            if a not in ids:
                raise ConfigError(f"task {t['id']!r} is after unknown task {a!r}")
    return tasks


# ---------------------------------------------------------------- queue state (saved)

def validate_state(state, path):
    def damaged(why):
        return ConfigError(f"queue state is damaged, left untouched: {path}: {why}")

    if not isinstance(state, dict) or state.get("version") != STATE_VERSION:
        raise damaged("missing or unknown version")
    seq = state.get("seq")
    if isinstance(seq, bool) or not isinstance(seq, int) or seq < 0:
        raise damaged("bad seq")
    items = state.get("items")
    if not isinstance(items, list):
        raise damaged("items must be a list")
    for it in items:
        if (not isinstance(it, dict)
                or not isinstance(it.get("id"), str)
                or not isinstance(it.get("task"), str)
                or it.get("status") not in ITEM_STATUSES
                or isinstance(it.get("seq"), bool)
                or not isinstance(it.get("seq"), int)
                or isinstance(it.get("priority"), bool)
                or not isinstance(it.get("priority"), (int, float))):
            raise damaged("malformed item")


class Store:
    def __init__(self, data_dir):
        self.dir = data_dir
        self.path = os.path.join(data_dir, STATE_FILE)
        self.lock = threading.Lock()
        self.state = self._load()

    def _load(self):
        os.makedirs(self.dir, exist_ok=True)
        if not os.path.exists(self.path):
            return {"version": STATE_VERSION, "seq": 0, "items": []}
        try:
            with open(self.path, "r", encoding="utf-8") as f:
                state = json.load(f)
        except (OSError, UnicodeDecodeError, json.JSONDecodeError) as e:
            raise ConfigError(f"queue state is unreadable, left untouched: {self.path}: {e}") from None
        validate_state(state, self.path)
        return state

    def _save(self, state):
        tmp = self.path + ".tmp"
        data = json.dumps(state, indent=2, sort_keys=True).encode("utf-8")
        try:
            with open(tmp, "wb") as f:
                f.write(data)
                f.flush()
                os.fsync(f.fileno())
            os.replace(tmp, self.path)
        except BaseException:
            try:
                os.unlink(tmp)
            except OSError:
                pass
            raise
        dfd = os.open(self.dir, os.O_RDONLY)
        try:
            os.fsync(dfd)
        finally:
            os.close(dfd)

    def mutate(self, fn):
        """Run fn on a copy of the state under the lock.

        If fn raises, nothing is written. Otherwise the copy is saved, and only then
        does it become the current state.
        """
        with self.lock:
            new = copy.deepcopy(self.state)
            result = fn(new)
            if new != self.state:
                self._save(new)
                self.state = new
            return result

    def read(self, fn):
        with self.lock:
            return fn(self.state)


# ---------------------------------------------------------------- queue rules

def need_str(body, name):
    v = body.get(name)
    if not isinstance(v, str) or not v:
        raise Refused(400, f"{name} must be a non-empty string")
    return v


def find_item(state, item_id):
    for it in state["items"]:
        if it["id"] == item_id:
            return it
    raise Refused(404, "no such queue item")


def finished(state, task_id):
    return any(it["task"] == task_id and it["status"] == "done" for it in state["items"])


def has_live(state, task_id):
    return any(it["task"] == task_id and it["status"] in LIVE for it in state["items"])


def ready_reason(state, task):
    """Return None if the task is ready, otherwise the reason it is not."""
    if has_live(state, task["id"]):
        return "already queued or taken"
    if finished(state, task["id"]):
        return "already finished"
    waiting = [a for a in task["after"] if not finished(state, a)]
    if waiting:
        return "waiting for " + ", ".join(waiting)
    return None


def enqueue(state, task):
    state["seq"] += 1
    stamp = now_iso()
    item = {
        "id": uuid.uuid4().hex,
        "task": task["id"],
        "title": task["title"],
        "prompt": task["prompt"],
        "priority": task["priority"],
        "status": "queued",
        "seq": state["seq"],
        "queued_at": stamp,
        "updated_at": stamp,
        "worker": None,
        "report": None,
    }
    state["items"].append(item)
    return item


def dispatch(store, tasks_path, body):
    wanted = body.get("task")
    if wanted is not None and (not isinstance(wanted, str) or not wanted):
        raise Refused(400, "task must be a non-empty string")

    def fn(state):
        tasks = load_tasks(tasks_path)
        if wanted is not None:
            task = next((t for t in tasks if t["id"] == wanted), None)
            if task is None:
                raise Refused(404, "no such task")
            why = ready_reason(state, task)
            if why:
                raise Refused(409, f"task not ready: {why}")
        else:
            order = sorted(range(len(tasks)), key=lambda i: (-tasks[i]["priority"], i))
            task = next((tasks[i] for i in order if ready_reason(state, tasks[i]) is None), None)
            if task is None:
                raise Refused(409, "nothing is ready")
        item = enqueue(state, task)
        return {"id": item["id"], "task": task["id"]}

    return store.mutate(fn)


def list_queue(store):
    def fn(state):
        waiting = [copy.deepcopy(it) for it in state["items"] if it["status"] == "queued"]
        waiting.sort(key=lambda it: (-it["priority"], it["seq"]))
        return {"items": waiting}

    return store.read(fn)


def take(store, item_id, body):
    worker = need_str(body, "worker")

    def fn(state):
        it = find_item(state, item_id)
        if it["status"] != "queued":
            raise Refused(409, f"item is {it['status']}, not waiting")
        it["status"] = "taken"
        it["worker"] = worker
        it["updated_at"] = now_iso()
        return {"item": copy.deepcopy(it)}

    return store.mutate(fn)


def report(store, item_id, body):
    worker = need_str(body, "worker")
    text = body.get("text")
    if not isinstance(text, str):
        raise Refused(400, "text must be a string")
    outcome = body.get("outcome")
    if outcome not in OUTCOMES:
        raise Refused(400, "outcome must be one of: " + ", ".join(OUTCOMES))
    key = need_str(body, "key")

    def fn(state):
        it = find_item(state, item_id)
        if it["report"] is not None:
            if it["report"]["key"] == key:
                return {"ok": True}
            raise Refused(409, "item already has a report")
        if it["status"] != "taken" or it["worker"] != worker:
            raise Refused(409, f"item is not taken by this worker (status {it['status']})")
        stamp = now_iso()
        it["status"] = outcome
        it["updated_at"] = stamp
        it["report"] = {"worker": worker, "text": text, "outcome": outcome,
                        "key": key, "reported_at": stamp}
        return {"ok": True}

    return store.mutate(fn)


def cancel(store, item_id):
    def fn(state):
        it = find_item(state, item_id)
        if it["status"] == "cancelled":
            return {"ok": True}
        if it["status"] not in LIVE:
            raise Refused(409, f"item is already {it['status']}")
        it["status"] = "cancelled"
        it["updated_at"] = now_iso()
        return {"ok": True}

    return store.mutate(fn)


# ---------------------------------------------------------------- HTTP

ITEM_ROUTE = re.compile(r"/api/queue/([^/]+)/(take|report|cancel)")


class Handler(BaseHTTPRequestHandler):
    server_version = "ErrandBoard"
    sys_version = ""

    def do_GET(self):
        self._handle("GET")

    def do_POST(self):
        self._handle("POST")

    def _handle(self, method):
        try:
            path = urlsplit(self.path).path
            self._check_token()
            status, payload = self._route(method, path)
        except Refused as e:
            status, payload = e.status, {"error": e.message}
        except ConfigError as e:
            status, payload = 500, {"error": str(e)}
        except Exception:
            traceback.print_exc()
            status, payload = 500, {"error": "internal error"}
        self._send(status, payload)

    def _check_token(self):
        header = self.headers.get("Authorization", "")
        scheme, _, token = header.partition(" ")
        given = token.strip().encode("utf-8")
        expected = self.server.token.encode("utf-8")
        if scheme.lower() != "bearer" or not hmac.compare_digest(given, expected):
            raise Refused(401, "missing or wrong token")

    def _route(self, method, path):
        store = self.server.store
        if path == "/api/dispatch" and method == "POST":
            return 200, dispatch(store, self.server.tasks_path, self._body())
        if path == "/api/queue" and method == "GET":
            return 200, list_queue(store)
        m = ITEM_ROUTE.fullmatch(path)
        if m and method == "POST":
            item_id, action = m.groups()
            if action == "take":
                return 200, take(store, item_id, self._body())
            if action == "report":
                return 200, report(store, item_id, self._body())
            if action == "cancel":
                return 200, cancel(store, item_id)
        raise Refused(404, "not found")

    def _body(self):
        if self.headers.get("Transfer-Encoding"):
            raise Refused(400, "send the body with Content-Length")
        try:
            length = int(self.headers.get("Content-Length") or 0)
        except ValueError:
            raise Refused(400, "bad Content-Length") from None
        if length < 0:
            raise Refused(400, "bad Content-Length")
        if length > MAX_BODY:
            raise Refused(413, "body too large")
        raw = self.rfile.read(length) if length else b""
        try:
            obj = json.loads(raw.decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError):
            raise Refused(400, "body must be a JSON object") from None
        if not isinstance(obj, dict):
            raise Refused(400, "body must be a JSON object")
        return obj

    def _send(self, status, payload):
        data = json.dumps(payload).encode("utf-8")
        try:
            self.send_response(status)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(data)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(data)
        except OSError:
            pass  # client went away; nothing was changed by this response

    def log_message(self, fmt, *args):
        # Logs method, path and status only. Headers, and so the token, are never logged.
        sys.stderr.write("%s - %s\n" % (self.address_string(), fmt % args))


# ---------------------------------------------------------------- startup

def require_env(name):
    value = os.environ.get(name)
    if not value:
        raise ConfigError(f"environment variable {name} is required")
    return value


def main():
    try:
        port_text = require_env("PORT")
        token = require_env("TOKEN")
        tasks_path = require_env("TASKS")
        data_dir = require_env("DATA")
        try:
            port = int(port_text)
        except ValueError:
            raise ConfigError("PORT must be a number") from None
        if not 0 < port < 65536:
            raise ConfigError("PORT must be between 1 and 65535")

        load_tasks(tasks_path)          # fail fast if the task file is broken
        store = Store(data_dir)         # fail fast if saved state is damaged
    except (ConfigError, OSError) as e:
        print(f"errand-board: {e}", file=sys.stderr)
        return 1

    server = ThreadingHTTPServer(("127.0.0.1", port), Handler)
    server.daemon_threads = True
    server.token = token
    server.store = store
    server.tasks_path = tasks_path
    print(f"errand-board listening on 127.0.0.1:{port}", file=sys.stderr)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
    return 0


if __name__ == "__main__":
    sys.exit(main())
```