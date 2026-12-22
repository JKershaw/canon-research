```rust
//! Errand board: hands work to AI agents over HTTP and remembers what they said.
//!
//! Environment: PORT, TOKEN, TASKS (hand-edited JSON task list, never written
//! by this program) and DATA (folder holding `queue.json`).
//!
//! Choices made where the brief left room:
//!   * A larger `priority` is more urgent; ties go to the task listed first.
//!   * `after` is one task id or a list of them. A task is ready once every
//!     task it comes after has a report with outcome "done".
//!   * Dispatch without `task` only picks tasks that were never queued before.
//!     Re-running a failed, cancelled or finished task is done by naming it.
//!   * `outcome` is "done" or "failed".
//!   * A second `take` by the worker that already holds the item succeeds
//!     again, so a retry after a lost answer is safe.

use std::cmp::Ordering;
use std::collections::{HashMap, HashSet};
use std::env;
use std::ffi::OsString;
use std::fs::{self, File, OpenOptions};
use std::io::{self, Read, Write};
use std::net::{Ipv4Addr, Shutdown, SocketAddr, TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::process::ExitCode;
use std::sync::atomic::{AtomicUsize, Ordering as AtomicOrdering};
use std::sync::{Arc, Mutex, MutexGuard};
use std::thread;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

const FORMAT_VERSION: u64 = 1;
const MAX_HEAD: usize = 16 * 1024;
const MAX_BODY: usize = 1024 * 1024;
const MAX_NAME: usize = 200;
const MAX_DEPTH: usize = 64;
const MAX_CONNECTIONS: usize = 64;
const IO_TIMEOUT: Duration = Duration::from_secs(10);
const REQUEST_DEADLINE: Duration = Duration::from_secs(30);

// ---------------------------------------------------------------------------
// JSON
// ---------------------------------------------------------------------------

type Fields = Vec<(String, Json)>;

/// Numbers keep their original text so that saved data round-trips exactly.
#[derive(Clone, Debug, PartialEq)]
enum Json {
    Null,
    Bool(bool),
    Num(String),
    Str(String),
    Arr(Vec<Json>),
    Obj(Fields),
}

impl Json {
    fn str(s: &str) -> Json {
        Json::Str(s.to_string())
    }

    fn uint(n: u64) -> Json {
        Json::Num(n.to_string())
    }

    fn float(f: f64) -> Json {
        // `Display` for a finite f64 never uses exponents, so it is valid JSON.
        if f.is_finite() {
            Json::Num(format!("{}", f))
        } else {
            Json::Num("0".to_string())
        }
    }

    fn as_f64(&self) -> Option<f64> {
        match self {
            Json::Num(n) => n.parse::<f64>().ok(),
            _ => None,
        }
    }

    fn as_u64(&self) -> Option<u64> {
        match self {
            Json::Num(n) => n.parse::<u64>().ok(),
            _ => None,
        }
    }

    fn kind(&self) -> &'static str {
        match self {
            Json::Null => "null",
            Json::Bool(_) => "a boolean",
            Json::Num(_) => "a number",
            Json::Str(_) => "a string",
            Json::Arr(_) => "an array",
            Json::Obj(_) => "an object",
        }
    }
}

fn field(name: &str, value: Json) -> (String, Json) {
    (name.to_string(), value)
}

/// Looks a key up; if it was written twice, the last one wins.
fn get<'a>(fields: &'a [(String, Json)], key: &str) -> Option<&'a Json> {
    fields.iter().rev().find(|(k, _)| k == key).map(|(_, v)| v)
}

struct JsonError {
    pos: usize,
    msg: &'static str,
}

struct Parser<'a> {
    src: &'a str,
    bytes: &'a [u8],
    pos: usize,
}

impl<'a> Parser<'a> {
    fn err<T>(&self, msg: &'static str) -> Result<T, JsonError> {
        Err(JsonError { pos: self.pos, msg })
    }

    fn peek(&self) -> Option<u8> {
        self.bytes.get(self.pos).copied()
    }

    fn skip_ws(&mut self) {
        while let Some(b' ' | b'\t' | b'\n' | b'\r') = self.peek() {
            self.pos += 1;
        }
    }

    fn value(&mut self, depth: usize) -> Result<Json, JsonError> {
        if depth > MAX_DEPTH {
            return self.err("nested too deeply");
        }
        self.skip_ws();
        match self.peek() {
            None => self.err("unexpected end of input"),
            Some(b'{') => self.object(depth),
            Some(b'[') => self.array(depth),
            Some(b'"') => Ok(Json::Str(self.string()?)),
            Some(b't') => self.literal("true", Json::Bool(true)),
            Some(b'f') => self.literal("false", Json::Bool(false)),
            Some(b'n') => self.literal("null", Json::Null),
            Some(b'-' | b'0'..=b'9') => self.number(),
            Some(b']' | b'}') => {
                self.err("unexpected closing bracket (is there a trailing comma before it?)")
            }
            Some(_) => self.err("unexpected character"),
        }
    }

    fn literal(&mut self, word: &str, value: Json) -> Result<Json, JsonError> {
        if self.bytes[self.pos..].starts_with(word.as_bytes()) {
            self.pos += word.len();
            Ok(value)
        } else {
            self.err("unexpected character")
        }
    }

    fn digits(&mut self) {
        while matches!(self.peek(), Some(b'0'..=b'9')) {
            self.pos += 1;
        }
    }

    fn number(&mut self) -> Result<Json, JsonError> {
        let start = self.pos;
        if self.peek() == Some(b'-') {
            self.pos += 1;
        }
        match self.peek() {
            Some(b'0') => self.pos += 1,
            Some(b'1'..=b'9') => self.digits(),
            _ => return self.err("malformed number"),
        }
        if self.peek() == Some(b'.') {
            self.pos += 1;
            if !matches!(self.peek(), Some(b'0'..=b'9')) {
                return self.err("malformed number");
            }
            self.digits();
        }
        if matches!(self.peek(), Some(b'e' | b'E')) {
            self.pos += 1;
            if matches!(self.peek(), Some(b'+' | b'-')) {
                self.pos += 1;
            }
            if !matches!(self.peek(), Some(b'0'..=b'9')) {
                return self.err("malformed number");
            }
            self.digits();
        }
        Ok(Json::Num(self.src[start..self.pos].to_string()))
    }

    fn string(&mut self) -> Result<String, JsonError> {
        self.pos += 1; // opening quote
        let mut out = String::new();
        loop {
            // Runs are only ever cut at ASCII bytes, so the slices stay valid UTF-8.
            let start = self.pos;
            while let Some(b) = self.peek() {
                if b == b'"' || b == b'\\' || b < 0x20 {
                    break;
                }
                self.pos += 1;
            }
            out.push_str(&self.src[start..self.pos]);
            match self.peek() {
                None => return self.err("unterminated string"),
                Some(b'"') => {
                    self.pos += 1;
                    return Ok(out);
                }
                Some(b'\\') => {
                    self.pos += 1;
                    self.escape(&mut out)?;
                }
                Some(_) => {
                    return self.err("raw line break or control character inside a string (write \\n instead)")
                }
            }
        }
    }

    fn escape(&mut self, out: &mut String) -> Result<(), JsonError> {
        let Some(b) = self.peek() else {
            return self.err("unterminated string");
        };
        match b {
            b'"' => out.push('"'),
            b'\\' => out.push('\\'),
            b'/' => out.push('/'),
            b'b' => out.push('\u{8}'),
            b'f' => out.push('\u{c}'),
            b'n' => out.push('\n'),
            b'r' => out.push('\r'),
            b't' => out.push('\t'),
            b'u' => {
                self.pos += 1;
                let hi = self.hex4()?;
                let code = if (0xD800..0xDC00).contains(&hi) {
                    if !self.bytes[self.pos..].starts_with(b"\\u") {
                        return self.err("unpaired surrogate in \\u escape");
                    }
                    self.pos += 2;
                    let lo = self.hex4()?;
                    if !(0xDC00..0xE000).contains(&lo) {
                        return self.err("unpaired surrogate in \\u escape");
                    }
                    0x10000 + ((hi - 0xD800) << 10) + (lo - 0xDC00)
                } else {
                    hi
                };
                match char::from_u32(code) {
                    Some(c) => out.push(c),
                    None => return self.err("unpaired surrogate in \\u escape"),
                }
                return Ok(());
            }
            _ => return self.err("unknown escape after backslash"),
        }
        self.pos += 1;
        Ok(())
    }

    fn hex4(&mut self) -> Result<u32, JsonError> {
        let mut value = 0u32;
        for _ in 0..4 {
            let digit = match self.peek() {
                Some(b @ b'0'..=b'9') => b - b'0',
                Some(b @ b'a'..=b'f') => b - b'a' + 10,
                Some(b @ b'A'..=b'F') => b - b'A' + 10,
                _ => return self.err("malformed \\u escape"),
            };
            value = value * 16 + u32::from(digit);
            self.pos += 1;
        }
        Ok(value)
    }

    fn array(&mut self, depth: usize) -> Result<Json, JsonError> {
        self.pos += 1;
        let mut items = Vec::new();
        self.skip_ws();
        if self.peek() == Some(b']') {
            self.pos += 1;
            return Ok(Json::Arr(items));
        }
        loop {
            items.push(self.value(depth + 1)?);
            self.skip_ws();
            match self.peek() {
                Some(b',') => self.pos += 1,
                Some(b']') => {
                    self.pos += 1;
                    return Ok(Json::Arr(items));
                }
                _ => return self.err("expected ',' or ']'"),
            }
        }
    }

    fn object(&mut self, depth: usize) -> Result<Json, JsonError> {
        self.pos += 1;
        let mut fields = Vec::new();
        self.skip_ws();
        if self.peek() == Some(b'}') {
            self.pos += 1;
            return Ok(Json::Obj(fields));
        }
        loop {
            self.skip_ws();
            if self.peek() != Some(b'"') {
                return self.err("expected a quoted key (is there a trailing comma before this?)");
            }
            let key = self.string()?;
            self.skip_ws();
            if self.peek() != Some(b':') {
                return self.err("expected ':' after the key");
            }
            self.pos += 1;
            let value = self.value(depth + 1)?;
            fields.push((key, value));
            self.skip_ws();
            match self.peek() {
                Some(b',') => self.pos += 1,
                Some(b'}') => {
                    self.pos += 1;
                    return Ok(Json::Obj(fields));
                }
                _ => return self.err("expected ',' or '}'"),
            }
        }
    }
}

fn parse_json(src: &str) -> Result<Json, String> {
    let mut p = Parser { src, bytes: src.as_bytes(), pos: 0 };
    let parsed = match p.value(0) {
        Ok(v) => {
            p.skip_ws();
            if p.pos < p.bytes.len() {
                p.err("unexpected text after the value")
            } else {
                Ok(v)
            }
        }
        Err(e) => Err(e),
    };
    parsed.map_err(|e| {
        let before = &p.bytes[..e.pos.min(p.bytes.len())];
        let line = before.iter().filter(|&&b| b == b'\n').count() + 1;
        let column = before.iter().rev().take_while(|&&b| b != b'\n').count() + 1;
        format!("{} at line {}, column {}", e.msg, line, column)
    })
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
            c if (c as u32) < 0x20 => out.push_str(&format!("\\u{:04x}", c as u32)),
            c => out.push(c),
        }
    }
    out.push('"');
}

fn newline(out: &mut String, indent: Option<usize>) {
    if let Some(n) = indent {
        out.push('\n');
        for _ in 0..n {
            out.push_str("  ");
        }
    }
}

/// `indent: None` writes compactly; `Some(level)` writes indented text.
fn write_json(v: &Json, out: &mut String, indent: Option<usize>) {
    let inner = indent.map(|n| n + 1);
    match v {
        Json::Null => out.push_str("null"),
        Json::Bool(b) => out.push_str(if *b { "true" } else { "false" }),
        Json::Num(n) => out.push_str(n),
        Json::Str(s) => write_str(s, out),
        Json::Arr(items) => {
            if items.is_empty() {
                out.push_str("[]");
                return;
            }
            out.push('[');
            for (i, item) in items.iter().enumerate() {
                if i > 0 {
                    out.push(',');
                }
                newline(out, inner);
                write_json(item, out, inner);
            }
            newline(out, indent);
            out.push(']');
        }
        Json::Obj(fields) => {
            if fields.is_empty() {
                out.push_str("{}");
                return;
            }
            out.push('{');
            for (i, (key, value)) in fields.iter().enumerate() {
                if i > 0 {
                    out.push(',');
                }
                newline(out, inner);
                write_str(key, out);
                out.push(':');
                if indent.is_some() {
                    out.push(' ');
                }
                write_json(value, out, inner);
            }
            newline(out, indent);
            out.push('}');
        }
    }
}

// ---------------------------------------------------------------------------
// The task list (read on every dispatch, never written)
// ---------------------------------------------------------------------------

struct Task {
    id: String,
    title: String,
    prompt: String,
    priority: f64,
    after: Vec<String>,
}

/// An id may be typed as a string or as a bare number.
fn id_text(v: &Json) -> Option<String> {
    match v {
        Json::Str(s) if !s.trim().is_empty() => Some(s.clone()),
        Json::Num(n) => Some(n.clone()),
        _ => None,
    }
}

fn parse_task(entry: &Json) -> Result<Task, String> {
    let Json::Obj(f) = entry else {
        return Err(format!("expected an object, found {}", entry.kind()));
    };
    let id = match get(f, "id") {
        None => return Err("`id` is missing".to_string()),
        Some(v) => id_text(v).ok_or("`id` must be a non-empty string or a number")?,
    };
    let prompt = match get(f, "prompt") {
        Some(Json::Str(s)) if !s.trim().is_empty() => s.clone(),
        Some(_) => return Err(format!("task `{}`: `prompt` must be a non-empty string", id)),
        None => return Err(format!("task `{}`: `prompt` is missing", id)),
    };
    let title = match get(f, "title") {
        None | Some(Json::Null) => String::new(),
        Some(Json::Str(s)) => s.clone(),
        Some(_) => return Err(format!("task `{}`: `title` must be a string", id)),
    };
    let priority = match get(f, "priority") {
        None | Some(Json::Null) => 0.0,
        Some(v) => match v.as_f64() {
            Some(p) if p.is_finite() => p,
            _ => return Err(format!("task `{}`: `priority` must be a number", id)),
        },
    };
    let bad_after = || format!("task `{}`: `after` must be a task id or a list of task ids", id);
    let after = match get(f, "after") {
        None | Some(Json::Null) => Vec::new(),
        Some(Json::Arr(list)) => {
            let mut ids = Vec::with_capacity(list.len());
            for v in list {
                ids.push(id_text(v).ok_or_else(bad_after)?);
            }
            ids
        }
        Some(v) => vec![id_text(v).ok_or_else(bad_after)?],
    };
    Ok(Task { id, title, prompt, priority, after })
}

fn load_tasks(path: &Path) -> Result<Vec<Task>, String> {
    let shown = path.display();
    let bytes = fs::read(path).map_err(|e| format!("cannot read the task list {}: {}", shown, e))?;
    let text = std::str::from_utf8(&bytes)
        .map_err(|_| format!("the task list {} is not UTF-8 text", shown))?;
    let text = text.strip_prefix('\u{feff}').unwrap_or(text);
    let json = parse_json(text)
        .map_err(|e| format!("the task list {} is not valid JSON: {}", shown, e))?;
    let Json::Arr(entries) = json else {
        return Err(format!("the task list {} must be a JSON array of tasks", shown));
    };
    let mut tasks = Vec::with_capacity(entries.len());
    let mut seen = HashSet::new();
    for (i, entry) in entries.iter().enumerate() {
        let task = parse_task(entry)
            .map_err(|e| format!("the task list {}: entry {}: {}", shown, i + 1, e))?;
        if !seen.insert(task.id.clone()) {
            return Err(format!("the task list {}: the id `{}` is used twice", shown, task.id));
        }
        tasks.push(task);
    }
    Ok(tasks)
}

fn unmet<'t>(task: &'t Task, finished: &HashSet<&str>) -> Vec<&'t str> {
    task.after
        .iter()
        .filter(|dep| !finished.contains(dep.as_str()))
        .map(String::as_str)
        .collect()
}

// ---------------------------------------------------------------------------
// The queue and its file
// ---------------------------------------------------------------------------

#[derive(Clone, Copy, PartialEq, Eq)]
enum State {
    Waiting,
    Taken,
    Reported,
    Cancelled,
}

impl State {
    fn name(self) -> &'static str {
        match self {
            State::Waiting => "waiting",
            State::Taken => "taken",
            State::Reported => "reported",
            State::Cancelled => "cancelled",
        }
    }

    fn parse(name: &str) -> Option<State> {
        match name {
            "waiting" => Some(State::Waiting),
            "taken" => Some(State::Taken),
            "reported" => Some(State::Reported),
            "cancelled" => Some(State::Cancelled),
            _ => None,
        }
    }
}

const ITEM_KEYS: [&str; 13] = [
    "id", "task", "title", "prompt", "priority", "state", "created", "worker", "taken",
    "outcome", "text", "key", "finished",
];
const BOARD_KEYS: [&str; 3] = ["version", "next", "items"];

#[derive(Clone)]
struct Item {
    id: String,
    task: String,
    title: String,
    prompt: String,
    priority: f64,
    state: State,
    created: u64,
    worker: Option<String>,
    taken: Option<u64>,
    outcome: Option<String>,
    text: Option<String>,
    key: Option<String>,
    finished: Option<u64>,
    /// Fields this build does not know; kept and written back untouched.
    extra: Fields,
}

fn need_str(f: &[(String, Json)], key: &str) -> Result<String, String> {
    match get(f, key) {
        Some(Json::Str(s)) => Ok(s.clone()),
        _ => Err(format!("an item has no usable `{}`", key)),
    }
}

fn maybe_str(f: &[(String, Json)], key: &str) -> Result<Option<String>, String> {
    match get(f, key) {
        None | Some(Json::Null) => Ok(None),
        Some(Json::Str(s)) => Ok(Some(s.clone())),
        Some(_) => Err(format!("an item's `{}` is not a string", key)),
    }
}

fn maybe_u64(f: &[(String, Json)], key: &str) -> Result<Option<u64>, String> {
    match get(f, key) {
        None | Some(Json::Null) => Ok(None),
        Some(v) => match v.as_u64() {
            Some(n) => Ok(Some(n)),
            None => Err(format!("an item's `{}` is not a whole number", key)),
        },
    }
}

impl Item {
    fn to_json(&self) -> Json {
        let mut f: Fields = vec![
            field("id", Json::str(&self.id)),
            field("task", Json::str(&self.task)),
            field("title", Json::str(&self.title)),
            field("prompt", Json::str(&self.prompt)),
            field("priority", Json::float(self.priority)),
            field("state", Json::str(self.state.name())),
            field("created", Json::uint(self.created)),
        ];
        if let Some(v) = &self.worker {
            f.push(field("worker", Json::str(v)));
        }
        if let Some(v) = self.taken {
            f.push(field("taken", Json::uint(v)));
        }
        if let Some(v) = &self.outcome {
            f.push(field("outcome", Json::str(v)));
        }
        if let Some(v) = &self.text {
            f.push(field("text", Json::str(v)));
        }
        if let Some(v) = &self.key {
            f.push(field("key", Json::str(v)));
        }
        if let Some(v) = self.finished {
            f.push(field("finished", Json::uint(v)));
        }
        f.extend(self.extra.iter().cloned());
        Json::Obj(f)
    }

    fn from_json(v: &Json) -> Result<Item, String> {
        let Json::Obj(f) = v else {
            return Err(format!("an item is {}, not an object", v.kind()));
        };
        let id = need_str(f, "id")?;
        let state_name = need_str(f, "state")?;
        let state = State::parse(&state_name)
            .ok_or_else(|| format!("item `{}` has the unknown state `{}`", id, state_name))?;
        let priority = match get(f, "priority").and_then(Json::as_f64) {
            Some(p) if p.is_finite() => p,
            _ => return Err(format!("item `{}` has no usable `priority`", id)),
        };
        let created = get(f, "created")
            .and_then(Json::as_u64)
            .ok_or_else(|| format!("item `{}` has no usable `created`", id))?;
        let item = Item {
            task: need_str(f, "task")?,
            title: need_str(f, "title")?,
            prompt: need_str(f, "prompt")?,
            priority,
            state,
            created,
            worker: maybe_str(f, "worker")?,
            taken: maybe_u64(f, "taken")?,
            outcome: maybe_str(f, "outcome")?,
            text: maybe_str(f, "text")?,
            key: maybe_str(f, "key")?,
            finished: maybe_u64(f, "finished")?,
            extra: f.iter().filter(|(k, _)| !ITEM_KEYS.contains(&k.as_str())).cloned().collect(),
            id,
        };
        let consistent = match item.state {
            State::Waiting | State::Cancelled => true,
            State::Taken => item.worker.is_some(),
            State::Reported => item.worker.is_some() && item.key.is_some() && item.outcome.is_some(),
        };
        if !consistent {
            return Err(format!("item `{}` is `{}` but lacks the fields that go with it", item.id, state_name));
        }
        Ok(item)
    }
}

#[derive(Clone)]
struct Board {
    next: u64,
    items: Vec<Item>,
    extra: Fields,
}

impl Board {
    fn empty() -> Board {
        Board { next: 1, items: Vec::new(), extra: Vec::new() }
    }

    fn to_json(&self) -> Json {
        let mut f: Fields = vec![
            field("version", Json::uint(FORMAT_VERSION)),
            field("next", Json::uint(self.next)),
            field("items", Json::Arr(self.items.iter().map(Item::to_json).collect())),
        ];
        f.extend(self.extra.iter().cloned());
        Json::Obj(f)
    }

    fn from_bytes(bytes: &[u8]) -> Result<Board, String> {
        let text = std::str::from_utf8(bytes).map_err(|_| "it is not UTF-8 text".to_string())?;
        let json = parse_json(text).map_err(|e| format!("it is not valid JSON: {}", e))?;
        let Json::Obj(f) = json else {
            return Err("its top level is not an object".to_string());
        };
        match get(&f, "version").and_then(Json::as_u64) {
            Some(FORMAT_VERSION) => {}
            Some(v) if v > FORMAT_VERSION => {
                return Err(format!(
                    "it was written by a newer build (format {}, this build reads format {})",
                    v, FORMAT_VERSION
                ))
            }
            _ => return Err("it has no usable `version`".to_string()),
        }
        let next = get(&f, "next")
            .and_then(Json::as_u64)
            .ok_or_else(|| "it has no usable `next`".to_string())?;
        let Some(Json::Arr(raw)) = get(&f, "items") else {
            return Err("it has no `items` list".to_string());
        };
        let mut items = Vec::with_capacity(raw.len());
        let mut seen = HashSet::new();
        for v in raw {
            let item = Item::from_json(v)?;
            if !seen.insert(item.id.clone()) {
                return Err(format!("the item id `{}` appears twice", item.id));
            }
            items.push(item);
        }
        let extra = f.iter().filter(|(k, _)| !BOARD_KEYS.contains(&k.as_str())).cloned().collect();
        Ok(Board { next, items, extra })
    }

    fn fresh_id(&mut self) -> String {
        loop {
            let id = format!("q{}", self.next);
            self.next = self.next.wrapping_add(1);
            if !self.items.iter().any(|item| item.id == id) {
                return id;
            }
        }
    }
}

enum SaveError {
    /// The old file is still the one on disk.
    NotSaved(io::Error),
    /// The new file is in place, but the folder could not be flushed.
    NotSynced(io::Error),
}

struct Store {
    dir: PathBuf,
    file: PathBuf,
    tmp: PathBuf,
}

impl Store {
    fn open(dir: &Path) -> Result<(Store, Board), String> {
        fs::create_dir_all(dir)
            .map_err(|e| format!("cannot use the DATA folder {}: {}", dir.display(), e))?;
        let store = Store {
            dir: dir.to_path_buf(),
            file: dir.join("queue.json"),
            tmp: dir.join("queue.json.tmp"),
        };
        let board = match fs::read(&store.file) {
            Err(e) if e.kind() == io::ErrorKind::NotFound => {
                eprintln!("errand-board: no {} yet, starting with an empty queue", store.file.display());
                Board::empty()
            }
            Err(e) => return Err(format!("cannot read {}: {}", store.file.display(), e)),
            Ok(bytes) => Board::from_bytes(&bytes).map_err(|why| {
                format!(
                    "{} cannot be used: {}. It has been left exactly as it is; \
                     repair it or move it aside, then start again.",
                    store.file.display(),
                    why
                )
            })?,
        };
        Ok((store, board))
    }

    /// Write a complete new file beside the old one, flush it, then swap it in.
    fn save(&self, board: &Board) -> Result<(), SaveError> {
        let mut text = String::new();
        write_json(&board.to_json(), &mut text, Some(0));
        text.push('\n');
        let replace = || -> io::Result<()> {
            let mut f = OpenOptions::new().write(true).create(true).truncate(true).open(&self.tmp)?;
            f.write_all(text.as_bytes())?;
            f.sync_all()?;
            drop(f);
            fs::rename(&self.tmp, &self.file)
        };
        replace().map_err(SaveError::NotSaved)?;
        self.sync_dir().map_err(SaveError::NotSynced)
    }

    fn sync_dir(&self) -> io::Result<()> {
        File::open(&self.dir)?.sync_all()
    }
}

// ---------------------------------------------------------------------------
// The API
// ---------------------------------------------------------------------------

struct Reply {
    status: u16,
    body: Json,
}

impl Reply {
    fn ok(fields: Fields) -> Reply {
        Reply { status: 200, body: Json::Obj(fields) }
    }

    fn done() -> Reply {
        Reply::ok(vec![field("ok", Json::Bool(true))])
    }

    fn item(item: &Item) -> Reply {
        Reply::ok(vec![field("item", item.to_json())])
    }

    fn error(status: u16, message: impl Into<String>) -> Reply {
        Reply { status, body: Json::Obj(vec![field("error", Json::Str(message.into()))]) }
    }
}

struct Shared {
    board: Board,
    /// The file on disk is newer than the last flush of its folder.
    unsynced: bool,
}

struct App {
    token: String,
    tasks_path: PathBuf,
    store: Store,
    shared: Mutex<Shared>,
}

fn now() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0)
}

fn same_bytes(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    a.iter().zip(b).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
}

fn body_object(body: &[u8], may_be_empty: bool) -> Result<Fields, Reply> {
    let text = std::str::from_utf8(body).map_err(|_| Reply::error(400, "the body is not UTF-8"))?;
    if may_be_empty && text.trim().is_empty() {
        return Ok(Vec::new());
    }
    match parse_json(text) {
        Ok(Json::Obj(fields)) => Ok(fields),
        Ok(other) => Err(Reply::error(400, format!("the body must be a JSON object, not {}", other.kind()))),
        Err(e) => Err(Reply::error(400, format!("the body is not JSON: {}", e))),
    }
}

fn text_field<'a>(fields: &'a [(String, Json)], name: &str, max: usize) -> Result<&'a str, Reply> {
    match get(fields, name) {
        Some(Json::Str(s)) if !s.is_empty() && s.len() <= max => Ok(s.as_str()),
        Some(Json::Str(_)) => Err(Reply::error(400, format!("`{}` must be 1 to {} bytes long", name, max))),
        Some(_) => Err(Reply::error(400, format!("`{}` must be a string", name))),
        None => Err(Reply::error(400, format!("`{}` is missing", name))),
    }
}

fn find(board: &Board, id: &str) -> Result<usize, Reply> {
    board
        .items
        .iter()
        .position(|item| item.id == id)
        .ok_or_else(|| Reply::error(404, format!("no queue item `{}`", id)))
}

impl App {
    fn authorized(&self, header: Option<&str>) -> bool {
        let Some(value) = header else {
            return false;
        };
        let Some((scheme, given)) = value.split_once(' ') else {
            return false;
        };
        scheme.eq_ignore_ascii_case("bearer") && same_bytes(given.trim().as_bytes(), self.token.as_bytes())
    }

    /// Takes the lock, and refuses to answer from state that is not yet
    /// known to be safely on disk.
    fn lock(&self) -> Result<MutexGuard<'_, Shared>, Reply> {
        let mut shared = self.shared.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
        if shared.unsynced {
            match self.store.sync_dir() {
                Ok(()) => shared.unsynced = false,
                Err(e) => {
                    eprintln!("errand-board: still cannot flush {}: {}", self.store.dir.display(), e);
                    return Err(Reply::error(500, "storage is failing; nothing can be confirmed as saved"));
                }
            }
        }
        Ok(shared)
    }

    /// Saves `board`, and only then makes it the state the server answers from.
    fn commit(&self, shared: &mut Shared, board: Board) -> Result<(), Reply> {
        match self.store.save(&board) {
            Ok(()) => {
                shared.board = board;
                Ok(())
            }
            Err(SaveError::NotSaved(e)) => {
                eprintln!("errand-board: could not save {}: {}", self.store.file.display(), e);
                Err(Reply::error(500, "could not save, so nothing was changed"))
            }
            Err(SaveError::NotSynced(e)) => {
                // Disk now holds the new version; follow it, but promise nothing.
                shared.board = board;
                shared.unsynced = true;
                eprintln!("errand-board: could not flush {}: {}", self.store.dir.display(), e);
                Err(Reply::error(500, "the change could not be confirmed as saved; try again"))
            }
        }
    }

    fn route(&self, method: &str, path: &str, body: &[u8]) -> Result<Reply, Reply> {
        let segments: Vec<&str> = match path.strip_prefix('/') {
            Some(rest) => rest.split('/').collect(),
            None => Vec::new(),
        };
        match (method, segments.as_slice()) {
            ("POST", ["api", "dispatch"]) => self.dispatch(body),
            ("GET", ["api", "queue"]) => self.list(),
            ("POST", ["api", "queue", id, "take"]) => self.take(id, body),
            ("POST", ["api", "queue", id, "report"]) => self.report(id, body),
            ("POST", ["api", "queue", id, "cancel"]) => self.cancel(id, body),
            _ => Err(Reply::error(404, "no such route")),
        }
    }

    fn dispatch(&self, body: &[u8]) -> Result<Reply, Reply> {
        let fields = body_object(body, true)?;
        let wanted = match get(&fields, "task") {
            None | Some(Json::Null) => None,
            Some(v) => Some(id_text(v).ok_or_else(|| Reply::error(400, "`task` must be a task id"))?),
        };
        let tasks = load_tasks(&self.tasks_path).map_err(|e| {
            eprintln!("errand-board: {}", e);
            Reply::error(500, e)
        })?;

        let mut shared = self.lock()?;
        let task: &Task = {
            let mut active: HashMap<&str, &str> = HashMap::new();
            let mut finished: HashSet<&str> = HashSet::new();
            let mut known: HashSet<&str> = HashSet::new();
            for item in &shared.board.items {
                known.insert(item.task.as_str());
                match item.state {
                    State::Waiting | State::Taken => {
                        active.insert(item.task.as_str(), item.id.as_str());
                    }
                    State::Reported if item.outcome.as_deref() == Some("done") => {
                        finished.insert(item.task.as_str());
                    }
                    _ => {}
                }
            }
            match &wanted {
                Some(want) => {
                    let task = tasks
                        .iter()
                        .find(|t| t.id == *want)
                        .ok_or_else(|| Reply::error(404, format!("no task `{}` in the task list", want)))?;
                    if let Some(item_id) = active.get(task.id.as_str()) {
                        return Err(Reply::error(
                            409,
                            format!("task `{}` is already in the queue as `{}`", task.id, item_id),
                        ));
                    }
                    let waits = unmet(task, &finished);
                    if !waits.is_empty() {
                        return Err(Reply::error(
                            409,
                            format!("task `{}` is not ready: it comes after `{}`", task.id, waits.join("`, `")),
                        ));
                    }
                    task
                }
                None => {
                    let mut best: Option<&Task> = None;
                    for t in &tasks {
                        if known.contains(t.id.as_str()) || !unmet(t, &finished).is_empty() {
                            continue;
                        }
                        if best.map_or(true, |b| t.priority > b.priority) {
                            best = Some(t);
                        }
                    }
                    best.ok_or_else(|| Reply::error(409, "no task is ready"))?
                }
            }
        };

        let mut board = shared.board.clone();
        let id = board.fresh_id();
        board.items.push(Item {
            id: id.clone(),
            task: task.id.clone(),
            title: task.title.clone(),
            prompt: task.prompt.clone(),
            priority: task.priority,
            state: State::Waiting,
            created: now(),
            worker: None,
            taken: None,
            outcome: None,
            text: None,
            key: None,
            finished: None,
            extra: Vec::new(),
        });
        self.commit(&mut shared, board)?;
        Ok(Reply::ok(vec![field("id", Json::Str(id)), field("task", Json::str(&task.id))]))
    }

    fn list(&self) -> Result<Reply, Reply> {
        let shared = self.lock()?;
        let mut waiting: Vec<&Item> =
            shared.board.items.iter().filter(|item| item.state == State::Waiting).collect();
        // Stable sort: most urgent first, oldest first among equals.
        waiting.sort_by(|a, b| b.priority.partial_cmp(&a.priority).unwrap_or(Ordering::Equal));
        let items = waiting.iter().map(|item| item.to_json()).collect();
        Ok(Reply::ok(vec![field("items", Json::Arr(items))]))
    }

    fn take(&self, id: &str, body: &[u8]) -> Result<Reply, Reply> {
        let fields = body_object(body, false)?;
        let worker = text_field(&fields, "worker", MAX_NAME)?;

        let mut shared = self.lock()?;
        let at = find(&shared.board, id)?;
        let item = &shared.board.items[at];
        match item.state {
            State::Waiting => {}
            State::Taken if item.worker.as_deref() == Some(worker) => return Ok(Reply::item(item)),
            State::Taken => return Err(Reply::error(409, "another worker already took this item")),
            State::Reported => return Err(Reply::error(409, "this item is already finished")),
            State::Cancelled => return Err(Reply::error(409, "this item was cancelled")),
        }

        let mut board = shared.board.clone();
        let item = &mut board.items[at];
        item.state = State::Taken;
        item.worker = Some(worker.to_string());
        item.taken = Some(now());
        let reply = Reply::item(item);
        self.commit(&mut shared, board)?;
        Ok(reply)
    }

    fn report(&self, id: &str, body: &[u8]) -> Result<Reply, Reply> {
        let fields = body_object(body, false)?;
        let worker = text_field(&fields, "worker", MAX_NAME)?;
        let key = text_field(&fields, "key", MAX_NAME)?;
        let outcome = match get(&fields, "outcome") {
            Some(Json::Str(s)) if matches!(s.as_str(), "done" | "failed") => s.as_str(),
            _ => return Err(Reply::error(400, "`outcome` must be \"done\" or \"failed\"")),
        };
        let text = match get(&fields, "text") {
            Some(Json::Str(s)) => s.as_str(),
            _ => return Err(Reply::error(400, "`text` must be a string")),
        };

        let mut shared = self.lock()?;
        let at = find(&shared.board, id)?;
        let item = &shared.board.items[at];
        match item.state {
            State::Waiting => return Err(Reply::error(409, "this item has not been taken")),
            State::Cancelled => return Err(Reply::error(409, "this item was cancelled")),
            State::Taken | State::Reported => {}
        }
        if item.worker.as_deref() != Some(worker) {
            return Err(Reply::error(409, "this item is held by another worker"));
        }
        if item.state == State::Reported {
            return if item.key.as_deref() == Some(key) {
                Ok(Reply::done()) // the same report again: nothing changes
            } else {
                Err(Reply::error(409, "this item already has a report under a different key"))
            };
        }

        let mut board = shared.board.clone();
        let item = &mut board.items[at];
        item.state = State::Reported;
        item.outcome = Some(outcome.to_string());
        item.text = Some(text.to_string());
        item.key = Some(key.to_string());
        item.finished = Some(now());
        self.commit(&mut shared, board)?;
        Ok(Reply::done())
    }

    fn cancel(&self, id: &str, body: &[u8]) -> Result<Reply, Reply> {
        body_object(body, true)?;

        let mut shared = self.lock()?;
        let at = find(&shared.board, id)?;
        match shared.board.items[at].state {
            State::Cancelled => return Ok(Reply::done()),
            State::Reported => return Err(Reply::error(409, "this item is already finished")),
            State::Waiting | State::Taken => {}
        }

        let mut board = shared.board.clone();
        let item = &mut board.items[at];
        item.state = State::Cancelled;
        item.finished = Some(now());
        self.commit(&mut shared, board)?;
        Ok(Reply::done())
    }
}

// ---------------------------------------------------------------------------
// HTTP
// ---------------------------------------------------------------------------

struct Request {
    method: String,
    path: String,
    authorization: Option<String>,
    /// A body that could not be accepted is answered only after the token check.
    body: Result<Vec<u8>, Reply>,
}

fn malformed(why: &str) -> Option<Reply> {
    Some(Reply::error(400, format!("malformed request: {}", why)))
}

/// Appends whatever arrives next. `Ok(0)` means the other side closed.
fn read_some(stream: &mut TcpStream, buf: &mut Vec<u8>, deadline: Instant) -> Result<usize, Option<Reply>> {
    let mut chunk = [0u8; 8192];
    loop {
        if Instant::now() >= deadline {
            return Err(None);
        }
        match stream.read(&mut chunk) {
            Ok(n) => {
                buf.extend_from_slice(&chunk[..n]);
                return Ok(n);
            }
            Err(e) if e.kind() == io::ErrorKind::Interrupted => continue,
            Err(_) => return Err(None),
        }
    }
}

/// `Err(Some(reply))` is a request we can still answer; `Err(None)` is a dead connection.
fn read_request(stream: &mut TcpStream) -> Result<Request, Option<Reply>> {
    let deadline = Instant::now() + REQUEST_DEADLINE;
    let mut buf: Vec<u8> = Vec::with_capacity(2048);
    let head_end = loop {
        if let Some(at) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
            break at + 4;
        }
        if buf.len() > MAX_HEAD {
            return Err(Some(Reply::error(431, "the request headers are too large")));
        }
        if read_some(stream, &mut buf, deadline)? == 0 {
            return Err(None);
        }
    };

    let head = std::str::from_utf8(&buf[..head_end - 4]).map_err(|_| malformed("the headers are not UTF-8"))?;
    let mut lines = head.split("\r\n");
    let mut parts = lines.next().unwrap_or("").split(' ');
    let (method, target) = match (parts.next(), parts.next(), parts.next(), parts.next()) {
        (Some(m), Some(t), Some(v), None) if !m.is_empty() && v.starts_with("HTTP/1.") => (m.to_string(), t),
        _ => return Err(malformed("bad request line")),
    };

    let mut authorization: Option<String> = None;
    let mut length: Option<usize> = None;
    let mut chunked = false;
    let mut expects_continue = false;
    for line in lines {
        let Some((name, value)) = line.split_once(':') else {
            return Err(malformed("bad header line"));
        };
        let value = value.trim();
        if name.eq_ignore_ascii_case("authorization") {
            if authorization.is_none() {
                authorization = Some(value.to_string());
            }
        } else if name.eq_ignore_ascii_case("content-length") {
            let parsed = if !value.is_empty() && value.bytes().all(|b| b.is_ascii_digit()) {
                value.parse::<usize>().ok()
            } else {
                None
            };
            match (parsed, length) {
                (Some(n), None) => length = Some(n),
                (Some(n), Some(m)) if n == m => {}
                _ => return Err(malformed("bad Content-Length")),
            }
        } else if name.eq_ignore_ascii_case("transfer-encoding") {
            chunked = true;
        } else if name.eq_ignore_ascii_case("expect") {
            expects_continue = value.eq_ignore_ascii_case("100-continue");
        }
    }

    let path = target.split('?').next().unwrap_or("").to_string();
    let wanted = length.unwrap_or(0);
    let body = if chunked {
        Err(Reply::error(411, "send a Content-Length; chunked bodies are not accepted"))
    } else if wanted > MAX_BODY {
        Err(Reply::error(413, format!("the body is larger than {} bytes", MAX_BODY)))
    } else {
        let mut body = buf[head_end..].to_vec();
        if body.len() < wanted && expects_continue && stream.write_all(b"HTTP/1.1 100 Continue\r\n\r\n").is_err() {
            return Err(None);
        }
        while body.len() < wanted {
            if read_some(stream, &mut body, deadline)? == 0 {
                return Err(malformed("the body is shorter than its Content-Length"));
            }
        }
        body.truncate(wanted);
        Ok(body)
    };

    Ok(Request { method, path, authorization, body })
}

fn respond(app: &App, request: Request) -> Reply {
    if !app.authorized(request.authorization.as_deref()) {
        return Reply::error(401, "missing or wrong bearer token");
    }
    let body = match request.body {
        Ok(body) => body,
        Err(reply) => return reply,
    };
    app.route(&request.method, &request.path, &body).unwrap_or_else(|refusal| refusal)
}

fn reason(status: u16) -> &'static str {
    match status {
        200 => "OK",
        400 => "Bad Request",
        401 => "Unauthorized",
        404 => "Not Found",
        409 => "Conflict",
        411 => "Length Required",
        413 => "Content Too Large",
        431 => "Request Header Fields Too Large",
        500 => "Internal Server Error",
        503 => "Service Unavailable",
        _ => "Error",
    }
}

fn send(stream: &mut TcpStream, reply: &Reply) {
    let mut body = String::new();
    write_json(&reply.body, &mut body, None);
    body.push('\n');
    let mut message = format!(
        "HTTP/1.1 {} {}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n",
        reply.status,
        reason(reply.status),
        body.len()
    );
    if reply.status == 401 {
        message.push_str("WWW-Authenticate: Bearer\r\n");
    }
    message.push_str("\r\n");
    message.push_str(&body);
    // The client may already be gone; there is nobody left to tell.
    let _ = stream.write_all(message.as_bytes());
    let _ = stream.flush();
    let _ = stream.shutdown(Shutdown::Write);
}

/// Swallow what the client is still sending, so that closing does not
/// reset the connection before it has read our answer.
fn drain(stream: &mut TcpStream) {
    let _ = stream.set_read_timeout(Some(Duration::from_millis(300)));
    let mut sink = [0u8; 4096];
    let mut left: usize = 256 * 1024;
    while left > 0 {
        match stream.read(&mut sink) {
            Ok(0) | Err(_) => break,
            Ok(n) => left = left.saturating_sub(n),
        }
    }
}

fn serve(app: &App, mut stream: TcpStream) {
    let _ = stream.set_read_timeout(Some(IO_TIMEOUT));
    let _ = stream.set_write_timeout(Some(IO_TIMEOUT));
    let _ = stream.set_nodelay(true);
    let reply = match read_request(&mut stream) {
        Ok(request) => respond(app, request),
        Err(Some(reply)) => reply,
        Err(None) => return,
    };
    send(&mut stream, &reply);
    drain(&mut stream);
}

// ---------------------------------------------------------------------------
// Start-up
// ---------------------------------------------------------------------------

/// Gives a connection slot back when its thread ends, however it ends.
struct Slot(Arc<AtomicUsize>);

impl Drop for Slot {
    fn drop(&mut self) {
        self.0.fetch_sub(1, AtomicOrdering::SeqCst);
    }
}

fn required(name: &str) -> Result<OsString, String> {
    match env::var_os(name) {
        Some(value) if !value.is_empty() => Ok(value),
        _ => Err(format!("the environment variable {} is not set", name)),
    }
}

fn required_text(name: &str) -> Result<String, String> {
    required(name)?
        .into_string()
        .map_err(|_| format!("the environment variable {} is not valid text", name))
}

fn run() -> Result<(), String> {
    let port: u16 = required_text("PORT")?
        .trim()
        .parse()
        .map_err(|_| "PORT must be a number from 0 to 65535".to_string())?;
    let token = required_text("TOKEN")?;
    if token.bytes().any(|b| b <= b' ' || b == 0x7f) {
        return Err("TOKEN must not contain spaces or control characters".to_string());
    }
    let tasks_path = PathBuf::from(required("TASKS")?);
    let data_dir = PathBuf::from(required("DATA")?);

    let (store, board) = Store::open(&data_dir)?;
    eprintln!("errand-board: {} queue item(s) remembered in {}", board.items.len(), store.file.display());
    match load_tasks(&tasks_path) {
        Ok(tasks) => eprintln!("errand-board: {} task(s) in {}", tasks.len(), tasks_path.display()),
        Err(e) => eprintln!("errand-board: warning: {} (dispatch will answer 500 until it is fixed)", e),
    }

    let address = SocketAddr::from((Ipv4Addr::LOCALHOST, port));
    let listener = TcpListener::bind(address).map_err(|e| format!("cannot listen on {}: {}", address, e))?;
    match listener.local_addr() {
        Ok(actual) => eprintln!("errand-board: listening on http://{}", actual),
        Err(_) => eprintln!("errand-board: listening on http://{}", address),
    }

    let app = Arc::new(App {
        token,
        tasks_path,
        store,
        shared: Mutex::new(Shared { board, unsynced: false }),
    });
    let live = Arc::new(AtomicUsize::new(0));

    for connection in listener.incoming() {
        let mut stream = match connection {
            Ok(stream) => stream,
            Err(e) => {
                eprintln!("errand-board: could not accept a connection: {}", e);
                thread::sleep(Duration::from_millis(50));
                continue;
            }
        };
        if live.fetch_add(1, AtomicOrdering::SeqCst) >= MAX_CONNECTIONS {
            live.fetch_sub(1, AtomicOrdering::SeqCst);
            let _ = stream.set_write_timeout(Some(Duration::from_secs(1)));
            send(&mut stream, &Reply::error(503, "too busy; try again shortly"));
            continue;
        }
        let slot = Slot(Arc::clone(&live));
        let app = Arc::clone(&app);
        let spawned = thread::Builder::new().name("errand-connection".to_string()).spawn(move || {
            let _slot = slot;
            serve(&app, stream);
        });
        if let Err(e) = spawned {
            eprintln!("errand-board: could not start a thread for a connection: {}", e);
        }
    }
    Ok(())
}

fn main() -> ExitCode {
    match run() {
        Ok(()) => ExitCode::SUCCESS,
        Err(message) => {
            eprintln!("errand-board: {}", message);
            ExitCode::FAILURE
        }
    }
}
```

