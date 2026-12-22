```python
#!/usr/bin/env python3
"""Errand board: hands work to AI agents over HTTP and remembers what they said.

Environment
    PORT   port to listen on (always on 127.0.0.1)
    TOKEN  the bearer token every request must carry
    TASKS  path of the hand-edited JSON list of tasks (only ever read)
    DATA   folder for everything the server keeps

What is kept (format version 1)
    DATA/lock            held while a server is running on this folder
    DATA/items/N.json    one file per queue item: {"version": 1, "item": {...}}
    DATA/items/N.json.tmp  a save that was interrupted; ignored and overwritten

Every change touches exactly one item, and an item is saved by writing a new
file, syncing it, and renaming it over the old one. So a save that stops
halfway leaves the old item or the new one. A file that cannot be understood
stops the server at start-up with a message; it is never skipped, because a
missing item would make its task look as if it had never been dispatched.
"""

import fcntl
import hmac
import json
import math
import os
import re
import sys
import threading
import traceback
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

FORMAT_VERSION = 1

MAX_BODY_BYTES = 1024 * 1024  # largest request body that will be read
MAX_TEXT_CHARS = 50_000       # longest report text
MAX_NAME_CHARS = 200          # longest worker name or report key

WAITING, TAKEN, DONE, FAILED, CANCELLED = "waiting", "taken", "done", "failed", "cancelled"
STATUSES = {WAITING, TAKEN, DONE, FAILED, CANCELLED}
OUTCOMES = {DONE, FAILED}

ITEM_FILE = re.compile(r"([1-9][0-9]*)\.json")


class ApiError(Exception):
    """An answer that is not a success: an HTTP status and a message."""

    def __init__(self, status, message, headers=None):
        super().__init__(message)
        self.status = status
        self.message = message
        self.headers = headers or {}


class StorageDamaged(Exception):
    """Something in DATA cannot be understood. It is reported and left alone."""


def now():
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def fsync_dir(path):
    fd = os.open(path, os.O_RDONLY)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)


# --------------------------------------------------------------------------
# The list of tasks
# --------------------------------------------------------------------------

def clean_name(value):
    """A task id as text, or None. Numbers are accepted: people write `"id": 3`."""
    if isinstance(value, bool):
        return None
    if isinstance(value, int):
        return str(value)
    if isinstance(value, str) and value.strip():
        return value.strip()
    return None


def read_priority(value):
    """A bigger number is more important. Missing means 0; "3" is read as 3."""
    if value is None:
        return 0
    if isinstance(value, str):
        try:
            value = float(value.strip())
        except ValueError:
            raise ValueError("priority must be a number") from None
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value):
        raise ValueError("priority must be a number")
    return value


def load_tasks(path):
    """Read the task list afresh. Returns {id: task} in file order.

    Forgiving about what can only mean one thing: a missing title, priority
    or `after`, a single name where a list was expected, a number used as an
    id. Anything else refuses the whole list and names the entry, because
    choosing work from a list that is only partly understood could run the
    wrong thing.
    """
    def refuse(message):
        return ApiError(409, "the task list cannot be used: " + message)

    try:
        raw = Path(path).read_bytes()
    except OSError as error:
        raise refuse(error.strerror or "it cannot be opened") from None
    try:
        entries = json.loads(raw.decode("utf-8-sig"))
    except (ValueError, RecursionError) as error:
        raise refuse(f"it is not valid JSON ({error})") from None
    if not isinstance(entries, list):
        raise refuse("it must be a JSON list of tasks")

    tasks = {}
    for number, entry in enumerate(entries, 1):
        where = f"entry {number}"
        if not isinstance(entry, dict):
            raise refuse(f"{where} is not an object")
        task_id = clean_name(entry.get("id"))
        if task_id is None:
            raise refuse(f"{where} needs an id")
        where = f"entry {number} (id {task_id!r})"
        if task_id in tasks:
            raise refuse(f"{where} repeats an earlier id")

        prompt = entry.get("prompt")
        if not isinstance(prompt, str) or not prompt.strip():
            raise refuse(f"{where} needs a prompt")

        title = entry.get("title")
        if title is None:
            title = task_id
        elif not isinstance(title, str):
            raise refuse(f"{where}: title must be text")

        try:
            priority = read_priority(entry.get("priority"))
        except ValueError as error:
            raise refuse(f"{where}: {error}") from None

        after = entry.get("after")
        if after is None:
            after = []
        elif not isinstance(after, list):
            after = [after]
        after = [clean_name(name) for name in after]
        if None in after:
            raise refuse(f"{where}: after must be a list of task ids")

        tasks[task_id] = {
            "id": task_id,
            "title": title,
            "prompt": prompt,
            "priority": priority,
            "after": after,
        }
    return tasks


# --------------------------------------------------------------------------
# Request bodies
# --------------------------------------------------------------------------

def need_name(body, field):
    value = body.get(field)
    if not isinstance(value, str) or not value.strip():
        raise ApiError(400, f"{field} is needed, as text")
    if len(value) > MAX_NAME_CHARS:
        raise ApiError(400, f"{field} may be at most {MAX_NAME_CHARS} characters")
    return value


# --------------------------------------------------------------------------
# The board: the queue, its rules, and its storage
# --------------------------------------------------------------------------

class Board:
    def __init__(self, data_dir, tasks_path):
        self.tasks_path = tasks_path
        self.lock = threading.Lock()  # every read and change of self.items
        self.items = {}               # id -> item; items are replaced, never edited
        self.last_id = 0

        data_dir = Path(data_dir)
        self.items_dir = data_dir / "items"
        data_dir.mkdir(parents=True, exist_ok=True)

        # Two servers on one folder could each give the same item to a worker.
        self.lock_file = open(data_dir / "lock", "a")
        try:
            fcntl.flock(self.lock_file, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError:
            raise StorageDamaged(f"{data_dir} is in use by another errand board") from None

        self.items_dir.mkdir(exist_ok=True)
        fsync_dir(data_dir)
        self.load()

    # ---- storage ---------------------------------------------------------

    def load(self):
        for path in sorted(self.items_dir.iterdir()):
            match = ITEM_FILE.fullmatch(path.name)
            if not match:
                continue  # an interrupted save (.tmp) or something not ours
            item = self.read_item_file(path, match.group(1))
            self.items[item["id"]] = item
            self.last_id = max(self.last_id, int(item["id"]))

    @staticmethod
    def read_item_file(path, expected_id):
        try:
            saved = json.loads(path.read_bytes().decode("utf-8"))
        except OSError as error:
            raise StorageDamaged(f"{path}: cannot be read ({error.strerror})") from None
        except (ValueError, RecursionError) as error:
            raise StorageDamaged(f"{path}: not valid JSON ({error})") from None

        if not isinstance(saved, dict):
            raise StorageDamaged(f"{path}: not an object")
        if saved.get("version") != FORMAT_VERSION:
            raise StorageDamaged(
                f"{path}: format version {saved.get('version')!r}, "
                f"this build reads version {FORMAT_VERSION}"
            )
        item = saved.get("item")
        sound = (
            isinstance(item, dict)
            and item.get("id") == expected_id
            and isinstance(item.get("task"), str)
            and isinstance(item.get("prompt"), str)
            and item.get("status") in STATUSES
            and (item.get("worker") is None or isinstance(item.get("worker"), str))
            and isinstance(item.get("messages"), list)
            and all(isinstance(message, dict) for message in item["messages"])
        )
        if not sound:
            raise StorageDamaged(f"{path}: does not hold the item it should")
        return item

    def commit(self, item):
        """Save one item for good, then make it the item in memory."""
        path = self.items_dir / f"{item['id']}.json"
        tmp = self.items_dir / f"{item['id']}.json.tmp"
        # json.dumps escapes everything outside ASCII, so any text an agent
        # sends (even a lone surrogate) is stored and read back unchanged.
        data = json.dumps({"version": FORMAT_VERSION, "item": item}, indent=1).encode("ascii")
        try:
            fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
            with os.fdopen(fd, "wb") as file:
                file.write(data)
                file.flush()
                os.fsync(file.fileno())
            os.replace(tmp, path)
        except OSError as error:
            print(f"save failed: {path}: {error}", file=sys.stderr)
            raise ApiError(500, "could not save; nothing was changed") from None

        # The new version is now the one on disk, so memory must follow it.
        self.items[item["id"]] = item
        self.last_id = max(self.last_id, int(item["id"]))
        try:
            fsync_dir(self.items_dir)
        except OSError as error:
            print(f"save not confirmed: {path}: {error}", file=sys.stderr)
            raise ApiError(500, "saved, but could not confirm it is safe on disk") from None

    # ---- helpers ---------------------------------------------------------

    def in_order(self):
        return sorted(self.items.values(), key=lambda item: int(item["id"]))

    def find(self, item_id):
        item = self.items.get(item_id)
        if item is None:
            raise ApiError(404, f"no item {item_id}")
        return item

    def latest_runs(self):
        """The most recent item for each task id."""
        latest = {}
        for item in self.in_order():
            latest[item["task"]] = item
        return latest

    # ---- the API ---------------------------------------------------------

    def dispatch(self, body):
        with self.lock:
            tasks = load_tasks(self.tasks_path)
            latest = self.latest_runs()

            if "task" in body:
                name = clean_name(body["task"])
                if name is None:
                    raise ApiError(400, "task must be the id of a task")
                task = tasks.get(name)
                if task is None:
                    raise ApiError(404, f"no task {name!r}")
                run = latest.get(name)
                if run is not None and run["status"] in (WAITING, TAKEN):
                    raise ApiError(409, f"task {name!r} is already {run['status']} as item {run['id']}")
            else:
                # Ready: never dispatched, and the latest run of everything it
                # comes after is done. A task counts by its latest run, so
                # redoing a task holds back whatever comes after it.
                ready = [
                    task for task in tasks.values()
                    if task["id"] not in latest
                    and all(dep in latest and latest[dep]["status"] == DONE for dep in task["after"])
                ]
                if not ready:
                    raise ApiError(409, "no task is ready")
                # max() keeps the first of equals: ties go to the earlier entry.
                task = max(ready, key=lambda task: task["priority"])

            item = {
                "id": str(self.last_id + 1),
                "task": task["id"],
                "title": task["title"],
                "prompt": task["prompt"],  # as it was when queued
                "status": WAITING,
                "worker": None,
                "created": now(),
                "taken": None,
                "finished": None,
                "cancelled": None,
                "messages": [],
            }
            self.commit(item)
            return {"id": item["id"], "task": item["task"]}

    def waiting(self):
        with self.lock:
            return {"items": [item for item in self.in_order() if item["status"] == WAITING]}

    def show(self, item_id):
        with self.lock:
            return {"item": self.find(item_id)}

    def take(self, item_id, body):
        worker = need_name(body, "worker")
        with self.lock:
            item = self.find(item_id)
            if item["status"] != WAITING:
                raise ApiError(409, f"item {item_id} is {item['status']}, not waiting")
            taken = dict(item, status=TAKEN, worker=worker, taken=now())
            self.commit(taken)
            return {"item": taken}

    def report(self, item_id, body):
        worker = need_name(body, "worker")

        text = body.get("text")
        if not isinstance(text, str):
            raise ApiError(400, "text is needed, as text")
        if len(text) > MAX_TEXT_CHARS:
            raise ApiError(400, f"text may be at most {MAX_TEXT_CHARS} characters")

        outcome = body.get("outcome")
        if outcome is not None and outcome not in OUTCOMES:
            raise ApiError(400, "outcome must be done or failed")

        key = body.get("key")
        if key is not None:
            key = need_name(body, "key")

        with self.lock:
            item = self.find(item_id)
            if item["worker"] is None:
                raise ApiError(409, f"nobody has taken item {item_id}")
            if item["worker"] != worker:
                raise ApiError(409, f"only the worker who took item {item_id} can report on it")

            if key is not None and any(message.get("key") == key for message in item["messages"]):
                return {"ok": True}  # already heard this one

            message = {"at": now(), "worker": worker, "text": text, "outcome": outcome, "key": key}
            reported = dict(item, messages=item["messages"] + [message])
            # The first outcome stands, and a cancelled item stays cancelled;
            # either way the message itself is kept.
            if outcome is not None and item["status"] == TAKEN:
                reported["status"] = outcome
                reported["finished"] = message["at"]
            self.commit(reported)
            return {"ok": True}

    def cancel(self, item_id):
        with self.lock:
            item = self.find(item_id)
            if item["status"] == CANCELLED:
                return {"ok": True}  # cancelling twice is harmless
            if item["status"] in OUTCOMES:
                raise ApiError(409, f"item {item_id} already finished as {item['status']}")
            self.commit(dict(item, status=CANCELLED, cancelled=now()))
            return {"ok": True}


# --------------------------------------------------------------------------
# HTTP
# --------------------------------------------------------------------------

class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    server_version = "ErrandBoard"
    sys_version = ""
    timeout = 30  # seconds a client may stall before the connection is dropped

    def handle_request(self):
        self.body_consumed = False
        headers = {}
        try:
            self.check_token()
            status, payload = 200, self.route()
        except ApiError as error:
            status, payload, headers = error.status, {"error": error.message}, error.headers
        except (ConnectionError, TimeoutError):
            self.close_connection = True
            return
        except Exception:
            traceback.print_exc()
            status, payload = 500, {"error": "internal error"}
        self.answer(status, payload, headers)

    do_GET = do_POST = do_PUT = do_PATCH = do_DELETE = do_HEAD = do_OPTIONS = handle_request

    def check_token(self):
        scheme, _, given = self.headers.get("Authorization", "").partition(" ")
        given = given.strip().encode("latin-1", "replace")
        if scheme.lower() != "bearer" or not hmac.compare_digest(given, self.server.token):
            raise ApiError(401, "missing or wrong token", {"WWW-Authenticate": "Bearer"})

    def route(self):
        path = self.path.split("?", 1)[0]
        other_methods = []
        for method, pattern, action in ROUTES:
            match = pattern.fullmatch(path)
            if not match:
                continue
            if method == self.command:
                return action(self, *match.groups())
            other_methods.append(method)
        if other_methods:
            allow = ", ".join(other_methods)
            raise ApiError(405, f"{path} takes {allow}", {"Allow": allow})
        raise ApiError(404, "no such path")

    def read_body(self, empty_is_fine=False):
        """The request body as a JSON object."""
        if self.headers.get("Transfer-Encoding"):
            raise ApiError(400, "send the body with a Content-Length")
        length = self.headers.get("Content-Length", "0").strip()
        if not re.fullmatch(r"[0-9]{1,12}", length):
            raise ApiError(400, "Content-Length is not a number")
        length = int(length)
        if length > MAX_BODY_BYTES:
            raise ApiError(413, f"the body may be at most {MAX_BODY_BYTES} bytes")
        raw = self.rfile.read(length)
        if len(raw) < length:
            raise ApiError(400, "the body is shorter than its Content-Length")
        self.body_consumed = True

        if not raw and empty_is_fine:
            return {}
        try:
            body = json.loads(raw.decode("utf-8"))
        except (ValueError, RecursionError):
            raise ApiError(400, "the body is not valid JSON") from None
        if not isinstance(body, dict):
            raise ApiError(400, "the body must be a JSON object")
        return body

    def answer(self, status, payload, headers=None):
        # A body we did not read would be mistaken for the next request.
        request_headers = getattr(self, "headers", None)
        if request_headers is not None and not getattr(self, "body_consumed", False):
            if request_headers.get("Transfer-Encoding") or request_headers.get("Content-Length", "0").strip() != "0":
                self.close_connection = True

        data = json.dumps(payload).encode("ascii") + b"\n"
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        for name, value in (headers or {}).items():
            self.send_header(name, value)
        if self.close_connection:
            self.send_header("Connection", "close")
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(data)

    def send_error(self, code, message=None, explain=None):
        """Requests too broken to route still get a JSON answer."""
        self.close_connection = True
        self.answer(code, {"error": message or "bad request"})

    # ---- one method per row of the API table ------------------------------

    def api_dispatch(self):
        return self.server.board.dispatch(self.read_body())

    def api_queue(self):
        return self.server.board.waiting()

    def api_show(self, item_id):
        return self.server.board.show(item_id)

    def api_take(self, item_id):
        return self.server.board.take(item_id, self.read_body())

    def api_report(self, item_id):
        return self.server.board.report(item_id, self.read_body())

    def api_cancel(self, item_id):
        self.read_body(empty_is_fine=True)  # nothing is needed from it
        return self.server.board.cancel(item_id)


ROUTES = [
    ("POST", re.compile(r"/api/dispatch"), Handler.api_dispatch),
    ("GET", re.compile(r"/api/queue"), Handler.api_queue),
    ("GET", re.compile(r"/api/queue/([0-9]+)"), Handler.api_show),
    ("POST", re.compile(r"/api/queue/([0-9]+)/take"), Handler.api_take),
    ("POST", re.compile(r"/api/queue/([0-9]+)/report"), Handler.api_report),
    ("POST", re.compile(r"/api/queue/([0-9]+)/cancel"), Handler.api_cancel),
]


# --------------------------------------------------------------------------
# Start-up
# --------------------------------------------------------------------------

def main():
    settings = {name: os.environ.get(name, "") for name in ("PORT", "TOKEN", "TASKS", "DATA")}
    missing = [name for name, value in settings.items() if not value]
    if missing:
        sys.exit("errand board: set " + ", ".join(missing))
    if not settings["PORT"].isascii() or not settings["PORT"].isdigit() or int(settings["PORT"]) > 65535:
        sys.exit("errand board: PORT must be a number from 0 to 65535")

    try:
        board = Board(settings["DATA"], settings["TASKS"])
    except StorageDamaged as error:
        sys.exit(f"errand board: not starting, saved data needs a look and was left untouched: {error}")
    except OSError as error:
        sys.exit(f"errand board: cannot use DATA: {error}")

    server = ThreadingHTTPServer(("127.0.0.1", int(settings["PORT"])), Handler)
    server.board = board
    server.token = settings["TOKEN"].encode("utf-8")
    print(f"errand board: listening on 127.0.0.1:{server.server_port}", file=sys.stderr)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
```

This is the whole server in one file, standard library only; I had no way to run it here, so it is untested. It needs Linux or another Unix, because it locks the `DATA` folder so two servers can't share it.

Where the pages left things open, I chose:

- **Priority:** a bigger number is more important, a missing one is 0, and ties go to the earlier entry in the file.
- **Dispatch by name:** it ignores `after`, on the view that naming a task is a deliberate override. A `task` of `null` is a 400 rather than "pick one for me".
- **Done means the latest run:** a task counts as done by its most recent run, so redoing a task holds back whatever comes after it.
- **Slips in the task list:** a missing title, priority or `after`, a single name instead of a list, and numbers used as ids are all accepted. A missing id or prompt, a repeated id or a bad priority refuses the whole list with a 409 naming the entry.
- **Cancelling:** cancelling twice answers `{ ok: true }` and changes nothing. Cancelling an item that already finished is a 409.
- **Report length:** text may be up to 50,000 characters and may be empty; worker names and keys up to 200.
- **Extra status codes:** a body over 1 MiB gets 413, a known path with the wrong method gets 405, and a failed save gets 500.
- **Damaged data:** the server refuses to start and names the file, leaving it untouched. Skipping a damaged item would make its task look never dispatched.