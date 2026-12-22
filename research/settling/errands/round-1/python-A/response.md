I've written the errand board as a single Python file, but I haven't run it. Start it with `PORT=8080 TOKEN=secret TASKS=tasks.json DATA=data python3 errand_board.py`. It needs Linux or macOS because of how it locks and syncs files.

```python
"""Errand board: hands work to AI agents and remembers what they said.

Run with PORT, TOKEN, TASKS (path of the task list) and DATA (a folder) set in
the environment. The task list is edited by hand and only ever read here.

Everything the server remembers is in DATA/board.json:

    {"format": 1, "sha256": "...", "items": [item, ...]}

An item is one dispatch of a task, oldest first, and is never removed:

    id, task, title, prompt, queued_at    copied from the task when dispatched
    state                                 waiting, taken, done, failed, cancelled
    worker, taken_at                      once taken
    report {text, outcome, key, at}       once reported
    cancelled_at                          once cancelled

"sha256" is the hash of json.dumps(items, sort_keys=True).
"""

import fcntl
import hashlib
import hmac
import json
import os
import re
import sys
import threading
import traceback
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit

FORMAT = 1
MAX_BODY = 10 * 1024 * 1024

# The API leaves the wording of "outcome" to the agents. These words mean the
# task is finished; any other is kept word for word and counts as not finished.
SUCCESS_WORDS = {
    "done", "ok", "success", "successful", "succeeded",
    "complete", "completed", "finished", "pass", "passed",
}


class Refusal(Exception):
    """A request that gets an error answer."""

    def __init__(self, status, message):
        super().__init__(message)
        self.status = status


class DamagedData(Exception):
    """Saved data that cannot be trusted."""


def now():
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def parse_json(text):
    """Parse strict JSON, raising ValueError for anything else."""

    def reject(constant):
        raise ValueError(f"{constant} is not valid JSON")

    try:
        return json.loads(text, parse_constant=reject)
    except RecursionError:
        raise ValueError("nested too deeply") from None


# --- The task list -----------------------------------------------------------


def task_id(value, where):
    """Task IDs may be written as text or whole numbers; we compare as text."""
    if isinstance(value, int) and not isinstance(value, bool):
        return str(value)
    if isinstance(value, str) and value:
        return value
    raise ValueError(f"{where} must be text or a whole number")


def read_task(entry, position):
    if not isinstance(entry, dict):
        raise ValueError(f"entry {position} is not an object")
    ident = task_id(entry.get("id"), f"the id of entry {position}")

    prompt = entry.get("prompt")
    if not isinstance(prompt, str) or not prompt.strip():
        raise ValueError(f"task {ident!r} has no prompt")

    title = entry.get("title")
    if title is None:
        title = ident
    if not isinstance(title, str):
        raise ValueError(f"the title of task {ident!r} must be text")

    priority = entry.get("priority")
    if priority is None:
        priority = 0
    if isinstance(priority, bool) or not isinstance(priority, (int, float)):
        raise ValueError(f"the priority of task {ident!r} must be a number")

    after = entry.get("after")
    if after is None or after == "":
        after = []
    if not isinstance(after, list):
        after = [after]
    after = [task_id(value, f"'after' in task {ident!r}") for value in after]

    return {
        "id": ident,
        "title": title,
        "prompt": prompt,
        "priority": priority,
        "after": after,
    }


def read_tasks(path):
    """Return the tasks by ID, in file order. Raises ValueError or OSError."""
    entries = parse_json(path.read_text(encoding="utf-8-sig"))
    if not isinstance(entries, list):
        raise ValueError("it is not a list")
    tasks = {}
    for position, entry in enumerate(entries, start=1):
        task = read_task(entry, position)
        if task["id"] in tasks:
            raise ValueError(f"the id {task['id']!r} is used twice")
        tasks[task["id"]] = task
    return tasks


# --- Storage -----------------------------------------------------------------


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


def checksum(items):
    return hashlib.sha256(json.dumps(items, sort_keys=True).encode()).hexdigest()


class Store:
    """Keeps the items in one file, replaced whole on every save."""

    def __init__(self, folder):
        make_folder(folder)
        self.folder = folder
        self.path = folder / "board.json"
        # Held until the process ends: two servers sharing a folder would
        # overwrite each other's saves.
        self.lock_file = open(folder / "lock", "w")
        try:
            fcntl.flock(self.lock_file, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            sys.exit(f"Another errand board is already using {folder}")

    def load(self):
        try:
            raw = self.path.read_bytes()
        except FileNotFoundError:
            return []  # First run: nothing has been saved yet.
        try:
            saved = parse_json(raw.decode("utf-8"))
        except ValueError as error:
            raise DamagedData(f"it is not valid JSON ({error})") from None
        if not isinstance(saved, dict) or "format" not in saved:
            raise DamagedData("it does not look like an errand board file")
        if saved["format"] != FORMAT:
            raise DamagedData(
                f"it has format {saved['format']!r}, but this build reads {FORMAT}"
            )
        items = saved.get("items")
        if not isinstance(items, list) or saved.get("sha256") != checksum(items):
            raise DamagedData("its contents do not match its checksum")
        return items

    def save(self, items):
        """Return only once the items are safely on disk."""
        content = {"format": FORMAT, "sha256": checksum(items), "items": items}
        temporary = self.folder / "board.json.tmp"
        with open(temporary, "w", encoding="utf-8") as file:
            json.dump(content, file, indent=2)
            file.write("\n")
            file.flush()
            os.fsync(file.fileno())
        os.replace(temporary, self.path)
        sync_folder(self.folder)


# --- The board ---------------------------------------------------------------


def required_text(body, name, allow_empty=False):
    value = body.get(name)
    if not isinstance(value, str) or not (value.strip() or allow_empty):
        raise Refusal(409, f"'{name}' is required and must be text")
    return value


class Board:
    """The rules: what may be dispatched, taken, reported and cancelled."""

    def __init__(self, store, tasks_path):
        self.store = store
        self.tasks_path = tasks_path
        self.lock = threading.Lock()
        self.items = {item["id"]: item for item in store.load()}

    def put(self, item):
        """Save an added or changed item; memory follows only if that worked."""
        items = {**self.items, item["id"]: item}
        self.store.save(list(items.values()))
        self.items = items

    def find(self, item_id):
        if item_id not in self.items:
            raise Refusal(404, f"there is no queue item {item_id!r}")
        return self.items[item_id]

    def last_state(self, task, states):
        """The state of the task's newest item among those in `states`."""
        for item in reversed(self.items.values()):
            if item["task"] == task and item["state"] in states:
                return item["state"]
        return None

    def unmet(self, task):
        """The tasks this one still has to wait for."""
        return [
            needed for needed in task["after"]
            if self.last_state(needed, {"done", "failed"}) != "done"
        ]

    def pick(self, tasks):
        """The highest priority number wins; ties go to the first in the file.

        A failed task is not picked again by itself, or it could loop forever.
        Dispatching it by ID retries it. A cancelled one is ready again.
        """
        ready = [
            task for task in tasks.values()
            if self.last_state(task["id"], {"waiting", "taken", "done", "failed"})
            is None
            and not self.unmet(task)
        ]
        if not ready:
            raise Refusal(409, "no task is ready")
        return max(ready, key=lambda task: task["priority"])

    def choose(self, tasks, wanted):
        """The task asked for by ID, if it may be dispatched now."""
        try:
            wanted = task_id(wanted, "'task'")
        except ValueError as error:
            raise Refusal(409, str(error)) from None
        if wanted not in tasks:
            raise Refusal(404, f"there is no task {wanted!r}")
        state = self.last_state(wanted, {"waiting", "taken"})
        if state:
            raise Refusal(409, f"task {wanted!r} is already {state}")
        unmet = self.unmet(tasks[wanted])
        if unmet:
            raise Refusal(409, f"task {wanted!r} must wait for: {', '.join(unmet)}")
        return tasks[wanted]

    def dispatch(self, body):
        with self.lock:
            try:
                tasks = read_tasks(self.tasks_path)
            except (OSError, ValueError) as error:
                raise Refusal(409, f"the task list cannot be used: {error}") from None
            wanted = body.get("task")
            task = self.pick(tasks) if wanted is None else self.choose(tasks, wanted)
            item = {
                "id": str(len(self.items) + 1),
                "task": task["id"],
                "title": task["title"],
                "prompt": task["prompt"],
                "state": "waiting",
                "queued_at": now(),
            }
            self.put(item)
            return {"id": item["id"], "task": item["task"]}

    def queue(self):
        with self.lock:
            waiting = [i for i in self.items.values() if i["state"] == "waiting"]
            return {"items": waiting}

    def take(self, item_id, body):
        with self.lock:
            item = self.find(item_id)
            worker = required_text(body, "worker")
            if item["state"] == "taken":
                raise Refusal(409, f"already taken by {item['worker']!r}")
            if item["state"] != "waiting":
                raise Refusal(409, f"this item is {item['state']}")
            item = {**item, "state": "taken", "worker": worker, "taken_at": now()}
            self.put(item)
            return {"item": item}

    def report(self, item_id, body):
        with self.lock:
            item = self.find(item_id)
            worker = required_text(body, "worker")
            text = required_text(body, "text", allow_empty=True)
            outcome = required_text(body, "outcome")
            key = required_text(body, "key")

            if item["state"] == "waiting":
                raise Refusal(409, "this item has not been taken")
            if item["state"] == "cancelled":
                raise Refusal(409, "this item was cancelled")
            if item["worker"] != worker:
                raise Refusal(409, f"this item belongs to {item['worker']!r}")
            if "report" in item:
                if item["report"]["key"] == key:
                    return {"ok": True}  # A repeat of the report we have.
                raise Refusal(409, "this item already has a report")

            finished = outcome.strip().lower() in SUCCESS_WORDS
            self.put({
                **item,
                "state": "done" if finished else "failed",
                "report": {
                    "text": text, "outcome": outcome, "key": key, "at": now(),
                },
            })
            return {"ok": True}

    def cancel(self, item_id):
        """Withdraw an item, including one whose worker has gone quiet."""
        with self.lock:
            item = self.find(item_id)
            if item["state"] in ("done", "failed"):
                raise Refusal(409, "this item already has a report")
            if item["state"] != "cancelled":
                self.put({**item, "state": "cancelled", "cancelled_at": now()})
            return {"ok": True}


# --- HTTP --------------------------------------------------------------------


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    timeout = 60  # Seconds before a silent connection is dropped.
    wbufsize = -1  # Send headers and body together.

    def handle_request(self):
        try:
            raw = self.read_body()
            self.check_token()
            status, answer = 200, self.route(raw)
        except Refusal as refusal:
            status, answer = refusal.status, {"error": str(refusal)}
        except ConnectionError:
            self.close_connection = True
            return
        except TimeoutError:
            raise  # The base class closes the connection.
        except Exception:
            traceback.print_exc()
            status = 500
            answer = {"error": "the server could not do this; see its log"}
        self.answer(status, answer)

    do_GET = do_POST = do_PUT = do_PATCH = do_DELETE = do_OPTIONS = handle_request

    def read_body(self):
        """Read the body before anything else, so the connection stays usable.

        When its length is unknown or too great, the connection is closed.
        """
        self.close_connection_after = True
        if "Transfer-Encoding" in self.headers:
            self.check_token()
            raise Refusal(400, "send the body with a Content-Length")
        length = self.headers.get("Content-Length", "0").strip()
        if not re.fullmatch(r"[0-9]{1,15}", length):
            self.check_token()
            raise Refusal(400, "the Content-Length is not a number")
        if int(length) > MAX_BODY:
            self.check_token()
            raise Refusal(409, f"the body is larger than {MAX_BODY} bytes")
        raw = self.rfile.read(int(length))
        if len(raw) < int(length):
            raise ConnectionError("the client stopped halfway")
        self.close_connection_after = False
        return raw

    def check_token(self):
        header = self.headers.get("Authorization", "")
        scheme, _, token = header.partition(" ")
        given = token.strip().encode("latin-1", "replace")
        right = hmac.compare_digest(given, self.server.token.encode("utf-8"))
        if scheme.lower() != "bearer" or not right:
            raise Refusal(401, "missing or wrong token")

    def route(self, raw):
        board = self.server.board
        path = urlsplit(self.path).path
        request = (self.command, path)

        if request == ("GET", "/api/queue"):
            return board.queue()
        if request == ("POST", "/api/dispatch"):
            return board.dispatch(self.json_object(raw))

        match = re.fullmatch(r"/api/queue/([^/]+)/(take|report|cancel)", path)
        if self.command == "POST" and match:
            item_id, action = match.groups()
            if action == "take":
                return board.take(item_id, self.json_object(raw))
            if action == "report":
                return board.report(item_id, self.json_object(raw))
            if raw:  # Cancelling needs no body, but one that is sent must be sound.
                self.json_object(raw)
            return board.cancel(item_id)

        raise Refusal(404, f"there is no {self.command} {path}")

    def json_object(self, raw):
        try:
            body = parse_json(raw.decode("utf-8"))
        except ValueError:
            raise Refusal(400, "the body is not valid JSON") from None
        if not isinstance(body, dict):
            raise Refusal(400, "the body is not a JSON object")
        return body

    def answer(self, status, answer):
        content = json.dumps(answer).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(content)))
        if status == 401:
            self.send_header("WWW-Authenticate", "Bearer")
        if self.close_connection_after:
            self.send_header("Connection", "close")
        self.end_headers()
        self.wfile.write(content)


class Server(ThreadingHTTPServer):
    request_queue_size = 128

    def __init__(self, port, token, board):
        super().__init__(("127.0.0.1", port), Handler)
        self.token = token
        self.board = board


# --- Starting up -------------------------------------------------------------


def setting(name):
    value = os.environ.get(name, "").strip()
    if not value:
        sys.exit(f"Set {name} in the environment")
    return value


def main():
    port_text = setting("PORT")
    if not re.fullmatch(r"[0-9]{1,5}", port_text) or int(port_text) > 65535:
        sys.exit(f"PORT must be a port number, not {port_text!r}")
    token = setting("TOKEN")
    tasks_path = Path(setting("TASKS")).absolute()
    store = Store(Path(setting("DATA")).absolute())

    try:
        board = Board(store, tasks_path)
    except DamagedData as problem:
        sys.exit(
            f"Cannot use {store.path}: {problem}.\n"
            "It has been left exactly as it was. Repair it or restore a copy, "
            "then start again."
        )

    # The list is read afresh for every dispatch, so a mistake here can be
    # fixed while the server runs.
    try:
        read_tasks(tasks_path)
    except (OSError, ValueError) as error:
        print(f"Warning: the task list cannot be used: {error}", file=sys.stderr)

    server = Server(int(port_text), token, board)
    print(
        f"Errand board on http://127.0.0.1:{server.server_port}",
        file=sys.stderr,
    )
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
```

These are the choices I made where the pages were silent:

- **Priority:** the higher number goes first, and ties go to whichever task is listed first. A missing priority counts as 0.
- **Ready:** a task is ready when everything in its `after` has succeeded and it hasn't already been queued, taken or reported on. Asking by name for a task that is blocked or already in progress gets a 409.
- **Outcome:** words like `done`, `ok` or `success` finish a task and unblock the ones after it. Any other word is saved as written and counts as a failure. To change the list, edit `SUCCESS_WORDS`.
- **Failed tasks:** they aren't picked again automatically, since a broken task could loop forever. Dispatch one by ID to retry it.
- **Cancelling:** this also works on an item a worker has already taken, so you can recover from an agent that disappears. The task becomes ready again, and a late report from that agent is refused.
- **Reports:** each item takes one report, and `key` is checked per item. The API page has no request for reading reports, so I didn't add one. You can read them in `DATA/board.json`.
- **Mistakes in the task file:** dispatching is refused with a message saying what is wrong, while the rest of the server keeps working. The file is read again on every dispatch, so your edits apply straight away.
- **Damaged saved data:** the server says what is wrong, leaves the file untouched and won't start.