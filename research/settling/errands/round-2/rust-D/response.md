```rust
//! Errand board: hands work to AI agents over HTTP and remembers what they said.
//!
//! Environment: PORT, TOKEN, TASKS (hand-edited JSON list, never written here)
//! and DATA (a folder this program owns). Listens on 127.0.0.1 only.
//!
//! Storage format (version 1): one file per queue item, `DATA/items/<id>.json`:
//!   {"format":1,"id":N,"task":"..","title":"..","prompt":"..","status":"..",
//!    "worker":".."|null,"created":unix-seconds,
//!    "messages":[{"at":unix-seconds,"worker":"..","text":"..",
//!                 "outcome":"done"|"failed"|null,"key":".."|null}]}
//! Every change touches exactly one item and replaces its file atomically
//! (write temp, fsync, rename, fsync directory) before the request is answered.
//! A file that cannot be understood stops the server at startup, untouched.

use std::collections::{BTreeMap, HashMap, HashSet};
use std::env;
use std::fs::{self, File, OpenOptions};
use std::io::{self, Read, Write};
use std::net::{Ipv4Addr, Shutdown, TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::process::ExitCode;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};
use std::thread;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

const FORMAT: u64 = 1;
const MAX_HEAD: usize = 16 * 1024;
const MAX_BODY: usize = 1024 * 1024;
const MAX_TEXT: usize = 64 * 1024; // longest report text, in bytes
const MAX_NAME: usize = 200; // longest worker name or key, in bytes
const MAX_TASKS_BYTES: u64 = 4 * 1024 * 1024;
const MAX_CONNECTIONS: usize = 64;
const MAX_DEPTH: usize = 64;
const MAX_SAFE: f64 = 9_007_199_254_740_991.0; // 2^53 - 1
const IO_TIMEOUT: Duration = Duration::from_secs(10);
const REQUEST_DEADLINE: Duration = Duration::from_secs(30);

// ---------------------------------------------------------------- JSON

#[derive(Clone, Debug, PartialEq)]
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
            Json::Obj(fields) => fields.iter().find(|(k, _)| k == key).map(|(_, v)| v),
            _ => None,
        }
    }

    fn as_u64(&self) -> Option<u64> {
        match self {
            Json::Num(n) if *n >= 0.0 && n.fract() == 0.0 && *n <= MAX_SAFE => Some(*n as u64),
            _ => None,
        }
    }

    fn render(&self) -> String {
        let mut out = String::new();
        self.write(&mut out);
        out
    }

    fn write(&self, out: &mut String) {
        match self {
            Json::Null => out.push_str("null"),
            Json::Bool(b) => out.push_str(if *b { "true" } else { "false" }),
            Json::Num(n) => {
                if !n.is_finite() {
                    out.push_str("null");
                } else if n.fract() == 0.0 && n.abs() <= MAX_SAFE {
                    out.push_str(&(*n as i64).to_string());
                } else {
                    out.push_str(&n.to_string());
                }
            }
            Json::Str(s) => write_json_string(s, out),
            Json::Arr(values) => {
                out.push('[');
                for (i, value) in values.iter().enumerate() {
                    if i > 0 {
                        out.push(',');
                    }
                    value.write(out);
                }
                out.push(']');
            }
            Json::Obj(fields) => {
                out.push('{');
                for (i, (key, value)) in fields.iter().enumerate() {
                    if i > 0 {
                        out.push(',');
                    }
                    write_json_string(key, out);
                    out.push(':');
                    value.write(out);
                }
                out.push('}');
            }
        }
    }
}

fn write_json_string(s: &str, out: &mut String) {
    out.push('"');
    for c in s.chars() {
        match c {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c if (c as u32) < 0x20 || c == '\u{7f}' => {
                out.push_str(&format!("\\u{:04x}", c as u32));
            }
            c => out.push(c),
        }
    }
    out.push('"');
}

fn num(n: u64) -> Json {
    Json::Num(n as f64)
}

fn text(s: &str) -> Json {
    Json::Str(s.to_string())
}

fn object(fields: Vec<(&str, Json)>) -> Json {
    Json::Obj(fields.into_iter().map(|(k, v)| (k.to_string(), v)).collect())
}

/// Strict JSON, or with `lenient` the slips a person makes editing by hand:
/// a byte-order mark, comments, trailing commas, raw line breaks in strings.
fn parse_json(source: &str, lenient: bool) -> Result<Json, String> {
    let source = if lenient {
        source.strip_prefix('\u{feff}').unwrap_or(source)
    } else {
        source
    };
    let mut parser = Parser { text: source, bytes: source.as_bytes(), at: 0, lenient };
    let value = parser.value(0)?;
    parser.skip_space()?;
    if parser.at != parser.bytes.len() {
        return parser.fail("unexpected extra content");
    }
    Ok(value)
}

struct Parser<'a> {
    text: &'a str,
    bytes: &'a [u8],
    at: usize,
    lenient: bool,
}

impl Parser<'_> {
    fn peek(&self) -> Option<u8> {
        self.bytes.get(self.at).copied()
    }

    fn fail<T>(&self, what: &str) -> Result<T, String> {
        let upto = &self.bytes[..self.at.min(self.bytes.len())];
        let line = upto.iter().filter(|b| **b == b'\n').count() + 1;
        let column = upto.iter().rev().take_while(|b| **b != b'\n').count() + 1;
        Err(format!("{what} at line {line}, column {column}"))
    }

    fn skip_space(&mut self) -> Result<(), String> {
        loop {
            match self.peek() {
                Some(b' ' | b'\t' | b'\n' | b'\r') => self.at += 1,
                Some(b'/') if self.lenient => match self.bytes.get(self.at + 1) {
                    Some(b'/') => {
                        while !matches!(self.peek(), None | Some(b'\n')) {
                            self.at += 1;
                        }
                    }
                    Some(b'*') => match self.text[self.at + 2..].find("*/") {
                        Some(offset) => self.at += offset + 4,
                        None => return self.fail("unterminated comment"),
                    },
                    _ => return Ok(()),
                },
                _ => return Ok(()),
            }
        }
    }

    fn value(&mut self, depth: usize) -> Result<Json, String> {
        if depth > MAX_DEPTH {
            return self.fail("nested too deeply");
        }
        self.skip_space()?;
        match self.peek() {
            None => self.fail("unexpected end"),
            Some(b'{') => self.object(depth),
            Some(b'[') => self.array(depth),
            Some(b'"') => Ok(Json::Str(self.string()?)),
            Some(b't') => self.literal("true", Json::Bool(true)),
            Some(b'f') => self.literal("false", Json::Bool(false)),
            Some(b'n') => self.literal("null", Json::Null),
            Some(b'-' | b'0'..=b'9') => self.number(),
            Some(_) => self.fail("unexpected character"),
        }
    }

    fn literal(&mut self, word: &str, value: Json) -> Result<Json, String> {
        if self.bytes[self.at..].starts_with(word.as_bytes()) {
            self.at += word.len();
            Ok(value)
        } else {
            self.fail("unexpected character")
        }
    }

    fn digits(&mut self) {
        while matches!(self.peek(), Some(b'0'..=b'9')) {
            self.at += 1;
        }
    }

    fn number(&mut self) -> Result<Json, String> {
        let start = self.at;
        if self.peek() == Some(b'-') {
            self.at += 1;
        }
        match self.peek() {
            Some(b'0') => self.at += 1,
            Some(b'1'..=b'9') => self.digits(),
            _ => return self.fail("expected a digit"),
        }
        if self.peek() == Some(b'.') {
            self.at += 1;
            if !matches!(self.peek(), Some(b'0'..=b'9')) {
                return self.fail("expected a digit");
            }
            self.digits();
        }
        if matches!(self.peek(), Some(b'e' | b'E')) {
            self.at += 1;
            if matches!(self.peek(), Some(b'+' | b'-')) {
                self.at += 1;
            }
            if !matches!(self.peek(), Some(b'0'..=b'9')) {
                return self.fail("expected a digit");
            }
            self.digits();
        }
        match self.text[start..self.at].parse::<f64>() {
            Ok(n) if n.is_finite() => Ok(Json::Num(n)),
            _ => {
                self.at = start;
                self.fail("number out of range")
            }
        }
    }

    fn string(&mut self) -> Result<String, String> {
        self.at += 1; // opening quote
        let mut out = String::new();
        loop {
            let start = self.at;
            while let Some(b) = self.peek() {
                if b == b'"' || b == b'\\' || b < 0x20 {
                    break;
                }
                self.at += 1;
            }
            // Both ends sit next to ASCII bytes, so this is a char boundary.
            out.push_str(&self.text[start..self.at]);
            match self.peek() {
                None => return self.fail("unterminated string"),
                Some(b'"') => {
                    self.at += 1;
                    return Ok(out);
                }
                Some(b'\\') => {
                    self.at += 1;
                    let Some(code) = self.peek() else {
                        return self.fail("unterminated string");
                    };
                    self.at += 1;
                    match code {
                        b'"' => out.push('"'),
                        b'\\' => out.push('\\'),
                        b'/' => out.push('/'),
                        b'b' => out.push('\u{8}'),
                        b'f' => out.push('\u{c}'),
                        b'n' => out.push('\n'),
                        b'r' => out.push('\r'),
                        b't' => out.push('\t'),
                        b'u' => out.push(self.unicode_escape()?),
                        _ => {
                            self.at -= 1;
                            return self.fail("unknown escape");
                        }
                    }
                }
                Some(control) => {
                    if !self.lenient {
                        return self.fail("unescaped control character in string");
                    }
                    out.push(control as char);
                    self.at += 1;
                }
            }
        }
    }

    fn unicode_escape(&mut self) -> Result<char, String> {
        let first = self.hex4()?;
        let code = if (0xD800..0xDC00).contains(&first) {
            if !self.bytes[self.at..].starts_with(b"\\u") {
                return self.fail("unpaired surrogate");
            }
            self.at += 2;
            let second = self.hex4()?;
            if !(0xDC00..0xE000).contains(&second) {
                return self.fail("unpaired surrogate");
            }
            0x10000 + ((first - 0xD800) << 10) + (second - 0xDC00)
        } else {
            first
        };
        match char::from_u32(code) {
            Some(c) => Ok(c),
            None => self.fail("unpaired surrogate"),
        }
    }

    fn hex4(&mut self) -> Result<u32, String> {
        let Some(digits) = self.bytes.get(self.at..self.at + 4) else {
            return self.fail("incomplete \\u escape");
        };
        let mut value = 0u32;
        for digit in digits {
            let Some(n) = (*digit as char).to_digit(16) else {
                return self.fail("bad \\u escape");
            };
            value = value * 16 + n;
        }
        self.at += 4;
        Ok(value)
    }

    fn array(&mut self, depth: usize) -> Result<Json, String> {
        self.at += 1;
        let mut values = Vec::new();
        self.skip_space()?;
        if self.peek() == Some(b']') {
            self.at += 1;
            return Ok(Json::Arr(values));
        }
        loop {
            values.push(self.value(depth + 1)?);
            self.skip_space()?;
            match self.peek() {
                Some(b',') => {
                    self.at += 1;
                    self.skip_space()?;
                    if self.lenient && self.peek() == Some(b']') {
                        self.at += 1;
                        return Ok(Json::Arr(values));
                    }
                }
                Some(b']') => {
                    self.at += 1;
                    return Ok(Json::Arr(values));
                }
                _ => return self.fail("expected ',' or ']'"),
            }
        }
    }

    fn object(&mut self, depth: usize) -> Result<Json, String> {
        self.at += 1;
        let mut fields = Vec::new();
        let mut seen = HashSet::new();
        self.skip_space()?;
        if self.peek() == Some(b'}') {
            self.at += 1;
            return Ok(Json::Obj(fields));
        }
        loop {
            if self.peek() != Some(b'"') {
                return self.fail("expected a quoted name");
            }
            let key_at = self.at;
            let key = self.string()?;
            if !seen.insert(key.clone()) {
                self.at = key_at;
                return self.fail("the same name appears twice in one object");
            }
            self.skip_space()?;
            if self.peek() != Some(b':') {
                return self.fail("expected ':'");
            }
            self.at += 1;
            let value = self.value(depth + 1)?;
            fields.push((key, value));
            self.skip_space()?;
            match self.peek() {
                Some(b',') => {
                    self.at += 1;
                    self.skip_space()?;
                    if self.lenient && self.peek() == Some(b'}') {
                        self.at += 1;
                        return Ok(Json::Obj(fields));
                    }
                }
                Some(b'}') => {
                    self.at += 1;
                    return Ok(Json::Obj(fields));
                }
                _ => return self.fail("expected ',' or '}'"),
            }
        }
    }
}

// ---------------------------------------------------------------- tasks

struct Task {
    id: String,
    title: String,
    prompt: String,
    priority: f64,
    after: Vec<String>,
    /// Why this one task cannot be dispatched, if its entry has a slip.
    problem: Option<String>,
}

/// A task id as people write it: text, or a whole number.
fn id_of(value: Option<&Json>) -> Option<String> {
    match value {
        Some(Json::Str(s)) if !s.trim().is_empty() => Some(s.trim().to_string()),
        Some(Json::Num(n)) if n.fract() == 0.0 && n.abs() <= MAX_SAFE => {
            Some((*n as i64).to_string())
        }
        _ => None,
    }
}

/// Reads the hand-edited list afresh. Forgiving about syntax slips and about
/// optional fields; an entry with a bad field is kept but marked undispatchable.
/// Entries that cannot be told apart (no id, repeated id) make the list unreadable.
fn load_tasks(path: &Path) -> Result<Vec<Task>, String> {
    let file = File::open(path).map_err(|e| format!("cannot open it: {e}"))?;
    let mut bytes = Vec::new();
    file.take(MAX_TASKS_BYTES + 1)
        .read_to_end(&mut bytes)
        .map_err(|e| format!("cannot read it: {e}"))?;
    if bytes.len() as u64 > MAX_TASKS_BYTES {
        return Err(format!("it is larger than {MAX_TASKS_BYTES} bytes"));
    }
    let source = String::from_utf8(bytes).map_err(|_| "it is not UTF-8 text".to_string())?;
    let Json::Arr(entries) = parse_json(&source, true)? else {
        return Err("it is not a JSON array".to_string());
    };

    let mut tasks = Vec::with_capacity(entries.len());
    let mut seen = HashSet::new();
    for (index, entry) in entries.iter().enumerate() {
        let place = index + 1;
        if !matches!(entry, Json::Obj(_)) {
            return Err(format!("entry {place} is not an object"));
        }
        let Some(id) = id_of(entry.get("id")) else {
            return Err(format!("entry {place} has no usable `id`"));
        };
        if !seen.insert(id.clone()) {
            return Err(format!("the id {id:?} appears more than once"));
        }

        let mut problem: Option<String> = None;
        let mut note = |why: &str| {
            if problem.is_none() {
                problem = Some(why.to_string());
            }
        };

        let prompt = match entry.get("prompt") {
            Some(Json::Str(s)) if !s.trim().is_empty() => s.clone(),
            _ => {
                note("it has no `prompt` text");
                String::new()
            }
        };
        let title = match entry.get("title") {
            Some(Json::Str(s)) => s.clone(),
            _ => String::new(),
        };
        let priority = match entry.get("priority") {
            None | Some(Json::Null) => 0.0,
            Some(Json::Num(n)) => *n,
            Some(Json::Str(s)) => match s.trim().parse::<f64>() {
                Ok(n) if n.is_finite() => n,
                _ => {
                    note("its `priority` is not a number");
                    0.0
                }
            },
            Some(_) => {
                note("its `priority` is not a number");
                0.0
            }
        };
        let after = match entry.get("after") {
            None | Some(Json::Null) => Vec::new(),
            Some(Json::Arr(ids)) => {
                let mut list = Vec::new();
                for dep in ids {
                    match id_of(Some(dep)) {
                        Some(dep) => list.push(dep),
                        None => note("its `after` holds something that is not a task id"),
                    }
                }
                list
            }
            Some(single) => match id_of(Some(single)) {
                Some(dep) => vec![dep],
                None => {
                    note("its `after` is not a list of task ids");
                    Vec::new()
                }
            },
        };

        tasks.push(Task { id, title, prompt, priority, after, problem });
    }
    Ok(tasks)
}

// ---------------------------------------------------------------- items

#[derive(Clone, Copy, PartialEq, Eq)]
enum Status {
    Waiting,
    Taken,
    Done,
    Failed,
    Cancelled,
}

impl Status {
    fn name(self) -> &'static str {
        match self {
            Status::Waiting => "waiting",
            Status::Taken => "taken",
            Status::Done => "done",
            Status::Failed => "failed",
            Status::Cancelled => "cancelled",
        }
    }

    fn parse(name: &str) -> Option<Status> {
        Some(match name {
            "waiting" => Status::Waiting,
            "taken" => Status::Taken,
            "done" => Status::Done,
            "failed" => Status::Failed,
            "cancelled" => Status::Cancelled,
            _ => return None,
        })
    }
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Outcome {
    Done,
    Failed,
}

impl Outcome {
    fn name(self) -> &'static str {
        match self {
            Outcome::Done => "done",
            Outcome::Failed => "failed",
        }
    }

    fn parse(name: &str) -> Option<Outcome> {
        match name {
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

#[derive(Clone)]
struct Message {
    at: u64,
    worker: String,
    text: String,
    outcome: Option<Outcome>,
    key: Option<String>,
}

#[derive(Clone)]
struct Item {
    id: u64,
    task: String,
    title: String,
    prompt: String,
    status: Status,
    worker: Option<String>,
    created: u64,
    messages: Vec<Message>,
}

fn optional(value: &Option<String>) -> Json {
    match value {
        Some(s) => text(s),
        None => Json::Null,
    }
}

fn field_text(doc: &Json, name: &str) -> Result<String, String> {
    match doc.get(name) {
        Some(Json::Str(s)) => Ok(s.clone()),
        _ => Err(format!("`{name}` is missing or is not text")),
    }
}

fn field_optional_text(doc: &Json, name: &str) -> Result<Option<String>, String> {
    match doc.get(name) {
        None | Some(Json::Null) => Ok(None),
        Some(Json::Str(s)) => Ok(Some(s.clone())),
        Some(_) => Err(format!("`{name}` is not text")),
    }
}

fn field_time(doc: &Json, name: &str) -> Result<u64, String> {
    match doc.get(name) {
        None | Some(Json::Null) => Ok(0),
        Some(value) => value.as_u64().ok_or_else(|| format!("`{name}` is not a whole number")),
    }
}

impl Item {
    fn fields(&self) -> Vec<(String, Json)> {
        let messages = self
            .messages
            .iter()
            .map(|m| {
                object(vec![
                    ("at", num(m.at)),
                    ("worker", text(&m.worker)),
                    ("text", text(&m.text)),
                    ("outcome", m.outcome.map_or(Json::Null, |o| text(o.name()))),
                    ("key", optional(&m.key)),
                ])
            })
            .collect();
        let Json::Obj(fields) = object(vec![
            ("id", num(self.id)),
            ("task", text(&self.task)),
            ("title", text(&self.title)),
            ("prompt", text(&self.prompt)),
            ("status", text(self.status.name())),
            ("worker", optional(&self.worker)),
            ("created", num(self.created)),
            ("messages", Json::Arr(messages)),
        ]) else {
            unreachable!("object() always builds an object")
        };
        fields
    }

    fn to_json(&self) -> Json {
        Json::Obj(self.fields())
    }

    fn from_json(doc: &Json) -> Result<Item, String> {
        if !matches!(doc, Json::Obj(_)) {
            return Err("it is not a JSON object".to_string());
        }
        let id = doc
            .get("id")
            .and_then(Json::as_u64)
            .ok_or("`id` is missing or is not a whole number")?;
        let status_name = field_text(doc, "status")?;
        let status = Status::parse(&status_name)
            .ok_or_else(|| format!("unknown status {status_name:?}"))?;
        let worker = field_optional_text(doc, "worker")?;
        if worker.is_none() && matches!(status, Status::Taken | Status::Done | Status::Failed) {
            return Err(format!("status is {status_name} but there is no worker"));
        }
        let Some(Json::Arr(raw_messages)) = doc.get("messages") else {
            return Err("`messages` is missing or is not a list".to_string());
        };
        let mut messages = Vec::with_capacity(raw_messages.len());
        for (index, raw) in raw_messages.iter().enumerate() {
            let read = || -> Result<Message, String> {
                let outcome = match field_optional_text(raw, "outcome")? {
                    None => None,
                    Some(name) => Some(
                        Outcome::parse(&name).ok_or_else(|| format!("unknown outcome {name:?}"))?,
                    ),
                };
                Ok(Message {
                    at: field_time(raw, "at")?,
                    worker: field_text(raw, "worker")?,
                    text: field_text(raw, "text")?,
                    outcome,
                    key: field_optional_text(raw, "key")?,
                })
            };
            messages.push(read().map_err(|why| format!("message {}: {why}", index + 1))?);
        }
        Ok(Item {
            id,
            task: field_text(doc, "task")?,
            title: field_optional_text(doc, "title")?.unwrap_or_default(),
            prompt: field_text(doc, "prompt")?,
            status,
            worker,
            created: field_time(doc, "created")?,
            messages,
        })
    }
}

/// Queue ids as they appear in paths and file names: plain digits, no padding.
fn parse_id(s: &str) -> Option<u64> {
    if s.is_empty() || s.len() > 15 || s.starts_with('0') || !s.bytes().all(|b| b.is_ascii_digit())
    {
        return None;
    }
    s.parse().ok()
}

fn now() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_secs())
}

// ---------------------------------------------------------------- storage

enum SaveError {
    /// Nothing changed on disk; the old version is still the saved one.
    Clean(io::Error),
    /// The new version was put in place but may not survive a power cut.
    InDoubt(io::Error),
}

struct Store {
    dir: PathBuf,
}

#[cfg(unix)]
fn sync_dir(dir: &Path) -> io::Result<()> {
    File::open(dir)?.sync_all()
}

#[cfg(not(unix))]
fn sync_dir(_dir: &Path) -> io::Result<()> {
    Ok(())
}

impl Store {
    /// Opens the folder and reads every item. Anything damaged is an error
    /// naming the file; nothing is repaired, skipped or overwritten.
    fn open(data: &Path) -> Result<(Store, BTreeMap<u64, Item>), String> {
        let dir = data.join("items");
        fs::create_dir_all(&dir).map_err(|e| format!("cannot create {}: {e}", dir.display()))?;
        sync_dir(&dir)
            .and_then(|()| sync_dir(data))
            .map_err(|e| format!("cannot sync {}: {e}", data.display()))?;
        if let Some(parent) = data.parent() {
            let parent = if parent.as_os_str().is_empty() { Path::new(".") } else { parent };
            let _ = sync_dir(parent);
        }

        let mut items = BTreeMap::new();
        let mut damaged = Vec::new();
        let listing =
            fs::read_dir(&dir).map_err(|e| format!("cannot list {}: {e}", dir.display()))?;
        for entry in listing {
            let entry = entry.map_err(|e| format!("cannot list {}: {e}", dir.display()))?;
            let path = entry.path();
            let file_name = entry.file_name();
            let Some(name) = file_name.to_str() else {
                eprintln!("errand-board: ignoring unexpected file {}", path.display());
                continue;
            };
            if name.ends_with(".tmp") {
                continue; // a save that never completed; the real file is intact
            }
            let Some(id) = name.strip_suffix(".json").and_then(parse_id) else {
                eprintln!("errand-board: ignoring unexpected file {}", path.display());
                continue;
            };
            match Store::read_item(&path, id) {
                Ok(item) => {
                    items.insert(id, item);
                }
                Err(why) => damaged.push(format!("  {}: {why}", path.display())),
            }
        }
        if !damaged.is_empty() {
            return Err(format!(
                "saved data is damaged or unreadable; it has been left untouched and the \
                 server will not start until it is repaired or moved aside:\n{}",
                damaged.join("\n")
            ));
        }
        Ok((Store { dir }, items))
    }

    fn read_item(path: &Path, id: u64) -> Result<Item, String> {
        let bytes = fs::read(path).map_err(|e| format!("cannot read it: {e}"))?;
        let source = String::from_utf8(bytes).map_err(|_| "it is not UTF-8 text".to_string())?;
        let doc = parse_json(&source, false)?;
        match doc.get("format").and_then(Json::as_u64) {
            Some(FORMAT) => {}
            Some(newer) if newer > FORMAT => {
                return Err(format!("it was written by a newer build (format {newer})"));
            }
            _ => return Err("`format` is missing or unknown".to_string()),
        }
        let item = Item::from_json(&doc)?;
        if item.id != id {
            return Err(format!("it says it is item {}", item.id));
        }
        Ok(item)
    }

    /// Replaces the item's file with the new version, durably, or leaves the old one.
    fn save(&self, item: &Item) -> Result<(), SaveError> {
        let mut fields = vec![("format".to_string(), num(FORMAT))];
        fields.extend(item.fields());
        let mut encoded = Json::Obj(fields).render();
        encoded.push('\n');

        let target = self.dir.join(format!("{}.json", item.id));
        let staging = self.dir.join(format!("{}.json.tmp", item.id));
        let staged = (|| {
            let mut file =
                OpenOptions::new().write(true).create(true).truncate(true).open(&staging)?;
            file.write_all(encoded.as_bytes())?;
            file.sync_all()
        })();
        if let Err(e) = staged {
            let _ = fs::remove_file(&staging);
            return Err(SaveError::Clean(e));
        }
        if let Err(e) = fs::rename(&staging, &target) {
            let _ = fs::remove_file(&staging);
            return Err(SaveError::Clean(e));
        }
        sync_dir(&self.dir).map_err(SaveError::InDoubt)
    }
}

// ---------------------------------------------------------------- the board

struct Board {
    items: BTreeMap<u64, Item>,
    /// Set when memory and disk may disagree; everything is refused until restart.
    halted: Option<String>,
}

struct App {
    token: String,
    tasks: PathBuf,
    store: Store,
    board: Mutex<Board>,
    live: AtomicUsize,
}

struct Reply {
    status: u16,
    body: Json,
    allow: Option<&'static str>,
}

impl Reply {
    fn error(status: u16, message: impl Into<String>) -> Reply {
        Reply { status, body: object(vec![("error", Json::Str(message.into()))]), allow: None }
    }
}

type Api = Result<Json, Reply>;

fn ok() -> Json {
    object(vec![("ok", Json::Bool(true))])
}

fn no_item() -> Reply {
    Reply::error(404, "there is no such item")
}

fn open_board(app: &App) -> Result<MutexGuard<'_, Board>, Reply> {
    // Changes are built on a copy and swapped in only after saving, so the
    // board is consistent even if another thread panicked while holding it.
    let board = app.board.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    if let Some(why) = &board.halted {
        return Err(Reply::error(503, format!("storage needs attention; restart the server: {why}")));
    }
    Ok(board)
}

/// Saves the new version of an item and only then makes it the current one.
fn commit(app: &App, board: &mut Board, item: Item) -> Result<(), Reply> {
    match app.store.save(&item) {
        Ok(()) => {
            board.items.insert(item.id, item);
            Ok(())
        }
        Err(SaveError::Clean(e)) => {
            eprintln!("errand-board: could not save item {}: {e}", item.id);
            Err(Reply::error(500, "could not save; nothing was changed"))
        }
        Err(SaveError::InDoubt(e)) => {
            let why = format!("saving item {} could not be confirmed: {e}", item.id);
            eprintln!("errand-board: {why}; refusing further requests until restarted");
            board.halted = Some(why);
            Err(Reply::error(500, "could not confirm the save; restart the server"))
        }
    }
}

fn body_object(body: &[u8]) -> Result<Json, Reply> {
    let source = std::str::from_utf8(body)
        .map_err(|_| Reply::error(400, "the body is not UTF-8 text"))?;
    match parse_json(source, false) {
        Ok(value @ Json::Obj(_)) => Ok(value),
        Ok(_) => Err(Reply::error(400, "the body must be a JSON object")),
        Err(why) => Err(Reply::error(400, format!("the body is not JSON: {why}"))),
    }
}

fn worker_field(request: &Json) -> Result<String, Reply> {
    match request.get("worker") {
        Some(Json::Str(s)) if !s.trim().is_empty() => {
            if s.len() > MAX_NAME {
                return Err(Reply::error(413, format!("`worker` is longer than {MAX_NAME} bytes")));
            }
            Ok(s.clone())
        }
        _ => Err(Reply::error(400, "`worker` is required and must be a non-empty string")),
    }
}

/// The most important task that is ready; ties go to the one listed first.
fn pick_best<'a>(tasks: &'a [Task], board: &Board) -> Option<&'a Task> {
    // Items iterate oldest first, so each task ends up with its latest status.
    let mut latest: HashMap<&str, Status> = HashMap::new();
    for item in board.items.values() {
        latest.insert(item.task.as_str(), item.status);
    }
    let mut best: Option<&Task> = None;
    for task in tasks {
        if task.problem.is_some() || latest.contains_key(task.id.as_str()) {
            continue;
        }
        if !task.after.iter().all(|dep| latest.get(dep.as_str()) == Some(&Status::Done)) {
            continue;
        }
        if best.map_or(true, |current| task.priority > current.priority) {
            best = Some(task);
        }
    }
    best
}

fn dispatch(app: &App, body: &[u8]) -> Api {
    let request = body_object(body)?;
    let wanted = match request.get("task") {
        None | Some(Json::Null) => None,
        Some(value) => Some(
            id_of(Some(value)).ok_or_else(|| Reply::error(400, "`task` must be a task id"))?,
        ),
    };
    let tasks = load_tasks(&app.tasks)
        .map_err(|why| Reply::error(409, format!("the list of tasks cannot be read: {why}")))?;

    let mut board = open_board(app)?;
    let task = match &wanted {
        Some(name) => {
            let task = tasks
                .iter()
                .find(|t| &t.id == name)
                .ok_or_else(|| Reply::error(404, format!("there is no task {name:?}")))?;
            if let Some(problem) = &task.problem {
                return Err(Reply::error(
                    409,
                    format!("task {name:?} cannot be dispatched: {problem}"),
                ));
            }
            let open = board.items.values().find(|item| {
                item.task == task.id && matches!(item.status, Status::Waiting | Status::Taken)
            });
            if let Some(open) = open {
                return Err(Reply::error(
                    409,
                    format!("task {name:?} is already {} as item {}", open.status.name(), open.id),
                ));
            }
            task
        }
        None => pick_best(&tasks, &board).ok_or_else(|| Reply::error(409, "no task is ready"))?,
    };

    let id = board.items.keys().next_back().map_or(1, |last| last + 1);
    let item = Item {
        id,
        task: task.id.clone(),
        title: task.title.clone(),
        prompt: task.prompt.clone(),
        status: Status::Waiting,
        worker: None,
        created: now(),
        messages: Vec::new(),
    };
    commit(app, &mut board, item)?;
    Ok(object(vec![("id", num(id)), ("task", text(&task.id))]))
}

fn list(app: &App) -> Api {
    let board = open_board(app)?;
    let waiting = board
        .items
        .values()
        .filter(|item| item.status == Status::Waiting)
        .map(Item::to_json)
        .collect();
    Ok(object(vec![("items", Json::Arr(waiting))]))
}

fn show(app: &App, id: u64) -> Api {
    let board = open_board(app)?;
    let item = board.items.get(&id).ok_or_else(no_item)?;
    Ok(object(vec![("item", item.to_json())]))
}

fn take(app: &App, id: u64, body: &[u8]) -> Api {
    let parsed = body_object(body).and_then(|request| worker_field(&request));
    let mut board = open_board(app)?;
    let item = board.items.get(&id).ok_or_else(no_item)?;
    let worker = parsed?;
    if item.status != Status::Waiting {
        let why = if item.worker.is_some() {
            "this item has already been taken"
        } else {
            "this item was cancelled"
        };
        return Err(Reply::error(409, why));
    }
    let mut next = item.clone();
    next.status = Status::Taken;
    next.worker = Some(worker);
    let view = next.to_json();
    commit(app, &mut board, next)?;
    Ok(object(vec![("item", view)]))
}

struct Report {
    worker: String,
    text: String,
    outcome: Option<Outcome>,
    key: Option<String>,
}

fn parse_report(body: &[u8]) -> Result<Report, Reply> {
    let request = body_object(body)?;
    let worker = worker_field(&request)?;
    let text = match request.get("text") {
        Some(Json::Str(s)) => s.clone(),
        _ => return Err(Reply::error(400, "`text` is required and must be a string")),
    };
    if text.len() > MAX_TEXT {
        return Err(Reply::error(413, format!("`text` is longer than {MAX_TEXT} bytes")));
    }
    let outcome = match request.get("outcome") {
        None | Some(Json::Null) => None,
        Some(Json::Str(s)) => Some(Outcome::parse(s).ok_or_else(|| {
            Reply::error(400, "`outcome` must be \"done\" or \"failed\", or be left out")
        })?),
        Some(_) => {
            return Err(Reply::error(400, "`outcome` must be \"done\" or \"failed\", or be left out"))
        }
    };
    let key = match request.get("key") {
        None | Some(Json::Null) => None,
        Some(Json::Str(s)) if !s.is_empty() => {
            if s.len() > MAX_NAME {
                return Err(Reply::error(413, format!("`key` is longer than {MAX_NAME} bytes")));
            }
            Some(s.clone())
        }
        Some(_) => return Err(Reply::error(400, "`key` must be a non-empty string, or be left out")),
    };
    Ok(Report { worker, text, outcome, key })
}

fn report(app: &App, id: u64, body: &[u8]) -> Api {
    let parsed = parse_report(body);
    let mut board = open_board(app)?;
    let item = board.items.get(&id).ok_or_else(no_item)?;
    let report = parsed?;
    let Some(owner) = &item.worker else {
        return Err(Reply::error(409, "nobody has taken this item"));
    };
    if *owner != report.worker {
        return Err(Reply::error(409, "only the worker who took this item can report on it"));
    }
    if let Some(key) = &report.key {
        if item.messages.iter().any(|m| m.key.as_deref() == Some(key.as_str())) {
            return Ok(ok()); // already recorded; a repeat changes nothing
        }
    }
    let mut next = item.clone();
    // The first outcome stands, and a cancelled item stays cancelled; the
    // message itself is kept either way.
    if next.status == Status::Taken {
        if let Some(outcome) = report.outcome {
            next.status = outcome.status();
        }
    }
    next.messages.push(Message {
        at: now(),
        worker: report.worker,
        text: report.text,
        outcome: report.outcome,
        key: report.key,
    });
    commit(app, &mut board, next)?;
    Ok(ok())
}

fn cancel(app: &App, id: u64, body: &[u8]) -> Api {
    // No body is needed, but one that is sent must still be a JSON object.
    let parsed = if body.iter().all(u8::is_ascii_whitespace) {
        Ok(())
    } else {
        body_object(body).map(|_| ())
    };
    let mut board = open_board(app)?;
    let item = board.items.get(&id).ok_or_else(no_item)?;
    parsed?;
    match item.status {
        Status::Cancelled => Ok(ok()), // already what was asked for
        Status::Done | Status::Failed => {
            Err(Reply::error(409, "this item has already finished"))
        }
        Status::Waiting | Status::Taken => {
            let mut next = item.clone();
            next.status = Status::Cancelled;
            commit(app, &mut board, next)?;
            Ok(ok())
        }
    }
}

// ---------------------------------------------------------------- HTTP

struct Request {
    method: String,
    path: String,
    authorization: Vec<String>,
    body: Vec<u8>,
}

struct Head {
    method: String,
    path: String,
    authorization: Vec<String>,
    length: usize,
    expect_continue: bool,
}

fn parse_head(raw: &[u8]) -> Result<Head, Reply> {
    let bad = || Reply::error(400, "the request is not valid HTTP");
    let source = std::str::from_utf8(raw).map_err(|_| bad())?;
    let mut lines = source.split("\r\n");
    let mut parts = lines.next().unwrap_or("").split(' ');
    let (Some(method), Some(target), Some(version), None) =
        (parts.next(), parts.next(), parts.next(), parts.next())
    else {
        return Err(bad());
    };
    if method.is_empty() || !version.starts_with("HTTP/1.") || !target.starts_with('/') {
        return Err(bad());
    }
    let path = target.split(|c| c == '?' || c == '#').next().unwrap_or("").to_string();

    let mut length: Option<usize> = None;
    let mut authorization = Vec::new();
    let mut expect_continue = false;
    for line in lines {
        let Some((name, value)) = line.split_once(':') else {
            return Err(bad());
        };
        if name.is_empty() || name.contains(|c: char| c.is_whitespace()) {
            return Err(bad());
        }
        let value = value.trim();
        if name.eq_ignore_ascii_case("content-length") {
            if value.is_empty() || !value.bytes().all(|b| b.is_ascii_digit()) {
                return Err(bad());
            }
            let n = value
                .parse::<usize>()
                .map_err(|_| Reply::error(413, "the body is too large"))?;
            if matches!(length, Some(earlier) if earlier != n) {
                return Err(bad());
            }
            length = Some(n);
        } else if name.eq_ignore_ascii_case("transfer-encoding") {
            return Err(Reply::error(501, "send the body with Content-Length, not chunked"));
        } else if name.eq_ignore_ascii_case("authorization") {
            authorization.push(value.to_string());
        } else if name.eq_ignore_ascii_case("expect") {
            expect_continue = value.eq_ignore_ascii_case("100-continue");
        }
    }
    let length = length.unwrap_or(0);
    if length > MAX_BODY {
        return Err(Reply::error(413, format!("the body is larger than {MAX_BODY} bytes")));
    }
    Ok(Head { method: method.to_string(), path, authorization, length, expect_continue })
}

/// `Err(None)` means the connection is gone or too slow; there is nobody to answer.
fn read_more(
    stream: &mut TcpStream,
    buffer: &mut Vec<u8>,
    deadline: Instant,
) -> Result<(), Option<Reply>> {
    if Instant::now() >= deadline {
        return Err(None);
    }
    let mut chunk = [0u8; 8192];
    match stream.read(&mut chunk) {
        Ok(0) => Err(None),
        Ok(n) => {
            buffer.extend_from_slice(&chunk[..n]);
            Ok(())
        }
        Err(e) if e.kind() == io::ErrorKind::Interrupted => Ok(()),
        Err(_) => Err(None),
    }
}

fn read_request(stream: &mut TcpStream) -> Result<Request, Option<Reply>> {
    let deadline = Instant::now() + REQUEST_DEADLINE;
    let mut buffer: Vec<u8> = Vec::with_capacity(1024);
    let head_end = loop {
        if let Some(position) = buffer.windows(4).position(|w| w == b"\r\n\r\n") {
            break position;
        }
        if buffer.len() > MAX_HEAD {
            return Err(Some(Reply::error(431, "the request headers are too large")));
        }
        read_more(stream, &mut buffer, deadline)?;
    };
    if head_end > MAX_HEAD {
        return Err(Some(Reply::error(431, "the request headers are too large")));
    }
    let head = parse_head(&buffer[..head_end]).map_err(Some)?;

    let mut body = buffer.split_off(head_end + 4);
    if body.len() < head.length && head.expect_continue {
        stream.write_all(b"HTTP/1.1 100 Continue\r\n\r\n").map_err(|_| None)?;
    }
    while body.len() < head.length {
        read_more(stream, &mut body, deadline)?;
    }
    body.truncate(head.length);
    Ok(Request { method: head.method, path: head.path, authorization: head.authorization, body })
}

fn same_bytes(a: &[u8], b: &[u8]) -> bool {
    a.len() == b.len() && a.iter().zip(b).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
}

fn authorized(token: &str, headers: &[String]) -> bool {
    let [header] = headers else {
        return false;
    };
    let Some((scheme, given)) = header.split_once(' ') else {
        return false;
    };
    scheme.eq_ignore_ascii_case("bearer") && same_bytes(given.trim().as_bytes(), token.as_bytes())
}

fn method(request: &Request, allowed: &'static str) -> Result<(), Reply> {
    if request.method == allowed {
        Ok(())
    } else {
        let mut reply = Reply::error(405, format!("this path only answers {allowed}"));
        reply.allow = Some(allowed);
        Err(reply)
    }
}

fn respond(app: &App, request: &Request) -> Reply {
    if !authorized(&app.token, &request.authorization) {
        return Reply::error(401, "missing or wrong token");
    }
    let parts: Vec<&str> = request.path.split('/').collect();
    let outcome = match parts.as_slice() {
        ["", "api", "dispatch"] => {
            method(request, "POST").and_then(|()| dispatch(app, &request.body))
        }
        ["", "api", "queue"] => method(request, "GET").and_then(|()| list(app)),
        ["", "api", "queue", id] => match parse_id(id) {
            Some(id) => method(request, "GET").and_then(|()| show(app, id)),
            None => Err(no_item()),
        },
        ["", "api", "queue", id, action] => {
            let handler: Option<fn(&App, u64, &[u8]) -> Api> = match *action {
                "take" => Some(take),
                "report" => Some(report),
                "cancel" => Some(cancel),
                _ => None,
            };
            match (handler, parse_id(id)) {
                (None, _) => Err(Reply::error(404, "there is no such path")),
                (Some(_), None) => Err(no_item()),
                (Some(handler), Some(id)) => {
                    method(request, "POST").and_then(|()| handler(app, id, &request.body))
                }
            }
        }
        _ => Err(Reply::error(404, "there is no such path")),
    };
    match outcome {
        Ok(body) => Reply { status: 200, body, allow: None },
        Err(reply) => reply,
    }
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
        431 => "Request Header Fields Too Large",
        500 => "Internal Server Error",
        501 => "Not Implemented",
        503 => "Service Unavailable",
        _ => "Error",
    }
}

fn send(stream: &mut TcpStream, reply: &Reply) {
    let body = reply.body.render();
    let mut out = format!(
        "HTTP/1.1 {} {}\r\nContent-Type: application/json\r\nContent-Length: {}\r\n\
         Connection: close\r\nCache-Control: no-store\r\n",
        reply.status,
        reason(reply.status),
        body.len()
    );
    if reply.status == 401 {
        out.push_str("WWW-Authenticate: Bearer\r\n");
    }
    if let Some(allowed) = reply.allow {
        out.push_str(&format!("Allow: {allowed}\r\n"));
    }
    out.push_str("\r\n");
    out.push_str(&body);
    let _ = stream.write_all(out.as_bytes());
    let _ = stream.flush();
}

/// After refusing a request we did not finish reading, swallow a bounded
/// amount of what the client is still sending so it gets to see the answer.
fn drain(stream: &mut TcpStream) {
    let _ = stream.shutdown(Shutdown::Write);
    let _ = stream.set_read_timeout(Some(Duration::from_millis(500)));
    let deadline = Instant::now() + Duration::from_secs(2);
    let mut left = MAX_BODY;
    let mut chunk = [0u8; 8192];
    while left > 0 && Instant::now() < deadline {
        match stream.read(&mut chunk) {
            Ok(0) | Err(_) => break,
            Ok(n) => left = left.saturating_sub(n),
        }
    }
}

fn serve(app: &App, mut stream: TcpStream) {
    let _ = stream.set_read_timeout(Some(IO_TIMEOUT));
    let _ = stream.set_write_timeout(Some(IO_TIMEOUT));
    match read_request(&mut stream) {
        Ok(request) => {
            let reply = respond(app, &request);
            send(&mut stream, &reply);
        }
        Err(Some(reply)) => {
            send(&mut stream, &reply);
            drain(&mut stream);
        }
        Err(None) => {}
    }
}

/// Counts a connection for as long as it lives, however its thread ends.
struct Live(Arc<App>);

impl Drop for Live {
    fn drop(&mut self) {
        self.0.live.fetch_sub(1, Ordering::SeqCst);
    }
}

// ---------------------------------------------------------------- startup

fn required(name: &str) -> Result<String, String> {
    match env::var(name) {
        Ok(value) if !value.is_empty() => Ok(value),
        Ok(_) => Err(format!("{name} is set but empty")),
        Err(env::VarError::NotPresent) => Err(format!("{name} is not set")),
        Err(env::VarError::NotUnicode(_)) => Err(format!("{name} is not valid UTF-8")),
    }
}

fn required_path(name: &str) -> Result<PathBuf, String> {
    match env::var_os(name) {
        Some(value) if !value.is_empty() => Ok(PathBuf::from(value)),
        Some(_) => Err(format!("{name} is set but empty")),
        None => Err(format!("{name} is not set")),
    }
}

fn run() -> Result<(), String> {
    let port: u16 = required("PORT")?
        .trim()
        .parse()
        .map_err(|_| "PORT must be a number from 0 to 65535".to_string())?;
    let token = required("TOKEN")?;
    if token.chars().any(|c| c.is_whitespace() || c.is_control()) {
        return Err("TOKEN must not contain spaces or control characters".to_string());
    }
    let tasks = required_path("TASKS")?;
    let data = required_path("DATA")?;

    let (store, items) = Store::open(&data)?;
    if let Err(why) = load_tasks(&tasks) {
        eprintln!(
            "errand-board: warning: the list of tasks cannot be read yet ({why}); \
             dispatching is refused until it can"
        );
    }

    let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, port))
        .map_err(|e| format!("cannot listen on 127.0.0.1:{port}: {e}"))?;
    match listener.local_addr() {
        Ok(address) => eprintln!("errand-board: {} items loaded, listening on {address}", items.len()),
        Err(_) => eprintln!("errand-board: {} items loaded, listening", items.len()),
    }

    let app = Arc::new(App {
        token,
        tasks,
        store,
        board: Mutex::new(Board { items, halted: None }),
        live: AtomicUsize::new(0),
    });

    for connection in listener.incoming() {
        let mut stream = match connection {
            Ok(stream) => stream,
            Err(e) => {
                eprintln!("errand-board: could not accept a connection: {e}");
                thread::sleep(Duration::from_millis(50));
                continue;
            }
        };
        if app.live.fetch_add(1, Ordering::SeqCst) >= MAX_CONNECTIONS {
            app.live.fetch_sub(1, Ordering::SeqCst);
            let _ = stream.set_write_timeout(Some(Duration::from_secs(2)));
            send(&mut stream, &Reply::error(503, "too many connections; try again"));
            continue;
        }
        // If the thread cannot be started the closure is dropped, and the
        // guard inside it gives the slot back.
        let guard = Live(Arc::clone(&app));
        let spawned = thread::Builder::new().spawn(move || serve(&guard.0, stream));
        if let Err(e) = spawned {
            eprintln!("errand-board: could not start a thread: {e}");
        }
    }
    Ok(())
}

fn main() -> ExitCode {
    match run() {
        Ok(()) => ExitCode::SUCCESS,
        Err(why) => {
            eprintln!("errand-board: {why}");
            ExitCode::FAILURE
        }
    }
}
```

