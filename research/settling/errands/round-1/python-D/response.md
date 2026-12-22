```python
#!/usr/bin/env python3
"""Errand board: hands work to AI agents over HTTP and remembers what they said.

Environment
    PORT   port to listen on (127.0.0.1 only)
    TOKEN  the bearer token every request must carry
    TASKS  path of the hand-edited task list (read on every dispatch, never written)
    DATA   folder for everything the server keeps

Task list (TASKS)
    [{ "id", "title", "prompt", "priority", "after" }]
    id        string or whole number, unique
    prompt    the text handed to the agent
    priority  a number, higher goes first (default 0); ties go to the earlier entry
    after     ids of tasks that must be done first (a list, one id, or absent)

What is kept (DATA/state.json, format version 1)
    { "version": 1, "next_id": N, "items": [item, ...] }
    item: id, task, title, prompt, priority, status, worker, created, taken,
          finished, report
    status: waiting -> taken -> done | failed, or cancelled
    report: { worker, text, outcome, key, at }, what the agent said
    Fields this build does not know about are kept as they are.
"""

import copy
import hmac
import json
import math
import os
import sys
import threading
import traceback
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlsplit

try:
    import fcntl  # only used to stop two servers sharing one DATA folder
except ImportError:  # not available on every platform
    fcntl = None

FORMAT_VERSION = 1
MAX_BODY = 1024 * 1024  # bytes
ACTIVE = ("waiting", "taken")
OUTCOMES = ("done", "failed")
STATUSES = ACTIVE + OUTCOMES + ("cancelled",)


class ApiError(Exception):
    """An answer that is not a success."""

    def __init__(self, status, message, allow=None):
        super().__init__(message)
        self.status = status
        self.message = message
        self.allow = allow


class DamagedData(Exception):
    """The saved state exists but cannot be trusted."""


def now():
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def is_id(value):
    if isinstance(value, bool):
        return False
    return (isinstance(value, str) and value != "") or isinstance(value, int)


def is_number(value):
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return False
    return math.isfinite(value)


# --------------------------------------------------------------------------
# Storage
# --------------------------------------------------------------------------

def check_state(state):
    """Return what is wrong with a loaded state, or None if it is sound."""
    if not isinstance(state, dict):
        return "the top level is not an object"
    version = state.get("version")
    if isinstance(version, bool) or not isinstance(version, int):
        return "there is no version number"
    if version > FORMAT_VERSION:
        return f"it was written by a newer build (format version {version})"
    if version < 1:
        return f"format version {version} is not known"
    next_id = state.get("next_id")
    if isinstance(next_id, bool) or not isinstance(next_id, int) or next_id < 1:
        return "next_id is not a positive whole number"
    items = state.get("items")
    if not isinstance(items, list):
        return "items is not a list"
    seen = set()
    for position, item in enumerate(items, 1):
        where = f"item {position}"
        if not isinstance(item, dict):
            return f"{where} is not an object"
        if not isinstance(item.get("id"), str) or not item["id"]:
            return f"{where} has no id"
        if item["id"] in seen:
            return f"{where} repeats id {item['id']!r}"
        seen.add(item["id"])
        if not is_id(item.get("task")):
            return f"{where} has no task"
        if item.get("status") not in STATUSES:
            return f"{where} has an unknown status"
        if not is_number(item.get("priority", 0)):
            return f"{where} has a priority that is not a number"
        if item.get("report") is not None and not isinstance(item["report"], dict):
            return f"{where} has a report that is not an object"
    return None


class Store:
    """The saved state: one JSON file, replaced whole on every change."""

    def __init__(self, folder):
        self.folder = folder
        self.path = os.path.join(folder, "state.json")
        self.lock = threading.Lock()
        self.state = self._load()

    def _load(self):
        try:
            with open(self.path, "rb") as f:
                raw = f.read()
        except FileNotFoundError:
            # Nothing has ever been saved here. Any other failure to read
            # is raised: unreadable is not the same as empty.
            return {"version": FORMAT_VERSION, "next_id": 1, "items": []}
        try:
            state = json.loads(raw.decode("utf-8"))
        except (ValueError, RecursionError) as error:
            raise DamagedData(f"{self.path} is not valid JSON ({error})")
        problem = check_state(state)
        if problem:
            raise DamagedData(f"{self.path} cannot be used: {problem}")
        return state

    def _save(self, state):
        data = json.dumps(state, indent=2, allow_nan=False).encode("utf-8")
        temporary = self.path + ".tmp"
        with open(temporary, "wb") as f:
            f.write(data)
            f.flush()
            os.fsync(f.fileno())
        os.replace(temporary, self.path)  # old version or new one, never a mixture
        if os.name == "posix":
            # Make the rename itself survive a power cut.
            folder = os.open(self.folder, os.O_RDONLY)
            try:
                os.fsync(folder)
            finally:
                os.close(folder)

    def view(self, reader):
        """Run reader(state) on the current state. It must not change it."""
        with self.lock:
            return reader(self.state)

    def change(self, editor):
        """Run editor(draft) on a copy and save it before anyone is told.

        If the editor raises, nothing changes. One change runs at a time,
        which is what makes "only one worker ever gets it" true.
        """
        with self.lock:
            draft = copy.deepcopy(self.state)
            result = editor(draft)
            if draft != self.state:
                try:
                    self._save(draft)
                except Exception:
                    # We cannot be sure which version reached the disk,
                    # so believe the disk rather than our memory.
                    try:
                        self.state = self._load()
                    except Exception:
                        pass
                    raise
                self.state = draft
            return result


# --------------------------------------------------------------------------
# The task list
# --------------------------------------------------------------------------

def load_tasks(path):
    """Read the hand-edited task list. Returns {str(id): task} in file order."""

    def bad(message):
        return ApiError(500, f"the task list cannot be used: {message}")

    try:
        with open(path, "rb") as f:
            entries = json.loads(f.read().decode("utf-8"))
    except OSError as error:
        raise bad(f"it cannot be read ({error.strerror})")
    except (ValueError, RecursionError) as error:
        raise bad(f"it is not valid JSON ({error})")
    if not isinstance(entries, list):
        raise bad("it is not a list")

    tasks = {}
    for position, entry in enumerate(entries, 1):
        where = f"entry {position}"
        if not isinstance(entry, dict):
            raise bad(f"{where} is not an object")
        task_id = entry.get("id")
        if not is_id(task_id):
            raise bad(f"{where} needs an id that is a string or whole number")
        key = str(task_id)
        if key in tasks:
            raise bad(f"{where} repeats the id {key!r}")
        prompt = entry.get("prompt")
        if not isinstance(prompt, str) or not prompt.strip():
            raise bad(f"{where} ({key!r}) needs a prompt")
        title = entry.get("title")
        if title is None:
            title = ""
        if not isinstance(title, str):
            raise bad(f"{where} ({key!r}) has a title that is not text")
        priority = entry.get("priority")
        if priority is None:
            priority = 0
        if not is_number(priority):
            raise bad(f"{where} ({key!r}) has a priority that is not a number")
        after = entry.get("after")
        if after is None:
            after = []
        elif is_id(after):
            after = [after]
        if not isinstance(after, list) or not all(is_id(a) for a in after):
            raise bad(f"{where} ({key!r}) has an 'after' that is not a list of ids")
        tasks[key] = {
            "id": task_id,
            "title": title,
            "prompt": prompt,
            "priority": priority,
            "after": [str(a) for a in after],
            "order": position,
        }
    return tasks


# --------------------------------------------------------------------------
# What the board does
# --------------------------------------------------------------------------

def find_item(state, item_id):
    for item in state["items"]:
        if item["id"] == item_id:
            return item
    raise ApiError(404, f"there is no queue item {item_id!r}")


def dispatch(state, tasks, wanted):
    history = {}  # task id -> every status its queue items have had
    for item in state["items"]:
        history.setdefault(str(item["task"]), set()).add(item["status"])
    done = {key for key, statuses in history.items() if "done" in statuses}

    def waiting_on(task):
        return [a for a in task["after"] if a not in done]

    if wanted is None:
        # Pick the best task that is ready: never queued before and
        # everything it comes after is done. Failed and cancelled tasks
        # are only retried when asked for by name.
        ready = [
            task for key, task in tasks.items()
            if key not in history and not waiting_on(task)
        ]
        if not ready:
            raise ApiError(409, "no task is ready")
        task = max(ready, key=lambda t: (t["priority"], -t["order"]))
    else:
        key = str(wanted)
        task = tasks.get(key)
        if task is None:
            raise ApiError(404, f"there is no task {key!r}")
        statuses = history.get(key, set())
        if "done" in statuses:
            raise ApiError(409, f"task {key!r} is already done")
        if statuses.intersection(ACTIVE):
            raise ApiError(409, f"task {key!r} is already queued")
        blockers = waiting_on(task)
        if blockers:
            names = ", ".join(repr(b) for b in blockers)
            raise ApiError(409, f"task {key!r} comes after {names}, which is not done")

    item = {
        "id": str(state["next_id"]),
        "task": task["id"],
        "title": task["title"],
        "prompt": task["prompt"],  # copied, so later edits to the file do not change it
        "priority": task["priority"],
        "status": "waiting",
        "worker": None,
        "created": now(),
        "taken": None,
        "finished": None,
        "report": None,
    }
    state["next_id"] += 1
    state["items"].append(item)
    return {"id": item["id"], "task": item["task"]}


def waiting_items(state):
    waiting = [item for item in state["items"] if item["status"] == "waiting"]
    # Most urgent first; the sort keeps dispatch order within a priority.
    waiting.sort(key=lambda item: -item.get("priority", 0))
    return {"items": copy.deepcopy(waiting)}


def take(state, item_id, worker):
    item = find_item(state, item_id)
    if item["status"] == "taken" and item.get("worker") == worker:
        # The same worker asking again (its first answer may have been lost).
        return {"item": copy.deepcopy(item)}
    if item["status"] == "taken":
        raise ApiError(409, "another worker has already taken this item")
    if item["status"] != "waiting":
        raise ApiError(409, f"this item is {item['status']} and cannot be taken")
    item["status"] = "taken"
    item["worker"] = worker
    item["taken"] = now()
    return {"item": copy.deepcopy(item)}


def report(state, item_id, worker, text, outcome, key):
    item = find_item(state, item_id)
    previous = item.get("report")
    if isinstance(previous, dict) and previous.get("key") == key:
        return {"ok": True}  # the same report again: nothing changes
    if item["status"] == "waiting":
        raise ApiError(409, "this item has not been taken")
    if item["status"] != "taken":
        raise ApiError(409, f"this item is already {item['status']}")
    if item.get("worker") != worker:
        raise ApiError(409, "this item was taken by another worker")
    moment = now()
    item["report"] = {
        "worker": worker,
        "text": text,
        "outcome": outcome,
        "key": key,
        "at": moment,
    }
    item["status"] = outcome
    item["finished"] = moment
    return {"ok": True}


def cancel(state, item_id):
    item = find_item(state, item_id)
    if item["status"] == "cancelled":
        return {"ok": True}
    if item["status"] not in ACTIVE:
        raise ApiError(409, f"this item is already {item['status']}")
    item["status"] = "cancelled"
    item["finished"] = now()
    return {"ok": True}


# --------------------------------------------------------------------------
# HTTP
# --------------------------------------------------------------------------

def text_field(body, name, may_be_empty=False):
    value = body.get(name)
    if not isinstance(value, str):
        raise ApiError(400, f"'{name}' must be a string")
    if not value and not may_be_empty:
        raise ApiError(400, f"'{name}' must not be empty")
    return value


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    server_version = "ErrandBoard/1"
    timeout = 30  # seconds a silent client may hold a connection

    def do_GET(self):
        self.respond("GET")

    def do_POST(self):
        self.respond("POST")

    def do_PUT(self):
        self.respond("PUT")

    def do_PATCH(self):
        self.respond("PATCH")

    def do_DELETE(self):
        self.respond("DELETE")

    def respond(self, method):
        self.body_unread = True
        allow = None
        try:
            status, answer = 200, self.answer(method)
        except ApiError as error:
            status, answer, allow = error.status, {"error": error.message}, error.allow
        except Exception:
            traceback.print_exc()
            status, answer = 500, {"error": "the server failed; nothing was changed"}

        data = json.dumps(answer).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        if status == 401:
            self.send_header("WWW-Authenticate", "Bearer")
        if allow:
            self.send_header("Allow", allow)
        if self.body_unread:
            # We answered without reading the body, so the connection
            # cannot be reused safely.
            self.send_header("Connection", "close")
            self.close_connection = True
        self.end_headers()
        self.wfile.write(data)

    def answer(self, method):
        self.check_token()
        action, item_id = self.route(method)
        raw = self.read_body()
        store = self.server.store

        if action == "queue":
            return store.view(waiting_items)

        body = self.parse_body(raw)

        if action == "dispatch":
            wanted = body.get("task")
            if wanted is not None and not is_id(wanted):
                raise ApiError(400, "'task' must be a task id")
            tasks = load_tasks(self.server.tasks_path)
            return store.change(lambda state: dispatch(state, tasks, wanted))

        if action == "take":
            worker = text_field(body, "worker")
            return store.change(lambda state: take(state, item_id, worker))

        if action == "report":
            worker = text_field(body, "worker")
            text = text_field(body, "text", may_be_empty=True)
            key = text_field(body, "key")
            outcome = body.get("outcome")
            if outcome not in OUTCOMES:
                raise ApiError(400, "'outcome' must be \"done\" or \"failed\"")
            return store.change(
                lambda state: report(state, item_id, worker, text, outcome, key)
            )

        # action == "cancel"
        return store.change(lambda state: cancel(state, item_id))

    def check_token(self):
        scheme, _, given = self.headers.get("Authorization", "").partition(" ")
        expected = self.server.token.encode("utf-8")
        matches = hmac.compare_digest(given.strip().encode("utf-8"), expected)
        if scheme.lower() != "bearer" or not matches:
            raise ApiError(401, "a valid bearer token is required")

    def route(self, method):
        """Return (action, item id or None) for this request."""
        parts = urlsplit(self.path).path.split("/")[1:]
        if parts == ["api", "dispatch"]:
            action, item_id, expected = "dispatch", None, "POST"
        elif parts == ["api", "queue"]:
            action, item_id, expected = "queue", None, "GET"
        elif (len(parts) == 4 and parts[:2] == ["api", "queue"]
              and parts[3] in ("take", "report", "cancel")):
            action, item_id, expected = parts[3], parts[2], "POST"
        else:
            raise ApiError(404, "there is nothing at this path")
        if method != expected:
            raise ApiError(405, f"use {expected} here", allow=expected)
        return action, item_id

    def read_body(self):
        if self.headers.get("Transfer-Encoding"):
            raise ApiError(400, "send the body with Content-Length, not chunked")
        length_text = self.headers.get("Content-Length", "0").strip()
        if not (length_text.isascii() and length_text.isdigit()):
            raise ApiError(400, "Content-Length is not a number")
        if len(length_text) > 12 or int(length_text) > MAX_BODY:
            raise ApiError(413, f"the body may be at most {MAX_BODY} bytes")
        length = int(length_text)
        raw = self.rfile.read(length) if length else b""
        if len(raw) != length:
            raise ApiError(400, "the body was shorter than Content-Length")
        self.body_unread = False
        return raw

    def parse_body(self, raw):
        if not raw.strip():
            return {}  # no body at all is read as an empty object
        try:
            body = json.loads(raw.decode("utf-8"))
        except (ValueError, RecursionError):
            raise ApiError(400, "the body is not valid JSON")
        if not isinstance(body, dict):
            raise ApiError(400, "the body must be a JSON object")
        return body


# --------------------------------------------------------------------------
# Starting up
# --------------------------------------------------------------------------

def main():
    missing = [name for name in ("PORT", "TOKEN", "TASKS", "DATA")
               if not os.environ.get(name)]
    if missing:
        sys.exit("errand board: please set " + ", ".join(missing))
    try:
        port = int(os.environ["PORT"])
    except ValueError:
        sys.exit("errand board: PORT must be a number")
    data_folder = os.environ["DATA"]
    tasks_path = os.environ["TASKS"]

    os.makedirs(data_folder, exist_ok=True)

    lock_file = None
    if fcntl is not None:
        # Two servers saving to one folder would overwrite each other.
        lock_file = open(os.path.join(data_folder, "lock"), "a")
        try:
            fcntl.flock(lock_file, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError:
            sys.exit(f"errand board: another server is already using {data_folder}")

    try:
        store = Store(data_folder)
    except DamagedData as error:
        sys.exit(
            f"errand board: saved data is damaged and has been left alone.\n"
            f"  {error}\n"
            f"  Repair or move the file, then start again."
        )

    try:
        load_tasks(tasks_path)
    except ApiError as error:
        # Not fatal: people edit this file by hand and may fix it any moment.
        print(f"errand board: warning: {error.message}", file=sys.stderr)

    server = ThreadingHTTPServer(("127.0.0.1", port), Handler)
    server.store = store
    server.token = os.environ["TOKEN"]
    server.tasks_path = tasks_path
    print(f"errand board: listening on http://127.0.0.1:{port}", file=sys.stderr)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
        if lock_file is not None:
            lock_file.close()


if __name__ == "__main__":
    main()
```

