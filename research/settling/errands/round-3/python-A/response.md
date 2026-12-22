I haven't run this: I have no way to execute code here. It needs Python 3.10+ on Linux or macOS, because it uses `fcntl` for locking.

```python
#!/usr/bin/env python3
"""Errand board: hands work to AI agents and remembers what they said.

Run it with four environment variables:

    PORT   the port to listen on, on 127.0.0.1
    TOKEN  the secret every request must carry
    TASKS  the path of the hand-edited JSON list of tasks (only ever read)
    DATA   a folder for what the server keeps

Each dispatch becomes one item, saved as DATA/items/ID.json. IDs count up from
1 and items are never deleted, so a missing number means a file has been lost.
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
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

HOST = "127.0.0.1"
MAX_BODY = 1024 * 1024  # bytes in one request, and so in one report
SOCKET_TIMEOUT = 30  # seconds to wait for a silent client
FORMAT = 1  # raise this if the shape of saved items ever changes

WAITING, TAKEN, DONE, FAILED, CANCELLED = (
    "waiting", "taken", "done", "failed", "cancelled",
)
STATUSES = {WAITING, TAKEN, DONE, FAILED, CANCELLED}
OUTCOMES = {DONE, FAILED}


class Refusal(Exception):
    """A request that gets an error answer instead of what it asked for."""

    def __init__(self, status, message):
        super().__init__(message)
        self.status = status
        self.message = message


def now():
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


# --- The list of tasks -------------------------------------------------------
#
# People edit this file by hand, so slips with one obvious meaning are accepted:
# a missing title, priority or "after", a lone ID instead of a list, a number
# written as text or an ID written as a number. Anything else is refused with
# an explanation, so that a mistake is never quietly skipped.


def clean_id(value):
    """Return a task ID as text, or raise ValueError."""
    if isinstance(value, int) and not isinstance(value, bool):
        return str(value)
    if isinstance(value, str) and value.strip():
        return value.strip()
    raise ValueError("a task ID must be text and not blank")


def clean_priority(value):
    if value is None:
        return 0
    if isinstance(value, int) and not isinstance(value, bool):
        return value
    if isinstance(value, (float, str)):
        try:
            number = float(value)
        except ValueError:
            number = math.nan
        if math.isfinite(number):
            return number
    raise ValueError("priority must be a number")


def clean_after(value):
    if value is None:
        return []
    if not isinstance(value, list):
        value = [value]
    return [clean_id(entry) for entry in value]


def clean_task(entry):
    if not isinstance(entry, dict):
        raise ValueError("it must be an object")
    task_id = clean_id(entry.get("id"))

    prompt = entry.get("prompt")
    if not isinstance(prompt, str) or not prompt.strip():
        raise ValueError("prompt must be text and not blank")

    title = entry.get("title")
    if title is None:
        title = task_id
    if not isinstance(title, str):
        raise ValueError("title must be text")

    return {
        "id": task_id,
        "title": title,
        "prompt": prompt,
        "priority": clean_priority(entry.get("priority")),
        "after": clean_after(entry.get("after")),
    }


def read_tasks(path):
    """Return the tasks as {id: task}, in the order they are written."""
    try:
        entries = json.loads(path.read_bytes().decode("utf-8-sig"))
    except (OSError, ValueError, RecursionError) as error:
        raise Refusal(409, f"The list of tasks cannot be read: {error}")
    if not isinstance(entries, list):
        raise Refusal(409, "The list of tasks cannot be read: it is not a list")

    tasks = {}
    problems = []
    for position, entry in enumerate(entries, start=1):
        try:
            task = clean_task(entry)
            if task["id"] in tasks:
                raise ValueError(f"the ID {task['id']!r} is already used")
            tasks[task["id"]] = task
        except ValueError as error:
            problems.append(f"task number {position}: {error}")
    if problems:
        raise Refusal(
            409, "The list of tasks cannot be read: " + "; ".join(problems)
        )
    return tasks


# --- Storage -----------------------------------------------------------------


class DamagedData(Exception):
    """Saved data that cannot be trusted. It is reported and never changed."""


def sync_folder(folder):
    """Make new and renamed files in a folder survive a power cut."""
    descriptor = os.open(folder, os.O_RDONLY)
    try:
        os.fsync(descriptor)
    finally:
        os.close(descriptor)


def make_folder(folder):
    if folder.is_dir():
        return
    make_folder(folder.parent)
    folder.mkdir()
    sync_folder(folder.parent)


def check_message(message):
    if not isinstance(message, dict):
        raise ValueError("a message is not an object")
    for field in ("worker", "text", "at"):
        if not isinstance(message.get(field), str):
            raise ValueError(f"a message has no proper {field!r}")
    if message.get("outcome") not in (None, DONE, FAILED):
        raise ValueError("a message has an unknown outcome")
    if not isinstance(message.get("key"), (str, type(None))):
        raise ValueError("a message has a key that is not text")


def read_item(path):
    """Read one saved item, or raise ValueError saying what is wrong."""
    saved = json.loads(path.read_bytes())
    if not isinstance(saved, dict) or saved.get("format") != FORMAT:
        raise ValueError("it is not in a format this version knows")
    item = saved.get("item")
    if not isinstance(item, dict):
        raise ValueError("it holds no item")

    for field in ("id", "task", "title", "prompt", "status", "created"):
        if not isinstance(item.get(field), str):
            raise ValueError(f"it has no proper {field!r}")
    if item["id"] != path.stem:
        raise ValueError("its ID does not match its file name")
    if item["status"] not in STATUSES:
        raise ValueError("its status is unknown")

    worker = item.get("worker")
    if not isinstance(worker, (str, type(None))):
        raise ValueError("its worker is not text")
    if item["status"] == WAITING and worker is not None:
        raise ValueError("it is waiting but has a worker")
    if item["status"] in (TAKEN, DONE, FAILED) and worker is None:
        raise ValueError("it was taken but has no worker")

    if not isinstance(item.get("messages"), list):
        raise ValueError("it has no list of messages")
    for message in item["messages"]:
        check_message(message)
    return item


class Storage:
    """Keeps every item in a file of its own."""

    def __init__(self, folder):
        self.folder = folder / "items"
        make_folder(self.folder)

        # Two servers sharing a folder would overwrite each other's work.
        # The lock lasts for as long as this file stays open.
        self.lock_file = open(folder / "lock", "w")
        try:
            fcntl.flock(self.lock_file, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            raise OSError(f"another server is already using {folder}")

        # A server that was killed may have renamed a file without syncing.
        sync_folder(self.folder)

    def load(self):
        """Return every item as {id: item}, oldest first."""
        items = {}
        problems = []
        for path in self.folder.glob("*.json"):
            try:
                items[path.stem] = read_item(path)
            except (OSError, ValueError, RecursionError) as error:
                problems.append(f"{path}: {error}")
                items[path.stem] = None

        expected = [str(number) for number in range(1, len(items) + 1)]
        for item_id in expected:
            if item_id not in items:
                problems.append(f"{self.folder / item_id}.json: it is missing")
        if problems:
            raise DamagedData("\n".join(sorted(problems)))
        return {item_id: items[item_id] for item_id in expected}

    def save(self, item):
        """Save an item. Once this returns, it survives the machine stopping."""
        path = self.folder / f"{item['id']}.json"
        unfinished = self.folder / f"{item['id']}.json.tmp"
        with open(unfinished, "w", encoding="utf-8") as file:
            json.dump({"format": FORMAT, "item": item}, file, indent=2)
            file.flush()
            os.fsync(file.fileno())
        os.replace(unfinished, path)
        sync_folder(self.folder)


# --- The board ---------------------------------------------------------------


def optional(body, field):
    """Return a text field, or None when it is absent or null."""
    value = body.get(field)
    if value is None:
        return None
    if not isinstance(value, str) or not value.strip():
        raise Refusal(400, f"{field!r} must be text and not blank")
    return value


def required(body, field):
    value = optional(body, field)
    if value is None:
        raise Refusal(400, f"{field!r} is needed")
    return value


def unfinished_before(task, states):
    """Return the IDs this task comes after that are not done."""
    return [other for other in task["after"] if states.get(other) != DONE]


class Board:
    """The rules. Callers hold `lock` while they use it.

    Items are never changed in place: a changed copy is saved first and only
    then replaces the old one, so a failed save leaves the board as it was.
    """

    def __init__(self, tasks_path, storage):
        self.tasks_path = tasks_path
        self.storage = storage
        self.items = storage.load()
        self.lock = threading.Lock()

    def keep(self, item):
        self.storage.save(item)
        self.items[item["id"]] = item

    def find(self, item_id):
        if item_id not in self.items:
            raise Refusal(404, f"There is no item {item_id!r}")
        return self.items[item_id]

    def waiting(self):
        return [i for i in self.items.values() if i["status"] == WAITING]

    def task_states(self):
        """Return {task ID: status}. A task's latest dispatch speaks for it."""
        return {item["task"]: item["status"] for item in self.items.values()}

    def dispatch(self, body):
        name = body.get("task")
        if name is not None:
            try:
                name = clean_id(name)
            except ValueError as error:
                raise Refusal(400, f"'task' is not usable: {error}")

        tasks = read_tasks(self.tasks_path)
        states = self.task_states()
        if name is None:
            task = self.best_task(tasks, states)
        else:
            task = self.named_task(name, tasks, states)

        item = {
            "id": str(len(self.items) + 1),
            "task": task["id"],
            "title": task["title"],
            "prompt": task["prompt"],
            "status": WAITING,
            "worker": None,
            "created": now(),
            "messages": [],
        }
        self.keep(item)
        return {"id": item["id"], "task": item["task"]}

    def best_task(self, tasks, states):
        ready = [
            task for task in tasks.values()
            if task["id"] not in states and not unfinished_before(task, states)
        ]
        if not ready:
            raise Refusal(409, "No task is ready")
        # Among equals, max() keeps the one written first in the list.
        return max(ready, key=lambda task: task["priority"])

    def named_task(self, name, tasks, states):
        if name not in tasks:
            raise Refusal(404, f"There is no task {name!r}")
        if states.get(name) in (WAITING, TAKEN):
            raise Refusal(409, f"Task {name!r} is already {states[name]}")

        blockers = [
            repr(other) if other in tasks else f"{other!r} (not in the list)"
            for other in unfinished_before(tasks[name], states)
        ]
        if blockers:
            raise Refusal(
                409,
                f"Task {name!r} comes after tasks that are not done: "
                + ", ".join(blockers),
            )
        return tasks[name]

    def take(self, item, body):
        worker = required(body, "worker")
        if item["status"] != WAITING:
            raise Refusal(409, f"Item {item['id']} is already {item['status']}")
        taken = {**item, "status": TAKEN, "worker": worker}
        self.keep(taken)
        return {"item": taken}

    def report(self, item, body):
        worker = required(body, "worker")
        text = body.get("text")
        if not isinstance(text, str):
            raise Refusal(400, "'text' is needed, and must be text")
        outcome = optional(body, "outcome")
        if outcome is not None and outcome not in OUTCOMES:
            raise Refusal(400, "'outcome' must be 'done' or 'failed'")
        key = optional(body, "key")

        if item["worker"] is None:
            raise Refusal(409, f"Nobody has taken item {item['id']}")
        if item["worker"] != worker:
            raise Refusal(409, f"Another worker took item {item['id']}")
        if key is not None and any(
            message.get("key") == key for message in item["messages"]
        ):
            return {"ok": True}

        message = {
            "at": now(),
            "worker": worker,
            "text": text,
            "outcome": outcome,
            "key": key,
        }
        # Every report is kept, but only the first outcome of an item that is
        # still being worked on decides how it ended.
        ends_now = outcome is not None and item["status"] == TAKEN
        self.keep({
            **item,
            "status": outcome if ends_now else item["status"],
            "messages": [*item["messages"], message],
        })
        return {"ok": True}

    def cancel(self, item):
        if item["status"] in OUTCOMES:
            raise Refusal(409, f"Item {item['id']} is already {item['status']}")
        # Cancelling twice is fine: the caller has what they wanted.
        if item["status"] != CANCELLED:
            self.keep({**item, "status": CANCELLED})
        return {"ok": True}


# --- HTTP --------------------------------------------------------------------


def parse_body(raw):
    """Return the body as a dict. No body at all counts as an empty object."""
    if not raw.strip():
        return {}
    try:
        body = json.loads(raw)
    except (ValueError, RecursionError):
        raise Refusal(400, "The body is not valid JSON")
    if not isinstance(body, dict):
        raise Refusal(400, "The body must be a JSON object")
    return body


def route(board, method, path, raw):
    """Carry out one request and return its answer."""
    match method, path.split("/"):
        case "POST", ["", "api", "dispatch"]:
            return board.dispatch(parse_body(raw))
        case "GET", ["", "api", "queue"]:
            return {"items": board.waiting()}
        case "GET", ["", "api", "queue", item_id]:
            return {"item": board.find(item_id)}
        case "POST", ["", "api", "queue", item_id, "take"]:
            return board.take(board.find(item_id), parse_body(raw))
        case "POST", ["", "api", "queue", item_id, "report"]:
            return board.report(board.find(item_id), parse_body(raw))
        case "POST", ["", "api", "queue", item_id, "cancel"]:
            item = board.find(item_id)
            parse_body(raw)  # nothing in it is needed, but it must be sound
            return board.cancel(item)
    raise Refusal(404, f"There is nothing at {method} {path}")


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    timeout = SOCKET_TIMEOUT

    def respond(self):
        # The body is read even when it will be refused: closing a connection
        # with unread data can stop the client from seeing the answer.
        raw = self.receive_body()
        try:
            self.check_token()
            if raw is None:
                raise Refusal(
                    400, "The body must arrive whole, with a Content-Length"
                )
            if len(raw) > MAX_BODY:
                raise Refusal(409, f"The body is over {MAX_BODY} bytes")
            path = self.path.partition("?")[0]
            with self.server.board.lock:
                answer = route(self.server.board, self.command, path, raw)
            status = 200
        except Refusal as refusal:
            status, answer = refusal.status, {"error": refusal.message}
        except Exception:
            traceback.print_exc()
            status = 500
            answer = {"error": "The server could not do this; see its log"}
        self.answer(status, answer)

    do_GET = do_HEAD = do_POST = do_PUT = do_PATCH = do_DELETE = respond

    def receive_body(self):
        """Return the body, or None if it did not arrive properly.

        A body that is too long comes back cut to just over the limit.
        """
        if "Transfer-Encoding" in self.headers:
            return None
        length = self.headers.get("Content-Length", "0").strip()
        if not length.isdecimal() or len(length) > 15:
            return None
        length = int(length)

        kept = min(length, MAX_BODY + 1)
        raw = self.rfile.read(kept)
        if len(raw) < kept:
            return None
        left = length - kept
        while left > 0:
            chunk = self.rfile.read(min(left, 65536))
            if not chunk:
                break
            left -= len(chunk)
        return raw

    def check_token(self):
        header = self.headers.get("Authorization", "")
        scheme, _, given = header.partition(" ")
        # http.server decodes headers as Latin-1; this gets the bytes back.
        given = given.strip().encode("latin-1", "replace")
        correct = hmac.compare_digest(given, self.server.token.encode("utf-8"))
        if scheme.lower() != "bearer" or not correct:
            raise Refusal(401, "The token is missing or wrong")

    def answer(self, status, answer):
        content = json.dumps(answer).encode("utf-8")
        try:
            self.send_response(status)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(content)))
            self.send_header("Connection", "close")
            self.end_headers()
            if self.command != "HEAD":
                self.wfile.write(content)
        except ConnectionError:
            self.close_connection = True  # the client left before the answer

    def send_error(self, code, message=None, explain=None):
        """Answer requests http.server itself rejects in JSON, not HTML."""
        self.answer(code, {"error": message or HTTPStatus(code).phrase})


class Server(ThreadingHTTPServer):
    daemon_threads = True
    request_queue_size = 128

    def __init__(self, port, token, board):
        self.token = token
        self.board = board
        super().__init__((HOST, port), Handler)


# --- Starting up -------------------------------------------------------------


def setting(name):
    value = os.environ.get(name, "").strip()
    if not value:
        sys.exit(f"Set {name} in the environment.")
    return value


def main():
    port = setting("PORT")
    if not port.isdecimal() or len(port) > 5 or int(port) > 65535:
        sys.exit("PORT must be a number from 0 to 65535.")
    token = setting("TOKEN")
    tasks_path = Path(setting("TASKS")).resolve()
    data_folder = Path(setting("DATA")).resolve()

    try:
        board = Board(tasks_path, Storage(data_folder))
        server = Server(int(port), token, board)
    except DamagedData as damage:
        sys.exit(
            "Some saved data is damaged. Nothing has been changed, and the "
            f"server will not start until it is repaired:\n{damage}"
        )
    except OSError as error:
        sys.exit(f"The server cannot start: {error}")

    print(f"Errand board on http://{HOST}:{server.server_port}", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
```

Save it as, for example, `errand_board.py` and start it with:

`PORT=8080 TOKEN=secret TASKS=tasks.json DATA=data python3 errand_board.py`

Where the pages left something open, I chose:

- **Report length:** a request body can be up to 1 MiB. Anything longer is refused with 409, never cut short.
- **Slips in the task list:**
  - Slips with one obvious meaning are accepted: a missing `title`, `priority` or `after`, a single ID instead of a list, or a number in quotes.
  - Anything else, such as a duplicate ID, a missing prompt or broken JSON, refuses the dispatch and says what to fix.
  - The file is re-read on every dispatch, so edits apply straight away.
- **Cancelling:** cancelling twice answers `{ ok: true }`. Cancelling something already done or failed is a 409.
- **Repeat dispatches:** a task's latest dispatch decides its state. If a done task is sent out again, the tasks after it wait until it is done again.
- **Task names:** naming a task that isn't in the list is a 404. Naming one that is still waiting or taken is a 409.
- **Later outcomes:** once an item has ended, further reports are kept as messages but don't change its status.
- **Equal priority:** the task written first in the list goes first.
- **Damaged data:** the server won't start. It lists the files that are damaged or missing and leaves them as they are.