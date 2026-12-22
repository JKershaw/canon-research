```rust
//! Errand board: hands queued work to AI agents over HTTP and remembers
//! what they reported.
//!
//! Environment:
//!   PORT   TCP port to listen on (bound to 127.0.0.1)
//!   TOKEN  bearer token every request must present
//!   TASKS  path of the hand-edited task list (a JSON array; only ever read)
//!   DATA   folder for the server's own state (`state.json`)
//!
//! Choices where the spec was open:
//!   * A report's text may be at most 64 KiB. A request body may be at most 256 KiB.
//!   * A higher `priority` is more important. Ties go to the earlier entry in the file.
//!   * `after` may be one id or a list of ids. An id that names no task can never be
//!     done, so anything waiting on it is never ready.
//!   * Any malformed entry in the task list makes the whole list unreadable. Dispatch
//!     is then refused with 409 until the file is fixed.
//!   * Cancelling an item that is already finished or cancelled answers 409.
//!   * A known path with the wrong method answers 405. An unknown path answers 404.
//!   * Every change is written to disk before the reply goes out. The write goes to a
//!     temporary file, is fsynced, renamed over the old file, and the folder is fsynced.
//!     If the save fails, the answer is 500 and the in-memory state is left unchanged.
//!   * A damaged or unreadable state file stops the server at startup, and the file is
//!     left untouched. It is never treated as empty.

use std::env;
use std::fmt::Write as _;
use std::fs::{self, File};
use std::io::{self, BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::process;
use std::sync::{Arc, Mutex, MutexGuard};
use std::thread;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

const MAX_HEAD: usize = 16 * 1024;
const MAX_BODY: usize = 256 * 1024;
const MAX_TEXT: usize = 64 * 1024;
const MAX_DEPTH: usize = 64;
const STATE_VERSION: u64 = 1;
const MAX_SAFE_INT: f64 = 9007199254740992.0;

// ---------------------------------------------------------------------------
// JSON: a small parser and writer, so the program needs nothing outside std.
// ---------------------------------------------------------------------------

#[derive(Debug, Clone)]
enum Json {
    Null,
    Bool(bool),
    Num(f64),
    Str(String),
    Arr(Vec<Json>),
    Obj(Vec<(String, Json)>),
}

impl Json {
    fn get(&self, key: &str) -> Option<&Json> {
        match self {
            Json::Obj(fields) => fields.iter().find(|kv| kv.0 == key).map(|kv| &kv.1),
            _ => None,
        }
    }
}

struct Parser<'a> {
    bytes: &'a [u8],
    pos: usize,
}

fn parse_json(text: &str) -> Result<Json, String> {
    let mut p = Parser { bytes: text.as_bytes(), pos: 0 };
    p.skip_ws();
    let value = p.value(0)?;
    p.skip_ws();
    if p.pos != p.bytes.len() {
        return Err(p.error("unexpected data after the value"));
    }
    Ok(value)
}

impl<'a> Parser<'a> {
    fn error(&self, what: &str) -> String {
        format!("{what} at byte {}", self.pos)
    }

    fn peek(&self) -> Option<u8> {
        self.bytes.get(self.pos).copied()
    }

    fn skip_ws(&mut self) {
        while matches!(self.peek(), Some(b' ' | b'\t' | b'\n' | b'\r')) {
            self.pos += 1;
        }
    }

    fn eat(&mut self, c: u8) -> bool {
        if self.peek() == Some(c) {
            self.pos += 1;
            true
        } else {
            false
        }
    }

    fn expect(&mut self, c: u8) -> Result<(), String> {
        if self.eat(c) {
            Ok(())
        } else {
            Err(self.error(&format!("expected '{}'", c as char)))
        }
    }

    fn value(&mut self, depth: usize) -> Result<Json, String> {
        if depth > MAX_DEPTH {
            return Err(self.error("nested too deeply"));
        }
        match self.peek() {
            Some(b'{') => self.object(depth),
            Some(b'[') => self.array(depth),
            Some(b'"') => Ok(Json::Str(self.string()?)),
            Some(b't') => self.literal("true", Json::Bool(true)),
            Some(b'f') => self.literal("false", Json::Bool(false)),
            Some(b'n') => self.literal("null", Json::Null),
            Some(b'-' | b'0'..=b'9') => self.number(),
            _ => Err(self.error("expected a value")),
        }
    }

    fn literal(&mut self, word: &str, value: Json) -> Result<Json, String> {
        if self.bytes[self.pos..].starts_with(word.as_bytes()) {
            self.pos += word.len();
            Ok(value)
        } else {
            Err(self.error("invalid literal"))
        }
    }

    fn object(&mut self, depth: usize) -> Result<Json, String> {
        self.pos += 1;
        let mut fields = Vec::new();
        self.skip_ws();
        if self.eat(b'}') {
            return Ok(Json::Obj(fields));
        }
        loop {
            self.skip_ws();
            if self.peek() != Some(b'"') {
                return Err(self.error("expected a key"));
            }
            let key = self.string()?;
            self.skip_ws();
            self.expect(b':')?;
            self.skip_ws();
            let value = self.value(depth + 1)?;
            fields.push((key, value));
            self.skip_ws();
            if self.eat(b',') {
                continue;
            }
            self.expect(b'}')?;
            return Ok(Json::Obj(fields));
        }
    }

    fn array(&mut self, depth: usize) -> Result<Json, String> {
        self.pos += 1;
        let mut items = Vec::new();
        self.skip_ws();
        if self.eat(b']') {
            return Ok(Json::Arr(items));
        }
        loop {
            self.skip_ws();
            items.push(self.value(depth + 1)?);
            self.skip_ws();
            if self.eat(b',') {
                continue;
            }
            self.expect(b']')?;
            return Ok(Json::Arr(items));
        }
    }

    fn string(&mut self) -> Result<String, String> {
        self.expect(b'"')?;
        let bytes = self.bytes;
        let mut out = String::new();
        loop {
            let start = self.pos;
            while let Some(c) = self.peek() {
                if c == b'"' || c == b'\\' || c < 0x20 {
                    break;
                }
                self.pos += 1;
            }
            // The run ends on an ASCII byte or the end of input, so it is valid UTF-8.
            let run = std::str::from_utf8(&bytes[start..self.pos])
                .map_err(|_| "invalid UTF-8".to_string())?;
            out.push_str(run);
            match self.peek() {
                None => return Err(self.error("unterminated string")),
                Some(b'"') => {
                    self.pos += 1;
                    return Ok(out);
                }
                Some(b'\\') => {
                    self.pos += 1;
                    out.push(self.escape()?);
                }
                Some(_) => return Err(self.error("control character in string")),
            }
        }
    }

    fn escape(&mut self) -> Result<char, String> {
        let c = self.peek().ok_or_else(|| self.error("unterminated escape"))?;
        self.pos += 1;
        Ok(match c {
            b'"' => '"',
            b'\\' => '\\',
            b'/' => '/',
            b'b' => '\u{8}',
            b'f' => '\u{c}',
            b'n' => '\n',
            b'r' => '\r',
            b't' => '\t',
            b'u' => {
                let hi = self.hex4()?;
                let code = if (0xD800..0xDC00).contains(&hi) {
                    if !(self.eat(b'\\') && self.eat(b'u')) {
                        return Err(self.error("unpaired surrogate"));
                    }
                    let lo = self.hex4()?;
                    if !(0xDC00..0xE000).contains(&lo) {
                        return Err(self.error("unpaired surrogate"));
                    }
                    0x10000 + ((hi - 0xD800) << 10) + (lo - 0xDC00)
                } else {
                    hi
                };
                char::from_u32(code).ok_or_else(|| self.error("invalid code point"))?
            }
            _ => return Err(self.error("invalid escape")),
        })
    }

    fn hex4(&mut self) -> Result<u32, String> {
        let mut v = 0u32;
        for _ in 0..4 {
            let d = self
                .peek()
                .and_then(|c| (c as char).to_digit(16))
                .ok_or_else(|| self.error("bad \\u escape"))?;
            v = v * 16 + d;
            self.pos += 1;
        }
        Ok(v)
    }

    fn skip_digits(&mut self) -> usize {
        let start = self.pos;
        while matches!(self.peek(), Some(b'0'..=b'9')) {
            self.pos += 1;
        }
        self.pos - start
    }

    fn number(&mut self) -> Result<Json, String> {
        let bytes = self.bytes;
        let start = self.pos;
        self.eat(b'-');
        match self.peek() {
            Some(b'0') => self.pos += 1,
            Some(b'1'..=b'9') => {
                self.skip_digits();
            }
            _ => return Err(self.error("bad number")),
        }
        if self.eat(b'.') && self.skip_digits() == 0 {
            return Err(self.error("bad number"));
        }
        if self.eat(b'e') || self.eat(b'E') {
            self.eat(b'+') || self.eat(b'-');
            if self.skip_digits() == 0 {
                return Err(self.error("bad number"));
            }
        }
        let text = std::str::from_utf8(&bytes[start..self.pos])
            .map_err(|_| "bad number".to_string())?;
        let n: f64 = text.parse().map_err(|_| self.error("bad number"))?;
        if !n.is_finite() {
            return Err(self.error("number out of range"));
        }
        Ok(Json::Num(n))
    }
}

fn write_json(value: &Json, out: &mut String) {
    match value {
        Json::Null => out.push_str("null"),
        Json::Bool(b) => out.push_str(if *b { "true" } else { "false" }),
        Json::Num(n) => {
            if n.fract() == 0.0 && n.abs() < MAX_SAFE_INT {
                let _ = write!(out, "{}", *n as i64);
            } else {
                let _ = write!(out, "{}", n);
            }
        }
        Json::Str(s) => write_str(s, out),
        Json::Arr(items) => {
            out.push('[');
            for (i, item) in items.iter().enumerate() {
                if i > 0 {
                    out.push(',');
                }
                write_json(item, out);
            }
            out.push(']');
        }
        Json::Obj(fields) => {
            out.push('{');
            for (i, (k, v)) in fields.iter().enumerate() {
                if i > 0 {
                    out.push(',');
                }
                write_str(k, out);
                out.push(':');
                write_json(v, out);
            }
            out.push('}');
        }
    }
}

fn write_str(s: &str, out: &mut String) {
    out.push('"');
    for c in s.chars() {
        match c {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            '\u{8}' => out.push_str("\\b"),
            '\u{c}' => out.push_str("\\f"),
            c if (c as u32) < 0x20 => {
                let _ = write!(out, "\\u{:04x}", c as u32);
            }
            c => out.push(c),
        }
    }
    out.push('"');
}

fn obj(fields: Vec<(&str, Json)>) -> Json {
    Json::Obj(fields.into_iter().map(|(k, v)| (k.to_string(), v)).collect())
}

fn jstr(s: &str) -> Json {
    Json::Str(s.to_string())
}

fn opt_jstr(s: Option<&str>) -> Json {
    s.map_or(Json::Null, jstr)
}

fn num(n: u64) -> Json {
    Json::Num(n as f64)
}

fn to_u64(j: &Json) -> Option<u64> {
    match j {
        Json::Num(n) if *n >= 0.0 && n.fract() == 0.0 && *n <= MAX_SAFE_INT => Some(*n as u64),
        _ => None,
    }
}

fn req_str(j: &Json, key: &str) -> Result<String, String> {
    match j.get(key) {
        Some(Json::Str(s)) => Ok(s.clone()),
        Some(_) => Err(format!("{key} must be a string")),
        None => Err(format!("{key} is missing")),
    }
}

fn opt_str(j: &Json, key: &str) -> Result<Option<String>, String> {
    match j.get(key) {
        None | Some(Json::Null) => Ok(None),
        Some(Json::Str(s)) => Ok(Some(s.clone())),
        Some(_) => Err(format!("{key} must be a string")),
    }
}

// ---------------------------------------------------------------------------
// Domain types
// ---------------------------------------------------------------------------

#[derive(Debug, Clone)]
struct Task {
    id: String,
    title: String,
    prompt: String,
    priority: f64,
    after: Vec<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Status {
    Waiting,
    Taken,
    Done,
    Failed,
    Cancelled,
}

impl Status {
    fn as_str(self) -> &'static str {
        match self {
            Status::Waiting => "waiting",
            Status::Taken => "taken",
            Status::Done => "done",
            Status::Failed => "failed",
            Status::Cancelled => "cancelled",
        }
    }

    fn parse(s: &str) -> Option<Status> {
        Some(match s {
            "waiting" => Status::Waiting,
            "taken" => Status::Taken,
            "done" => Status::Done,
            "failed" => Status::Failed,
            "cancelled" => Status::Cancelled,
            _ => return None,
        })
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Outcome {
    Done,
    Failed,
}

impl Outcome {
    fn as_str(self) -> &'static str {
        match self {
            Outcome::Done => "done",
            Outcome::Failed => "failed",
        }
    }

    fn parse(s: &str) -> Option<Outcome> {
        match s {
            "done" => Some(Outcome::Done),
            "failed" => Some(Outcome::Failed),
            _ => None,
        }
    }

    fn status(self) -> Status {
        match self {
            Outcome::Done => Status::Done,
            Outcome::Failed => Status::Failed,
        }
    }
}

#[derive(Debug, Clone)]
struct Message {
    worker: String,
    text: String,
    outcome: Option<Outcome>,
    key: Option<String>,
    at: u64,
}

#[derive(Debug, Clone)]
struct Item {
    id: u64,
    task: String,
    title: String,
    prompt: String,
    status: Status,
    worker: Option<String>,
    queued_at: u64,
    messages: Vec<Message>,
}

#[derive(Debug, Clone)]
struct State {
    next_id: u64,
    items: Vec<Item>,
}

// ---------------------------------------------------------------------------
// Task list (read-only, re-read on each dispatch so hand edits take effect)
// ---------------------------------------------------------------------------

fn load_tasks(path: &Path) -> Result<Vec<Task>, String> {
    let raw = fs::read_to_string(path).map_err(|e| format!("task list cannot be read: {e}"))?;
    let json = parse_json(&raw).map_err(|e| format!("task list is not valid JSON: {e}"))?;
    let Json::Arr(entries) = json else {
        return Err("task list must be a JSON array".to_string());
    };
    let mut tasks: Vec<Task> = Vec::with_capacity(entries.len());
    for (n, entry) in entries.iter().enumerate() {
        let task = parse_task(entry).map_err(|e| format!("task {n}: {e}"))?;
        if tasks.iter().any(|t| t.id == task.id) {
            return Err(format!("task {n}: duplicate id {:?}", task.id));
        }
        tasks.push(task);
    }
    Ok(tasks)
}

fn parse_task(j: &Json) -> Result<Task, String> {
    if !matches!(j, Json::Obj(_)) {
        return Err("must be an object".to_string());
    }
    let id = req_str(j, "id")?;
    if id.is_empty() {
        return Err("id must not be empty".to_string());
    }
    let title = opt_str(j, "title")?.unwrap_or_else(|| id.clone());
    let prompt = req_str(j, "prompt")?;
    let priority = match j.get("priority") {
        None | Some(Json::Null) => 0.0,
        Some(Json::Num(n)) => *n,
        Some(_) => return Err("priority must be a number".to_string()),
    };
    let after = match j.get("after") {
        None | Some(Json::Null) => Vec::new(),
        Some(Json::Str(s)) => vec![s.clone()],
        Some(Json::Arr(list)) => list
            .iter()
            .map(|x| match x {
                Json::Str(s) => Ok(s.clone()),
                _ => Err("after must hold only ids".to_string()),
            })
            .collect::<Result<Vec<String>, String>>()?,
        Some(_) => return Err("after must be an id or a list of ids".to_string()),
    };
    Ok(Task { id, title, prompt, priority, after })
}

// ---------------------------------------------------------------------------
// State persistence
// ---------------------------------------------------------------------------

fn message_json(m: &Message) -> Json {
    obj(vec![
        ("worker", jstr(&m.worker)),
        ("text", jstr(&m.text)),
        ("outcome", opt_jstr(m.outcome.map(|o| o.as_str()))),
        ("key", opt_jstr(m.key.as_deref())),
        ("at", num(m.at)),
    ])
}

fn item_json(it: &Item) -> Json {
    obj(vec![
        ("id", num(it.id)),
        ("task", jstr(&it.task)),
        ("title", jstr(&it.title)),
        ("prompt", jstr(&it.prompt)),
        ("status", jstr(it.status.as_str())),
        ("worker", opt_jstr(it.worker.as_deref())),
        ("queued_at", num(it.queued_at)),
        ("messages", Json::Arr(it.messages.iter().map(message_json).collect())),
    ])
}

fn state_json(st: &State) -> Json {
    obj(vec![
        ("version", num(STATE_VERSION)),
        ("next_id", num(st.next_id)),
        ("items", Json::Arr(st.items.iter().map(item_json).collect())),
    ])
}

fn parse_message(j: &Json) -> Result<Message, String> {
    let outcome = match j.get("outcome") {
        None | Some(Json::Null) => None,
        Some(Json::Str(s)) => {
            Some(Outcome::parse(s).ok_or_else(|| format!("unknown outcome {s:?}"))?)
        }
        Some(_) => return Err("outcome must be a string".to_string()),
    };
    Ok(Message {
        worker: req_str(j, "worker")?,
        text: req_str(j, "text")?,
        outcome,
        key: opt_str(j, "key")?,
        at: j.get("at").and_then(to_u64).ok_or("at must be a whole number")?,
    })
}

fn parse_item(j: &Json) -> Result<Item, String> {
    let id = j.get("id").and_then(to_u64).ok_or("id must be a whole number")?;
    let status_name = req_str(j, "status")?;
    let status =
        Status::parse(&status_name).ok_or_else(|| format!("unknown status {status_name:?}"))?;
    let queued_at = j
        .get("queued_at")
        .and_then(to_u64)
        .ok_or("queued_at must be a whole number")?;
    let messages = match j.get("messages") {
        Some(Json::Arr(list)) => list
            .iter()
            .map(parse_message)
            .collect::<Result<Vec<Message>, String>>()?,
        _ => return Err("messages must be a list".to_string()),
    };
    Ok(Item {
        id,
        task: req_str(j, "task")?,
        title: req_str(j, "title")?,
        prompt: req_str(j, "prompt")?,
        status,
        worker: opt_str(j, "worker")?,
        queued_at,
        messages,
    })
}

fn parse_state(raw: &str) -> Result<State, String> {
    let j = parse_json(raw)?;
    match j.get("version").and_then(to_u64) {
        Some(STATE_VERSION) => {}
        Some(v) => return Err(format!("state version {v} is not one this build reads")),
        None => return Err("state has no version".to_string()),
    }
    let next_id = j
        .get("next_id")
        .and_then(to_u64)
        .ok_or("state has no next_id")?;
    let raw_items = match j.get("items") {
        Some(Json::Arr(list)) => list,
        _ => return Err("state has no items list".to_string()),
    };
    let mut items: Vec<Item> = Vec::with_capacity(raw_items.len());
    for (n, entry) in raw_items.iter().enumerate() {
        let item = parse_item(entry).map_err(|e| format!("item {n}: {e}"))?;
        if item.id >= next_id {
            return Err(format!("item {n}: id {} is not below next_id", item.id));
        }
        if items.iter().any(|x| x.id == item.id) {
            return Err(format!("item {n}: duplicate id {}", item.id));
        }
        items.push(item);
    }
    Ok(State { next_id, items })
}

fn load_state(path: &Path) -> Result<State, String> {
    match fs::read_to_string(path) {
        Ok(raw) => parse_state(&raw).map_err(|e| {
            format!("{} is damaged ({e}); it has been left untouched", path.display())
        }),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(State {
            next_id: 1,
            items: Vec::new(),
        }),
        Err(e) => Err(format!("{} cannot be read: {e}", path.display())),
    }
}

/// Writes the whole state so that a crash leaves either the old file or the new one.
fn save_state(path: &Path, st: &State) -> io::Result<()> {
    let mut text = String::new();
    write_json(&state_json(st), &mut text);
    text.push('\n');
    let tmp = path.with_extension("tmp");
    {
        let mut f = File::create(&tmp)?;
        f.write_all(text.as_bytes())?;
        f.sync_all()?;
    }
    fs::rename(&tmp, path)?;
    let dir = match path.parent() {
        Some(d) if !d.as_os_str().is_empty() => d,
        _ => Path::new("."),
    };
    File::open(dir)?.sync_all()
}

// ---------------------------------------------------------------------------
// Shared server context
// ---------------------------------------------------------------------------

struct Ctx {
    token: String,
    tasks_path: PathBuf,
    state_path: PathBuf,
    state: Mutex<State>,
}

impl Ctx {
    fn lock(&self) -> MutexGuard<'_, State> {
        // Changes are made to a copy and swapped in only after saving, so the
        // guarded state is always consistent even if a thread panicked.
        self.state.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
    }
}

struct Reply {
    status: u16,
    body: Json,
}

fn reply(status: u16, body: Json) -> Reply {
    Reply { status, body }
}

fn fail(status: u16, message: impl Into<String>) -> Reply {
    reply(status, obj(vec![("error", Json::Str(message.into()))]))
}

fn ok_body() -> Json {
    obj(vec![("ok", Json::Bool(true))])
}

fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

/// Runs a read-only look at the state.
fn with_state(ctx: &Ctx, look: impl FnOnce(&State) -> Reply) -> Reply {
    let guard = ctx.lock();
    look(&guard)
}

/// Applies a change to a copy of the state, saves it, and only then makes it current.
/// The change returns the response body and whether anything changed.
fn commit<F>(ctx: &Ctx, change: F) -> Reply
where
    F: FnOnce(&mut State) -> Result<(Json, bool), Reply>,
{
    let mut guard = ctx.lock();
    let mut next = (*guard).clone();
    match change(&mut next) {
        Err(failure) => failure,
        Ok((body, changed)) => {
            if changed {
                if let Err(e) = save_state(&ctx.state_path, &next) {
                    return fail(500, format!("could not save state: {e}"));
                }
                *guard = next;
            }
            reply(200, body)
        }
    }
}

fn find_item_mut(st: &mut State, id: u64) -> Result<&mut Item, Reply> {
    st.items
        .iter_mut()
        .find(|i| i.id == id)
        .ok_or_else(|| fail(404, "no such item"))
}

// ---------------------------------------------------------------------------
// Dispatch rules
// ---------------------------------------------------------------------------

/// The most important task that is ready: never dispatched, and everything it
/// comes after is done. Ties go to the earlier entry in the list.
fn pick_ready<'a>(tasks: &'a [Task], st: &State) -> Option<&'a Task> {
    let done = |name: &str| {
        st.items
            .iter()
            .any(|i| i.task == name && i.status == Status::Done)
    };
    let mut best: Option<&Task> = None;
    for task in tasks {
        if st.items.iter().any(|i| i.task == task.id) {
            continue;
        }
        if !task.after.iter().all(|dep| done(dep.as_str())) {
            continue;
        }
        let better = match best {
            None => true,
            Some(b) => task.priority > b.priority,
        };
        if better {
            best = Some(task);
        }
    }
    best
}

// ---------------------------------------------------------------------------
// HTTP
// ---------------------------------------------------------------------------

struct Request {
    method: String,
    path: String,
    authorization: Option<String>,
    body: Vec<u8>,
}

/// Reads one line, charging its length to the head budget.
fn read_line(reader: &mut BufReader<&TcpStream>, budget: &mut usize) -> Result<String, Reply> {
    let mut buf = Vec::new();
    let limit = *budget as u64 + 1;
    let n = reader
        .by_ref()
        .take(limit)
        .read_until(b'\n', &mut buf)
        .map_err(|_| fail(400, "request could not be read"))?;
    if n == 0 {
        return Err(fail(400, "connection closed before the request was complete"));
    }
    if n > *budget || buf.last() != Some(&b'\n') {
        return Err(fail(400, "request head is too large"));
    }
    *budget -= n;
    buf.pop();
    if buf.last() == Some(&b'\r') {
        buf.pop();
    }
    String::from_utf8(buf).map_err(|_| fail(400, "request head is not valid UTF-8"))
}

fn read_request(stream: &TcpStream) -> Result<Request, Reply> {
    let mut reader = BufReader::new(stream);
    let mut budget = MAX_HEAD;

    let request_line = read_line(&mut reader, &mut budget)?;
    let mut parts = request_line.split(' ');
    let (method, target, version) = match (parts.next(), parts.next(), parts.next()) {
        (Some(m), Some(t), Some(v)) if !m.is_empty() => (m, t, v),
        _ => return Err(fail(400, "malformed request line")),
    };
    if !version.starts_with("HTTP/1.") {
        return Err(fail(400, "only HTTP/1.x is supported"));
    }
    if !target.starts_with('/') {
        return Err(fail(400, "request target must be a path"));
    }
    let method = method.to_string();
    let path = target.split('?').next().unwrap_or("").to_string();

    let mut authorization: Option<String> = None;
    let mut content_length: Option<usize> = None;
    loop {
        let line = read_line(&mut reader, &mut budget)?;
        if line.is_empty() {
            break;
        }
        let (name, value) = line
            .split_once(':')
            .ok_or_else(|| fail(400, "malformed header"))?;
        let value = value.trim();
        match name.trim().to_ascii_lowercase().as_str() {
            "authorization" => {
                if authorization.is_none() {
                    authorization = Some(value.to_string());
                }
            }
            "content-length" => {
                let n: usize = value
                    .parse()
                    .map_err(|_| fail(400, "Content-Length is not a number"))?;
                if content_length.replace(n).is_some() {
                    return Err(fail(400, "Content-Length given twice"));
                }
            }
            "transfer-encoding" => {
                return Err(fail(400, "chunked bodies are not supported; send Content-Length"));
            }
            _ => {}
        }
    }

    let len = content_length.unwrap_or(0);
    if len > MAX_BODY {
        return Err(fail(413, "request body is too large"));
    }
    let mut body = vec![0u8; len];
    reader
        .read_exact(&mut body)
        .map_err(|_| fail(400, "body is shorter than Content-Length"))?;

    Ok(Request {
        method,
        path,
        authorization,
        body,
    })
}

fn reason(status: u16) -> &'static str {
    match status {
        200 => "OK",
        400 => "Bad Request",
        401 => "Unauthorized",
        404 => "Not Found",
        405 => "Method Not Allowed",
        409 => "Conflict",
        413 => "Payload Too Large",
        500 => "Internal Server Error",
        _ => "Unknown",
    }
}

fn write_response<W: Write>(out: &mut W, answer: &Reply) {
    let mut body = String::new();
    write_json(&answer.body, &mut body);
    let head = format!(
        "HTTP/1.1 {} {}\r\nContent-Type: application/json; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
        answer.status,
        reason(answer.status),
        body.len()
    );
    let _ = out.write_all(head.as_bytes());
    let _ = out.write_all(body.as_bytes());
    let _ = out.flush();
}

fn serve(stream: TcpStream, ctx: &Ctx) {
    let _ = stream.set_read_timeout(Some(Duration::from_secs(15)));
    let _ = stream.set_write_timeout(Some(Duration::from_secs(15)));
    let answer = match read_request(&stream) {
        Ok(req) => route(ctx, &req),
        Err(failure) => failure,
    };
    let mut out = &stream;
    write_response(&mut out, &answer);
}

fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    a.iter().zip(b).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
}

fn authorized(ctx: &Ctx, header: Option<&str>) -> bool {
    let Some(header) = header else {
        return false;
    };
    let mut parts = header.splitn(2, ' ');
    let (Some(scheme), Some(token)) = (parts.next(), parts.next()) else {
        return false;
    };
    scheme.eq_ignore_ascii_case("bearer")
        && constant_time_eq(token.trim().as_bytes(), ctx.token.as_bytes())
}

fn route(ctx: &Ctx, req: &Request) -> Reply {
    if !authorized(ctx, req.authorization.as_deref()) {
        return fail(401, "missing or wrong token");
    }
    let segs: Vec<&str> = req.path.split('/').filter(|s| !s.is_empty()).collect();
    match (req.method.as_str(), segs.as_slice()) {
        ("POST", ["api", "dispatch"]) => dispatch(ctx, &req.body),
        ("GET", ["api", "queue"]) => list_waiting(ctx),
        ("GET", ["api", "queue", id]) => with_id(id, |id| get_item(ctx, id)),
        ("POST", ["api", "queue", id, "take"]) => with_id(id, |id| take(ctx, id, &req.body)),
        ("POST", ["api", "queue", id, "report"]) => {
            with_id(id, |id| report(ctx, id, &req.body))
        }
        ("POST", ["api", "queue", id, "cancel"]) => with_id(id, |id| cancel(ctx, id)),
        (_, ["api", "dispatch"])
        | (_, ["api", "queue"])
        | (_, ["api", "queue", _])
        | (_, ["api", "queue", _, "take" | "report" | "cancel"]) => {
            fail(405, "method not allowed on this path")
        }
        _ => fail(404, "no such path"),
    }
}

fn with_id(raw: &str, f: impl FnOnce(u64) -> Reply) -> Reply {
    match raw.parse::<u64>() {
        Ok(id) => f(id),
        Err(_) => fail(404, "no such item"),
    }
}

fn parse_body(raw: &[u8]) -> Result<Json, Reply> {
    let text = std::str::from_utf8(raw).map_err(|_| fail(400, "body is not valid UTF-8"))?;
    match parse_json(text) {
        Ok(j @ Json::Obj(_)) => Ok(j),
        Ok(_) => Err(fail(400, "body must be a JSON object")),
        Err(e) => Err(fail(400, format!("body is not valid JSON: {e}"))),
    }
}

fn worker_of(body: &Json) -> Result<String, Reply> {
    match body.get("worker") {
        Some(Json::Str(w)) if !w.trim().is_empty() => Ok(w.clone()),
        _ => Err(fail(400, "worker must be a non-empty string")),
    }
}

// ---------------------------------------------------------------------------
// Endpoints
// ---------------------------------------------------------------------------

fn dispatch(ctx: &Ctx, raw: &[u8]) -> Reply {
    let body = match parse_body(raw) {
        Ok(b) => b,
        Err(failure) => return failure,
    };
    let wanted: Option<String> = match body.get("task") {
        None | Some(Json::Null) => None,
        Some(Json::Str(s)) => Some(s.clone()),
        Some(_) => return fail(400, "task must be a string"),
    };
    let tasks = match load_tasks(&ctx.tasks_path) {
        Ok(t) => t,
        Err(e) => return fail(409, e),
    };

    commit(ctx, |st| {
        let task: &Task = match &wanted {
            Some(name) => tasks
                .iter()
                .find(|t| &t.id == name)
                .ok_or_else(|| fail(404, format!("no task named {name:?}")))?,
            None => pick_ready(&tasks, st).ok_or_else(|| fail(409, "no task is ready"))?,
        };
        if let Some(busy) = st.items.iter().find(|i| {
            i.task == task.id && matches!(i.status, Status::Waiting | Status::Taken)
        }) {
            return Err(fail(
                409,
                format!(
                    "{} is already {} as item {}",
                    task.id,
                    busy.status.as_str(),
                    busy.id
                ),
            ));
        }
        let id = st.next_id;
        st.next_id += 1;
        st.items.push(Item {
            id,
            task: task.id.clone(),
            title: task.title.clone(),
            prompt: task.prompt.clone(),
            status: Status::Waiting,
            worker: None,
            queued_at: now(),
            messages: Vec::new(),
        });
        Ok((obj(vec![("id", num(id)), ("task", jstr(&task.id))]), true))
    })
}

fn list_waiting(ctx: &Ctx) -> Reply {
    with_state(ctx, |st| {
        let items: Vec<Json> = st
            .items
            .iter()
            .filter(|i| i.status == Status::Waiting)
            .map(item_json)
            .collect();
        reply(200, obj(vec![("items", Json::Arr(items))]))
    })
}

fn get_item(ctx: &Ctx, id: u64) -> Reply {
    with_state(ctx, |st| match st.items.iter().find(|i| i.id == id) {
        Some(it) => reply(200, obj(vec![("item", item_json(it))])),
        None => fail(404, "no such item"),
    })
}

fn take(ctx: &Ctx, id: u64, raw: &[u8]) -> Reply {
    let body = match parse_body(raw) {
        Ok(b) => b,
        Err(failure) => return failure,
    };
    let worker = match worker_of(&body) {
        Ok(w) => w,
        Err(failure) => return failure,
    };
    commit(ctx, |st| {
        let it = find_item_mut(st, id)?;
        if it.status != Status::Waiting {
            return Err(fail(
                409,
                format!("item is {}, not waiting", it.status.as_str()),
            ));
        }
        it.status = Status::Taken;
        it.worker = Some(worker);
        Ok((obj(vec![("item", item_json(it))]), true))
    })
}

fn report(ctx: &Ctx, id: u64, raw: &[u8]) -> Reply {
    let body = match parse_body(raw) {
        Ok(b) => b,
        Err(failure) => return failure,
    };
    let worker = match worker_of(&body) {
        Ok(w) => w,
        Err(failure) => return failure,
    };
    let text_value = match body.get("text") {
        Some(Json::Str(t)) => t.clone(),
        _ => return fail(400, "text must be a string"),
    };
    if text_value.len() > MAX_TEXT {
        return fail(400, "text is longer than 64 KiB");
    }
    let outcome = match body.get("outcome") {
        None | Some(Json::Null) => None,
        Some(Json::Str(s)) => match Outcome::parse(s) {
            Some(o) => Some(o),
            None => return fail(400, "outcome must be \"done\" or \"failed\""),
        },
        Some(_) => return fail(400, "outcome must be \"done\" or \"failed\""),
    };
    let key = match body.get("key") {
        None | Some(Json::Null) => None,
        Some(Json::Str(k)) => Some(k.clone()),
        Some(_) => return fail(400, "key must be a string"),
    };

    commit(ctx, |st| {
        let it = find_item_mut(st, id)?;
        if it.worker.as_deref() != Some(worker.as_str()) {
            return Err(fail(
                409,
                "only the worker who took this item can report on it",
            ));
        }
        if let Some(k) = &key {
            if it
                .messages
                .iter()
                .any(|m| m.key.as_deref() == Some(k.as_str()))
            {
                // Same key again: nothing changes.
                return Ok((ok_body(), false));
            }
        }
        it.messages.push(Message {
            worker: worker.clone(),
            text: text_value.clone(),
            outcome,
            key: key.clone(),
            at: now(),
        });
        // The first outcome stands. Only work still in progress can be finished.
        if let Some(o) = outcome {
            if it.status == Status::Taken {
                it.status = o.status();
            }
        }
        Ok((ok_body(), true))
    })
}

fn cancel(ctx: &Ctx, id: u64) -> Reply {
    commit(ctx, |st| {
        let it = find_item_mut(st, id)?;
        match it.status {
            Status::Waiting | Status::Taken => {
                it.status = Status::Cancelled;
                Ok((ok_body(), true))
            }
            other => Err(fail(
                409,
                format!("item is already {}", other.as_str()),
            )),
        }
    })
}

// ---------------------------------------------------------------------------
// Startup
// ---------------------------------------------------------------------------

struct Config {
    port: u16,
    token: String,
    tasks: PathBuf,
    data: PathBuf,
}

fn required(name: &str) -> Result<String, String> {
    match env::var(name) {
        Ok(v) if !v.is_empty() => Ok(v),
        _ => Err(format!("{name} must be set")),
    }
}

impl Config {
    fn from_env() -> Result<Config, String> {
        let port = required("PORT")?
            .parse::<u16>()
            .map_err(|_| "PORT must be a port number".to_string())?;
        Ok(Config {
            port,
            token: required("TOKEN")?,
            tasks: PathBuf::from(required("TASKS")?),
            data: PathBuf::from(required("DATA")?),
        })
    }
}

fn die(message: &str) -> ! {
    eprintln!("errand-board: {message}");
    process::exit(1);
}

fn main() {
    let config = Config::from_env().unwrap_or_else(|e| die(&e));

    if let Err(e) = fs::create_dir_all(&config.data) {
        die(&format!("cannot create DATA folder: {e}"));
    }
    let state_path = config.data.join("state.json");
    let state = load_state(&state_path).unwrap_or_else(|e| die(&e));

    let listener = TcpListener::bind(("127.0.0.1", config.port)).unwrap_or_else(|e| {
        die(&format!("cannot listen on 127.0.0.1:{}: {e}", config.port))
    });

    let ctx = Arc::new(Ctx {
        token: config.token,
        tasks_path: config.tasks,
        state_path,
        state: Mutex::new(state),
    });

    eprintln!("errand-board: listening on 127.0.0.1:{}", config.port);

    for incoming in listener.incoming() {
        match incoming {
            Ok(stream) => {
                let ctx = Arc::clone(&ctx);
                let spawned = thread::Builder::new().spawn(move || serve(stream, &ctx));
                if let Err(e) = spawned {
                    eprintln!("errand-board: cannot start a thread: {e}");
                }
            }
            Err(e) => eprintln!("errand-board: accept failed: {e}"),
        }
    }
}
```