This is one file, standard library only (`rustc main.rs`), and it has not been compiled or run here, so treat the first build as the test.

Where the pages left things open, I chose:

- **Priority:** a larger number is more important, and ties go to the task listed first.
- **Dispatch by name:** it ignores `after`, and is refused only while that task is waiting or taken. An unknown task name is 404.
- **Done:** a task counts as done when its most recent dispatch ended `done`, so re-running a task holds back the ones after it until it finishes again.
- **Report length:** `text` may be up to 64 KiB, `worker` and `key` up to 200 bytes, and a whole body up to 1 MiB. Anything over is 413.
- **Slips in the task list:** comments, trailing commas, a byte-order mark and raw line breaks inside strings are accepted. Ids may be text or whole numbers, and `after` may be a single id. A missing `priority` is 0.
- **Bad entries:** one with a bad `prompt`, `priority` or `after` is skipped by the automatic pick and refused by name with the reason. An entry with no id, or a repeated id, makes the whole list unreadable (409).
- **Cancelling twice:** answers `{ ok: true }` and changes nothing. Cancelling an item that already finished is 409.
- **Late reports:** once an outcome stands or the item is cancelled, later reports are still stored, including any outcome they claim, but the status does not move.
- **Damaged data:** if any saved item cannot be read, the server names the file and refuses to start, leaving it untouched.
- **Save failures:** a save that fails cleanly answers 500 and changes nothing. If a save cannot be confirmed as durable, every later request gets 503 until restart.

Two things I added beyond the pages: a known path with the wrong method answers 405, and the server refuses to start if `TOKEN` is empty or contains whitespace.

Don't point two running copies at the same `DATA` folder; nothing guards against it.