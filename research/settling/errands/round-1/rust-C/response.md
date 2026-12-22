```rust
//! Errand board: hands queued tasks to AI agents over HTTP and remembers
//! what they reported.
//!
//! Environment:
//!   PORT   port to listen on, bound to 127.0.0.1
//!   TOKEN  bearer token every request must present
//!   TASKS  hand-edited JSON array of tasks; read only, never written
//!   DATA   folder for the server's own state (queue.json)

use std::collections::HashSet;
use std::env;
use std::fmt::Write as _;
use std::fs::{self, File};
use std::io::{self, BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::process;
use std::sync::{Arc, Mutex, MutexGuard};
use std::thread;
use std::time::Duration;

const QUEUE_FILE: &str = "queue.json";
const QUEUE_VERSION: i64 = 1;
/// A task counts as finished for `after` purposes once reported with this outcome.
const COMPLETE_OUTCOME: &str = "done";
const MAX_HEAD: usize = 16 * 1024;
const MAX_BODY: usize = 64 * 1024;
const MAX_DEPTH: usize = 64;
const IO_TIMEOUT: Duration = Duration::from_secs(10);

fn main() {
    if let Err(message) = run() {
        eprintln!("errand-board: {message}");
        process::exit(1);
    }
}

fn run() -> Result<(), String> {
    let config = Config::from_env()?;
    fs::create_dir_all(&config.data)
        .map_err(|e| format!("cannot create DATA folder {}: {e}", config.data.display()))?;
    // Fail at startup rather than later if the task list is unusable.
    read_tasks(&config.tasks)?;
    let queue_path = config.data.join(QUEUE_FILE);
    let queue = read_queue(&queue_path)?;

    let app = Arc::new(App {
        token: config.token,
        tasks_path: config.tasks,
        queue_path,
        queue: Mutex::new(queue),
    });

    let listener = TcpListener::bind(("127.0.0.1", config.port))
        .map_err(|e| format!("cannot listen on 127.0.0.1:{}: {e}", config.port))?;
    eprintln!("errand-board: listening on 127.0.0.1:{}", config.port);

    for incoming in listener.incoming() {
        match incoming {
            Ok(stream) => {
                let app = Arc::clone(&app);
                if let Err(e) = thread::Builder::new().spawn(move || serve(stream, &app)) {
                    eprintln!("errand-board: cannot start a thread: {e}");
                }
            }
            Err(e) => eprintln!("errand-board: accept failed: {e}"),
        }
    }
    Ok(())
}

// ---------------------------------------------------------------- config

struct Config {
    port: u16,
    token: String,
    tasks: PathBuf,
    data: PathBuf,
}

impl Config {
    fn from_env() -> Result<Self, String> {
        let port = required_env("PORT")?
            .parse::<u16>()
            .map_err(|_| "PORT must be a number from 0 to 65535".to_string())?;
        Ok(Config {
            port,
            token: required_env("TOKEN")?,
            tasks: PathBuf::from(required_env("TASKS")?),
            data: PathBuf::from(required_env("DATA")?),
        })
    }
}

fn required_env(name: &str) -> Result<String, String> {
    match env::var(name) {
        Ok(value) if !value.is_empty() => Ok(value),
        _ => Err(format!("environment variable {name} is not set")),
    }
}

// ---------------------------------------------------------------- app state

struct App {
    token: String,
    tasks_path: PathBuf,
    queue_path: PathBuf,
    queue: Mutex<Queue>,
}

impl App {
    fn lock(&self) -> MutexGuard<'_, Queue> {
        // Every mutation is applied to a copy and swapped in only after it is
        // saved, so a poisoned lock still guards consistent data.
        self.queue.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    /// The task file is re-read on every dispatch so hand edits take effect.
    fn load_tasks(&self) -> Result<Vec<Task>, Failure> {
        read_tasks(&self.tasks_path).map_err(|message| {
            eprintln!("errand-board: {message}");
            Failure::new(500, "the task file could not be read; it was left as it is")
        })
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum State {
    Waiting,
    Taken,
    Done,
    Cancelled,
}

impl State {
    fn name(self) -> &'static str {
        match self {
            State::Waiting => "waiting",
            State::Taken => "taken",
            State::Done => "done",
            State::Cancelled => "cancelled",
        }
    }

    fn parse(s: &str) -> Option<State> {
        match s {
            "waiting" => Some(State::Waiting),
            "taken" => Some(State::Taken),
            "done" => Some(State::Done),
            "cancelled" => Some(State::Cancelled),
            _ => None,
        }
    }
}

#[derive(Clone)]
struct Item {
    id: u64,
    task: String,
    title: String,
    prompt: String,
    priority: i64,
    state: State,
    worker: Option<String>,
    outcome: Option<String>,
    text: Option<String>,
    key: Option<String>,
}

#[derive(Clone, Default)]
struct Queue {
    next: u64,
    items: Vec<Item>,
}

struct Task {
    id: String,
    title: String,
    prompt: String,
    priority: i64,
    after: Vec<String>,
}

// ---------------------------------------------------------------- errors

#[derive(Debug)]
struct Failure {
    status: u16,
    message: String,
}

impl Failure {
    fn new(status: u16, message: impl Into<String>) -> Self {
        Failure { status, message: message.into() }
    }
}

type Reply = Result<(u16, Json), Failure>;

// ---------------------------------------------------------------- HTTP

struct Request {
    method: String,
    path: String,
    headers: Vec<(String, String)>,
    body: Vec<u8>,
}

struct Response {
    status: u16,
    body: String,
}

fn serve(mut stream: TcpStream, app: &App) {
    let _ = stream.set_read_timeout(Some(IO_TIMEOUT));
    let _ = stream.set_write_timeout(Some(IO_TIMEOUT));
    let response = match read_request(&stream) {
        Ok(Some(request)) => route(app, &request),
        Ok(None) => return,
        Err(failure) => to_response(Err(failure)),
    };
    let _ = write_response(&mut stream, &response);
}

fn read_request(stream: &TcpStream) -> Result<Option<Request>, Failure> {
    let limit = (MAX_HEAD + MAX_BODY) as u64;
    let mut reader = BufReader::new(Read::take(stream, limit));
    let mut line = String::new();
    let mut head = 0usize;

    if read_line_capped(&mut reader, &mut line, &mut head)? == 0 {
        return Ok(None); // closed before sending anything
    }
    let mut parts = line.split_whitespace();
    let (Some(method), Some(target), Some(version), None) =
        (parts.next(), parts.next(), parts.next(), parts.next())
    else {
        return Err(Failure::new(400, "malformed request line"));
    };
    if !version.starts_with("HTTP/1.") {
        return Err(Failure::new(400, "unsupported HTTP version"));
    }

    let mut headers = Vec::new();
    loop {
        if read_line_capped(&mut reader, &mut line, &mut head)? == 0 {
            return Err(Failure::new(400, "connection closed inside the headers"));
        }
        let text = line.trim_end_matches(|c: char| c == '\r' || c == '\n');
        if text.is_empty() {
            break;
        }
        let Some((name, value)) = text.split_once(':') else {
            return Err(Failure::new(400, "malformed header"));
        };
        headers.push((name.trim().to_ascii_lowercase(), value.trim().to_string()));
    }

    if headers.iter().any(|(k, _)| k == "transfer-encoding") {
        return Err(Failure::new(501, "transfer encodings are not supported"));
    }
    let length = match header(&headers, "content-length") {
        None => 0,
        Some(v) => v
            .parse::<usize>()
            .map_err(|_| Failure::new(400, "invalid Content-Length"))?,
    };
    if length > MAX_BODY {
        return Err(Failure::new(413, "request body is too large"));
    }
    let mut body = vec![0u8; length];
    reader
        .read_exact(&mut body)
        .map_err(|_| Failure::new(400, "body is shorter than Content-Length"))?;

    Ok(Some(Request {
        method: method.to_string(),
        path: target.to_string(),
        headers,
        body,
    }))
}

fn read_line_capped(
    reader: &mut impl BufRead,
    line: &mut String,
    head: &mut usize,
) -> Result<usize, Failure> {
    line.clear();
    let n = reader
        .read_line(line)
        .map_err(|_| Failure::new(400, "could not read the request"))?;
    *head += n;
    if *head > MAX_HEAD {
        return Err(Failure::new(431, "request head is too large"));
    }
    Ok(n)
}

fn header<'a>(headers: &'a [(String, String)], name: &str) -> Option<&'a str> {
    headers
        .iter()
        .find(|(k, _)| k == name)
        .map(|(_, v)| v.as_str())
}

fn authorized(req: &Request, token: &str) -> bool {
    let Some(value) = header(&req.headers, "authorization") else {
        return false;
    };
    let Some(given) = value
        .get(..7)
        .filter(|scheme| scheme.eq_ignore_ascii_case("bearer "))
        .map(|_| &value[7..])
    else {
        return false;
    };
    constant_time_eq(given.as_bytes(), token.as_bytes())
}

fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    a.iter().zip(b).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
}

fn route(app: &App, req: &Request) -> Response {
    if !authorized(req, &app.token) {
        return to_response(Err(Failure::new(401, "missing or wrong token")));
    }
    let path = req.path.split(|c: char| c == '?' || c == '#').next().unwrap_or("");
    let segments: Vec<&str> = path.trim_matches('/').split('/').collect();

    let reply = match (req.method.as_str(), segments.as_slice()) {
        ("POST", ["api", "dispatch"]) => dispatch(app, req),
        ("GET", ["api", "queue"]) => list(app),
        ("POST", ["api", "queue", id, action]) => match parse_id(id) {
            None => Err(Failure::new(404, "no such queue item")),
            Some(id) => match *action {
                "take" => take(app, req, id),
                "report" => report(app, req, id),
                "cancel" => cancel(app, id),
                _ => Err(Failure::new(404, "no such route")),
            },
        },
        _ => Err(Failure::new(404, "no such route")),
    };
    to_response(reply)
}

fn to_response(reply: Reply) -> Response {
    match reply {
        Ok((status, json)) => Response { status, body: json.encode() },
        Err(f) => Response {
            status: f.status,
            body: obj(vec![("error", jstr(f.message))]).encode(),
        },
    }
}

fn write_response(stream: &mut TcpStream, response: &Response) -> io::Result<()> {
    let head = format!(
        "HTTP/1.1 {} {}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
        response.status,
        reason(response.status),
        response.body.len()
    );
    stream.write_all(head.as_bytes())?;
    stream.write_all(response.body.as_bytes())?;
    stream.flush()
}

fn reason(status: u16) -> &'static str {
    match status {
        200 => "OK",
        400 => "Bad Request",
        401 => "Unauthorized",
        404 => "Not Found",
        409 => "Conflict",
        413 => "Payload Too Large",
        431 => "Request Header Fields Too Large",
        500 => "Internal Server Error",
        501 => "Not Implemented",
        _ => "Error",
    }
}

// ---------------------------------------------------------------- handlers

fn dispatch(app: &App, req: &Request) -> Reply {
    let body = body_object(req)?;
    let wanted = match body.get("task") {
        None | Some(Json::Null) => None,
        Some(Json::Str(id)) if !id.is_empty() => Some(id.as_str()),
        Some(_) => return Err(Failure::new(400, "task must be a non-empty string")),
    };

    let tasks = app.load_tasks()?;
    let mut guard = app.lock();
    let mut next = (*guard).clone();

    let task = match wanted {
        Some(id) => {
            let task = tasks
                .iter()
                .find(|t| t.id == id)
                .ok_or_else(|| Failure::new(404, format!("no task {id:?}")))?;
            check_ready(&next, task)?;
            task
        }
        None => pick_best(&next, &tasks).ok_or_else(|| Failure::new(409, "nothing is ready"))?,
    };

    let seq = next.next;
    next.next += 1;
    next.items.push(Item {
        id: seq,
        task: task.id.clone(),
        title: task.title.clone(),
        prompt: task.prompt.clone(),
        priority: task.priority,
        state: State::Waiting,
        worker: None,
        outcome: None,
        text: None,
        key: None,
    });
    persist(&app.queue_path, &next)?;
    *guard = next;

    Ok((
        200,
        obj(vec![("id", jstr(format!("q{seq}"))), ("task", jstr(task.id.clone()))]),
    ))
}

fn list(app: &App) -> Reply {
    let guard = app.lock();
    let mut waiting: Vec<&Item> = guard
        .items
        .iter()
        .filter(|i| i.state == State::Waiting)
        .collect();
    // Highest priority first; older items first among equals.
    waiting.sort_by(|a, b| b.priority.cmp(&a.priority).then(a.id.cmp(&b.id)));
    let items = Json::Arr(waiting.into_iter().map(item_to_json).collect());
    Ok((200, obj(vec![("items", items)])))
}

fn take(app: &App, req: &Request, id: u64) -> Reply {
    let body = body_object(req)?;
    let worker = required_text(&body, "worker")?;

    let mut guard = app.lock();
    let mut next = (*guard).clone();
    let item = find_mut(&mut next, id)?;
    if item.state != State::Waiting {
        return Err(Failure::new(
            409,
            format!("q{id} is {}, not waiting", item.state.name()),
        ));
    }
    item.state = State::Taken;
    item.worker = Some(worker.to_string());
    let json = item_to_json(item);
    persist(&app.queue_path, &next)?;
    *guard = next;

    Ok((200, obj(vec![("item", json)])))
}

fn report(app: &App, req: &Request, id: u64) -> Reply {
    let body = body_object(req)?;
    let worker = required_text(&body, "worker")?;
    let text = body
        .get("text")
        .and_then(Json::as_str)
        .ok_or_else(|| Failure::new(400, "text must be a string"))?;
    let outcome = required_text(&body, "outcome")?;
    let key = required_text(&body, "key")?;

    let mut guard = app.lock();
    let mut next = (*guard).clone();
    let item = find_mut(&mut next, id)?;

    // Replaying the same report changes nothing.
    let replay = item.state == State::Done
        && item.key.as_deref() == Some(key)
        && item.worker.as_deref() == Some(worker);
    if replay {
        return Ok((200, ok_body()));
    }

    match item.state {
        State::Taken if item.worker.as_deref() == Some(worker) => {}
        State::Taken => return Err(Failure::new(409, "item is held by another worker")),
        State::Waiting => return Err(Failure::new(409, "item has not been taken")),
        State::Done => return Err(Failure::new(409, "item was already reported")),
        State::Cancelled => return Err(Failure::new(409, "item was cancelled")),
    }

    item.state = State::Done;
    item.outcome = Some(outcome.to_string());
    item.text = Some(text.to_string());
    item.key = Some(key.to_string());
    persist(&app.queue_path, &next)?;
    *guard = next;

    Ok((200, ok_body()))
}

fn cancel(app: &App, id: u64) -> Reply {
    let mut guard = app.lock();
    let mut next = (*guard).clone();
    let item = find_mut(&mut next, id)?;

    match item.state {
        State::Cancelled => return Ok((200, ok_body())),
        State::Done => return Err(Failure::new(409, "item was already reported")),
        State::Waiting | State::Taken => {}
    }
    item.state = State::Cancelled;
    persist(&app.queue_path, &next)?;
    *guard = next;

    Ok((200, ok_body()))
}

// ---------------------------------------------------------------- queue rules

fn check_ready(q: &Queue, task: &Task) -> Result<(), Failure> {
    if q.items
        .iter()
        .any(|i| i.task == task.id && matches!(i.state, State::Waiting | State::Taken))
    {
        return Err(Failure::new(
            409,
            format!("{} is already queued or being worked", task.id),
        ));
    }
    if is_complete(q, &task.id) {
        return Err(Failure::new(409, format!("{} is already done", task.id)));
    }
    if let Some(dep) = task.after.iter().find(|dep| !is_complete(q, dep)) {
        return Err(Failure::new(409, format!("{} waits for {dep}", task.id)));
    }
    Ok(())
}

fn is_complete(q: &Queue, task: &str) -> bool {
    q.items.iter().any(|i| {
        i.task == task && i.state == State::Done && i.outcome.as_deref() == Some(COMPLETE_OUTCOME)
    })
}

/// Highest priority wins; on a tie, the task that comes first in the file.
fn pick_best<'a>(q: &Queue, tasks: &'a [Task]) -> Option<&'a Task> {
    let mut best: Option<&'a Task> = None;
    for task in tasks {
        if check_ready(q, task).is_err() {
            continue;
        }
        if best.map_or(true, |b| task.priority > b.priority) {
            best = Some(task);
        }
    }
    best
}

fn find_mut(q: &mut Queue, id: u64) -> Result<&mut Item, Failure> {
    q.items
        .iter_mut()
        .find(|i| i.id == id)
        .ok_or_else(|| Failure::new(404, format!("no queue item q{id}")))
}

// ---------------------------------------------------------------- request bodies

fn body_object(req: &Request) -> Result<Json, Failure> {
    if req.body.iter().all(u8::is_ascii_whitespace) {
        return Ok(obj(vec![]));
    }
    let src = std::str::from_utf8(&req.body)
        .map_err(|_| Failure::new(400, "body must be UTF-8"))?;
    match Json::parse(src) {
        Ok(value @ Json::Obj(_)) => Ok(value),
        Ok(_) => Err(Failure::new(400, "body must be a JSON object")),
        Err(e) => Err(Failure::new(400, format!("body is not valid JSON: {e}"))),
    }
}

fn required_text<'a>(body: &'a Json, field: &str) -> Result<&'a str, Failure> {
    match body.get(field).and_then(Json::as_str) {
        Some(s) if !s.is_empty() => Ok(s),
        _ => Err(Failure::new(400, format!("{field} must be a non-empty string"))),
    }
}

// ---------------------------------------------------------------- persistence

fn persist(path: &Path, q: &Queue) -> Result<(), Failure> {
    save(path, q).map_err(|e| {
        eprintln!("errand-board: could not save {}: {e}", path.display());
        Failure::new(500, "could not save; nothing was changed")
    })
}

/// Writes to a temporary file, flushes it to disk, then renames it over the
/// old file. A crash leaves either the old version or the new one.
fn save(path: &Path, queue: &Queue) -> io::Result<()> {
    let dir = match path.parent() {
        Some(d) if !d.as_os_str().is_empty() => d,
        _ => Path::new("."),
    };
    let file_name = path
        .file_name()
        .ok_or_else(|| io::Error::new(io::ErrorKind::InvalidInput, "path has no file name"))?;
    let mut temp_name = file_name.to_os_string();
    temp_name.push(".tmp");
    let temp = dir.join(temp_name);
    let text = queue_to_json(queue).encode();

    {
        let mut file = File::create(&temp)?;
        file.write_all(text.as_bytes())?;
        file.sync_all()?;
    }
    fs::rename(&temp, path)?;
    File::open(dir)?.sync_all()?;
    Ok(())
}

/// Missing file means an empty queue. A damaged file is an error and is never
/// overwritten.
fn read_queue(path: &Path) -> Result<Queue, String> {
    let bytes = match fs::read(path) {
        Ok(bytes) => bytes,
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(Queue::default()),
        Err(e) => return Err(format!("cannot read {}: {e}", path.display())),
    };
    let damaged = |why: String| format!("{} is damaged ({why}); it was left as it is", path.display());
    let src = std::str::from_utf8(&bytes).map_err(|_| damaged("not UTF-8".into()))?;
    let doc = Json::parse(src).map_err(|e| damaged(e))?;
    queue_from_json(&doc).map_err(|e| damaged(e))
}

fn queue_to_json(q: &Queue) -> Json {
    obj(vec![
        ("version", Json::Num(QUEUE_VERSION as f64)),
        ("next", Json::Num(q.next as f64)),
        ("items", Json::Arr(q.items.iter().map(item_to_json).collect())),
    ])
}

fn queue_from_json(doc: &Json) -> Result<Queue, String> {
    match doc.get("version").and_then(Json::as_i64) {
        Some(QUEUE_VERSION) => {}
        Some(other) => return Err(format!("version {other} is not understood by this build")),
        None => return Err("version is missing".into()),
    }
    let next = doc
        .get("next")
        .and_then(Json::as_i64)
        .filter(|n| *n >= 0)
        .ok_or("next must be a non-negative integer")? as u64;
    let Some(Json::Arr(entries)) = doc.get("items") else {
        return Err("items must be an array".into());
    };

    let mut items = Vec::with_capacity(entries.len());
    let mut ids = HashSet::new();
    for (i, entry) in entries.iter().enumerate() {
        let item = item_from_json(entry).map_err(|e| format!("items[{i}]: {e}"))?;
        if item.id >= next {
            return Err(format!("items[{i}]: q{} is not below next", item.id));
        }
        if !ids.insert(item.id) {
            return Err(format!("items[{i}]: duplicate id q{}", item.id));
        }
        items.push(item);
    }
    Ok(Queue { next, items })
}

fn item_from_json(v: &Json) -> Result<Item, String> {
    let id = parse_id(field_str(v, "id")?).ok_or("id must look like q12")?;
    let state_name = field_str(v, "state")?;
    let state = State::parse(state_name).ok_or_else(|| format!("unknown state {state_name:?}"))?;
    let item = Item {
        id,
        task: field_str(v, "task")?.to_string(),
        title: field_str(v, "title")?.to_string(),
        prompt: field_str(v, "prompt")?.to_string(),
        priority: v
            .get("priority")
            .and_then(Json::as_i64)
            .ok_or("priority must be an integer")?,
        state,
        worker: optional_str(v, "worker")?,
        outcome: optional_str(v, "outcome")?,
        text: optional_str(v, "text")?,
        key: optional_str(v, "key")?,
    };
    let consistent = match item.state {
        State::Waiting => {
            item.worker.is_none() && item.outcome.is_none() && item.text.is_none() && item.key.is_none()
        }
        State::Taken => {
            item.worker.is_some() && item.outcome.is_none() && item.text.is_none() && item.key.is_none()
        }
        State::Done => {
            item.worker.is_some() && item.outcome.is_some() && item.text.is_some() && item.key.is_some()
        }
        State::Cancelled => item.outcome.is_none() && item.text.is_none() && item.key.is_none(),
    };
    if !consistent {
        return Err(format!(
            "q{} has fields that do not fit its state {}",
            item.id,
            item.state.name()
        ));
    }
    Ok(item)
}

fn item_to_json(item: &Item) -> Json {
    obj(vec![
        ("id", jstr(format!("q{}", item.id))),
        ("task", jstr(item.task.clone())),
        ("title", jstr(item.title.clone())),
        ("prompt", jstr(item.prompt.clone())),
        ("priority", Json::Num(item.priority as f64)),
        ("state", jstr(item.state.name())),
        ("worker", opt_jstr(&item.worker)),
        ("outcome", opt_jstr(&item.outcome)),
        ("text", opt_jstr(&item.text)),
        ("key", opt_jstr(&item.key)),
    ])
}

fn parse_id(s: &str) -> Option<u64> {
    let digits = s.strip_prefix('q')?;
    if digits.is_empty() || !digits.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    digits.parse().ok()
}

// ---------------------------------------------------------------- tasks file

fn read_tasks(path: &Path) -> Result<Vec<Task>, String> {
    let src = fs::read_to_string(path)
        .map_err(|e| format!("cannot read task file {}: {e}", path.display()))?;
    let doc = Json::parse(&src)
        .map_err(|e| format!("task file {} is damaged: {e}", path.display()))?;
    let Json::Arr(entries) = doc else {
        return Err(format!("task file {} must hold a JSON array", path.display()));
    };

    let mut tasks: Vec<Task> = Vec::with_capacity(entries.len());
    for (i, entry) in entries.iter().enumerate() {
        let task = parse_task(entry).map_err(|e| {
            format!("task file {} is damaged: tasks[{i}]: {e}", path.display())
        })?;
        if tasks.iter().any(|t| t.id == task.id) {
            return Err(format!(
                "task file {} is damaged: duplicate id {:?}",
                path.display(),
                task.id
            ));
        }
        tasks.push(task);
    }
    Ok(tasks)
}

fn parse_task(v: &Json) -> Result<Task, String> {
    let id = field_str(v, "id")?;
    if id.is_empty() {
        return Err("id must not be empty".into());
    }
    let after = match v.get("after") {
        None | Some(Json::Null) => Vec::new(),
        Some(Json::Str(one)) => vec![one.clone()],
        Some(Json::Arr(many)) => {
            let mut ids = Vec::with_capacity(many.len());
            for item in many {
                ids.push(
                    item.as_str()
                        .ok_or("after must hold task ids as strings")?
                        .to_string(),
                );
            }
            ids
        }
        Some(_) => return Err("after must be a task id, a list of task ids, or null".into()),
    };
    Ok(Task {
        id: id.to_string(),
        title: field_str(v, "title")?.to_string(),
        prompt: field_str(v, "prompt")?.to_string(),
        priority: v
            .get("priority")
            .and_then(Json::as_i64)
            .ok_or("priority must be an integer")?,
        after,
    })
}

fn field_str<'a>(v: &'a Json, name: &str) -> Result<&'a str, String> {
    v.get(name)
        .and_then(Json::as_str)
        .ok_or_else(|| format!("{name} must be a string"))
}

fn optional_str(v: &Json, name: &str) -> Result<Option<String>, String> {
    match v.get(name) {
        None | Some(Json::Null) => Ok(None),
        Some(Json::Str(s)) => Ok(Some(s.clone())),
        Some(_) => Err(format!("{name} must be a string or null")),
    }
}

// ---------------------------------------------------------------- JSON helpers

fn obj(fields: Vec<(&str, Json)>) -> Json {
    Json::Obj(fields.into_iter().map(|(k, v)| (k.to_string(), v)).collect())
}

fn jstr(s: impl Into<String>) -> Json {
    Json::Str(s.into())
}

fn opt_jstr(s: &Option<String>) -> Json {
    match s {
        Some(s) => Json::Str(s.clone()),
        None => Json::Null,
    }
}

fn ok_body() -> Json {
    obj(vec![("ok", Json::Bool(true))])
}

// ---------------------------------------------------------------- JSON

#[derive(Clone, Debug)]
enum Json {
    Null,
    Bool(bool),
    Num(f64),
    Str(String),
    Arr(Vec<Json>),
    Obj(Vec<(String, Json)>),
}

impl Json {
    fn parse(src: &str) -> Result<Json, String> {
        let mut parser = Parser { src, pos: 0, depth: 0 };
        parser.skip_ws();
        let value = parser.value()?;
        parser.skip_ws();
        if parser.pos != src.len() {
            return Err(parser.error("unexpected data after the value"));
        }
        Ok(value)
    }

    fn get(&self, key: &str) -> Option<&Json> {
        match self {
            Json::Obj(fields) => fields.iter().find(|(k, _)| k == key).map(|(_, v)| v),
            _ => None,
        }
    }

    fn as_str(&self) -> Option<&str> {
        match self {
            Json::Str(s) => Some(s),
            _ => None,
        }
    }

    fn as_i64(&self) -> Option<i64> {
        match self {
            Json::Num(n) if n.fract() == 0.0 && n.abs() <= 9.0e15 => Some(*n as i64),
            _ => None,
        }
    }

    fn encode(&self) -> String {
        let mut out = String::new();
        self.write_into(&mut out);
        out
    }

    fn write_into(&self, out: &mut String) {
        match self {
            Json::Null => out.push_str("null"),
            Json::Bool(value) => out.push_str(if *value { "true" } else { "false" }),
            Json::Num(n) => {
                if n.fract() == 0.0 && n.abs() < 1e15 {
                    let _ = write!(out, "{}", *n as i64);
                } else {
                    let _ = write!(out, "{n}");
                }
            }
            Json::Str(s) => write_string(s, out),
            Json::Arr(items) => {
                out.push('[');
                for (i, item) in items.iter().enumerate() {
                    if i > 0 {
                        out.push(',');
                    }
                    item.write_into(out);
                }
                out.push(']');
            }
            Json::Obj(fields) => {
                out.push('{');
                for (i, (key, value)) in fields.iter().enumerate() {
                    if i > 0 {
                        out.push(',');
                    }
                    write_string(key, out);
                    out.push(':');
                    value.write_into(out);
                }
                out.push('}');
            }
        }
    }
}

fn write_string(s: &str, out: &mut String) {
    out.push('"');
    for c in s.chars() {
        match c {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c if (c as u32) < 0x20 => {
                let _ = write!(out, "\\u{:04x}", c as u32);
            }
            c => out.push(c),
        }
    }
    out.push('"');
}

struct Parser<'a> {
    src: &'a str,
    pos: usize,
    depth: usize,
}

impl Parser<'_> {
    fn error(&self, what: &str) -> String {
        format!("{what} at byte {}", self.pos)
    }

    fn peek(&self) -> Option<u8> {
        self.src.as_bytes().get(self.pos).copied()
    }

    fn skip_ws(&mut self) {
        while matches!(self.peek(), Some(b' ' | b'\t' | b'\n' | b'\r')) {
            self.pos += 1;
        }
    }

    fn value(&mut self) -> Result<Json, String> {
        match self.peek() {
            Some(b'{') => self.object(),
            Some(b'[') => self.array(),
            Some(b'"') => self.string().map(Json::Str),
            Some(b't') => self.literal("true", Json::Bool(true)),
            Some(b'f') => self.literal("false", Json::Bool(false)),
            Some(b'n') => self.literal("null", Json::Null),
            Some(b'-' | b'0'..=b'9') => self.number(),
            Some(_) => Err(self.error("unexpected character")),
            None => Err(self.error("unexpected end of input")),
        }
    }

    fn literal(&mut self, word: &str, value: Json) -> Result<Json, String> {
        if self.src[self.pos..].starts_with(word) {
            self.pos += word.len();
            Ok(value)
        } else {
            Err(self.error("invalid literal"))
        }
    }

    fn enter(&mut self) -> Result<(), String> {
        self.depth += 1;
        if self.depth > MAX_DEPTH {
            Err(self.error("nesting is too deep"))
        } else {
            Ok(())
        }
    }

    fn object(&mut self) -> Result<Json, String> {
        self.enter()?;
        self.pos += 1;
        let mut fields = Vec::new();
        self.skip_ws();
        if self.peek() == Some(b'}') {
            self.pos += 1;
        } else {
            loop {
                self.skip_ws();
                if self.peek() != Some(b'"') {
                    return Err(self.error("expected an object key"));
                }
                let key = self.string()?;
                self.skip_ws();
                if self.peek() != Some(b':') {
                    return Err(self.error("expected ':'"));
                }
                self.pos += 1;
                self.skip_ws();
                let value = self.value()?;
                fields.push((key, value));
                self.skip_ws();
                match self.peek() {
                    Some(b',') => self.pos += 1,
                    Some(b'}') => {
                        self.pos += 1;
                        break;
                    }
                    _ => return Err(self.error("expected ',' or '}'")),
                }
            }
        }
        self.depth -= 1;
        Ok(Json::Obj(fields))
    }

    fn array(&mut self) -> Result<Json, String> {
        self.enter()?;
        self.pos += 1;
        let mut items = Vec::new();
        self.skip_ws();
        if self.peek() == Some(b']') {
            self.pos += 1;
        } else {
            loop {
                self.skip_ws();
                items.push(self.value()?);
                self.skip_ws();
                match self.peek() {
                    Some(b',') => self.pos += 1,
                    Some(b']') => {
                        self.pos += 1;
                        break;
                    }
                    _ => return Err(self.error("expected ',' or ']'")),
                }
            }
        }
        self.depth -= 1;
        Ok(Json::Arr(items))
    }

    fn string(&mut self) -> Result<String, String> {
        self.pos += 1; // opening quote
        let mut out = String::new();
        loop {
            let start = self.pos;
            while let Some(b) = self.peek() {
                if b == b'"' || b == b'\\' || b < 0x20 {
                    break;
                }
                self.pos += 1;
            }
            // Stops only at ASCII bytes, so these slices fall on char boundaries.
            out.push_str(&self.src[start..self.pos]);
            match self.peek() {
                None => return Err(self.error("unterminated string")),
                Some(b'"') => {
                    self.pos += 1;
                    return Ok(out);
                }
                Some(b'\\') => {
                    self.pos += 1;
                    let c = self.escape()?;
                    out.push(c);
                }
                Some(_) => return Err(self.error("control character in string")),
            }
        }
    }

    fn escape(&mut self) -> Result<char, String> {
        let Some(b) = self.peek() else {
            return Err(self.error("unterminated escape"));
        };
        self.pos += 1;
        Ok(match b {
            b'"' => '"',
            b'\\' => '\\',
            b'/' => '/',
            b'b' => '\u{8}',
            b'f' => '\u{c}',
            b'n' => '\n',
            b'r' => '\r',
            b't' => '\t',
            b'u' => {
                let high = self.hex4()?;
                if (0xD800..0xDC00).contains(&high) {
                    if !self.src[self.pos..].starts_with("\\u") {
                        return Err(self.error("unpaired surrogate"));
                    }
                    self.pos += 2;
                    let low = self.hex4()?;
                    if !(0xDC00..0xE000).contains(&low) {
                        return Err(self.error("unpaired surrogate"));
                    }
                    let code = 0x10000 + ((high - 0xD800) << 10) + (low - 0xDC00);
                    char::from_u32(code).ok_or_else(|| self.error("invalid code point"))?
                } else {
                    char::from_u32(high).ok_or_else(|| self.error("unpaired surrogate"))?
                }
            }
            _ => return Err(self.error("invalid escape")),
        })
    }

    fn hex4(&mut self) -> Result<u32, String> {
        let src = self.src;
        let digits = src
            .get(self.pos..self.pos + 4)
            .filter(|d| d.bytes().all(|b| b.is_ascii_hexdigit()))
            .ok_or_else(|| self.error("invalid \\u escape"))?;
        self.pos += 4;
        u32::from_str_radix(digits, 16).map_err(|_| self.error("invalid \\u escape"))
    }

    fn number(&mut self) -> Result<Json, String> {
        let start = self.pos;
        if self.peek() == Some(b'-') {
            self.pos += 1;
        }
        match self.peek() {
            Some(b'0') => self.pos += 1,
            Some(b'1'..=b'9') => {
                self.digits();
            }
            _ => return Err(self.error("invalid number")),
        }
        if self.peek() == Some(b'.') {
            self.pos += 1;
            if self.digits() == 0 {
                return Err(self.error("invalid number"));
            }
        }
        if matches!(self.peek(), Some(b'e' | b'E')) {
            self.pos += 1;
            if matches!(self.peek(), Some(b'+' | b'-')) {
                self.pos += 1;
            }
            if self.digits() == 0 {
                return Err(self.error("invalid number"));
            }
        }
        let n: f64 = self.src[start..self.pos]
            .parse()
            .map_err(|_| self.error("invalid number"))?;
        if !n.is_finite() {
            return Err(self.error("number out of range"));
        }
        Ok(Json::Num(n))
    }

    fn digits(&mut self) -> usize {
        let start = self.pos;
        while matches!(self.peek(), Some(b'0'..=b'9')) {
            self.pos += 1;
        }
        self.pos - start
    }
}

// ---------------------------------------------------------------- tests of the wire rules live with the server

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn json_round_trips() {
        let src = r#"{"a":[1,-2.5,true,null,"x\n\u00e9\ud83d\ude00"]}"#;
        let value = Json::parse(src).expect("parses");
        let again = Json::parse(&value.encode()).expect("re-parses");
        assert_eq!(value.encode(), again.encode());
    }

    #[test]
    fn json_rejects_garbage() {
        assert!(Json::parse("{").is_err());
        assert!(Json::parse("[1,]").is_err());
        assert!(Json::parse("1 2").is_err());
        assert!(Json::parse("\"\\ud800\"").is_err());
        assert!(Json::parse("1e999").is_err());
    }

    #[test]
    fn ids_parse_strictly() {
        assert_eq!(parse_id("q7"), Some(7));
        assert_eq!(parse_id("7"), None);
        assert_eq!(parse_id("q"), None);
        assert_eq!(parse_id("q+1"), None);
    }

    #[test]
    fn tokens_compare_in_full() {
        assert!(constant_time_eq(b"abc", b"abc"));
        assert!(!constant_time_eq(b"abc", b"abd"));
        assert!(!constant_time_eq(b"abc", b"ab"));
    }
}
```

Choices I made where the pages left room:

- **Priority:** a larger number is more urgent. On a tie, the task earlier in the file wins.
- **`after`:** accepts a single ID, a list of IDs, or nothing. A task is unblocked once each listed task has a report with outcome `"done"`. Any other outcome leaves dependents blocked.
- **Re-dispatch:** a task that is already waiting or taken, or already done, gets a 409. A task whose last attempt failed can be dispatched again.
- **Task file:** it is re-read on each dispatch, so hand edits take effect without a restart. It is also validated at startup, and the server refuses to start if it is unreadable or damaged.
- **Queue state:** it lives in `DATA/queue.json` with a version field. Each change is written to a temp file, fsynced, renamed over the old file, and the directory is fsynced. A damaged queue file stops startup and is never overwritten.
- **Extra status codes:** 413, 431 and 501 cover oversized requests and unsupported transfer encodings. Unknown methods on known paths return 404.
- **Empty body:** treated as `{}`, so dispatch with no body picks the best ready task.