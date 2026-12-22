This is the whole server in one file, `errand_board.py`. I haven't run or tested it, because I had no way to execute code here.

```python
#!/usr/bin/env python3
"""Errand board: hands work to AI agents over HTTP and remembers what they said.

Run it with:

    PORT=8080 TOKEN=secret TASKS=tasks.json DATA=./data python3 errand_board.py

Needs Python 3.10 or later on Linux or macOS.

What is kept in DATA (later builds must go on reading this):

    lock              stops two servers from sharing one folder
    items/N.json      one dispatched piece of work, N = 1, 2, 3, ...
                      {"format": 1, "checksum": SHA-256 of the item, "item": {...}}

The checksum is taken over the item as compact JSON with sorted keys.
An item is only ever replaced whole, so a save is either there or not.
"""

import fcntl
import hashlib
import hmac
import json
import math
import os
import re
import sys
import threading
import traceback
from datetime import datetime, timezone
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

FORMAT = 1

# Limits. Anything longer is refused, never cut short.
MAX_TEXT = 200_000           # characters in one report
MAX_NAME = 1_000             # characters in a worker name or a report key
MAX_BODY = 4 * 1024 * 1024   # bytes in one request
MAX_DISCARD = 32 * 1024 * 1024


class Refusal(Exception):
    """A request that gets an error answer."""

    def __init__(self, message, status=HTTPStatus.CONFLICT):
        super().__init__(message)
        self.status = status


def bad_request(message):
    return Refusal(message, HTTPStatus.BAD_REQUEST)


def not_found(message):
    return Refusal(message, HTTPStatus.NOT_FOUND)


def reject_constant(name):
    """NaN and Infinity are not JSON, although Python would accept them."""
    raise ValueError(f"{name} is not allowed in JSON")


# --- Storage -----------------------------------------------------------------

class DamagedData(Exception):
    pass


def checksum(item):
    text = json.dumps(item, sort_keys=True, separators=(",", ":"))
    return hashlib.sha256(text.encode("ascii")).hexdigest()


def sync_directory(path):
    """Make the names inside a directory survive a power cut."""
    descriptor = os.open(path, os.O_RDONLY)
    try:
        os.fsync(descriptor)
    finally:
        os.close(descriptor)


class Store:
    def __init__(self, data_folder):
        data = Path(data_folder).resolve()
        self.folder = data / "items"
        self.folder.mkdir(parents=True, exist_ok=True)

        # Held open for as long as the server runs.
        self.lock_file = open(data / "lock", "a")
        try:
            fcntl.flock(self.lock_file, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            raise SystemExit(f"Another server is already using {data}")

        # This also settles any rename made just before an earlier crash.
        for directory in (self.folder, *self.folder.parents):
            try:
                sync_directory(directory)
            except PermissionError:
                if directory in (self.folder, data):
                    raise

    def load(self):
        """Every saved item, oldest first. Any damage stops the whole load."""
        items = []
        for path in self.folder.iterdir():
            # Unfinished saves end in ".tmp". Nobody was told they were saved.
            if path.suffix == ".json":
                items.append(self._load_one(path))
        items.sort(key=lambda item: int(item["id"]))
        return {item["id"]: item for item in items}

    def _load_one(self, path):
        try:
            record = json.loads(path.read_bytes())
            if record["format"] != FORMAT:
                raise ValueError(f"unknown format {record['format']!r}")
            item = record["item"]
            if record["checksum"] != checksum(item):
                raise ValueError("checksum does not match")
            if not re.fullmatch(r"[1-9][0-9]*", item["id"]):
                raise ValueError("bad ID")
            if path.name != f"{item['id']}.json":
                raise ValueError("file name does not match the ID inside")
        except (OSError, ValueError, KeyError, TypeError, RecursionError) as error:
            raise DamagedData(f"{path}: {error}") from error
        return item

    def save(self, item):
        """Return only once the item is safely on disk."""
        path = self.folder / f"{item['id']}.json"
        temporary = path.with_name(path.name + ".tmp")
        record = {"format": FORMAT, "checksum": checksum(item), "item": item}

        with open(temporary, "wb") as file:
            file.write(json.dumps(record).encode("ascii"))
            file.flush()
            os.fsync(file.fileno())
        os.replace(temporary, path)

        try:
            sync_directory(self.folder)
        except OSError:
            # Disk and memory may now disagree, and we cannot say which
            # version will survive. Stop, and read the disk again on restart.
            traceback.print_exc()
            os._exit(1)


# --- The list of tasks -------------------------------------------------------

def parse_hand_written_json(text):
    """Parse JSON, forgiving trailing commas."""
    try:
        return json.loads(text, parse_constant=reject_constant)
    except json.JSONDecodeError:
        # Match whole strings first, so commas inside them are left alone.
        without_commas = re.sub(
            r'("(?:\\.|[^"\\])*")|,(?=\s*[\]}])',
            lambda match: match[1] or "",
            text,
        )
        return json.loads(without_commas, parse_constant=reject_constant)


def as_task_id(value):
    """A task ID as a string, or None if it cannot be one."""
    if isinstance(value, int) and not isinstance(value, bool):
        return str(value)
    if isinstance(value, str) and value.strip():
        return value.strip()
    return None


def tidy_task(entry, position):
    """Check one entry, filling in what can be filled in without guessing."""
    where = f"entry {position} of the task list"
    if not isinstance(entry, dict):
        raise ValueError(f"{where} is not an object")

    task_id = as_task_id(entry.get("id"))
    if task_id is None:
        raise ValueError(f"{where} has no usable id")
    where = f"task {task_id!r}"

    prompt = entry.get("prompt")
    if not isinstance(prompt, str) or not prompt.strip():
        raise ValueError(f"{where} has no prompt")

    title = entry.get("title")
    if title is None:
        title = task_id

    priority = entry.get("priority")
    if priority is None:
        priority = 0
    elif isinstance(priority, str):
        priority = float(priority)
    if isinstance(priority, bool) or not isinstance(priority, (int, float)):
        raise ValueError(f"{where} has a priority that is not a number")
    if isinstance(priority, float) and not math.isfinite(priority):
        raise ValueError(f"{where} has a priority that is not a finite number")

    after = entry.get("after")
    if after is None or after == "":
        after = []
    elif not isinstance(after, list):
        after = [after]
    after = [as_task_id(other) for other in after]
    if None in after:
        raise ValueError(f"{where} has an unusable value in 'after'")

    return {"id": task_id, "title": str(title), "prompt": prompt,
            "priority": priority, "after": after}


def read_tasks(path):
    """The tasks by ID, in file order. Read afresh so that edits count."""
    try:
        text = Path(path).read_text(encoding="utf-8-sig")
        entries = parse_hand_written_json(text)
        if not isinstance(entries, list):
            raise ValueError("it is not a list")
        tasks = {}
        for position, entry in enumerate(entries, start=1):
            task = tidy_task(entry, position)
            if task["id"] in tasks:
                raise ValueError(f"two tasks have the id {task['id']!r}")
            tasks[task["id"]] = task
    except (OSError, ValueError, RecursionError) as error:
        raise Refusal(f"cannot read the list of tasks: {error}")
    return tasks


# --- The board ---------------------------------------------------------------

def now():
    return datetime.now(timezone.utc).isoformat()


class Board:
    """The rules. Callers hold `lock`.

    Items are never changed in place: a new version is saved, and only then
    does it take the old one's place in memory.
    """

    def __init__(self, store, tasks_path):
        self.store = store
        self.tasks_path = tasks_path
        self.items = store.load()
        self.lock = threading.Lock()

    def _keep(self, item):
        self.store.save(item)
        self.items[item["id"]] = item

    def find(self, item_id):
        if item_id not in self.items:
            raise not_found("no such item")
        return self.items[item_id]

    def waiting(self):
        return [item for item in self.items.values() if item["status"] == "queued"]

    def dispatch(self, name):
        tasks = read_tasks(self.tasks_path)
        # A task stands where its most recent dispatch stands.
        status = {item["task"]: item["status"] for item in self.items.values()}

        def unfinished(task):
            return [other for other in task["after"] if status.get(other) != "done"]

        if name is None:
            ready = [task for task in tasks.values()
                     if task["id"] not in status and not unfinished(task)]
            if not ready:
                raise Refusal("no task is ready")
            # Among equals, max() picks the one listed first.
            task = max(ready, key=lambda task: task["priority"])
        else:
            if name not in tasks:
                raise not_found("no such task")
            task = tasks[name]
            if status.get(name) in ("queued", "taken"):
                raise Refusal("that task is already dispatched and has not ended")
            if unfinished(task):
                raise Refusal("that task must wait for: " + ", ".join(unfinished(task)))

        newest = max((int(item_id) for item_id in self.items), default=0)
        item = {
            "id": str(newest + 1),
            "task": task["id"],
            "title": task["title"],
            "prompt": task["prompt"],
            "status": "queued",
            "worker": None,
            "created_at": now(),
            "messages": [],
        }
        self._keep(item)
        return item

    def take(self, item_id, worker):
        item = self.find(item_id)
        if item["status"] != "queued":
            raise Refusal(f"that item is not waiting; it is {item['status']}")
        item = {**item, "status": "taken", "worker": worker}
        self._keep(item)
        return item

    def report(self, item_id, worker, text, outcome, key):
        item = self.find(item_id)
        if item["worker"] != worker:
            raise Refusal("only the worker who took this item can report on it")
        if key is not None and any(m["key"] == key for m in item["messages"]):
            return

        message = {"worker": worker, "text": text, "outcome": outcome,
                   "key": key, "at": now()}
        changed = {**item, "messages": [*item["messages"], message]}
        # Only running work can end, so the first outcome (or a cancel) stands.
        if outcome is not None and item["status"] == "taken":
            changed["status"] = outcome
        self._keep(changed)

    def cancel(self, item_id):
        item = self.find(item_id)
        if item["status"] == "cancelled":
            return  # Cancelling twice is fine: it is already what was asked.
        if item["status"] in ("done", "failed"):
            raise Refusal(f"that item has already ended as {item['status']}")
        self._keep({**item, "status": "cancelled"})


# --- HTTP --------------------------------------------------------------------

def parse_object(body):
    try:
        value = json.loads(body.decode("utf-8-sig"), parse_constant=reject_constant)
    except (ValueError, RecursionError):
        raise bad_request("the body is not valid JSON")
    if not isinstance(value, dict):
        raise bad_request("the body must be a JSON object")
    return value


def required_string(body, field, may_be_empty=False, limit=MAX_NAME):
    value = body.get(field)
    if not isinstance(value, str) or (not value and not may_be_empty):
        kind = "a string" if may_be_empty else "a non-empty string"
        raise bad_request(f"'{field}' must be {kind}")
    if len(value) > limit:
        raise Refusal(f"'{field}' is longer than {limit} characters")
    return value


def route(board, method, path, raw_body):
    """Carry out one request and return the answer."""
    if method == "POST" and path == "/api/dispatch":
        body = parse_object(raw_body)
        name = body.get("task")
        if name is not None:
            name = as_task_id(name)
            if name is None:
                raise bad_request("'task' must be a task id")
        with board.lock:
            item = board.dispatch(name)
        return {"id": item["id"], "task": item["task"]}

    if method == "GET" and path == "/api/queue":
        with board.lock:
            return {"items": board.waiting()}

    match = re.fullmatch(r"/api/queue/([^/]+)", path)
    if method == "GET" and match:
        with board.lock:
            return {"item": board.find(match[1])}

    match = re.fullmatch(r"/api/queue/([^/]+)/(take|report|cancel)", path)
    if method != "POST" or not match:
        raise not_found("no such path")
    item_id, action = match.groups()

    if action == "cancel":
        if raw_body.strip():
            parse_object(raw_body)  # Not needed, but must be sound if sent.
        with board.lock:
            board.cancel(item_id)
        return {"ok": True}

    body = parse_object(raw_body)
    worker = required_string(body, "worker")

    if action == "take":
        with board.lock:
            return {"item": board.take(item_id, worker)}

    text = required_string(body, "text", may_be_empty=True, limit=MAX_TEXT)
    outcome = body.get("outcome")
    if outcome not in (None, "done", "failed"):
        raise bad_request("'outcome' must be 'done' or 'failed'")
    key = None if body.get("key") is None else required_string(body, "key")
    with board.lock:
        board.report(item_id, worker, text, outcome, key)
    return {"ok": True}


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    default_request_version = "HTTP/1.0"
    timeout = 30  # A silent client does not hold a thread for ever.

    def handle_request(self):
        # The body is read before answering, even when refusing, so that the
        # client gets the answer rather than a reset connection.
        body, body_problem = b"", None
        try:
            body = self.read_body()
        except Refusal as problem:
            body_problem = problem
        except OSError:
            self.close_connection = True
            return

        try:
            if not self.authorized():
                raise Refusal("missing or wrong token", HTTPStatus.UNAUTHORIZED)
            if body_problem:
                raise body_problem
            path = self.path.split("?", 1)[0]
            answer = route(self.server.board, self.command, path, body)
        except Refusal as refusal:
            self.reply(refusal.status, {"error": str(refusal)})
        except Exception:
            traceback.print_exc()
            self.reply(HTTPStatus.INTERNAL_SERVER_ERROR,
                       {"error": "the server could not do that"})
        else:
            self.reply(HTTPStatus.OK, answer)

    do_GET = do_POST = do_PUT = do_PATCH = handle_request
    do_DELETE = do_HEAD = do_OPTIONS = handle_request

    def authorized(self):
        scheme, _, token = self.headers.get("Authorization", "").partition(" ")
        # Headers arrive decoded as Latin-1; this gets the original bytes back.
        return scheme.lower() == "bearer" and hmac.compare_digest(
            token.encode("latin-1"), self.server.token)

    def read_body(self):
        too_big = Refusal(f"the body is larger than {MAX_BODY} bytes")

        if "chunked" in self.headers.get("Transfer-Encoding", "").lower():
            body = bytearray()
            while True:
                line = self.rfile.readline(1024).split(b";")[0].strip()
                if not re.fullmatch(rb"[0-9a-fA-F]+", line):
                    raise bad_request("broken chunked body")
                size = int(line, 16)
                if size == 0:
                    break
                if len(body) + size > MAX_BODY:
                    raise too_big
                chunk = self.rfile.read(size)
                if len(chunk) != size or self.rfile.readline(3) != b"\r\n":
                    raise bad_request("broken chunked body")
                body += chunk
            while self.rfile.readline(1024) not in (b"\r\n", b"\n", b""):
                pass  # Trailers
            return bytes(body)

        declared = self.headers.get("Content-Length", "0").strip()
        if not re.fullmatch(r"[0-9]{1,18}", declared):
            raise bad_request("bad Content-Length")
        length = int(declared)
        if length > MAX_BODY:
            remaining = min(length, MAX_DISCARD)
            while remaining > 0:
                chunk = self.rfile.read(min(remaining, 65536))
                if not chunk:
                    break
                remaining -= len(chunk)
            raise too_big
        body = self.rfile.read(length)
        if len(body) != length:
            raise bad_request("the body ended early")
        return body

    def reply(self, status, answer):
        data = json.dumps(answer).encode("ascii")
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Connection", "close")
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(data)

    def send_error(self, code, message=None, explain=None):
        """The library's own refusals, kept in JSON too."""
        if code == HTTPStatus.NOT_IMPLEMENTED:
            code = HTTPStatus.NOT_FOUND
        self.reply(code, {"error": message or HTTPStatus(code).phrase})


class Server(ThreadingHTTPServer):
    request_queue_size = 128

    def __init__(self, port, token, board):
        self.token = os.fsencode(token)
        self.board = board
        super().__init__(("127.0.0.1", port), Handler)


def main():
    missing = [n for n in ("PORT", "TOKEN", "TASKS", "DATA") if not os.environ.get(n)]
    if missing:
        sys.exit("Set these environment variables: " + ", ".join(missing))
    port = os.environ["PORT"]
    if not re.fullmatch(r"[0-9]{1,5}", port) or int(port) > 65535:
        sys.exit("PORT must be a number from 0 to 65535")

    try:
        store = Store(os.environ["DATA"])
        board = Board(store, os.environ["TASKS"])
    except DamagedData as error:
        sys.exit(f"Saved data is damaged and has been left as it is:\n  {error}")
    except OSError as error:
        sys.exit(f"Cannot use the data folder: {error}")

    with Server(int(port), os.environ["TOKEN"], board) as server:
        print(f"Errand board on http://127.0.0.1:{server.server_port}", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == "__main__":
    main()
```

Choices I made where the pages left things open:

**Reports and cancelling**
- A report can be up to 200,000 characters. A longer one is refused, not cut short.
- Cancelling twice answers `{ ok: true }`. Cancelling work that is already done or failed is refused.

**The task list**
- These slips are forgiven:
  - trailing commas
  - a byte-order mark
  - numbers used as IDs
  - a single value for `after`
  - a priority written as `"3"`
  - a missing `title`, `priority` or `after`
- A missing ID or prompt, a duplicate ID or a nonsense priority makes the whole list unreadable. The error names the problem.
- A task with a misspelled name in `after` waits, and naming it tells you what it is waiting for.
- If a finished task is dispatched again, tasks that come after it wait for the new run. Work already queued is not pulled back.

**Storage**
- Each piece of work has its own checksummed file, replaced atomically and flushed to disk before the server answers.
- If any file is damaged, the server names it and refuses to start. Carrying on without it could hand out the same work twice.
- A deleted file can't be detected.