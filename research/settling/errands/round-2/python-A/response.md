I haven't run this, because I had no way to execute code here. Save it as `errand_board.py` and start it with `PORT=8080 TOKEN=secret TASKS=tasks.json DATA=./data python3 errand_board.py`. It needs Linux or macOS because it uses `fcntl` for file locking.

```python
#!/usr/bin/env python3
"""Errand board: hands work to AI agents and remembers what they said.

Environment:
    PORT   port to listen on, always on 127.0.0.1
    TOKEN  the secret every request carries as "Authorization: Bearer TOKEN"
    TASKS  path of the hand-edited JSON list of tasks (only ever read)
    DATA   folder for everything the server keeps

The list of tasks: [{ id, title, prompt, priority, after }]
    A bigger priority is more important; ties go to the one listed first.
    Small slips are forgiven: a missing title, priority or after, a number used
    as an id, a priority in quotes, a single id for "after" instead of a list.
    Anything that would need a guess (no id, no prompt, the same id twice)
    refuses the whole list and says what to fix.

What is kept, in DATA/items/ID.json, one file for each dispatched item:
    { "format": 1, "sha256": checksum of the item, "item": { ... } }
    Later builds must keep reading format 1. Item IDs count upwards, so their
    order is the order in which the items were dispatched.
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
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

FORMAT = 1
MAX_REPORT_CHARACTERS = 1_000_000
MAX_BODY_BYTES = 16 * 1024 * 1024
OUTCOMES = ("done", "failed")


# ---------------------------------------------------------------- Problems

class Problem(Exception):
    """Something to tell the caller, with the HTTP status that goes with it."""
    status = 500


class BadRequest(Problem):
    status = 400


class Unauthorized(Problem):
    status = 401


class NotFound(Problem):
    status = 404


class Refusal(Problem):
    status = 409


class DamagedData(Exception):
    """Saved data that cannot be trusted. The server will not start on it."""


# ----------------------------------------------------------------- Storage

def sync_folder(path):
    """Make renames and new names inside a folder survive a power cut."""
    descriptor = os.open(path, os.O_RDONLY)
    try:
        os.fsync(descriptor)
    finally:
        os.close(descriptor)


def make_folder(path):
    if path.is_dir():
        return
    make_folder(path.parent)
    path.mkdir(exist_ok=True)
    sync_folder(path.parent)


def checksum(item):
    canonical = json.dumps(item, sort_keys=True, separators=(",", ":"))
    return hashlib.sha256(canonical.encode("ascii")).hexdigest()


class Store:
    """Every item, in memory and on disk.

    Items are never changed in place. A changed copy is saved first and only
    then becomes visible, so nobody is told about something that is not saved.
    """

    def __init__(self, data_folder):
        data_folder = Path(data_folder).resolve()
        self.folder = data_folder / "items"
        make_folder(self.folder)

        # Two servers on one folder could give the same item to two workers.
        self.lock_file = open(data_folder / "lock", "a")
        try:
            fcntl.flock(self.lock_file, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            raise OSError(f"another server is already using {data_folder}") from None

        self.disk_is_uncertain = False
        self.items = self._load()

    def _load(self):
        items, damage = [], []
        for path in self.folder.glob("*.json"):
            try:
                items.append(self._read(path))
            except (OSError, ValueError, KeyError, TypeError, RecursionError) as error:
                damage.append(f"  {path}: {type(error).__name__}: {error}")
        if damage:
            raise DamagedData(
                "Saved data cannot be read. Nothing was changed. "
                "Repair these files or restore them from a backup:\n"
                + "\n".join(sorted(damage))
            )
        items.sort(key=lambda item: int(item["id"]))
        return {item["id"]: item for item in items}

    @staticmethod
    def _read(path):
        record = json.loads(path.read_bytes())
        if record["format"] != FORMAT:
            raise ValueError(f"format {record['format']!r} is not known to this build")
        item = record["item"]
        if record["sha256"] != checksum(item):
            raise ValueError("the checksum does not match the contents")
        if path.name != f"{int(item['id'])}.json":
            raise ValueError("the file name does not match the item inside")
        return item

    def next_id(self):
        return str(max(map(int, self.items), default=0) + 1)

    def save(self, item):
        """Return only when the item is safely on disk."""
        if self.disk_is_uncertain:
            raise OSError("an earlier save could not be confirmed; restart the server")

        path = self.folder / f"{item['id']}.json"
        temporary = path.with_suffix(".tmp")
        record = {"format": FORMAT, "sha256": checksum(item), "item": item}
        with open(temporary, "w", encoding="ascii") as file:
            file.write(json.dumps(record, indent=1) + "\n")
            file.flush()
            os.fsync(file.fileno())
        os.replace(temporary, path)
        try:
            sync_folder(self.folder)
        except OSError:
            # The new version may or may not be there. A restart reads the truth.
            self.disk_is_uncertain = True
            raise
        self.items[item["id"]] = item


# ------------------------------------------------------- The list of tasks

def clean_id(value):
    """An id as text, or "" when it is not usable as one."""
    if isinstance(value, int) and not isinstance(value, bool):
        value = str(value)
    return value.strip() if isinstance(value, str) else ""


def clean_priority(value):
    if value is None:
        return 0
    if isinstance(value, str):
        value = float(value)
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise ValueError("not a number")
    if isinstance(value, float) and not math.isfinite(value):
        raise ValueError("not a finite number")
    return value


def clean_after(value):
    if value is None or value == "":
        return []
    if not isinstance(value, list):
        value = [value]
    names = [clean_id(name) for name in value]
    if not all(names):
        raise ValueError("not a list of ids")
    return names


def clean_task(entry):
    """Return a tidy task, or raise ValueError saying what is wrong."""
    if not isinstance(entry, dict):
        raise ValueError("is not an object")
    task_id = clean_id(entry.get("id"))
    if not task_id:
        raise ValueError('has no usable "id"')
    prompt = entry.get("prompt")
    if not isinstance(prompt, str) or not prompt.strip():
        raise ValueError(f'({task_id}) has no "prompt"')
    try:
        priority = clean_priority(entry.get("priority"))
    except ValueError:
        raise ValueError(f'({task_id}) has a "priority" that is not a number') from None
    try:
        after = clean_after(entry.get("after"))
    except ValueError:
        raise ValueError(f'({task_id}) has an "after" that is not a list of ids') from None
    title = entry.get("title")
    if not isinstance(title, str) or not title.strip():
        title = task_id
    return {
        "id": task_id,
        "title": title,
        "prompt": prompt,
        "priority": priority,
        "after": after,
    }


def read_tasks(path):
    """Return the tasks by id, in the order they are listed."""
    try:
        with open(path, encoding="utf-8-sig") as file:
            entries = json.load(file)
    except (OSError, ValueError, RecursionError) as error:
        raise Refusal(f"The list of tasks cannot be read: {error}") from None
    if not isinstance(entries, list):
        raise Refusal("The list of tasks cannot be read: it is not a JSON list")

    tasks, mistakes = {}, []
    for number, entry in enumerate(entries, start=1):
        try:
            task = clean_task(entry)
            if task["id"] in tasks:
                raise ValueError(f"({task['id']}) uses an id that is already taken")
            tasks[task["id"]] = task
        except ValueError as mistake:
            mistakes.append(f"task {number} {mistake}")
    if mistakes:
        raise Refusal("The list of tasks cannot be read: " + "; ".join(mistakes))
    return tasks


# --------------------------------------------------------------- The board

def now():
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def required_text(body, name):
    value = body.get(name)
    if not isinstance(value, str) or not value.strip():
        raise BadRequest(f'"{name}" must be a string that is not blank')
    return value


def optional_text(body, name):
    """Leaving a field out and sending null mean the same."""
    return None if body.get(name) is None else required_text(body, name)


class Board:
    """The rules. An item is waiting, taken, done, failed or cancelled."""

    def __init__(self, store, tasks_path):
        self.store = store
        self.tasks_path = tasks_path
        self.lock = threading.Lock()  # one request at a time decides and saves

    def _find(self, item_id):
        item = self.store.items.get(item_id)
        if item is None:
            raise NotFound(f"There is no item {item_id}")
        return item

    def dispatch(self, body):
        name = optional_text(body, "task")
        with self.lock:
            tasks = read_tasks(self.tasks_path)
            # Items are in dispatch order, so the latest one of each task wins.
            latest = {item["task"]: item for item in self.store.items.values()}
            if name is None:
                task = self._best_ready(tasks, latest)
            else:
                task = self._by_name(name.strip(), tasks, latest)
            item = {
                "id": self.store.next_id(),
                "task": task["id"],
                "title": task["title"],
                "prompt": task["prompt"],
                "status": "waiting",
                "worker": None,
                "created": now(),
                "messages": [],
            }
            self.store.save(item)
        return {"id": item["id"], "task": item["task"]}

    @staticmethod
    def _by_name(name, tasks, latest):
        """Asking by name overrides "after": somebody has decided."""
        if name not in tasks:
            raise NotFound(f"There is no task {name}")
        previous = latest.get(name)
        if previous and previous["status"] in ("waiting", "taken"):
            raise Refusal(
                f"Task {name} is already {previous['status']} as item {previous['id']}"
            )
        return tasks[name]

    @staticmethod
    def _best_ready(tasks, latest):
        ready, blocked = [], []
        for task in tasks.values():
            if task["id"] in latest:
                continue
            reasons = []
            for name in task["after"]:
                if name in latest:
                    status = latest[name]["status"]
                else:
                    status = "not dispatched" if name in tasks else "not in the list"
                if status != "done":
                    reasons.append(f"{name} ({status})")
            if reasons:
                blocked.append(f"{task['id']} comes after {', '.join(reasons)}")
            else:
                ready.append(task)
        if not ready:
            raise Refusal("; ".join(["No task is ready"] + blocked))
        return max(ready, key=lambda task: task["priority"])  # first one wins ties

    def waiting(self):
        with self.lock:
            items = list(self.store.items.values())
        return {"items": [item for item in items if item["status"] == "waiting"]}

    def show(self, item_id):
        with self.lock:
            return {"item": self._find(item_id)}

    def take(self, item_id, body):
        with self.lock:
            item = self._find(item_id)
            worker = required_text(body, "worker")
            if item["status"] != "waiting":
                raise Refusal(f"Item {item_id} is not waiting, it is {item['status']}")
            item = {**item, "status": "taken", "worker": worker, "taken": now()}
            self.store.save(item)
            return {"item": item}

    def report(self, item_id, body):
        with self.lock:
            item = self._find(item_id)
            worker = required_text(body, "worker")
            text = body.get("text")
            if not isinstance(text, str):
                raise BadRequest('"text" must be a string')
            outcome = optional_text(body, "outcome")
            if outcome is not None and outcome not in OUTCOMES:
                raise BadRequest('"outcome" must be "done" or "failed", or left out')
            key = optional_text(body, "key")

            if item["worker"] is None:
                raise Refusal(f"Nobody has taken item {item_id}")
            if item["worker"] != worker:
                raise Refusal(f"Item {item_id} was taken by another worker")
            if key is not None and any(m["key"] == key for m in item["messages"]):
                return {"ok": True}
            if len(text) > MAX_REPORT_CHARACTERS:
                raise Refusal(
                    f"A report may be at most {MAX_REPORT_CHARACTERS} characters, "
                    f"this one has {len(text)}. Nothing was saved"
                )

            message = {"text": text, "outcome": outcome, "key": key, "at": now()}
            item = {**item, "messages": item["messages"] + [message]}
            # Once done, failed or cancelled, later reports are only kept.
            if outcome is not None and item["status"] == "taken":
                item["status"] = outcome
            self.store.save(item)
            return {"ok": True}

    def cancel(self, item_id):
        with self.lock:
            item = self._find(item_id)
            if item["status"] in OUTCOMES:
                raise Refusal(f"Item {item_id} is already {item['status']}")
            if item["status"] != "cancelled":  # cancelling twice is harmless
                self.store.save({**item, "status": "cancelled", "cancelled": now()})
            return {"ok": True}


# -------------------------------------------------------------------- HTTP

ITEM_PATH = re.compile(r"/api/queue/([^/]+)(?:/(take|report|cancel))?")


def parse_body(raw):
    if not raw.strip():
        return {}  # no body at all: nothing was given
    try:
        body = json.loads(raw)
    except (ValueError, RecursionError):
        raise BadRequest("The body is not valid JSON") from None
    if not isinstance(body, dict):
        raise BadRequest("The body must be a JSON object")
    return body


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    disable_nagle_algorithm = True
    timeout = 60  # seconds a silent connection is kept

    board = None  # both set in main()
    token = b""

    def serve(self):
        try:
            # The body is read even when the token is wrong, so that the answer
            # arrives cleanly; the token still has the first say in the answer.
            try:
                raw = self.read_body()
            finally:
                self.check_token()
            status, answer = 200, self.route(raw)
        except Problem as problem:
            status, answer = problem.status, {"error": str(problem)}
        except (ConnectionError, TimeoutError):
            self.close_connection = True
            return
        except OSError as error:
            traceback.print_exc()
            status, answer = 500, {"error": f"It could not be saved: {error}"}
        except Exception:
            traceback.print_exc()
            status, answer = 500, {"error": "Something went wrong in the server"}
        self.answer(status, answer)

    do_GET = do_POST = do_PUT = do_PATCH = do_DELETE = do_HEAD = do_OPTIONS = serve

    def route(self, raw):
        path = self.path.split("?", 1)[0]
        request = (self.command, path)
        if request == ("POST", "/api/dispatch"):
            return self.board.dispatch(parse_body(raw))
        if request == ("GET", "/api/queue"):
            return self.board.waiting()

        match = ITEM_PATH.fullmatch(path)
        if match:
            item_id, action = match.groups()
            if self.command == "GET" and action is None:
                return self.board.show(item_id)
            if self.command == "POST" and action == "take":
                return self.board.take(item_id, parse_body(raw))
            if self.command == "POST" and action == "report":
                return self.board.report(item_id, parse_body(raw))
            if self.command == "POST" and action == "cancel":
                parse_body(raw)  # needs nothing, but must not be nonsense
                return self.board.cancel(item_id)
        raise NotFound(f"There is no {self.command} {path}")

    def check_token(self):
        header = self.headers.get("Authorization", "")
        scheme, _, given = header.partition(" ")
        given = given.strip().encode("latin-1", "replace")
        if scheme.lower() != "bearer" or not hmac.compare_digest(given, self.token):
            raise Unauthorized("The token is missing or wrong")

    def read_body(self):
        length = self.headers.get("Content-Length", "0").strip()
        if "Transfer-Encoding" in self.headers or not re.fullmatch(r"[0-9]{1,15}", length):
            self.close_connection = True  # no telling where the next request starts
            raise BadRequest("Send the body with a valid Content-Length")
        length = int(length)

        if length > MAX_BODY_BYTES:
            while length > 0:
                chunk = self.rfile.read(min(length, 65536))
                if not chunk:
                    raise ConnectionError("the caller hung up")
                length -= len(chunk)
            raise Refusal(f"A body may be at most {MAX_BODY_BYTES} bytes")

        raw = self.rfile.read(length)
        if len(raw) < length:
            raise ConnectionError("the caller hung up")
        return raw

    def answer(self, status, answer):
        payload = json.dumps(answer).encode("ascii")
        try:
            self.send_response(status)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(payload)))
            if status == 401:
                self.send_header("WWW-Authenticate", "Bearer")
            if self.close_connection:
                self.send_header("Connection", "close")
            self.end_headers()
            if self.command != "HEAD":
                self.wfile.write(payload)
        except (ConnectionError, TimeoutError):
            self.close_connection = True

    def send_error(self, code, message=None, explain=None):
        """Requests too broken to reach serve() get a JSON answer as well."""
        self.close_connection = True
        self.answer(int(code), {"error": message or "The request cannot be understood"})


class Server(ThreadingHTTPServer):
    request_queue_size = 128


# ------------------------------------------------------------------- Start

def main():
    names = ("PORT", "TOKEN", "TASKS", "DATA")
    missing = [name for name in names if not os.environ.get(name, "").strip()]
    if missing:
        sys.exit("Set these in the environment: " + ", ".join(missing))
    port = os.environ["PORT"].strip()
    if not re.fullmatch(r"[0-9]{1,5}", port) or int(port) > 65535:
        sys.exit(f"PORT must be a number from 0 to 65535, not {port!r}")

    try:
        store = Store(os.environ["DATA"])
    except DamagedData as damage:
        sys.exit(str(damage))
    except OSError as error:
        sys.exit(f"The DATA folder cannot be used: {error}")

    Handler.board = Board(store, os.environ["TASKS"])
    Handler.token = os.fsencode(os.environ["TOKEN"].strip())
    try:
        server = Server(("127.0.0.1", int(port)), Handler)
    except OSError as error:
        sys.exit(f"Cannot listen on port {port}: {error}")

    print(f"Errand board on http://127.0.0.1:{server.server_port}", file=sys.stderr)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass  # everything acknowledged is already saved
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
```

These are the choices I made where the pages were open:

- **Priority:** a bigger number is more important, and ties go to the task listed first.
- **Slips in the list:**
  - Harmless ones are forgiven, such as a missing title, priority or `after`, numeric ids, or a single id instead of a list.
  - A missing id, a missing prompt or a duplicate id refuses the whole list with a 409 that names each mistake.
- **Dispatch by name:** this ignores `after`, since someone asked for the task on purpose. An unknown task name is a 404.
- **What counts as done:** a task's latest dispatch decides. If you redo a finished task, the tasks after it wait again until the redo is done.
- **Report length:** up to 1,000,000 characters. Longer reports are refused with a 409 and never cut short.
- **Cancelling:** cancelling twice answers `{ ok: true }`. Cancelling something already done or failed is refused.
- **Damaged data:** the server won't start. It names the damaged files and leaves them untouched. Each saved item carries a checksum, so quiet corruption is caught too.
- **Second server:** another server pointed at the same `DATA` folder is turned away, so an item can't go to two workers.