I couldn't run anything in this environment, so the file is untested. Where the pages left things open, I chose:

- **Priority and readiness:** a higher `priority` number goes first, and ties go to the earlier entry in the file. A task is ready when it has never been queued and everything in `after` has been reported `done`.
- **Dispatch by name:** it is refused (409) if the task is already queued, already done, or still waiting on its `after` tasks. Failed and cancelled tasks are retried only when asked for by name, and an unknown task is 404.
- **Outcome:** it must be `"done"` or `"failed"`; anything else is 400, as is a missing `worker`, `text` or `key`.
- **Take:** the same worker asking again gets the item back, in case its first answer was lost. Any other worker gets 409.
- **Report:** only the worker that took the item may report, once. A repeated `key` returns `{ ok: true }` and changes nothing.
- **Cancel:** it works on waiting or taken items, and repeating it is harmless. A finished item gives 409, as does a report on a cancelled one.
- **No timeout on taken items:** if a worker disappears, the item stays taken until someone cancels it and dispatches the task again.
- **Reading reports:** the API has no request for this, so what agents said lives in `DATA/state.json`.
- **Broken task file:** dispatch answers 500 with the reason. The other requests keep working.
- **Damaged saved data:** the server refuses to start, says what is wrong and leaves the file untouched.
- **Extra codes:** I added 405 for the wrong method on a known path and 413 for a body over 1 MiB.
- **Empty body:** it is read as `{}`, so `cancel` and pick-the-best `dispatch` work without one.