This is the whole server in one file, `errand.rs`. I had no way to run code here, so **it has not been compiled or tested**.

```bash
rustc --edition 2021 -O errand.rs        # Rust 1.89 or newer
PORT=8080 TOKEN=secret TASKS=tasks.json DATA=./data ./errand
```

```rust
//! Errand board: hands work to AI agents over HTTP and remembers what they said.
//!
//! Build: rustc --edition 2021 -O errand.rs   (Rust 1.89+, standard library only)
//! Run:   PORT=8080 TOKEN=secret TASKS=tasks.json DATA=./data ./errand
//!
//! SAVED DATA, FORMAT 1. Later builds must keep reading this.
//!   DATA/lock              held while a server is using the folder
//!   DATA/errands/N.item    one dispatched item:
//!       "errand-item 1 <body length> <CRC-32 of body, 8 hex digits>\n" <body>
//!   The body is a JSON object:
//!       id, task, title, prompt: string
//!       status: "queued" | "taken" | "done" | "failed" | "cancelled"
//!       worker: string | null
//!       created_at: integer (Unix seconds)
//!       messages: [{ at, worker, text, outcome: "done"|"failed"|null, key: string|null }]
//!   A file is replaced by writing N.tmp, syncing it, renaming it over N.item
//!   and syncing the folder. A leftover N.tmp was never acknowledged.

use std::collections::{BTreeMap, HashMap, HashSet};
use std::env;
use std::fmt::Write as _;
use std::fs::{self, File, OpenOptions, TryLockError};
use std::io::{self, Read, Write};
use std::net::{Shutdown, TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::process::ExitCode;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::thread;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

const MAX_HEAD: usize = 16 * 1024;
/// Largest request body, which also bounds the length of one report.
const MAX_BODY: usize = 1024 * 1024;
const MAX_TASK_FILE: u64 = 16 * 1024 * 1024;
const MAX_CONNECTIONS: usize = 128;
const REQUEST_TIME: Duration = Duration::from_secs(30);
const MAX_DEPTH: usize = 64;

/// Like `eprintln!`, but a closed stderr is not a reason to panic.
fn log(message: &str) {
    let _ = writeln!(io::stderr(), "errand: {message}");
}

// ───────────────────────────── JSON ─────────────────────────────

#[derive(Clone, Debug)]
enum Json {
    Null,
    Bool(bool),
    /// Kept as written, so nothing is lost to rounding.
    Num(String),
    Str(String),
    Arr(Vec<Json>),
    Obj(Vec<(String, Json)>),
}

impl Json {
    fn str(value: impl Into<String>) -> Json {
        Json::Str(value.into())
    }

    fn opt(value: Option<&str>) -> Json {
        value.map_or(Json::Null, Json::str)
    }

    fn obj<const N: usize>(pairs: [(&str, Json); N]) -> Json {
        Json::Obj(pairs.into_iter().map(|(k, v)| (k.to_string(), v)).collect())
    }

    fn get(&self, key: &str) -> Option<&Json> {
        match self {
            Json::Obj(pairs) => pairs.iter().find(|(k, _)| k == key).map(|(_, v)| v),
            _ => None,
        }
    }

    fn as_str(&self) -> Option<&str> {
        match self {
            Json::Str(s) => Some(s),
            _ => None,
        }
    }

    fn write(&self, out: &mut String) {
        match self {
            Json::Null => out.push_str("null"),
            Json::Bool(b) => out.push_str(if *b { "true" } else { "false" }),
            Json::Num(n) => out.push_str(n),
            Json::Str(s) => write_string(s, out),
            Json::Arr(items) => {
                out.push('[');
                for (i, item) in items.iter().enumerate() {
                    if i > 0 {
                        out.push(',');
                    }
                    item.write(out);
                }
                out.push(']');
            }
            Json::Obj(pairs) => {
                out.push('{');
                for (i, (key, value)) in pairs.iter().enumerate() {
                    if i > 0 {
                        out.push(',');
                    }
                    write_string(key, out);
                    out.push(':');
                    value.write(out);
                }
                out.push('}');
            }
        }
    }

    fn encode(&self) -> String {
        let mut out = String::new();
        self.write(&mut out);
        out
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
            c if c < ' ' => {
                let _ = write!(out, "\\u{:04x}", u32::from(c));
            }
            c => out.push(c),
        }
    }
    out.push('"');
}

struct Parser<'a> {
    src: &'a str,
    pos: usize,
    /// Allow comments and trailing commas (for the hand-edited task list).
    lenient: bool,
}

impl<'a> Parser<'a> {
    fn parse(src: &'a str, lenient: bool) -> Result<Json, String> {
        let mut parser = Parser { src, pos: 0, lenient };
        let value = parser.value(0)?;
        parser.skip_space()?;
        if parser.pos < parser.src.len() {
            return Err(parser.error("unexpected text after the value"));
        }
        Ok(value)
    }

    fn error(&self, what: &str) -> String {
        let before = &self.src.as_bytes()[..self.pos.min(self.src.len())];
        let line = before.iter().filter(|&&b| b == b'\n').count() + 1;
        let column = before.iter().rev().take_while(|&&b| b != b'\n').count() + 1;
        format!("{what} at line {line}, column {column}")
    }

    fn peek(&self) -> Option<u8> {
        self.src.as_bytes().get(self.pos).copied()
    }

    fn eat(&mut self, byte: u8) -> bool {
        let found = self.peek() == Some(byte);
        if found {
            self.pos += 1;
        }
        found
    }

    fn skip_space(&mut self) -> Result<(), String> {
        loop {
            let rest = &self.src.as_bytes()[self.pos..];
            if matches!(rest.first(), Some(b' ' | b'\t' | b'\r' | b'\n')) {
                self.pos += 1;
            } else if self.lenient && rest.starts_with(b"//") {
                self.pos += rest.iter().position(|&b| b == b'\n').unwrap_or(rest.len());
            } else if self.lenient && rest.starts_with(b"/*") {
                let end = rest[2..].windows(2).position(|w| w == b"*/");
                let end = end.ok_or_else(|| self.error("unclosed comment"))?;
                self.pos += end + 4;
            } else {
                return Ok(());
            }
        }
    }

    fn value(&mut self, depth: usize) -> Result<Json, String> {
        if depth > MAX_DEPTH {
            return Err(self.error("nested too deeply"));
        }
        self.skip_space()?;
        match self.peek() {
            Some(b'{') => self.object(depth),
            Some(b'[') => self.array(depth),
            Some(b'"') => self.string().map(Json::Str),
            Some(b'-' | b'0'..=b'9') => self.number(),
            _ => {
                for (word, value) in [
                    ("true", Json::Bool(true)),
                    ("false", Json::Bool(false)),
                    ("null", Json::Null),
                ] {
                    if self.src.as_bytes()[self.pos..].starts_with(word.as_bytes()) {
                        self.pos += word.len();
                        return Ok(value);
                    }
                }
                Err(self.error("expected a value"))
            }
        }
    }

    fn object(&mut self, depth: usize) -> Result<Json, String> {
        self.pos += 1;
        let mut pairs = Vec::new();
        let mut seen = HashSet::new();
        self.skip_space()?;
        if self.eat(b'}') {
            return Ok(Json::Obj(pairs));
        }
        loop {
            self.skip_space()?;
            if self.peek() != Some(b'"') {
                return Err(self.error("expected a quoted name"));
            }
            let key = self.string()?;
            if !seen.insert(key.clone()) {
                return Err(self.error(&format!("\"{key}\" appears twice")));
            }
            self.skip_space()?;
            if !self.eat(b':') {
                return Err(self.error("expected ':'"));
            }
            pairs.push((key, self.value(depth + 1)?));
            self.skip_space()?;
            if self.eat(b',') {
                self.skip_space()?;
                if self.lenient && self.eat(b'}') {
                    break;
                }
            } else if self.eat(b'}') {
                break;
            } else {
                return Err(self.error("expected ',' or '}'"));
            }
        }
        Ok(Json::Obj(pairs))
    }

    fn array(&mut self, depth: usize) -> Result<Json, String> {
        self.pos += 1;
        let mut items = Vec::new();
        self.skip_space()?;
        if self.eat(b']') {
            return Ok(Json::Arr(items));
        }
        loop {
            items.push(self.value(depth + 1)?);
            self.skip_space()?;
            if self.eat(b',') {
                self.skip_space()?;
                if self.lenient && self.eat(b']') {
                    break;
                }
            } else if self.eat(b']') {
                break;
            } else {
                return Err(self.error("expected ',' or ']'"));
            }
        }
        Ok(Json::Arr(items))
    }

    fn string(&mut self) -> Result<String, String> {
        self.pos += 1;
        let mut out = String::new();
        loop {
            let rest = &self.src.as_bytes()[self.pos..];
            let plain = rest
                .iter()
                .position(|&b| b == b'"' || b == b'\\' || b < 0x20)
                .ok_or_else(|| self.error("unclosed string"))?;
            out.push_str(&self.src[self.pos..self.pos + plain]);
            self.pos += plain;
            if self.eat(b'"') {
                return Ok(out);
            }
            if !self.eat(b'\\') {
                return Err(self.error("line break or control character inside a string"));
            }
            let escape = self.peek().ok_or_else(|| self.error("unclosed string"))?;
            self.pos += 1;
            out.push(match escape {
                b'"' => '"',
                b'\\' => '\\',
                b'/' => '/',
                b'b' => '\u{8}',
                b'f' => '\u{c}',
                b'n' => '\n',
                b'r' => '\r',
                b't' => '\t',
                b'u' => self.unicode()?,
                _ => return Err(self.error("unknown escape")),
            });
        }
    }

    fn unicode(&mut self) -> Result<char, String> {
        let mut code = self.hex4()?;
        if (0xD800..0xDC00).contains(&code) {
            if !(self.eat(b'\\') && self.eat(b'u')) {
                return Err(self.error("unpaired surrogate"));
            }
            let low = self.hex4()?;
            if !(0xDC00..0xE000).contains(&low) {
                return Err(self.error("unpaired surrogate"));
            }
            code = 0x10000 + ((code - 0xD800) << 10) + (low - 0xDC00);
        }
        char::from_u32(code).ok_or_else(|| self.error("unpaired surrogate"))
    }

    fn hex4(&mut self) -> Result<u32, String> {
        let code = self
            .src
            .as_bytes()
            .get(self.pos..self.pos + 4)
            .filter(|h| h.iter().all(u8::is_ascii_hexdigit))
            .and_then(|h| std::str::from_utf8(h).ok())
            .and_then(|h| u32::from_str_radix(h, 16).ok())
            .ok_or_else(|| self.error("bad \\u escape"))?;
        self.pos += 4;
        Ok(code)
    }

    fn digits(&mut self) -> Result<(), String> {
        let start = self.pos;
        while matches!(self.peek(), Some(b'0'..=b'9')) {
            self.pos += 1;
        }
        if self.pos == start {
            return Err(self.error("expected a digit"));
        }
        Ok(())
    }

    fn number(&mut self) -> Result<Json, String> {
        let start = self.pos;
        self.eat(b'-');
        if !self.eat(b'0') {
            self.digits()?;
        }
        if self.eat(b'.') {
            self.digits()?;
        }
        if self.eat(b'e') || self.eat(b'E') {
            if !self.eat(b'+') {
                self.eat(b'-');
            }
            self.digits()?;
        }
        Ok(Json::Num(self.src[start..self.pos].to_string()))
    }
}

// ───────────────────────────── The task list ─────────────────────────────

struct Task {
    id: String,
    title: String,
    prompt: String,
    /// Higher is more important.
    priority: f64,
    after: Vec<String>,
}

/// A task's name: a string, or a whole number typed without quotes.
fn task_name(value: &Json) -> Option<String> {
    let name = match value {
        Json::Str(s) => s.trim(),
        Json::Num(n) if n.bytes().all(|b| b.is_ascii_digit()) => n,
        _ => return None,
    };
    (!name.is_empty()).then(|| name.to_string())
}

fn parse_task(value: &Json) -> Result<Task, String> {
    let Json::Obj(pairs) = value else {
        return Err("is not an object".into());
    };
    // A misspelt "after" or "priority" would silently run work too early,
    // so unknown names are refused. Names starting with "_" are free for notes.
    for (key, _) in pairs {
        if !["id", "title", "prompt", "priority", "after"].contains(&key.as_str())
            && !key.starts_with('_')
        {
            return Err(format!("has an unknown field \"{key}\""));
        }
    }
    let id = value.get("id").and_then(task_name).ok_or("needs an \"id\"")?;
    let prompt = value
        .get("prompt")
        .and_then(Json::as_str)
        .filter(|p| !p.trim().is_empty())
        .ok_or("needs a \"prompt\"")?
        .to_string();
    let title = match value.get("title") {
        None | Some(Json::Null) => String::new(),
        Some(Json::Str(s)) => s.clone(),
        Some(_) => return Err("has a \"title\" that is not text".into()),
    };
    let priority = match value.get("priority") {
        None | Some(Json::Null) => Some(0.0),
        Some(Json::Num(n) | Json::Str(n)) => n.trim().parse::<f64>().ok(),
        Some(_) => None,
    }
    .filter(|p| p.is_finite())
    .ok_or("has a \"priority\" that is not a number")?;
    let after = match value.get("after") {
        None | Some(Json::Null) => Some(Vec::new()),
        Some(Json::Arr(names)) => names.iter().map(task_name).collect(),
        Some(one) => task_name(one).map(|name| vec![name]),
    }
    .ok_or("has an \"after\" that is not a list of task ids")?;
    Ok(Task { id, title, prompt, priority, after })
}

fn parse_tasks(text: &str) -> Result<Vec<Task>, String> {
    let text = text.strip_prefix('\u{feff}').unwrap_or(text);
    let Json::Arr(entries) = Parser::parse(text, true)? else {
        return Err("it is not a list".into());
    };
    let mut seen = HashSet::new();
    let mut tasks = Vec::with_capacity(entries.len());
    for (index, entry) in entries.iter().enumerate() {
        let task = parse_task(entry).map_err(|e| format!("task number {} {e}", index + 1))?;
        if !seen.insert(task.id.clone()) {
            return Err(format!("two tasks have the id \"{}\"", task.id));
        }
        tasks.push(task);
    }
    Ok(tasks)
}

fn load_tasks(path: &Path) -> Result<Vec<Task>, ApiError> {
    let read = || -> Result<Vec<Task>, String> {
        // Checked first so that a pipe or device cannot stall the server.
        if !fs::metadata(path).map_err(|e| e.to_string())?.is_file() {
            return Err("it is not a file".into());
        }
        let mut text = String::new();
        File::open(path)
            .and_then(|f| f.take(MAX_TASK_FILE + 1).read_to_string(&mut text))
            .map_err(|e| e.to_string())?;
        if text.len() as u64 > MAX_TASK_FILE {
            return Err("it is too large".into());
        }
        parse_tasks(&text)
    };
    read().map_err(|e| ApiError::Refused(format!("cannot read the list of tasks: {e}")))
}

// ───────────────────────────── Items ─────────────────────────────

#[derive(Clone, Copy, PartialEq, Eq)]
enum Status {
    Queued,
    Taken,
    Done,
    Failed,
    Cancelled,
}

impl Status {
    const ALL: [Status; 5] = [
        Status::Queued,
        Status::Taken,
        Status::Done,
        Status::Failed,
        Status::Cancelled,
    ];

    fn name(self) -> &'static str {
        match self {
            Status::Queued => "queued",
            Status::Taken => "taken",
            Status::Done => "done",
            Status::Failed => "failed",
            Status::Cancelled => "cancelled",
        }
    }

    fn parse(name: &str) -> Option<Status> {
        Status::ALL.into_iter().find(|s| s.name() == name)
    }
}

#[derive(Clone, Copy)]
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
    created_at: u64,
    messages: Vec<Message>,
}

impl Item {
    /// Used both for answers and for saving.
    fn to_json(&self) -> Json {
        let messages = self.messages.iter().map(|m| {
            Json::obj([
                ("at", Json::Num(m.at.to_string())),
                ("worker", Json::str(&*m.worker)),
                ("text", Json::str(&*m.text)),
                ("outcome", Json::opt(m.outcome.map(Outcome::name))),
                ("key", Json::opt(m.key.as_deref())),
            ])
        });
        Json::obj([
            ("id", Json::str(self.id.to_string())),
            ("task", Json::str(&*self.task)),
            ("title", Json::str(&*self.title)),
            ("prompt", Json::str(&*self.prompt)),
            ("status", Json::str(self.status.name())),
            ("worker", Json::opt(self.worker.as_deref())),
            ("created_at", Json::Num(self.created_at.to_string())),
            ("messages", Json::Arr(messages.collect())),
        ])
    }

    fn from_json(json: &Json) -> Result<Item, String> {
        let Some(Json::Arr(entries)) = json.get("messages") else {
            return Err("\"messages\" is missing".into());
        };
        let messages = entries
            .iter()
            .map(|m| {
                let outcome = match saved_optional(m, "outcome")? {
                    None => None,
                    Some(name) => Some(Outcome::parse(&name).ok_or("unknown outcome")?),
                };
                Ok(Message {
                    at: saved_number(m, "at")?,
                    worker: saved_text(m, "worker")?,
                    text: saved_text(m, "text")?,
                    outcome,
                    key: saved_optional(m, "key")?,
                })
            })
            .collect::<Result<Vec<_>, String>>()?;
        Ok(Item {
            id: parse_id(&saved_text(json, "id")?).ok_or("bad id")?,
            task: saved_text(json, "task")?,
            title: saved_text(json, "title")?,
            prompt: saved_text(json, "prompt")?,
            status: Status::parse(&saved_text(json, "status")?).ok_or("unknown status")?,
            worker: saved_optional(json, "worker")?,
            created_at: saved_number(json, "created_at")?,
            messages,
        })
    }
}

fn saved_text(json: &Json, key: &str) -> Result<String, String> {
    json.get(key)
        .and_then(Json::as_str)
        .map(str::to_string)
        .ok_or_else(|| format!("\"{key}\" is missing or not text"))
}

fn saved_optional(json: &Json, key: &str) -> Result<Option<String>, String> {
    match json.get(key) {
        Some(Json::Null) => Ok(None),
        _ => saved_text(json, key).map(Some),
    }
}

fn saved_number(json: &Json, key: &str) -> Result<u64, String> {
    match json.get(key) {
        Some(Json::Num(n)) => n.parse().map_err(|_| format!("\"{key}\" is not a whole number")),
        _ => Err(format!("\"{key}\" is missing or not a number")),
    }
}

/// Only the canonical spelling: "7", never "07" or "+7".
fn parse_id(text: &str) -> Option<u64> {
    text.parse::<u64>().ok().filter(|n| n.to_string() == text)
}

fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_secs())
}

// ───────────────────────────── Storage ─────────────────────────────

fn crc32(bytes: &[u8]) -> u32 {
    let mut crc = !0u32;
    for &byte in bytes {
        crc ^= u32::from(byte);
        for _ in 0..8 {
            crc = (crc >> 1) ^ (0xEDB8_8320 & (crc & 1).wrapping_neg());
        }
    }
    !crc
}

fn encode_record(item: &Item) -> Vec<u8> {
    let body = item.to_json().encode();
    let header = format!("errand-item 1 {} {:08x}\n", body.len(), crc32(body.as_bytes()));
    [header.as_bytes(), body.as_bytes()].concat()
}

fn decode_record(bytes: &[u8]) -> Result<Item, String> {
    let text = std::str::from_utf8(bytes).map_err(|_| "not UTF-8")?;
    let (header, body) = text.split_once('\n').ok_or("no header")?;
    let fields: Vec<&str> = header.split(' ').collect();
    let ["errand-item", version, length, checksum] = fields.as_slice() else {
        return Err("unrecognised header".into());
    };
    if *version != "1" {
        return Err(format!("format {version} is newer than this program understands"));
    }
    if length.parse() != Ok(body.len()) {
        return Err("wrong length (cut short or added to)".into());
    }
    if u32::from_str_radix(checksum, 16) != Ok(crc32(body.as_bytes())) {
        return Err("checksum does not match".into());
    }
    Item::from_json(&Parser::parse(body, false)?)
}

#[cfg(unix)]
fn sync_dir(path: &Path) -> io::Result<()> {
    File::open(path)?.sync_all()
}

/// Directories cannot be opened and synced this way elsewhere.
#[cfg(not(unix))]
fn sync_dir(_path: &Path) -> io::Result<()> {
    Ok(())
}

fn parent_of(path: &Path) -> &Path {
    path.parent()
        .filter(|p| !p.as_os_str().is_empty())
        .unwrap_or(Path::new("."))
}

fn create_dir_durably(path: &Path) -> io::Result<()> {
    if path.is_dir() {
        return Ok(());
    }
    let parent = parent_of(path);
    if parent != path {
        create_dir_durably(parent)?;
    }
    match fs::create_dir(path) {
        Err(e) if !path.is_dir() => Err(e),
        _ => sync_dir(parent),
    }
}

struct Store {
    dir: PathBuf,
    items: BTreeMap<u64, Item>,
    /// Set when we can no longer tell what is on disk.
    broken: bool,
    _lock: File,
}

impl Store {
    fn open(data: &Path) -> Result<Store, String> {
        let dir = data.join("errands");
        let fail = |what: &Path, e: io::Error| format!("{}: {e}", what.display());
        create_dir_durably(&dir).map_err(|e| fail(&dir, e))?;

        let lock_path = data.join("lock");
        let lock = OpenOptions::new()
            .create(true)
            .truncate(false)
            .write(true)
            .open(&lock_path)
            .map_err(|e| fail(&lock_path, e))?;
        match lock.try_lock() {
            Ok(()) => {}
            Err(TryLockError::WouldBlock) => {
                return Err(format!("{} is in use by another server", data.display()))
            }
            Err(TryLockError::Error(e)) => return Err(fail(&lock_path, e)),
        }

        let mut items = BTreeMap::new();
        let mut leftovers = Vec::new();
        for entry in fs::read_dir(&dir).map_err(|e| fail(&dir, e))? {
            let path = entry.map_err(|e| fail(&dir, e))?.path();
            let id = path.file_stem().and_then(|s| s.to_str()).and_then(parse_id);
            match (id, path.extension().and_then(|e| e.to_str())) {
                (Some(id), Some("item")) => {
                    let bytes = fs::read(&path).map_err(|e| fail(&path, e))?;
                    let item = decode_record(&bytes)
                        .and_then(|item| {
                            if item.id == id {
                                Ok(item)
                            } else {
                                Err("holds a different item than its name says".into())
                            }
                        })
                        .map_err(|e| {
                            format!(
                                "DAMAGED DATA in {}: {e}. Nothing has been changed; \
                                 repair or move the file, then start again.",
                                path.display()
                            )
                        })?;
                    items.insert(id, item);
                }
                (Some(_), Some("tmp")) => leftovers.push(path),
                _ => log(&format!("ignoring unfamiliar file {}", path.display())),
            }
        }
        for path in leftovers {
            if let Err(e) = fs::remove_file(&path) {
                log(&format!("could not remove {}: {e}", path.display()));
            }
        }

        // The last run may have stopped between a rename and its sync. Settle
        // that before acting on anything just read.
        sync_dir(&dir).map_err(|e| fail(&dir, e))?;
        sync_dir(data).map_err(|e| fail(data, e))?;
        // The parent may not be readable by us; that is not fatal.
        let _ = sync_dir(parent_of(data));

        Ok(Store { dir, items, broken: false, _lock: lock })
    }

    fn save(&mut self, item: Item) -> Result<(), ApiError> {
        let target = self.dir.join(format!("{}.item", item.id));
        let temporary = self.dir.join(format!("{}.tmp", item.id));
        let written = File::create(&temporary)
            .and_then(|mut file| {
                file.write_all(&encode_record(&item))?;
                file.sync_all()
            })
            .and_then(|()| fs::rename(&temporary, &target));
        if let Err(e) = written {
            let _ = fs::remove_file(&temporary);
            log(&format!("could not save {}: {e}", target.display()));
            return Err(ApiError::Internal("could not save; nothing changed".into()));
        }
        if let Err(e) = sync_dir(&self.dir) {
            self.broken = true;
            log(&format!("could not sync {}: {e}; restart needed", self.dir.display()));
            return Err(ApiError::Internal("could not confirm the save".into()));
        }
        self.items.insert(item.id, item);
        Ok(())
    }

    fn item(&self, id: u64) -> Result<&Item, ApiError> {
        self.items.get(&id).ok_or(ApiError::NotFound)
    }

    // ── The rules of the board ──

    fn dispatch(&mut self, wanted: Option<&str>, tasks: &[Task]) -> Result<Json, ApiError> {
        // How each task stands is decided by its most recent dispatch.
        let latest: HashMap<&str, Status> = self
            .items
            .values()
            .map(|i| (i.task.as_str(), i.status))
            .collect();

        let task = match wanted {
            Some(name) => {
                let task = tasks.iter().find(|t| t.id == name).ok_or(ApiError::NotFound)?;
                if matches!(latest.get(name), Some(Status::Queued | Status::Taken)) {
                    return Err(ApiError::Refused("that task is already waiting or taken".into()));
                }
                task
            }
            None => tasks
                .iter()
                .filter(|t| !latest.contains_key(t.id.as_str()))
                .filter(|t| {
                    t.after
                        .iter()
                        .all(|a| latest.get(a.as_str()) == Some(&Status::Done))
                })
                // Keeps the earlier one in the file when priorities are equal.
                .reduce(|best, t| if t.priority > best.priority { t } else { best })
                .ok_or_else(|| ApiError::Refused("no task is ready".into()))?,
        };

        let id = match self.items.keys().next_back() {
            None => 1,
            Some(last) => last
                .checked_add(1)
                .ok_or_else(|| ApiError::Internal("out of item ids".into()))?,
        };
        self.save(Item {
            id,
            task: task.id.clone(),
            title: task.title.clone(),
            prompt: task.prompt.clone(),
            status: Status::Queued,
            worker: None,
            created_at: now(),
            messages: Vec::new(),
        })?;
        Ok(Json::obj([
            ("id", Json::str(id.to_string())),
            ("task", Json::str(&*task.id)),
        ]))
    }

    fn waiting(&self) -> Json {
        let items = self
            .items
            .values()
            .filter(|i| i.status == Status::Queued)
            .map(Item::to_json)
            .collect();
        Json::obj([("items", Json::Arr(items))])
    }

    fn take(&mut self, id: u64, worker: &str) -> Result<Json, ApiError> {
        let mut item = self.item(id)?.clone();
        if item.status != Status::Queued {
            let why = format!("cannot take an item that is {}", item.status.name());
            return Err(ApiError::Refused(why));
        }
        item.status = Status::Taken;
        item.worker = Some(worker.to_string());
        let answer = Json::obj([("item", item.to_json())]);
        self.save(item)?;
        Ok(answer)
    }

    fn report(&mut self, id: u64, message: Message) -> Result<Json, ApiError> {
        let item = self.item(id)?;
        if item.worker.as_deref() != Some(message.worker.as_str()) {
            return Err(ApiError::Refused("only the worker who took it can report".into()));
        }
        let repeated = message.key.is_some() && item.messages.iter().any(|m| m.key == message.key);
        if !repeated {
            let mut item = item.clone();
            // Only unfinished work changes status: the first outcome stands,
            // and cancelled stays cancelled. The message is kept either way.
            if item.status == Status::Taken {
                match message.outcome {
                    Some(Outcome::Done) => item.status = Status::Done,
                    Some(Outcome::Failed) => item.status = Status::Failed,
                    None => {}
                }
            }
            item.messages.push(message);
            self.save(item)?;
        }
        Ok(ok())
    }

    fn cancel(&mut self, id: u64) -> Result<Json, ApiError> {
        let item = self.item(id)?;
        match item.status {
            Status::Queued | Status::Taken => {
                let mut item = item.clone();
                item.status = Status::Cancelled;
                self.save(item)?;
                Ok(ok())
            }
            // Cancelling twice succeeds, so that a retry is harmless.
            Status::Cancelled => Ok(ok()),
            Status::Done | Status::Failed => {
                Err(ApiError::Refused("that work has already finished".into()))
            }
        }
    }
}

fn ok() -> Json {
    Json::obj([("ok", Json::Bool(true))])
}

// ───────────────────────────── API ─────────────────────────────

enum ApiError {
    BadRequest(String),
    Unauthorized,
    NotFound,
    Refused(String),
    Internal(String),
}

impl ApiError {
    fn response(self) -> (&'static str, Json) {
        let (status, message) = match self {
            ApiError::BadRequest(m) => ("400 Bad Request", m),
            ApiError::Unauthorized => ("401 Unauthorized", "missing or wrong token".into()),
            ApiError::NotFound => ("404 Not Found", "not found".into()),
            ApiError::Refused(m) => ("409 Conflict", m),
            ApiError::Internal(m) => ("500 Internal Server Error", m),
        };
        (status, Json::obj([("error", Json::Str(message))]))
    }
}

fn bad(message: impl Into<String>) -> ApiError {
    ApiError::BadRequest(message.into())
}

struct App {
    token: String,
    tasks: PathBuf,
    store: Mutex<Store>,
}

impl App {
    fn store(&self) -> Result<MutexGuard<'_, Store>, ApiError> {
        // Memory changes only after a successful save, so a poisoned lock
        // still guards consistent data.
        let store = self.store.lock().unwrap_or_else(PoisonError::into_inner);
        if store.broken {
            return Err(ApiError::Internal("storage failed; restart the server".into()));
        }
        Ok(store)
    }

    fn route(&self, request: &Request) -> Result<Json, ApiError> {
        let path = request.target.split('?').next().unwrap_or_default();
        let parts: Vec<&str> = path.split('/').collect();
        let id = |text: &str| parse_id(text).ok_or(ApiError::NotFound);

        match (request.method.as_str(), parts.as_slice()) {
            ("POST", ["", "api", "dispatch"]) => {
                let body = object(&request.body)?;
                let wanted = optional(&body, "task")?;
                // Read under the lock, so two dispatches cannot pick the same task.
                let mut store = self.store()?;
                let tasks = load_tasks(&self.tasks)?;
                store.dispatch(wanted, &tasks)
            }
            ("GET", ["", "api", "queue"]) => Ok(self.store()?.waiting()),
            ("GET", ["", "api", "queue", item]) => {
                let id = id(item)?;
                let store = self.store()?;
                Ok(Json::obj([("item", store.item(id)?.to_json())]))
            }
            ("POST", ["", "api", "queue", item, "take"]) => {
                let id = id(item)?;
                let body = object(&request.body)?;
                let worker = named(&body, "worker")?;
                self.store()?.take(id, worker)
            }
            ("POST", ["", "api", "queue", item, "report"]) => {
                let id = id(item)?;
                let body = object(&request.body)?;
                let outcome = match optional(&body, "outcome")? {
                    None => None,
                    Some(name) => Some(
                        Outcome::parse(name)
                            .ok_or_else(|| bad("\"outcome\" must be \"done\" or \"failed\""))?,
                    ),
                };
                let key = optional(&body, "key")?;
                if key == Some("") {
                    return Err(bad("\"key\" must not be empty"));
                }
                let message = Message {
                    at: now(),
                    worker: named(&body, "worker")?.to_string(),
                    text: required(&body, "text")?.to_string(),
                    outcome,
                    key: key.map(str::to_string),
                };
                self.store()?.report(id, message)
            }
            ("POST", ["", "api", "queue", item, "cancel"]) => {
                let id = id(item)?;
                // Nothing is needed here, but what is sent must still be an object.
                if !request.body.is_empty() {
                    object(&request.body)?;
                }
                self.store()?.cancel(id)
            }
            _ => Err(ApiError::NotFound),
        }
    }
}

fn object(body: &[u8]) -> Result<Json, ApiError> {
    let text = std::str::from_utf8(body).map_err(|_| bad("the body is not UTF-8"))?;
    match Parser::parse(text, false) {
        Ok(json @ Json::Obj(_)) => Ok(json),
        Ok(_) => Err(bad("the body is not a JSON object")),
        Err(e) => Err(bad(format!("the body is not a JSON object: {e}"))),
    }
}

/// Absent and null mean the same thing.
fn optional<'a>(body: &'a Json, key: &str) -> Result<Option<&'a str>, ApiError> {
    match body.get(key) {
        None | Some(Json::Null) => Ok(None),
        Some(Json::Str(s)) => Ok(Some(s)),
        Some(_) => Err(bad(format!("\"{key}\" must be a string"))),
    }
}

fn required<'a>(body: &'a Json, key: &str) -> Result<&'a str, ApiError> {
    optional(body, key)?.ok_or_else(|| bad(format!("\"{key}\" is needed")))
}

fn named<'a>(body: &'a Json, key: &str) -> Result<&'a str, ApiError> {
    let value = required(body, key)?;
    if value.is_empty() {
        return Err(bad(format!("\"{key}\" must not be empty")));
    }
    Ok(value)
}

// ───────────────────────────── HTTP ─────────────────────────────

struct Request {
    method: String,
    target: String,
    body: Vec<u8>,
}

enum ReadError {
    /// The client left or stalled; there is nobody to answer.
    Gone,
    Refuse(ApiError),
}

impl From<io::Error> for ReadError {
    fn from(_: io::Error) -> Self {
        ReadError::Gone
    }
}

impl From<ApiError> for ReadError {
    fn from(error: ApiError) -> Self {
        ReadError::Refuse(error)
    }
}

fn too_large() -> ReadError {
    ReadError::Refuse(ApiError::Refused(format!("the body is over {MAX_BODY} bytes")))
}

struct Connection {
    stream: TcpStream,
    buffer: Vec<u8>,
    deadline: Instant,
}

impl Connection {
    fn fill(&mut self) -> io::Result<()> {
        let left = self.deadline.saturating_duration_since(Instant::now());
        if left.is_zero() {
            return Err(io::ErrorKind::TimedOut.into());
        }
        self.stream.set_read_timeout(Some(left))?;
        let mut chunk = [0; 8192];
        match self.stream.read(&mut chunk)? {
            0 => Err(io::ErrorKind::UnexpectedEof.into()),
            n => {
                self.buffer.extend_from_slice(&chunk[..n]);
                Ok(())
            }
        }
    }

    fn exactly(&mut self, count: usize) -> io::Result<Vec<u8>> {
        while self.buffer.len() < count {
            self.fill()?;
        }
        Ok(self.buffer.drain(..count).collect())
    }

    /// Reads up to and including `end`, which is not returned.
    fn until(&mut self, end: &[u8], limit: usize) -> Result<Vec<u8>, ReadError> {
        loop {
            if let Some(at) = self.buffer.windows(end.len()).position(|w| w == end) {
                if at <= limit {
                    let mut found: Vec<u8> = self.buffer.drain(..at + end.len()).collect();
                    found.truncate(at);
                    return Ok(found);
                }
            }
            if self.buffer.len() > limit {
                return Err(bad("request line or headers too long").into());
            }
            self.fill()?;
        }
    }

    fn chunked_body(&mut self) -> Result<Vec<u8>, ReadError> {
        let mut body = Vec::new();
        loop {
            let line = self.until(b"\r\n", 1024)?;
            let line = String::from_utf8_lossy(&line);
            let size = line.split(';').next().unwrap_or_default().trim();
            if size.is_empty() || !size.bytes().all(|b| b.is_ascii_hexdigit()) {
                return Err(bad("bad chunk size").into());
            }
            let size = usize::from_str_radix(size, 16).map_err(|_| too_large())?;
            if size == 0 {
                break;
            }
            if size > MAX_BODY - body.len() {
                return Err(too_large());
            }
            body.extend(self.exactly(size)?);
            if self.exactly(2)? != b"\r\n" {
                return Err(bad("bad chunk").into());
            }
        }
        // Skip any trailers.
        while !self.until(b"\r\n", MAX_HEAD)?.is_empty() {}
        Ok(body)
    }

    fn request(&mut self, token: &str) -> Result<Request, ReadError> {
        let head = self.until(b"\r\n\r\n", MAX_HEAD)?;
        let head = String::from_utf8_lossy(&head);
        let mut lines = head.split("\r\n");
        let first: Vec<&str> = lines.next().unwrap_or_default().split(' ').collect();
        let [method, target, version] = first.as_slice() else {
            return Err(bad("bad request line").into());
        };
        if !version.starts_with("HTTP/1.") {
            return Err(bad("unsupported HTTP version").into());
        }

        let mut authorization = Vec::new();
        let mut lengths = Vec::new();
        let mut encodings = Vec::new();
        let mut expects_continue = false;
        for line in lines {
            let (name, value) = line.split_once(':').ok_or_else(|| bad("bad header"))?;
            let value = value.trim();
            match name.to_ascii_lowercase().as_str() {
                "authorization" => authorization.push(value),
                "content-length" => lengths.push(value),
                "transfer-encoding" => encodings.push(value),
                "expect" => expects_continue = value.eq_ignore_ascii_case("100-continue"),
                _ => {}
            }
        }

        // Nothing more is read or revealed without the token.
        let authorized = match authorization.as_slice() {
            [value] => value.split_once(' ').is_some_and(|(scheme, given)| {
                scheme.eq_ignore_ascii_case("bearer") && same_secret(given.trim(), token)
            }),
            _ => false,
        };
        if !authorized {
            return Err(ApiError::Unauthorized.into());
        }

        let length = match lengths.first() {
            None => 0,
            Some(first) => {
                if lengths.iter().any(|l| l != first)
                    || first.is_empty()
                    || !first.bytes().all(|b| b.is_ascii_digit())
                {
                    return Err(bad("bad Content-Length").into());
                }
                first.parse::<usize>().map_err(|_| too_large())?
            }
        };
        let chunked = match encodings.as_slice() {
            [] => false,
            [one] if one.eq_ignore_ascii_case("chunked") && lengths.is_empty() => true,
            _ => return Err(bad("unsupported Transfer-Encoding").into()),
        };
        if length > MAX_BODY {
            return Err(too_large());
        }
        if expects_continue && (chunked || length > 0) {
            self.stream.write_all(b"HTTP/1.1 100 Continue\r\n\r\n")?;
        }
        let body = if chunked {
            self.chunked_body()?
        } else {
            self.exactly(length)?
        };
        Ok(Request {
            method: method.to_string(),
            target: target.to_string(),
            body,
        })
    }
}

/// Takes the same time wherever two equal-length strings first differ.
fn same_secret(a: &str, b: &str) -> bool {
    a.len() == b.len() && a.bytes().zip(b.bytes()).fold(0, |d, (x, y)| d | (x ^ y)) == 0
}

fn respond(stream: &mut TcpStream, status: &str, body: &Json) -> io::Result<()> {
    let body = body.encode();
    let challenge = if status.starts_with("401") {
        "WWW-Authenticate: Bearer\r\n"
    } else {
        ""
    };
    let response = format!(
        "HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\n\
         {challenge}Connection: close\r\n\r\n{body}",
        body.len()
    );
    stream.set_write_timeout(Some(REQUEST_TIME))?;
    stream.write_all(response.as_bytes())
}

fn serve(app: &App, stream: TcpStream) {
    let mut connection = Connection {
        stream,
        buffer: Vec::new(),
        deadline: Instant::now() + REQUEST_TIME,
    };
    let result = match connection.request(&app.token) {
        Ok(request) => app.route(&request),
        Err(ReadError::Refuse(error)) => Err(error),
        Err(ReadError::Gone) => return,
    };
    let (status, body) = match result {
        Ok(body) => ("200 OK", body),
        Err(error) => error.response(),
    };
    if respond(&mut connection.stream, status, &body).is_err() {
        return;
    }
    // Closing with input unread can reset the connection and lose the answer,
    // so finish sending and then briefly discard whatever is still arriving.
    let _ = connection.stream.shutdown(Shutdown::Write);
    connection.deadline = Instant::now() + Duration::from_secs(1);
    let mut discarded = 0;
    while discarded < 4 * MAX_BODY {
        connection.buffer.clear();
        if connection.fill().is_err() {
            break;
        }
        discarded += connection.buffer.len();
    }
}

/// Counts a live connection for as long as it exists.
struct Slot(Arc<AtomicUsize>);

impl Drop for Slot {
    fn drop(&mut self) {
        self.0.fetch_sub(1, Ordering::SeqCst);
    }
}

fn run() -> Result<(), String> {
    let var = |name: &str| {
        env::var_os(name)
            .filter(|v| !v.is_empty())
            .ok_or_else(|| format!("set the {name} environment variable"))
    };
    let port: u16 = var("PORT")?
        .to_str()
        .and_then(|p| p.trim().parse().ok())
        .ok_or("PORT must be a number from 0 to 65535")?;
    let token = var("TOKEN")?
        .into_string()
        .map_err(|_| "TOKEN must be text")?;
    if token.trim() != token {
        return Err("TOKEN must not start or end with spaces or line breaks".into());
    }
    let tasks = PathBuf::from(var("TASKS")?);
    let store = Store::open(Path::new(&var("DATA")?))?;

    let listener = TcpListener::bind(("127.0.0.1", port))
        .map_err(|e| format!("cannot listen on port {port}: {e}"))?;
    let address = listener.local_addr().map_err(|e| e.to_string())?;

    // A broken task list is worth saying early, but people can fix it while we run.
    if let Err(ApiError::Refused(warning)) = load_tasks(&tasks) {
        log(&warning);
    }
    log(&format!("listening on http://{address}"));

    let app = Arc::new(App { token, tasks, store: Mutex::new(store) });
    let active = Arc::new(AtomicUsize::new(0));
    for stream in listener.incoming() {
        let mut stream = match stream {
            Ok(stream) => stream,
            Err(e) => {
                log(&format!("accept failed: {e}"));
                thread::sleep(Duration::from_millis(100));
                continue;
            }
        };
        let slot = Slot(Arc::clone(&active));
        if active.fetch_add(1, Ordering::SeqCst) >= MAX_CONNECTIONS {
            let busy = Json::obj([("error", Json::str("too busy, try again"))]);
            let _ = stream.set_nonblocking(true);
            let _ = respond(&mut stream, "503 Service Unavailable", &busy);
            continue;
        }
        let app = Arc::clone(&app);
        let spawned = thread::Builder::new().spawn(move || {
            let _slot = slot;
            serve(&app, stream);
        });
        if let Err(e) = spawned {
            log(&format!("could not start a thread: {e}"));
        }
    }
    Ok(())
}

fn main() -> ExitCode {
    match run() {
        Ok(()) => ExitCode::SUCCESS,
        Err(message) => {
            log(&message);
            ExitCode::FAILURE
        }
    }
}
```

**Choices I made where the pages were silent**

| Question | Choice |
| --- | --- |
| Which priority wins? | The higher number. Ties go to the task listed first. |
| When is a task "done"? | When its most recent dispatch is done. |
| Does dispatching by name wait for `after`? | No. Only automatic picking does. |
| How long can a report be? | The whole request body is limited to 1 MiB. Anything larger gets a 409. |
| What does cancelling twice answer? | `{ ok: true }`. Cancelling finished work is refused. |
| Which slips in the task list are forgiven? | A byte-order mark, comments, trailing commas, numbers as ids, a single string for `after`, and a missing `title`, `priority` or `after`. |
| Which slips are refused? | Unknown or repeated fields and duplicate ids. A typo like `"afer"` could otherwise start work too early. Fields beginning with `_` are allowed for notes. |
| What if saved data is damaged? | The server names the file and won't start. Skipping the file could hand out the same task again. |

**Limits**
- Each report rewrites that item's whole file. This keeps saving simple and safe, but it will slow down if one item collects thousands of long reports.
- The durability guarantees rely on syncing directories, which this code only does on Unix-like systems.
- Besides the statuses on the API page, it answers 500 if saving fails and 503 above 128 simultaneous connections.