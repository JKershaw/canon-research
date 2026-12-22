```python
#!/usr/bin/env python3
"""Errand board: hands work to AI agents over HTTP and remembers what they said.

Environment:
    PORT   port to listen on (127.0.0.1 only)
    TOKEN  bearer token every request must carry
    TASKS  path of the hand-edited JSON list of tasks (read, never written)
    DATA   folder for everything the server keeps

Each queue item is kept in its own file, DATA/items/NNNNNNNN.json, shaped
{"format": 1, "item": {...}}. A file is replaced whole (write a temporary file,
fsync, rename, fsync the folder), so a crash leaves the old version or the new.
"""

from __future__ import annotations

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

try:
    import fcntl
except ImportError:  # not a Unix; run without the one-server-per-folder lock
    fcntl = None

FORMAT = 1  # version of the saved item files

MAX_BODY = 2 * 1024 * 1024  # bytes in a request body
MAX_TEXT = 100_000  # characters in one report
MAX_NAME = 200  # characters in a worker name, a key or a task name

WAITING, TAKEN, DONE, FAILED, CANCELLED = "waiting", "taken", "done", "failed", "cancelled"
STATUSES = {WAITING, TAKEN, DONE, FAILED, CANCELLED}
ENDED = {DONE, FAILED, CANCELLED}

ITEM_FILE = re.compile(r"[0-9]+\.json")
DIGITS = re.compile(r"[0-9]+")


# ---------------------------------------------------------------- errors


class ApiError(Exception):
    """Anything that is answered with a status other than 200."""

    def __init__(self, status: int, message: str):
        super().__init__(message)
        self.status = status
        self.message = message


def refusal(message: str) -> ApiError:
    return ApiError(409, message)


def bad_request(message: str) -> ApiError:
    return ApiError(400, message)


def not_found(message: str) -> ApiError:
    return ApiError(404, message)


class Damaged(Exception):
    """Saved data that cannot be trusted. It is reported and left alone."""


# ---------------------------------------------------------------- the list of tasks


def task_name(value) -> str | None:
    """A task id as text. Numbers are forgiven; anything else is not an id."""
    if isinstance(value, bool):
        return None
    if isinstance(value, int):
        return str(value)
    if isinstance(value, str) and value.strip():
        return value.strip()
    return None


def read_priority(value, where: str) -> float:
    if value is None:
        return 0
    if isinstance(value, str):
        try:
            value = float(value)
        except ValueError:
            value = None
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise refusal(f"the list of tasks cannot be read: {where} has a priority that is not a number")
    if isinstance(value, float) and not math.isfinite(value):
        raise refusal(f"the list of tasks cannot be read: {where} has a priority that is not a number")
    return value


def read_after(value, where: str) -> list[str]:
    if value is None:
        return []
    names = [task_name(each) for each in (value if isinstance(value, list) else [value])]
    if None in names:
        raise refusal(f"the list of tasks cannot be read: {where} has an 'after' that is not a list of task ids")
    return list(dict.fromkeys(names))


def read_tasks(path: str) -> list[dict]:
    """Read the hand-edited list afresh. Any problem with it is a refusal.

    Forgiven: a missing priority (0), a priority written as text, a missing
    title (the id), numeric ids, and 'after' that is missing, null or a single
    id. Not forgiven, because guessing could run the wrong work: entries that
    are not objects, missing or repeated ids, and missing prompts.
    """
    try:
        listed = json.loads(Path(path).read_text(encoding="utf-8-sig"))
    except (OSError, ValueError, RecursionError) as problem:
        raise refusal(f"the list of tasks cannot be read: {problem}") from problem
    if not isinstance(listed, list):
        raise refusal("the list of tasks cannot be read: it is not a JSON list")

    tasks: list[dict] = []
    seen: set[str] = set()
    for position, entry in enumerate(listed, start=1):
        where = f"entry {position}"
        if not isinstance(entry, dict):
            raise refusal(f"the list of tasks cannot be read: {where} is not an object")
        name = task_name(entry.get("id"))
        if name is None:
            raise refusal(f"the list of tasks cannot be read: {where} has no usable id")
        where = f"task {name!r}"
        if name in seen:
            raise refusal(f"the list of tasks cannot be read: {where} is listed twice")
        seen.add(name)
        prompt = entry.get("prompt")
        if not isinstance(prompt, str) or not prompt.strip():
            raise refusal(f"the list of tasks cannot be read: {where} has no prompt")
        title = entry.get("title")
        if title is None:
            title = name
        elif not isinstance(title, str):
            raise refusal(f"the list of tasks cannot be read: {where} has a title that is not text")
        tasks.append(
            {
                "id": name,
                "title": title,
                "prompt": prompt,
                "priority": read_priority(entry.get("priority"), where),
                "after": read_after(entry.get("after"), where),
            }
        )
    return tasks


# ---------------------------------------------------------------- storage


def sync_folder(folder: Path) -> None:
    """Make a rename or a new file inside the folder survive a power cut."""
    try:
        handle = os.open(folder, os.O_RDONLY)
    except OSError:
        return  # a platform that cannot open folders
    try:
        os.fsync(handle)
    finally:
        os.close(handle)


def write_whole(path: Path, data: bytes) -> None:
    """Replace the file so that a crash leaves the old or the new version."""
    temporary = path.with_name(path.name + ".tmp")
    with open(temporary, "wb") as file:
        file.write(data)
        file.flush()
        os.fsync(file.fileno())
    os.replace(temporary, path)
    sync_folder(path.parent)


def item_file_name(item_id: str) -> str:
    return f"{int(item_id):08d}.json"


def read_item(path: Path) -> dict:
    try:
        saved = json.loads(path.read_bytes())
    except (OSError, ValueError, RecursionError) as problem:
        raise Damaged(f"{path}: {problem}") from problem
    if not isinstance(saved, dict) or not isinstance(saved.get("format"), int):
        raise Damaged(f"{path}: not a saved item")
    if saved["format"] > FORMAT:
        raise Damaged(f"{path}: saved by a newer build (format {saved['format']})")
    item = saved.get("item")
    sound = (
        isinstance(item, dict)
        and isinstance(item.get("id"), str)
        and DIGITS.fullmatch(item["id"]) is not None
        and item_file_name(item["id"]) == path.name
        and item["id"] == str(int(item["id"]))
        and isinstance(item.get("task"), str)
        and item.get("status") in STATUSES
        and (item.get("worker") is None or isinstance(item["worker"], str))
        and isinstance(item.get("messages"), list)
        and all(isinstance(message, dict) for message in item["messages"])
    )
    if not sound:
        raise Damaged(f"{path}: not a saved item this build understands")
    return item


class Store:
    """Every queue item, in memory and on disk. Disk is written first."""

    def __init__(self, data: Path):
        self.folder = data / "items"
        self.items: dict[str, dict] = {}
        self.broken: str | None = None

    def load(self) -> None:
        self.folder.mkdir(parents=True, exist_ok=True)
        sync_folder(self.folder.parent)
        for path in sorted(self.folder.iterdir()):
            if ITEM_FILE.fullmatch(path.name):  # leftovers of interrupted saves are ignored
                item = read_item(path)
                self.items[item["id"]] = item

    def next_id(self) -> str:
        return str(max((int(item_id) for item_id in self.items), default=0) + 1)

    def save(self, item: dict) -> None:
        """Save one item durably, and only then let the rest of the server see it."""
        if self.broken:
            raise ApiError(500, self.broken)
        data = json.dumps({"format": FORMAT, "item": item}, indent=1).encode("ascii")
        try:
            write_whole(self.folder / item_file_name(item["id"]), data)
        except OSError as problem:
            # Memory and disk may now disagree, so stop answering until a
            # restart has read the truth back from disk.
            self.broken = f"saving failed ({problem}); restart the server once storage is healthy"
            print(f"errand board: {self.broken}", file=sys.stderr)
            raise ApiError(500, self.broken) from problem
        self.items[item["id"]] = item


# ---------------------------------------------------------------- the board


def now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds")


def age(item: dict) -> int:
    return int(item["id"])


class Board:
    """The rules of the Dispatch API. Saved items are replaced, never changed in place."""

    def __init__(self, store: Store, tasks_path: str):
        self.store = store
        self.tasks_path = tasks_path
        self.lock = threading.Lock()

    def find(self, item_id: str) -> dict:
        with self.lock:
            return self._find(item_id)

    def _find(self, item_id: str) -> dict:
        item = self.store.items.get(item_id)
        if item is None:
            raise not_found(f"there is no item {item_id!r}")
        return item

    def waiting(self) -> list[dict]:
        with self.lock:
            items = [item for item in self.store.items.values() if item["status"] == WAITING]
        return sorted(items, key=age)

    def dispatch(self, named: str | None) -> dict:
        with self.lock:
            tasks = read_tasks(self.tasks_path)

            # The state of a task is the state of its most recent dispatch.
            latest: dict[str, dict] = {}
            for item in sorted(self.store.items.values(), key=age):
                latest[item["task"]] = item

            def unfinished(task: dict) -> list[str]:
                return [name for name in task["after"] if latest.get(name, {}).get("status") != DONE]

            if named is None:
                ready = [task for task in tasks if task["id"] not in latest and not unfinished(task)]
                if not ready:
                    raise refusal("no task is ready")
                task = max(ready, key=lambda each: each["priority"])  # ties go to the earlier entry
            else:
                task = next((each for each in tasks if each["id"] == named), None)
                if task is None:
                    raise not_found(f"there is no task {named!r}")
                previous = latest.get(named)
                if previous is not None and previous["status"] not in ENDED:
                    raise refusal(f"task {named!r} is already in the queue as item {previous['id']}")
                if unfinished(task):
                    raise refusal(f"task {named!r} comes after work that is not done: {', '.join(unfinished(task))}")

            item = {
                "id": self.store.next_id(),
                "task": task["id"],
                "title": task["title"],
                "prompt": task["prompt"],
                "status": WAITING,
                "worker": None,
                "created_at": now(),
                "taken_at": None,
                "ended_at": None,
                "messages": [],
            }
            self.store.save(item)
            return {"id": item["id"], "task": item["task"]}

    def take(self, item_id: str, worker: str) -> dict:
        with self.lock:
            item = self._find(item_id)
            if item["worker"] is not None:
                raise refusal(f"item {item_id} has already been taken by {item['worker']!r}")
            if item["status"] != WAITING:
                raise refusal(f"item {item_id} is {item['status']}")
            taken = {**item, "status": TAKEN, "worker": worker, "taken_at": now()}
            self.store.save(taken)
            return taken

    def report(self, item_id: str, worker: str, text: str, outcome: str | None, key: str | None) -> None:
        with self.lock:
            item = self._find(item_id)
            if item["worker"] is None:
                raise refusal(f"nobody has taken item {item_id}")
            if item["worker"] != worker:
                raise refusal(f"item {item_id} was taken by another worker")
            if key is not None and any(message.get("key") == key for message in item["messages"]):
                return  # already heard this one
            at = now()
            message = {"worker": worker, "text": text, "outcome": outcome, "key": key, "at": at}
            reported = {**item, "messages": [*item["messages"], message]}
            # The first outcome stands, and a cancelled item stays cancelled.
            if outcome is not None and item["status"] == TAKEN:
                reported["status"] = outcome
                reported["ended_at"] = at
            self.store.save(reported)

    def cancel(self, item_id: str) -> None:
        with self.lock:
            item = self._find(item_id)
            if item["status"] == CANCELLED:
                return  # cancelling twice changes nothing
            if item["status"] in ENDED:
                raise refusal(f"item {item_id} has already ended as {item['status']}")
            self.store.save({**item, "status": CANCELLED, "ended_at": now()})


# ---------------------------------------------------------------- HTTP


def fields(raw: bytes) -> dict:
    """The JSON object in a request body. An empty body has no fields."""
    if not raw.strip():
        return {}
    try:
        body = json.loads(raw)
    except (ValueError, RecursionError) as problem:
        raise bad_request("the body is not JSON") from problem
    if not isinstance(body, dict):
        raise bad_request("the body is not a JSON object")
    return body


def optional_text(body: dict, name: str, limit: int) -> str | None:
    value = body.get(name)
    if value is None:
        return None
    if not isinstance(value, str) or not value:
        raise bad_request(f"'{name}' must be text that is not empty")
    if len(value) > limit:
        raise bad_request(f"'{name}' is longer than {limit} characters")
    return value


def needed_text(body: dict, name: str, limit: int) -> str:
    value = optional_text(body, name, limit)
    if value is None:
        raise bad_request(f"the body needs '{name}'")
    return value


class Server(ThreadingHTTPServer):
    daemon_threads = True

    def __init__(self, address, board: Board, token: bytes):
        super().__init__(address, Handler)
        self.board = board
        self.token = token


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    server_version = "ErrandBoard/1"
    timeout = 30  # seconds a silent connection may hold a thread
    allow: str | None = None

    def serve(self) -> None:
        try:
            try:
                status, answer = 200, self.answer()
            except ApiError as error:
                status, answer = error.status, {"error": error.message}
            except OSError:
                raise
            except Exception:
                traceback.print_exc()
                status, answer = 500, {"error": "the server tripped over this request"}
            self.reply(status, answer)
        except OSError:  # the client went away or went quiet
            self.close_connection = True

    do_GET = do_POST = do_PUT = do_PATCH = do_DELETE = do_HEAD = do_OPTIONS = serve

    def answer(self) -> dict:
        length = self.body_length()
        if not self.authorised():
            if length is None or length > MAX_BODY:
                self.close_connection = True
            else:
                self.rfile.read(length)
            raise ApiError(401, "this needs 'Authorization: Bearer TOKEN' with the right token")
        if length is None:
            self.close_connection = True
            raise bad_request("the body needs a plain Content-Length")
        if length > MAX_BODY:
            self.close_connection = True
            raise ApiError(413, f"the body is longer than {MAX_BODY} bytes")
        raw = self.rfile.read(length)
        if len(raw) < length:
            self.close_connection = True
            raise bad_request("the body is shorter than its Content-Length")

        board: Board = self.server.board
        if board.store.broken:
            raise ApiError(500, board.store.broken)

        match self.path.split("?", 1)[0].split("/")[1:]:
            case ["api", "dispatch"]:
                self.expect("POST")
                task = fields(raw).get("task")
                if task is None:
                    return board.dispatch(None)
                named = task_name(task)
                if named is None or len(named) > MAX_NAME:
                    raise bad_request("'task' must be the id of a task")
                return board.dispatch(named)
            case ["api", "queue"]:
                self.expect("GET")
                return {"items": board.waiting()}
            case ["api", "queue", item_id]:
                self.expect("GET")
                return {"item": board.find(item_id)}
            case ["api", "queue", item_id, "take"]:
                self.expect("POST")
                board.find(item_id)  # an unknown ID is 404 whatever the body says
                worker = needed_text(fields(raw), "worker", MAX_NAME)
                return {"item": board.take(item_id, worker)}
            case ["api", "queue", item_id, "report"]:
                self.expect("POST")
                board.find(item_id)
                body = fields(raw)
                worker = needed_text(body, "worker", MAX_NAME)
                text = body.get("text")
                if not isinstance(text, str):
                    raise bad_request("the body needs 'text'")
                if len(text) > MAX_TEXT:
                    raise bad_request(f"'text' is longer than {MAX_TEXT} characters")
                outcome = body.get("outcome")
                if outcome not in (None, DONE, FAILED):
                    raise bad_request("'outcome' must be 'done' or 'failed'")
                board.report(item_id, worker, text, outcome, optional_text(body, "key", MAX_NAME))
                return {"ok": True}
            case ["api", "queue", item_id, "cancel"]:
                self.expect("POST")
                board.find(item_id)
                fields(raw)  # nothing is needed, but a body must still be an object
                board.cancel(item_id)
                return {"ok": True}
            case _:
                raise not_found("there is no such path")

    def body_length(self) -> int | None:
        """How many body bytes follow, or None when that cannot be known."""
        if self.headers.get("Transfer-Encoding"):
            return None
        stated = self.headers.get("Content-Length")
        if stated is None:
            return 0
        return int(stated) if DIGITS.fullmatch(stated.strip()) else None

    def authorised(self) -> bool:
        scheme, _, given = self.headers.get("Authorization", "").partition(" ")
        return scheme.lower() == "bearer" and hmac.compare_digest(
            given.encode("latin-1", "replace"), self.server.token
        )

    def expect(self, method: str) -> None:
        if self.command != method:
            self.allow = method
            raise ApiError(405, f"this path answers {method} only")

    def reply(self, status: int, answer: dict) -> None:
        data = json.dumps(answer).encode("ascii")
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        if status == 401:
            self.send_header("WWW-Authenticate", "Bearer")
        if status == 405 and self.allow:
            self.send_header("Allow", self.allow)
        if self.close_connection:
            self.send_header("Connection", "close")
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(data)

    def send_error(self, code, message=None, explain=None):
        """Requests too broken to route still get a JSON answer."""
        self.close_connection = True
        try:
            self.reply(code, {"error": message or "bad request"})
        except OSError:
            pass


# ---------------------------------------------------------------- starting up


def settings() -> tuple[int, bytes, str, Path]:
    def need(name: str) -> str:
        value = os.environ.get(name, "")
        if not value:
            raise ValueError(f"{name} is not set")
        return value

    try:
        port = int(need("PORT"))
    except ValueError as problem:
        raise ValueError(f"PORT is not usable: {problem}") from problem
    if not 0 <= port <= 65535:
        raise ValueError("PORT is not usable: out of range")
    return port, need("TOKEN").encode("utf-8"), need("TASKS"), Path(need("DATA"))


def lock_folder(data: Path):
    """Keep two servers from sharing one DATA folder. Returns the held lock."""
    handle = open(data / "lock", "a")
    if fcntl is not None:
        try:
            fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError:
            handle.close()
            sys.exit(f"errand board: another server is already using {data}")
    return handle


def main() -> None:
    try:
        port, token, tasks_path, data = settings()
    except ValueError as problem:
        sys.exit(f"errand board: {problem}")

    try:
        data.mkdir(parents=True, exist_ok=True)
        held = lock_folder(data)
        store = Store(data)
        store.load()
    except Damaged as problem:
        sys.exit(f"errand board: saved data is damaged and has been left alone: {problem}")
    except OSError as problem:
        sys.exit(f"errand board: cannot use {data}: {problem}")

    try:
        server = Server(("127.0.0.1", port), Board(store, tasks_path), token)
    except OSError as problem:
        sys.exit(f"errand board: cannot listen on 127.0.0.1:{port}: {problem}")

    print(f"errand board: listening on 127.0.0.1:{server.server_address[1]}", file=sys.stderr)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
        held.close()


if __name__ == "__main__":
    main()
```

I have not run this file, since this session has no way to execute code. It needs Python 3.10 or newer.

Where the pages left things open, I chose:

- **Report length:** a report's `text` may be up to 100,000 characters, and worker names and keys up to 200. Anything longer gets a 400 rather than being cut short.
- **Slips in the task list:** a missing priority, a priority written as text, a missing title, numeric ids, and an `after` that is missing or a single id are all forgiven. A missing or repeated id, or a missing prompt, makes the whole list a refusal that names the entry.
- **Cancelling twice:** the second cancel answers 200 `{ ok: true }` and changes nothing. Cancelling an item that already ended as done or failed is a 409.
- **Re-running a finished task:** a task counts as done only if its most recent dispatch is done. Re-dispatching a done task therefore holds back the tasks after it until it finishes again.
- **Damaged data:** if any saved item cannot be read, the server names the file and refuses to start, leaving it untouched. If a save fails while running, it answers 500 until restarted.
- **Statuses outside the page's list:** a wrong method on a known path is 405, a body over 2 MiB is 413, and an unknown task name is 404.