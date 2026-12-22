The server is below as one file, `errand_board.rs`. I couldn't run anything here, so **it has not been compiled or tested**. It needs Rust 1.89 or newer (for file locking) on Linux or macOS.

```bash
rustc --edition 2021 -O errand_board.rs -o errand-board
rustc --edition 2021 --test errand_board.rs -o errand-tests && ./errand-tests
PORT=8080 TOKEN=secret TASKS=tasks.json DATA=data ./errand-board
```

```rust
//! Errand board: hands work from a hand-edited task list to AI agents and remembers what they said.
//!
//! Environment: PORT, TOKEN, TASKS (task file, only ever read), DATA (folder for saved state).

use std::cmp::Ordering;
use std::env;
use std::fs::{self, File, OpenOptions};
use std::io::{self, BufRead, BufReader, Read, Write};
use std::net::{Shutdown, TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::process::ExitCode;
use std::sync::atomic::{AtomicUsize, Ordering as Atomic};
use std::sync::{Arc, Mutex, PoisonError};
use std::thread;
use std::time::{Duration, Instant};

const MAX_HEAD: u64 = 16 * 1024;
const MAX_BODY: usize = 8 * 1024 * 1024;
const MAX_DEPTH: usize = 64;
const MAX_CONNECTIONS: usize = 128;
const REQUEST_TIME: Duration = Duration::from_secs(30);

/// Outcomes (ignoring case) that finish a task and release whatever waits on it.
const SUCCESS: [&str; 5] = ["done", "success", "succeeded", "ok", "completed"];

/// Writes to stderr without panicking if stderr has gone away.
fn log(message: &str) {
    let _ = writeln!(io::stderr(), "errand-board: {message}");
}

// ---------------------------------------------------------------- JSON

#[derive(Clone, Debug, PartialEq)]
enum Json {
    Null,
    Bool(bool),
    /// Kept as written, so that numbers survive a round trip exactly.
    Num(String),
    Str(String),
    Arr(Vec<Json>),
    Obj(Vec<(String, Json)>),
}

impl Json {
    fn parse(src: &str) -> Result<Json, String> {
        let mut parser = Parser { src, pos: 0 };
        let result = parser.value(0).and_then(|value| {
            parser.space();
            if parser.pos == src.len() {
                Ok(value)
            } else {
                Err("unexpected text after the value")
            }
        });
        result.map_err(|why| {
            let before = &src.as_bytes()[..parser.pos.min(src.len())];
            let line = 1 + before.iter().filter(|&&b| b == b'\n').count();
            format!("{why} (line {line})")
        })
    }

    fn object<const N: usize>(fields: [(&str, Json); N]) -> Json {
        Json::Obj(fields.into_iter().map(|(k, v)| (k.to_owned(), v)).collect())
    }

    fn string(text: &str) -> Json {
        Json::Str(text.to_owned())
    }

    fn get(&self, key: &str) -> Option<&Json> {
        match self {
            Json::Obj(fields) => fields.iter().rev().find(|(k, _)| k == key).map(|(_, v)| v),
            _ => None,
        }
    }

    fn as_str(&self) -> Option<&str> {
        match self {
            Json::Str(text) => Some(text),
            _ => None,
        }
    }

    /// The text of something usable as an identifier: a non-empty string or a number.
    fn as_key(&self) -> Option<&str> {
        match self {
            Json::Str(text) if !text.is_empty() => Some(text),
            Json::Num(number) => Some(number),
            _ => None,
        }
    }

    fn encode(&self) -> String {
        let mut out = String::new();
        self.write(&mut out);
        out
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
            Json::Obj(fields) => {
                out.push('{');
                for (i, (key, value)) in fields.iter().enumerate() {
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
}

fn write_string(text: &str, out: &mut String) {
    out.push('"');
    for c in text.chars() {
        match c {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c if c < ' ' => out.push_str(&format!("\\u{:04x}", u32::from(c))),
            c => out.push(c),
        }
    }
    out.push('"');
}

struct Parser<'a> {
    src: &'a str,
    pos: usize,
}

type Parsed<T> = Result<T, &'static str>;

impl Parser<'_> {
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

    fn space(&mut self) {
        while matches!(self.peek(), Some(b' ' | b'\t' | b'\r' | b'\n')) {
            self.pos += 1;
        }
    }

    fn value(&mut self, depth: usize) -> Parsed<Json> {
        if depth > MAX_DEPTH {
            return Err("nested too deeply");
        }
        self.space();
        match self.peek() {
            Some(b'{') => self.object(depth),
            Some(b'[') => self.array(depth),
            Some(b'"') => self.string().map(Json::Str),
            Some(b'-' | b'0'..=b'9') => self.number(),
            Some(b't') => self.word("true", Json::Bool(true)),
            Some(b'f') => self.word("false", Json::Bool(false)),
            Some(b'n') => self.word("null", Json::Null),
            Some(_) => Err("expected a value"),
            None => Err("unexpected end"),
        }
    }

    fn word(&mut self, word: &str, value: Json) -> Parsed<Json> {
        if self.src.as_bytes()[self.pos..].starts_with(word.as_bytes()) {
            self.pos += word.len();
            Ok(value)
        } else {
            Err("expected a value")
        }
    }

    fn object(&mut self, depth: usize) -> Parsed<Json> {
        self.pos += 1;
        let mut fields = Vec::new();
        self.space();
        if self.eat(b'}') {
            return Ok(Json::Obj(fields));
        }
        loop {
            self.space();
            if self.peek() != Some(b'"') {
                return Err("expected a quoted name");
            }
            let key = self.string()?;
            self.space();
            if !self.eat(b':') {
                return Err("expected ':'");
            }
            fields.push((key, self.value(depth + 1)?));
            self.space();
            if self.eat(b'}') {
                return Ok(Json::Obj(fields));
            }
            if !self.eat(b',') {
                return Err("expected ',' or '}'");
            }
        }
    }

    fn array(&mut self, depth: usize) -> Parsed<Json> {
        self.pos += 1;
        let mut items = Vec::new();
        self.space();
        if self.eat(b']') {
            return Ok(Json::Arr(items));
        }
        loop {
            items.push(self.value(depth + 1)?);
            self.space();
            if self.eat(b']') {
                return Ok(Json::Arr(items));
            }
            if !self.eat(b',') {
                return Err("expected ',' or ']'");
            }
        }
    }

    fn digits(&mut self) -> Parsed<()> {
        let start = self.pos;
        while matches!(self.peek(), Some(b'0'..=b'9')) {
            self.pos += 1;
        }
        if self.pos == start {
            Err("expected a digit")
        } else {
            Ok(())
        }
    }

    fn number(&mut self) -> Parsed<Json> {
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
        Ok(Json::Num(self.src[start..self.pos].to_owned()))
    }

    fn string(&mut self) -> Parsed<String> {
        self.pos += 1;
        let mut out = String::new();
        let mut start = self.pos;
        loop {
            match self.peek() {
                None => return Err("unterminated string"),
                Some(b'"') => {
                    out.push_str(&self.src[start..self.pos]);
                    self.pos += 1;
                    return Ok(out);
                }
                Some(b'\\') => {
                    out.push_str(&self.src[start..self.pos]);
                    self.pos += 1;
                    out.push(self.escape()?);
                    start = self.pos;
                }
                Some(b) if b < 0x20 => return Err("line break or control character in a string"),
                Some(_) => self.pos += 1,
            }
        }
    }

    fn escape(&mut self) -> Parsed<char> {
        let byte = self.peek().ok_or("unterminated string")?;
        self.pos += 1;
        Ok(match byte {
            b'"' => '"',
            b'\\' => '\\',
            b'/' => '/',
            b'b' => '\u{8}',
            b'f' => '\u{c}',
            b'n' => '\n',
            b'r' => '\r',
            b't' => '\t',
            b'u' => {
                let mut code = self.hex4()?;
                if (0xD800..0xDC00).contains(&code) && self.src[self.pos..].starts_with("\\u") {
                    let rewind = self.pos;
                    self.pos += 2;
                    let low = self.hex4()?;
                    if (0xDC00..0xE000).contains(&low) {
                        code = 0x10000 + ((code - 0xD800) << 10) + (low - 0xDC00);
                    } else {
                        self.pos = rewind;
                    }
                }
                // A lone surrogate is not a character.
                char::from_u32(code).unwrap_or('\u{fffd}')
            }
            _ => return Err("unknown escape"),
        })
    }

    fn hex4(&mut self) -> Parsed<u32> {
        let hex = self
            .src
            .get(self.pos..self.pos + 4)
            .filter(|h| h.bytes().all(|b| b.is_ascii_hexdigit()))
            .ok_or("bad \\u escape")?;
        self.pos += 4;
        u32::from_str_radix(hex, 16).map_err(|_| "bad \\u escape")
    }
}

// ---------------------------------------------------------------- Refusals

#[derive(Debug)]
struct Fail {
    status: u16,
    message: String,
}

fn fail(status: u16, message: impl Into<String>) -> Fail {
    Fail { status, message: message.into() }
}

fn refuse(message: impl Into<String>) -> Fail {
    fail(409, message)
}

// ---------------------------------------------------------------- Tasks (read only)

struct Task {
    id: Json,
    title: String,
    prompt: String,
    priority: String,
    after: Vec<String>,
}

impl Task {
    fn key(&self) -> &str {
        self.id.as_key().unwrap_or_default()
    }
}

/// Higher numbers are more urgent.
fn urgency(a: &str, b: &str) -> Ordering {
    let number = |s: &str| s.parse::<f64>().unwrap_or(0.0);
    number(a).partial_cmp(&number(b)).unwrap_or(Ordering::Equal)
}

fn parse_tasks(text: &str) -> Result<Vec<Task>, String> {
    // Some editors add a byte order mark.
    let text = text.strip_prefix('\u{feff}').unwrap_or(text);
    let Json::Arr(entries) = Json::parse(text)? else {
        return Err("the file must hold a list of tasks".into());
    };
    let mut tasks: Vec<Task> = Vec::with_capacity(entries.len());
    for (index, entry) in entries.iter().enumerate() {
        let wrong = |what: &str| format!("task number {}: {what}", index + 1);
        let id = entry
            .get("id")
            .filter(|v| v.as_key().is_some())
            .ok_or_else(|| wrong("needs an id"))?;
        let prompt = entry
            .get("prompt")
            .and_then(Json::as_str)
            .filter(|p| !p.trim().is_empty())
            .ok_or_else(|| wrong("needs a prompt"))?;
        let title = match entry.get("title") {
            None | Some(Json::Null) => "",
            Some(value) => value.as_str().ok_or_else(|| wrong("title must be text"))?,
        };
        let priority = match entry.get("priority") {
            None | Some(Json::Null) => "0",
            Some(Json::Num(n)) => n,
            Some(_) => return Err(wrong("priority must be a number")),
        };
        let bad_after = || wrong("after must be a task id or a list of task ids");
        let after = match entry.get("after") {
            None | Some(Json::Null) => Vec::new(),
            Some(Json::Str(s)) if s.is_empty() => Vec::new(),
            Some(Json::Arr(ids)) => ids
                .iter()
                .map(|v| v.as_key().map(str::to_owned).ok_or_else(bad_after))
                .collect::<Result<_, _>>()?,
            Some(value) => vec![value.as_key().ok_or_else(bad_after)?.to_owned()],
        };
        if tasks.iter().any(|t| Some(t.key()) == id.as_key()) {
            return Err(wrong("has the same id as an earlier task"));
        }
        tasks.push(Task {
            id: id.clone(),
            title: title.to_owned(),
            prompt: prompt.to_owned(),
            priority: priority.to_owned(),
            after,
        });
    }
    Ok(tasks)
}

/// Read afresh every time, because people edit the file while we run.
fn load_tasks(path: &Path) -> Result<Vec<Task>, String> {
    fs::read_to_string(path)
        .map_err(|e| e.to_string())
        .and_then(|text| parse_tasks(&text))
        .map_err(|why| format!("cannot use the task file {}: {why}", path.display()))
}

// ---------------------------------------------------------------- The board

#[derive(Clone, Debug, PartialEq)]
enum State {
    Queued,
    Taken { worker: String },
    Reported { worker: String, text: String, outcome: String, key: String },
    Cancelled,
}

#[derive(Clone, Debug)]
struct Item {
    id: u64,
    task: Json,
    title: String,
    prompt: String,
    priority: String,
    state: State,
}

impl Item {
    fn is_for(&self, task: &str) -> bool {
        self.task.as_key() == Some(task)
    }

    fn public(&self) -> Json {
        Json::object([
            ("id", Json::Str(self.id.to_string())),
            ("task", self.task.clone()),
            ("title", Json::string(&self.title)),
            ("prompt", Json::string(&self.prompt)),
            ("priority", Json::Num(self.priority.clone())),
        ])
    }

    fn stored(&self) -> Json {
        let Json::Obj(mut fields) = self.public() else {
            return Json::Null;
        };
        let mut add = |k: &str, v: &str| fields.push((k.to_owned(), Json::string(v)));
        match &self.state {
            State::Queued => add("status", "queued"),
            State::Taken { worker } => {
                add("status", "taken");
                add("worker", worker);
            }
            State::Reported { worker, text, outcome, key } => {
                add("status", "reported");
                add("worker", worker);
                add("text", text);
                add("outcome", outcome);
                add("key", key);
            }
            State::Cancelled => add("status", "cancelled"),
        }
        Json::Obj(fields)
    }

    fn restore(value: &Json) -> Option<Item> {
        let text = |k: &str| value.get(k).and_then(Json::as_str).map(str::to_owned);
        let state = match value.get("status")?.as_str()? {
            "queued" => State::Queued,
            "taken" => State::Taken { worker: text("worker")? },
            "reported" => State::Reported {
                worker: text("worker")?,
                text: text("text")?,
                outcome: text("outcome")?,
                key: text("key")?,
            },
            "cancelled" => State::Cancelled,
            _ => return None,
        };
        let Json::Num(priority) = value.get("priority")? else {
            return None;
        };
        Some(Item {
            id: text("id")?.parse().ok()?,
            task: value.get("task").filter(|t| t.as_key().is_some())?.clone(),
            title: text("title")?,
            prompt: text("prompt")?,
            priority: priority.clone(),
            state,
        })
    }
}

#[derive(Clone, Debug)]
struct Board {
    next: u64,
    items: Vec<Item>,
}

/// FNV-1a. Catches damage; it is not meant to resist tampering.
fn checksum(bytes: &[u8]) -> u64 {
    bytes.iter().fold(0xcbf2_9ce4_8422_2325, |hash, &b| {
        (hash ^ u64::from(b)).wrapping_mul(0x0100_0000_01b3)
    })
}

impl Board {
    fn new() -> Board {
        Board { next: 1, items: Vec::new() }
    }

    /// Format 1: a header line `errand-board 1 LENGTH CHECKSUM`, then JSON.
    fn encode(&self) -> String {
        let body = Json::object([
            ("next", Json::Str(self.next.to_string())),
            ("items", Json::Arr(self.items.iter().map(Item::stored).collect())),
        ])
        .encode();
        let sum = checksum(body.as_bytes());
        format!("errand-board 1 {} {sum:016x}\n{body}", body.len())
    }

    fn decode(saved: &str) -> Result<Board, String> {
        let (header, body) = saved.split_once('\n').ok_or("no header")?;
        let parts: Vec<&str> = header.split(' ').collect();
        let ["errand-board", version, length, sum] = parts.as_slice() else {
            return Err("unrecognised header".into());
        };
        if *version != "1" {
            return Err(format!("format {version} is not one this build can read"));
        }
        if length.parse() != Ok(body.len())
            || u64::from_str_radix(sum, 16) != Ok(checksum(body.as_bytes()))
        {
            return Err("length or checksum does not match".into());
        }
        let json = Json::parse(body)?;
        let next: u64 = json
            .get("next")
            .and_then(Json::as_str)
            .and_then(|n| n.parse().ok())
            .ok_or("bad next id")?;
        let Some(Json::Arr(entries)) = json.get("items") else {
            return Err("no list of items".into());
        };
        let items = entries
            .iter()
            .map(Item::restore)
            .collect::<Option<Vec<_>>>()
            .ok_or("bad item")?;
        // Ids are handed out in order, so they must be saved in order.
        if items.windows(2).any(|w| w[0].id >= w[1].id) || items.iter().any(|i| i.id >= next) {
            return Err("item ids are inconsistent".into());
        }
        Ok(Board { next, items })
    }

    /// The outcome of the latest report on a task, as success or not.
    fn result(&self, task: &str) -> Option<bool> {
        self.items.iter().rev().filter(|i| i.is_for(task)).find_map(|i| match &i.state {
            State::Reported { outcome, .. } => {
                Some(SUCCESS.iter().any(|s| outcome.trim().eq_ignore_ascii_case(s)))
            }
            _ => None,
        })
    }

    fn is_live(&self, task: &str) -> bool {
        self.items
            .iter()
            .any(|i| i.is_for(task) && matches!(i.state, State::Queued | State::Taken { .. }))
    }

    fn waiting_on<'a>(&self, task: &'a Task) -> Vec<&'a str> {
        task.after
            .iter()
            .map(String::as_str)
            .filter(|dep| self.result(dep) != Some(true))
            .collect()
    }

    /// The named task if it can be queued, otherwise the best ready one. A task that has been
    /// reported on is never picked automatically (so failures do not loop), but can be named.
    fn choose<'a>(&self, tasks: &'a [Task], wanted: Option<&str>) -> Result<&'a Task, Fail> {
        if let Some(wanted) = wanted {
            let task = tasks
                .iter()
                .find(|t| t.key() == wanted)
                .ok_or_else(|| fail(404, format!("no task {wanted}")))?;
            if self.is_live(wanted) {
                return Err(refuse(format!("task {wanted} is already queued or taken")));
            }
            let waiting = self.waiting_on(task);
            if !waiting.is_empty() {
                return Err(refuse(format!("task {wanted} is waiting on {}", waiting.join(", "))));
            }
            return Ok(task);
        }
        tasks
            .iter()
            .filter(|t| {
                !self.is_live(t.key())
                    && self.result(t.key()).is_none()
                    && self.waiting_on(t).is_empty()
            })
            // Reversed, so that the first in the file wins a tie.
            .min_by(|a, b| urgency(&b.priority, &a.priority))
            .ok_or_else(|| refuse("no task is ready"))
    }

    fn find(&self, id: &str) -> Result<usize, Fail> {
        self.items
            .iter()
            .position(|i| i.id.to_string() == id)
            .ok_or_else(|| fail(404, format!("no item {id}")))
    }
}

// ---------------------------------------------------------------- Storage

#[cfg(unix)]
fn sync_dir(dir: &Path) -> io::Result<()> {
    File::open(dir)?.sync_all()
}

#[cfg(not(unix))]
fn sync_dir(_: &Path) -> io::Result<()> {
    Ok(())
}

fn create_dir_durably(dir: &Path) -> io::Result<()> {
    let missing: Vec<&Path> = dir
        .ancestors()
        .take_while(|p| !p.as_os_str().is_empty() && !p.exists())
        .collect();
    fs::create_dir_all(dir)?;
    for made in missing {
        let parent = made.parent().filter(|p| !p.as_os_str().is_empty());
        sync_dir(parent.unwrap_or(Path::new(".")))?;
    }
    Ok(())
}

struct Store {
    board: Board,
    dir: PathBuf,
    /// Set when we can no longer tell what is on disk.
    broken: bool,
    /// Held for our lifetime so that two servers never share a folder.
    _lock: File,
}

impl Store {
    fn open(dir: PathBuf) -> Result<Store, String> {
        let at = |e: io::Error| format!("cannot use the data folder {}: {e}", dir.display());
        create_dir_durably(&dir).map_err(at)?;
        let lock = OpenOptions::new()
            .create(true)
            .truncate(false)
            .write(true)
            .open(dir.join("lock"))
            .map_err(at)?;
        lock.try_lock()
            .map_err(|e| format!("cannot lock {}, is another server using it? {e}", dir.display()))?;
        let path = dir.join("board");
        let board = match fs::read_to_string(&path) {
            Ok(saved) => Board::decode(&saved).map_err(|why| {
                format!("{} is damaged and has been left alone: {why}", path.display())
            })?,
            Err(e) if e.kind() == io::ErrorKind::NotFound => Board::new(),
            Err(e) => return Err(format!("cannot read {}: {e}", path.display())),
        };
        // An earlier run may have stopped between renaming and syncing.
        sync_dir(&dir).map_err(at)?;
        Ok(Store { board, dir, broken: false, _lock: lock })
    }

    /// Saves `board` and only then makes it current.
    fn commit(&mut self, board: Board) -> Result<(), Fail> {
        let temporary = self.dir.join("board.tmp");
        let written = File::create(&temporary)
            .and_then(|mut file| {
                file.write_all(board.encode().as_bytes())?;
                file.sync_all()
            })
            .and_then(|()| fs::rename(&temporary, self.dir.join("board")));
        if let Err(e) = written {
            log(&format!("could not save: {e}"));
            return Err(refuse(format!("could not save, nothing changed: {e}")));
        }
        if let Err(e) = sync_dir(&self.dir) {
            self.broken = true;
            log(&format!("could not confirm a save, restart the server: {e}"));
            return Err(refuse("could not confirm the save; the server needs a restart"));
        }
        self.board = board;
        Ok(())
    }

    fn dispatch(&mut self, tasks: &[Task], wanted: Option<&str>) -> Result<Json, Fail> {
        let task = self.board.choose(tasks, wanted)?;
        let mut board = self.board.clone();
        let id = board.next;
        board.next = id.checked_add(1).ok_or_else(|| refuse("out of item ids"))?;
        board.items.push(Item {
            id,
            task: task.id.clone(),
            title: task.title.clone(),
            prompt: task.prompt.clone(),
            priority: task.priority.clone(),
            state: State::Queued,
        });
        self.commit(board)?;
        Ok(Json::object([("id", Json::Str(id.to_string())), ("task", task.id.clone())]))
    }

    fn queue(&self) -> Json {
        let mut waiting: Vec<&Item> =
            self.board.items.iter().filter(|i| i.state == State::Queued).collect();
        // The sort is stable: equal priorities stay oldest first.
        waiting.sort_by(|a, b| urgency(&b.priority, &a.priority));
        Json::object([("items", Json::Arr(waiting.iter().map(|i| i.public()).collect()))])
    }

    fn set_state(&mut self, index: usize, state: State) -> Result<(), Fail> {
        let mut board = self.board.clone();
        board.items[index].state = state;
        self.commit(board)
    }

    fn take(&mut self, id: &str, body: &Json) -> Result<Json, Fail> {
        let index = self.board.find(id)?;
        let worker = field(body, "worker")?;
        match &self.board.items[index].state {
            State::Queued => self.set_state(index, State::Taken { worker })?,
            // The same worker asking again probably lost our answer.
            State::Taken { worker: holder } if *holder == worker => {}
            State::Taken { .. } => return Err(refuse("another worker has this item")),
            State::Reported { .. } => return Err(refuse("this item is already reported")),
            State::Cancelled => return Err(refuse("this item was cancelled")),
        }
        Ok(Json::object([("item", self.board.items[index].public())]))
    }

    fn report(&mut self, id: &str, body: &Json) -> Result<Json, Fail> {
        let index = self.board.find(id)?;
        let worker = field(body, "worker")?;
        let outcome = field(body, "outcome")?;
        let text = body
            .get("text")
            .and_then(Json::as_str)
            .ok_or_else(|| refuse("text must be a string"))?
            .to_owned();
        let key = body
            .get("key")
            .and_then(Json::as_key)
            .ok_or_else(|| refuse("key is required"))?
            .to_owned();
        match &self.board.items[index].state {
            State::Reported { key: seen, .. } if *seen == key => {}
            State::Reported { .. } => return Err(refuse("this item is already reported")),
            State::Taken { worker: holder } if *holder == worker => {
                self.set_state(index, State::Reported { worker, text, outcome, key })?;
            }
            State::Taken { .. } => return Err(refuse("another worker has this item")),
            State::Queued => return Err(refuse("take this item before reporting on it")),
            State::Cancelled => return Err(refuse("this item was cancelled")),
        }
        Ok(ok())
    }

    fn cancel(&mut self, id: &str) -> Result<Json, Fail> {
        let index = self.board.find(id)?;
        match self.board.items[index].state {
            State::Queued | State::Taken { .. } => self.set_state(index, State::Cancelled)?,
            State::Cancelled => {}
            State::Reported { .. } => return Err(refuse("this item is already reported")),
        }
        Ok(ok())
    }
}

fn ok() -> Json {
    Json::object([("ok", Json::Bool(true))])
}

fn field(body: &Json, name: &str) -> Result<String, Fail> {
    body.get(name)
        .and_then(Json::as_str)
        .filter(|s| !s.is_empty())
        .map(str::to_owned)
        .ok_or_else(|| refuse(format!("{name} must be a non-empty string")))
}

// ---------------------------------------------------------------- HTTP

struct Request {
    method: String,
    path: String,
    authorization: Option<String>,
    body: Vec<u8>,
}

/// Bounds the time a whole request may take, not just each read.
struct Timed<'a> {
    stream: &'a TcpStream,
    deadline: Instant,
}

impl Read for Timed<'_> {
    fn read(&mut self, buffer: &mut [u8]) -> io::Result<usize> {
        let left = self.deadline.saturating_duration_since(Instant::now());
        if left.is_zero() {
            return Err(io::ErrorKind::TimedOut.into());
        }
        self.stream.set_read_timeout(Some(left))?;
        self.stream.read(buffer)
    }
}

fn bad_request() -> Fail {
    fail(400, "malformed request")
}

fn too_large() -> Fail {
    refuse("the request is too large")
}

/// Reads one line, charging its length against `budget`.
fn read_line(reader: &mut impl BufRead, budget: &mut u64) -> Result<String, Fail> {
    let mut line = Vec::new();
    let read = (&mut *reader)
        .take(*budget)
        .read_until(b'\n', &mut line)
        .map_err(|_| bad_request())?;
    *budget -= read as u64;
    if line.pop() != Some(b'\n') {
        return Err(bad_request());
    }
    if line.last() == Some(&b'\r') {
        line.pop();
    }
    Ok(String::from_utf8_lossy(&line).into_owned())
}

fn read_bytes(reader: &mut impl BufRead, length: usize, into: &mut Vec<u8>) -> Result<(), Fail> {
    let read = (&mut *reader)
        .take(length as u64)
        .read_to_end(into)
        .map_err(|_| bad_request())?;
    if read == length {
        Ok(())
    } else {
        Err(bad_request())
    }
}

fn read_chunked(reader: &mut impl BufRead) -> Result<Vec<u8>, Fail> {
    let mut body = Vec::new();
    let mut framing = MAX_BODY as u64;
    loop {
        let line = read_line(reader, &mut framing)?;
        let size = line.split(';').next().unwrap_or_default().trim();
        let size = usize::from_str_radix(size, 16).map_err(|_| bad_request())?;
        if size == 0 {
            while !read_line(reader, &mut framing)?.is_empty() {}
            return Ok(body);
        }
        if size > MAX_BODY - body.len() {
            return Err(too_large());
        }
        read_bytes(reader, size, &mut body)?;
        if !read_line(reader, &mut framing)?.is_empty() {
            return Err(bad_request());
        }
    }
}

fn read_request(reader: &mut impl BufRead, mut replies: &TcpStream) -> Result<Request, Fail> {
    let mut budget = MAX_HEAD;
    let start = read_line(reader, &mut budget)?;
    let mut words = start.split_whitespace();
    let (Some(method), Some(target), Some(version)) = (words.next(), words.next(), words.next())
    else {
        return Err(bad_request());
    };
    if !version.starts_with("HTTP/1.") {
        return Err(bad_request());
    }
    let mut authorization = None;
    let mut length: Option<usize> = None;
    let mut chunked = false;
    let mut expects_continue = false;
    loop {
        let line = read_line(reader, &mut budget)?;
        if line.is_empty() {
            break;
        }
        let (name, value) = line.split_once(':').ok_or_else(bad_request)?;
        let value = value.trim();
        match name.to_ascii_lowercase().as_str() {
            "authorization" => authorization = Some(value.to_owned()),
            "content-length" => {
                let parsed = value.parse().map_err(|_| bad_request())?;
                if length.replace(parsed).is_some_and(|old| old != parsed) {
                    return Err(bad_request());
                }
            }
            "transfer-encoding" if value.eq_ignore_ascii_case("chunked") => chunked = true,
            "transfer-encoding" => return Err(bad_request()),
            "expect" => expects_continue = value.eq_ignore_ascii_case("100-continue"),
            _ => {}
        }
    }
    let length = length.unwrap_or(0);
    if length > MAX_BODY {
        return Err(too_large());
    }
    if expects_continue {
        // If this fails, reading the body will fail too.
        let _ = replies.write_all(b"HTTP/1.1 100 Continue\r\n\r\n");
    }
    let body = if chunked {
        read_chunked(reader)?
    } else {
        let mut body = Vec::new();
        read_bytes(reader, length, &mut body)?;
        body
    };
    Ok(Request {
        method: method.to_owned(),
        path: target.split('?').next().unwrap_or_default().to_owned(),
        authorization,
        body,
    })
}

struct App {
    token: String,
    tasks: PathBuf,
    store: Mutex<Store>,
}

impl App {
    fn authorized(&self, header: Option<&str>) -> bool {
        let Some((scheme, given)) = header.and_then(|h| h.split_once(' ')) else {
            return false;
        };
        let (given, wanted) = (given.trim().as_bytes(), self.token.as_bytes());
        // Compare every byte, so that timing says nothing about where a guess went wrong.
        scheme.eq_ignore_ascii_case("bearer")
            && given.len() == wanted.len()
            && given.iter().zip(wanted).fold(0, |diff, (a, b)| diff | (a ^ b)) == 0
    }

    fn respond(&self, request: &Request) -> Result<Json, Fail> {
        if !self.authorized(request.authorization.as_deref()) {
            return Err(fail(401, "missing or wrong token"));
        }
        let segments: Vec<&str> = request.path.split('/').collect();
        let (action, id) = match (request.method.as_str(), segments.as_slice()) {
            ("GET", ["", "api", "queue"]) => ("queue", ""),
            ("POST", ["", "api", "dispatch"]) => ("dispatch", ""),
            ("POST", ["", "api", "queue", id, action @ ("take" | "report" | "cancel")]) => {
                (*action, *id)
            }
            _ => return Err(fail(404, "no such path")),
        };
        // Cancel has no fields, so it may come without a body.
        let body = if action == "queue" || (action == "cancel" && request.body.is_empty()) {
            Json::Obj(Vec::new())
        } else {
            std::str::from_utf8(&request.body)
                .ok()
                .and_then(|text| Json::parse(text).ok())
                .filter(|json| matches!(json, Json::Obj(_)))
                .ok_or_else(|| fail(400, "the body must be a JSON object"))?
        };
        // State only changes after a successful save, so it is sound even after a panic.
        let mut store = self.store.lock().unwrap_or_else(PoisonError::into_inner);
        if store.broken {
            return Err(refuse("a save could not be confirmed; restart the server"));
        }
        match action {
            "queue" => Ok(store.queue()),
            "take" => store.take(id, &body),
            "report" => store.report(id, &body),
            "cancel" => store.cancel(id),
            _ => {
                let wanted = match body.get("task") {
                    None | Some(Json::Null) => None,
                    Some(value) => Some(
                        value.as_key().ok_or_else(|| refuse("task must be a task id"))?,
                    ),
                };
                let tasks = load_tasks(&self.tasks).map_err(|why| {
                    log(&why);
                    refuse(why)
                })?;
                store.dispatch(&tasks, wanted)
            }
        }
    }

    fn serve(&self, stream: &TcpStream) {
        if stream.set_write_timeout(Some(REQUEST_TIME)).is_err() {
            return;
        }
        let mut reader = BufReader::new(Timed { stream, deadline: Instant::now() + REQUEST_TIME });
        // Wait for a first byte, so that an unused connection is closed quietly.
        if !matches!(reader.fill_buf(), Ok(bytes) if !bytes.is_empty()) {
            return;
        }
        let result = read_request(&mut reader, stream).and_then(|r| self.respond(&r));
        let (status, body) = match result {
            Ok(body) => (200, body),
            Err(f) => (f.status, Json::object([("error", Json::Str(f.message))])),
        };
        let reason = match status {
            200 => "OK",
            400 => "Bad Request",
            401 => "Unauthorized",
            404 => "Not Found",
            _ => "Conflict",
        };
        let body = body.encode();
        let response = format!(
            "HTTP/1.1 {status} {reason}\r\nContent-Type: application/json\r\n\
             Content-Length: {}\r\nConnection: close\r\n\r\n{body}",
            body.len()
        );
        let mut writer = stream;
        if writer.write_all(response.as_bytes()).is_ok() && stream.shutdown(Shutdown::Write).is_ok()
        {
            // Closing with unread input can destroy the answer before the client sees it.
            reader.get_mut().deadline = Instant::now() + Duration::from_secs(1);
            let _ = io::copy(&mut (&mut reader).take(MAX_BODY as u64), &mut io::sink());
        }
    }
}

// ---------------------------------------------------------------- Start

fn setting(name: &str) -> Result<std::ffi::OsString, String> {
    env::var_os(name)
        .filter(|v| !v.is_empty())
        .ok_or_else(|| format!("set the {name} environment variable"))
}

fn run() -> Result<(), String> {
    let port: u16 = setting("PORT")?
        .to_str()
        .and_then(|p| p.trim().parse().ok())
        .ok_or("PORT must be a number from 0 to 65535")?;
    let token = setting("TOKEN")?
        .into_string()
        .map_err(|_| "TOKEN must be text")?
        .trim()
        .to_owned();
    if token.is_empty() {
        return Err("TOKEN must not be blank".into());
    }
    let tasks = PathBuf::from(setting("TASKS")?);
    let store = Store::open(PathBuf::from(setting("DATA")?))?;
    // Say so early, but carry on: agents can still report, and the file can be fixed.
    if let Err(why) = load_tasks(&tasks) {
        log(&why);
    }
    let listener = TcpListener::bind(("127.0.0.1", port))
        .map_err(|e| format!("cannot listen on 127.0.0.1:{port}: {e}"))?;
    if let Ok(address) = listener.local_addr() {
        log(&format!("listening on {address}"));
    }
    let app = Arc::new(App { token, tasks, store: Mutex::new(store) });
    let open = Arc::new(AtomicUsize::new(0));
    for connection in listener.incoming() {
        let stream = match connection {
            Ok(stream) => stream,
            Err(e) => {
                log(&format!("cannot accept a connection: {e}"));
                thread::sleep(Duration::from_millis(100));
                continue;
            }
        };
        if open.fetch_add(1, Atomic::SeqCst) >= MAX_CONNECTIONS {
            open.fetch_sub(1, Atomic::SeqCst);
            continue;
        }
        let (app, counter) = (Arc::clone(&app), Arc::clone(&open));
        let spawned = thread::Builder::new().spawn(move || {
            app.serve(&stream);
            counter.fetch_sub(1, Atomic::SeqCst);
        });
        if let Err(e) = spawned {
            open.fetch_sub(1, Atomic::SeqCst);
            log(&format!("cannot start a thread: {e}"));
        }
    }
    Ok(())
}

fn main() -> ExitCode {
    match run() {
        Ok(()) => ExitCode::SUCCESS,
        Err(why) => {
            log(&why);
            ExitCode::FAILURE
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const TASKS: &str = r#"[
        {"id": "a", "prompt": "first", "priority": 1},
        {"id": "b", "prompt": "second", "priority": 9, "after": ["a"]},
        {"id": "c", "prompt": "third", "priority": 5}
    ]"#;

    fn item(id: u64, task: &str, state: State) -> Item {
        Item {
            id,
            task: Json::string(task),
            title: String::new(),
            prompt: "p \"quoted\"\n\u{1F600}".into(),
            priority: "1".into(),
            state,
        }
    }

    fn reported(outcome: &str) -> State {
        State::Reported {
            worker: "w".into(),
            text: "t".into(),
            outcome: outcome.into(),
            key: "k".into(),
        }
    }

    #[test]
    fn picks_the_most_urgent_ready_task() {
        let tasks = parse_tasks(TASKS).unwrap();
        let mut board = Board::new();
        assert_eq!(board.choose(&tasks, None).unwrap().key(), "c");
        board.items.push(item(1, "a", reported("done")));
        assert_eq!(board.choose(&tasks, None).unwrap().key(), "b");
    }

    #[test]
    fn saved_boards_read_back_and_damage_is_noticed() {
        let board = Board { next: 2, items: vec![item(1, "a", reported("failed"))] };
        let saved = board.encode();
        let restored = Board::decode(&saved).unwrap();
        assert_eq!(restored.encode(), saved);
        assert!(Board::decode(&saved.replace("failed", "sailed")).is_err());
        assert!(Board::decode(&saved[..saved.len() - 1]).is_err());
        assert!(Board::decode("").is_err());
    }

    #[test]
    fn hostile_json_is_refused() {
        assert!(Json::parse(&"[".repeat(100_000)).is_err());
        assert!(Json::parse("\"\\u12").is_err());
        assert!(Json::parse("{} x").is_err());
    }
}
```

**Choices I made where the pages were silent.** Check these against what you meant.

| Question | Choice |
|---|---|
| Which priority wins? | The higher number. Ties go to the task listed first. |
| What does `after` mean? | Those tasks must have been reported successful first. |
| Which `outcome` counts as success? | `done`, `success`, `succeeded`, `ok` or `completed`. Anything else is saved but counts as not successful. |
| Are failed tasks retried? | Not automatically. You can retry one by naming it in `/api/dispatch`, which also reruns finished tasks. |
| Are cancelled items retried? | Yes, the task can be picked again. |
| A worker repeats `take`? | The same worker gets the item again. Every other worker is refused. |
| A worker disappears after taking? | The item stays taken until someone cancels it. There is no timeout. |
| The task file is broken? | `dispatch` answers 409 with the reason and line number. The queue, take, report and cancel keep working. |
| The saved data is damaged? | The server refuses to start and leaves the file untouched. |

**Agent authors** need to know two things. Item IDs are strings, and worker names must be unique, because a repeated `take` is recognised by name.