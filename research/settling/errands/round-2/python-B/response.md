```python
#!/usr/bin/env python3
"""Errand board: hands tasks to AI agents and remembers what they said.

Run:  PORT=8080 TOKEN=secret TASKS=tasks.json DATA=./data python3 errand_board.py
Needs Python 3.10 or newer on Linux or macOS.

Choices made where the description leaves things open:

* priority: a LOWER number is more important (1 before 2). Ties go to file
  order. A task without a priority goes last.
* A task counts as done when its LATEST dispatch is done.
* Asking for a task by name ignores what it comes after.
* Small slips in the task list that are forgiven: a byte-order mark, a missing
  title, priority or after, a single string for after, a number for an id, a
  number in quotes for priority. Anything that could change which work runs
  (unknown fields such as a misspelt "after", repeated ids or fields) refuses
  the list. An "after" naming a task nobody has done just keeps that task waiting.
* A request body may be up to 1 MiB, which limits the length of a report.
* Cancelling twice answers ok. Cancelling finished work is refused.

Saved data is DATA/state.json: a header line {"format": 1, "sha256": ...}
followed by a JSON list of queue items, oldest first. The checksum covers
every byte after the header line.
"""

import fcntl
import hashlib
import hmac
import json
import math
import os
import sys
import threading
import traceback
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

MAX_BODY = 1024 * 1024
# Larger bodies are read up to here, so the sender can still hear the refusal.
DRAIN_LIMIT = 16 * MAX_BODY
FORMAT = 1
TASK_FIELDS = {"id", "title", "prompt", "priority", "after"}


class Refusal(Exception):
    """A request we answer with an error status and a reason."""

    def __init__(self, message, status=409):
        super().__init__(message)
        self.status = status


# ---------------------------------------------------------------- storage

def fsync_path(path):
    """Force a file, or a folder's list of names, onto the disk."""
    handle = os.open(path, os.O_RDONLY)
    try:
        os.fsync(handle)
    finally:
        os.close(handle)


def make_folder(path):
    """Create a folder and any missing parents so that they survive a crash."""
    if not path.is_dir():
        make_folder(path.parent)
        path.mkdir(exist_ok=True)
        fsync_path(path.parent)


class Store:
    """The queue, held in memory and saved whole on every change.

    Saved items are never edited in place. A change makes a new item and calls
    put(), so memory only changes once the disk has. Callers hold `lock`.
    """

    def __init__(self, folder):
        self.lock = threading.Lock()
        folder = folder.resolve()
        make_folder(folder)
        self.path = folder / "state.json"

        # Two servers sharing a folder would overwrite each other's saves.
        self._lock_file = open(folder / "lock", "a")
        try:
            fcntl.flock(self._lock_file, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            raise SystemExit(f"Another server is already using {folder}")

        try:
            raw = self.path.read_bytes()
        except FileNotFoundError:
            self.items = {}
            self._save(self.items)
        else:
            self.items = self._decode(raw)
            # The last run may have stopped before its final save was flushed.
            fsync_path(self.path)
            fsync_path(folder)
        fsync_path(folder.parent)

    def _decode(self, raw):
        try:
            header_line, _, body = raw.partition(b"\n")
            header = json.loads(header_line)
            if header["format"] != FORMAT:
                raise ValueError(f"unknown format {header['format']!r}")
            if header["sha256"] != hashlib.sha256(body).hexdigest():
                raise ValueError("checksum does not match")
            return {item["id"]: item for item in json.loads(body)}
        except (ValueError, KeyError, TypeError, RecursionError) as error:
            raise SystemExit(
                f"Saved data in {self.path} is damaged or unreadable ({error}). "
                "It has been left untouched."
            )

    def _save(self, items):
        body = json.dumps(list(items.values()), indent=1).encode("ascii")
        header = {"format": FORMAT, "sha256": hashlib.sha256(body).hexdigest()}
        temporary = self.path.with_suffix(".tmp")
        with open(temporary, "wb") as file:
            file.write(json.dumps(header).encode("ascii") + b"\n" + body)
            file.flush()
            os.fsync(file.fileno())
        os.replace(temporary, self.path)
        try:
            fsync_path(self.path.parent)
        except OSError as error:
            # The new version is visible but may not last. Carrying on could
            # confirm things that are not saved, so stop and reload instead.
            print(f"Cannot flush {self.path.parent}: {error}", file=sys.stderr)
            os._exit(1)

    def put(self, item):
        """Add or replace one item. Returns only once it is safely on disk."""
        items = {**self.items, item["id"]: item}
        self._save(items)
        self.items = items

    def find(self, item_id):
        if item_id not in self.items:
            raise Refusal("no such item", 404)
        return self.items[item_id]


# ---------------------------------------------------------------- task list

def unique_fields(pairs):
    fields = dict(pairs)
    if len(fields) != len(pairs):
        names = [name for name, _ in pairs]
        repeated = sorted({name for name in names if names.count(name) > 1})
        raise ValueError(f"repeated field: {', '.join(repeated)}")
    return fields


def task_id(value):
    if isinstance(value, int) and not isinstance(value, bool):
        return str(value)
    if isinstance(value, str) and value.strip():
        return value.strip()
    raise ValueError(f"not a usable task id: {value!r}")


def task_priority(value):
    if value is None:
        return math.inf
    if isinstance(value, str):
        value = float(value)
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise ValueError(f"priority must be a number, not {value!r}")
    if isinstance(value, float) and not math.isfinite(value):
        raise ValueError("priority must be a finite number")
    return value


def parse_task(entry):
    if not isinstance(entry, dict):
        raise ValueError("every task must be an object")
    unknown = set(entry) - TASK_FIELDS
    if unknown:
        raise ValueError(f"unknown field: {', '.join(sorted(unknown))}")

    identifier = task_id(entry.get("id"))
    prompt = entry.get("prompt")
    if not isinstance(prompt, str) or not prompt.strip():
        raise ValueError(f"task {identifier!r} needs a prompt")
    title = entry.get("title")
    if title is None:
        title = identifier
    if not isinstance(title, str):
        raise ValueError(f"task {identifier!r}: title must be text")

    after = entry.get("after")
    if after is None or after == "":
        after = []
    elif not isinstance(after, list):
        after = [after]

    return {
        "id": identifier,
        "title": title,
        "prompt": prompt,
        "priority": task_priority(entry.get("priority")),
        "after": [task_id(other) for other in after],
    }


def read_tasks(path):
    """Read the hand-edited list afresh, as {id: task} in file order."""
    try:
        text = path.read_text(encoding="utf-8-sig")
        entries = json.loads(text, object_pairs_hook=unique_fields)
        if not isinstance(entries, list):
            raise ValueError("the file must hold a list")
        tasks = {}
        for entry in entries:
            task = parse_task(entry)
            if task["id"] in tasks:
                raise ValueError(f"two tasks have the id {task['id']!r}")
            tasks[task["id"]] = task
        return tasks
    except (OSError, ValueError, OverflowError, RecursionError) as error:
        raise Refusal(f"cannot read the list of tasks: {error}")


# ---------------------------------------------------------------- the board

def now():
    return datetime.now(timezone.utc).isoformat()


def text_field(body, name, *, required=True, allow_empty=False):
    value = body.get(name)
    if value is None and not required:
        return None
    if not isinstance(value, str) or not (value or allow_empty):
        raise Refusal(f"'{name}' must be a {'' if allow_empty else 'non-empty '}string", 400)
    return value


class Board:
    def __init__(self, store, tasks_path):
        self.store = store
        self.tasks_path = tasks_path

    def dispatch(self, body):
        wanted = text_field(body, "task", required=False)
        with self.store.lock:
            tasks = read_tasks(self.tasks_path)
            # Items are oldest first, so the latest dispatch of a task wins.
            latest = {item["task"]: item["status"] for item in self.store.items.values()}

            if wanted is None:
                ready = [
                    task for task in tasks.values()
                    if task["id"] not in latest
                    and all(latest.get(other) == "done" for other in task["after"])
                ]
                if not ready:
                    raise Refusal("no task is ready")
                task = min(ready, key=lambda task: task["priority"])
            else:
                if wanted not in tasks:
                    raise Refusal("no such task", 404)
                if latest.get(wanted) in ("waiting", "taken"):
                    raise Refusal(f"task is already {latest[wanted]}")
                task = tasks[wanted]

            # Items are never removed, so this number is always new.
            item_id = str(len(self.store.items) + 1)
            self.store.put({
                "id": item_id,
                "task": task["id"],
                "title": task["title"],
                "prompt": task["prompt"],
                "status": "waiting",
                "worker": None,
                "created": now(),
                "messages": [],
            })
            return {"id": item_id, "task": task["id"]}

    def waiting(self):
        with self.store.lock:
            items = self.store.items.values()
            return {"items": [item for item in items if item["status"] == "waiting"]}

    def show(self, item_id):
        with self.store.lock:
            return {"item": self.store.find(item_id)}

    def take(self, item_id, body):
        worker = text_field(body, "worker")
        with self.store.lock:
            item = self.store.find(item_id)
            if item["status"] != "waiting":
                raise Refusal(f"item is {item['status']}, not waiting")
            item = {**item, "status": "taken", "worker": worker}
            self.store.put(item)
            return {"item": item}

    def report(self, item_id, body):
        worker = text_field(body, "worker")
        text = text_field(body, "text", allow_empty=True)
        key = text_field(body, "key", required=False, allow_empty=True)
        outcome = body.get("outcome")
        if outcome not in (None, "done", "failed"):
            raise Refusal("'outcome' must be 'done' or 'failed'", 400)

        with self.store.lock:
            item = self.store.find(item_id)
            if item["worker"] != worker:
                raise Refusal("only the worker who took this item can report on it")
            if key is not None and any(m["key"] == key for m in item["messages"]):
                return {"ok": True}

            message = {"worker": worker, "text": text, "outcome": outcome,
                       "key": key, "at": now()}
            # Only taken work can finish: the first outcome and a cancel both stand.
            status = item["status"]
            if status == "taken" and outcome:
                status = outcome
            self.store.put({**item, "status": status,
                            "messages": item["messages"] + [message]})
            return {"ok": True}

    def cancel(self, item_id):
        with self.store.lock:
            item = self.store.find(item_id)
            if item["status"] in ("done", "failed"):
                raise Refusal(f"item is already {item['status']}")
            if item["status"] != "cancelled":
                self.store.put({**item, "status": "cancelled"})
            return {"ok": True}


# ---------------------------------------------------------------- HTTP

def json_object(raw):
    try:
        body = json.loads(raw)
    except (ValueError, RecursionError):
        body = None
    if not isinstance(body, dict):
        raise Refusal("the body must be a JSON object", 400)
    return body


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    timeout = 30  # seconds a silent connection is kept

    def __getattr__(self, name):
        # The base class looks for do_GET, do_POST and so on. Sending every
        # method to one place means the token is always checked first.
        if name.startswith("do_"):
            return self.handle_request
        raise AttributeError(name)

    def handle_request(self):
        try:
            raw = self.read_body()
            self.check_token()
            if len(raw) > MAX_BODY:
                raise Refusal(f"the body is longer than {MAX_BODY} bytes")
            self.answer(200, self.route(raw))
        except Refusal as refusal:
            self.answer(refusal.status, {"error": str(refusal)})
        except (ConnectionError, TimeoutError):
            self.close_connection = True
        except Exception:
            traceback.print_exc()
            self.answer(500, {"error": "the server failed; nothing is confirmed"})

    def read_body(self):
        bad = Refusal("the body could not be read", 400)
        if "chunked" in self.headers.get("Transfer-Encoding", "").lower():
            data = bytearray()
            while len(data) <= MAX_BODY:
                try:
                    size = int(self.rfile.readline(1000).split(b";")[0].strip(), 16)
                except ValueError:
                    raise bad
                if size == 0:
                    while self.rfile.readline(1000).strip():
                        pass  # skip trailers
                    break
                if not 0 < size <= DRAIN_LIMIT:
                    raise bad
                chunk = self.rfile.read(size + 2)
                if len(chunk) != size + 2 or not chunk.endswith(b"\r\n"):
                    raise bad
                data += chunk[:-2]
            return bytes(data)

        length = self.headers.get("Content-Length", "0").strip()
        if not (length.isascii() and length.isdigit() and len(length) < 20):
            raise bad
        expected = min(int(length), DRAIN_LIMIT)
        data = self.rfile.read(expected)
        if len(data) != expected:
            raise bad
        return data

    def check_token(self):
        scheme, _, token = self.headers.get("Authorization", "").partition(" ")
        # Headers arrive decoded as Latin-1; this recovers the original bytes.
        given = token.strip().encode("latin-1")
        if scheme.lower() != "bearer" or not hmac.compare_digest(given, self.server.token):
            raise Refusal("missing or wrong token", 401)

    def route(self, raw):
        board = self.server.board
        path = self.path.split("?", 1)[0]
        match self.command, path.split("/"):
            case "POST", ["", "api", "dispatch"]:
                return board.dispatch(json_object(raw))
            case "GET", ["", "api", "queue"]:
                return board.waiting()
            case "GET", ["", "api", "queue", item_id]:
                return board.show(item_id)
            case "POST", ["", "api", "queue", item_id, "take"]:
                return board.take(item_id, json_object(raw))
            case "POST", ["", "api", "queue", item_id, "report"]:
                return board.report(item_id, json_object(raw))
            case "POST", ["", "api", "queue", item_id, "cancel"]:
                if raw:  # cancel needs no body, but a bad one is still refused
                    json_object(raw)
                return board.cancel(item_id)
        raise Refusal("no such path", 404)

    def answer(self, status, content):
        data = json.dumps(content).encode("ascii")
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Connection", "close")
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(data)

    def send_error(self, code, message=None, explain=None):
        # Used by the base class for requests it cannot parse.
        self.answer(code, {"error": message or "bad request"})


class Server(ThreadingHTTPServer):
    daemon_threads = True
    request_queue_size = 128  # many agents may connect at once


def setting(name):
    value = os.environ.get(name)
    if not value:
        raise SystemExit(f"The environment variable {name} must be set")
    return value


def main():
    port, token = setting("PORT"), setting("TOKEN")
    tasks_path, data = Path(setting("TASKS")), Path(setting("DATA"))

    board = Board(Store(data), tasks_path)
    with Server(("127.0.0.1", int(port)), Handler) as server:
        server.board = board
        server.token = os.fsencode(token)
        print(f"Errand board listening on http://127.0.0.1:{server.server_port}", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == "__main__":
    main()
```

I haven't run this code, because I have no way to execute anything in this session.

These are the choices you're most likely to want to change. The rest are listed at the top of the file.

- **Priority:** 1 is more important than 2. The pages don't say which direction it goes, so check this against your task file.
- **Unknown task fields:** a field like `notes` refuses the whole list. This stops a misspelt `after` from silently letting a task run early.
- **Storage:** every change rewrites one checksummed file. That is simple and safe for a small board, but saves will slow down as report history grows. Nothing is ever pruned.