I had no tools to compile or run this, so it is untested; build it with `rustc -O errand_board.rs` and expect that a first compile may turn up small fixes.

Choices I made where the pages were open:

- **Priority:** a larger number is more urgent, and ties go to the task listed first in the file.
- **Ready:** a task is ready once every task in its `after` has a report with outcome `"done"`. `after` may be one id or a list.
- **Dispatch without `task`:** it only picks tasks that have never been queued, so a failed or cancelled task is not re-queued forever. Naming a task re-runs it.
- **Dispatch refusals:** 409 if the task is already waiting or taken, if it is not ready, or if nothing is ready. An unknown task id is 404.
- **Outcome:** `"done"` or `"failed"`; anything else is 400, as are missing or wrongly typed fields.
- **Take:** the worker that already holds an item gets 200 again, so a retry after a lost answer is safe. Any other worker gets 409.
- **Report:** one report finishes the item. The same `key` again answers `{ ok: true }` and changes nothing; a different key afterwards is 409.
- **Cancel:** works on waiting or taken items and is repeatable. A finished item gives 409.
- **Token:** checked before anything else, so a wrong token gets 401 even on an unknown path.
- **Task file:** re-read on every dispatch, so hand edits take effect at once. If it is broken, dispatch answers 500 with the line and column, and the rest of the API keeps working.
- **Storage:** everything lives in `DATA/queue.json`. If that file is unreadable or from a newer format, the server refuses to start and leaves it untouched.
- **Reading reports:** the API page has no request for it, so what agents said is read from `DATA/queue.json`.

Two limits to know about:

- **One server per `DATA` folder:** nothing stops two servers sharing one folder, and they would overwrite each other.
- **Abandoned items:** an item taken by a worker that then dies stays taken until someone cancels it and dispatches the task again.