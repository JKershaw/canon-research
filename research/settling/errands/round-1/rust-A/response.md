```rust
//! Errand board: hands work to AI agents over HTTP and remembers what they said.
//!
//! Build:  rustc --edition 2021 -O main.rs -o errand-board
//! Run:    PORT=8080 TOKEN=secret TASKS=tasks.json DATA=data ./errand-board
//!
//! TASKS is read afresh on every dispatch, so edits count at once. It is never written.
//!   id        text (or a number), unique
//!   title     optional, defaults to the id
//!   prompt    what the agent is given
//!   priority  optional number, higher goes first, default 0; ties go in file order
//!   after     optional list of task ids that must have succeeded first
//!
//! A report ends an item. Any outcome is remembered word for word, but only those in
//! `SUCCESS_WORDS` count as success and unlock the tasks that come after. A task that
//! was reported without success is not picked again by itself; dispatch it by name to
//! retry. Cancelling makes a task available again, as if it had not been dispatched.
//!
//! DATA/items holds one file per dispatched item, `q1.json`, `q2.json` and so on: a
//! header line with a version and checksum, then the item as one line of JSON.
//! Run one server per DATA folder.

use std::collections::{BTreeMap, HashMap, HashSet};
use std::env;
use std::fmt;
use std::fs::{self, File};
use std::io::{self, BufRead, BufReader, Read, Write};
use std::net::{Ipv4Addr, Shutdown, TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::process::ExitCode;
use std::sync::{Arc, Mutex, MutexGuard};
use std::thread;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

const SUCCESS_WORDS: &[&str] = &[
    "done", "ok", "success", "succeeded", "successful", "complete", "completed", "passed",
];
const MAX_HEAD: usize = 32 * 1024;
const MAX_BODY: usize = 8 * 1024 * 1024;
const MAX_JSON_DEPTH: usize = 100;
const IO_TIMEOUT: Duration = Duration::from_secs(15);

const RECORD_FORMAT: &str = "errand-board item";
const RECORD_VERSION: f64 = 1.0;

// ---------------------------------------------------------------- startup

fn main() -> ExitCode {
    match run() {
        Ok(()) => ExitCode::SUCCESS,
        Err(message) => {
            eprintln!("errand-board: {message}");
            ExitCode::FAILURE
        }
    }
}

struct App {
    token: String,
    tasks: PathBuf,
    board: Mutex<Board>,
}

impl App {
    fn board(&self) -> MutexGuard<'_, Board> {
        // Memory only changes in one step after a save, so a panic elsewhere
        // cannot have left the board half-changed.
        self.board.lock().unwrap_or_else(|e| e.into_inner())
    }
}

fn setting(name: &str) -> Result<String, String> {
    match env::var(name) {
        Ok(value) if !value.trim().is_empty() => Ok(value.trim().to_string()),
        Ok(_) => Err(format!("{name} is empty")),
        Err(env::VarError::NotPresent) => Err(format!("{name} is not set")),
        Err(env::VarError::NotUnicode(_)) => Err(format!("{name} is not valid UTF-8")),
    }
}

fn path_setting(name: &str) -> Result<PathBuf, String> {
    match env::var_os(name) {
        Some(value) if !value.is_empty() => Ok(PathBuf::from(value)),
        _ => Err(format!("{name} is not set")),
    }
}

fn run() -> Result<(), String> {
    let port_text = setting("PORT")?;
    let port: u16 = port_text
        .parse()
        .map_err(|_| format!("PORT must be a number from 0 to 65535, not {port_text:?}"))?;
    let token = setting("TOKEN")?;
    let tasks = path_setting("TASKS")?;
    let data = path_setting("DATA")?;

    // Bind first: starting the same server twice by accident then stops here,
    // before the second one touches the data folder.
    let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, port))
        .map_err(|e| format!("cannot listen on 127.0.0.1:{port}: {e}"))?;
    let board = Board::open(&data)?;

    if let Err(problem) = load_tasks(&tasks) {
        eprintln!("errand-board: warning: {problem} (dispatching is refused until this is fixed)");
    }
    if let Ok(address) = listener.local_addr() {
        eprintln!("errand-board: listening on http://{address}");
    }

    let app = Arc::new(App {
        token,
        tasks,
        board: Mutex::new(board),
    });
    for connection in listener.incoming() {
        let stream = match connection {
            Ok(stream) => stream,
            Err(e) => {
                eprintln!("errand-board: could not accept a connection: {e}");
                thread::sleep(Duration::from_millis(50));
                continue;
            }
        };
        let app = Arc::clone(&app);
        let spawned = thread::Builder::new().spawn(move || {
            // An error here means the client went away; there is nobody to tell.
            let _ = serve(&stream, &app);
        });
        if let Err(e) = spawned {
            eprintln!("errand-board: could not start a thread: {e}");
        }
    }
    Ok(())
}

fn unix_now() -> f64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0.0, |d| d.as_secs() as f64)
}

// ---------------------------------------------------------------- refusals

/// Any answer that is not a success.
#[derive(Debug)]
struct Refusal {
    status: u16,
    message: String,
}

impl Refusal {
    fn new(status: u16, message: impl Into<String>) -> Self {
        Refusal {
            status,
            message: message.into(),
        }
    }
    fn bad_request(message: impl Into<String>) -> Self {
        Self::new(400, message)
    }
    fn not_found(message: impl Into<String>) -> Self {
        Self::new(404, message)
    }
    fn conflict(message: impl Into<String>) -> Self {
        Self::new(409, message)
    }
}

// ---------------------------------------------------------------- task file

#[derive(Debug)]
struct Task {
    id: String,
    title: String,
    prompt: String,
    priority: f64,
    after: Vec<String>,
}

/// Ids are text, but a person may well type a bare number.
fn id_text(value: &Json) -> Option<String> {
    match value {
        Json::Text(s) if !s.trim().is_empty() => Some(s.trim().to_string()),
        Json::Number(_) => Some(value.to_string()),
        _ => None,
    }
}

fn load_tasks(path: &Path) -> Result<Vec<Task>, String> {
    let name = path.display();
    let bytes = fs::read(path).map_err(|e| format!("cannot read the task file {name}: {e}"))?;
    let text =
        String::from_utf8(bytes).map_err(|_| format!("the task file {name} is not UTF-8 text"))?;
    parse_tasks(&text).map_err(|e| format!("the task file {name} has a mistake: {e}"))
}

fn parse_tasks(text: &str) -> Result<Vec<Task>, String> {
    // Some editors put a byte order mark at the front.
    let text = text.strip_prefix('\u{feff}').unwrap_or(text);
    let Json::List(entries) = parse_json(text)? else {
        return Err("it should be a list, [ ... ]".to_string());
    };
    let mut seen = HashSet::new();
    let mut tasks = Vec::with_capacity(entries.len());
    for (index, entry) in entries.iter().enumerate() {
        let task = parse_task(entry).map_err(|e| format!("entry {}: {e}", index + 1))?;
        if !seen.insert(task.id.clone()) {
            return Err(format!("entry {}: the id {:?} is used twice", index + 1, task.id));
        }
        tasks.push(task);
    }
    Ok(tasks)
}

fn parse_task(entry: &Json) -> Result<Task, String> {
    if !matches!(entry, Json::Object(_)) {
        return Err("it should be an object, { ... }".to_string());
    }
    let id = entry
        .get("id")
        .and_then(id_text)
        .ok_or("it needs an \"id\"")?;
    let prompt = match entry.get("prompt") {
        Some(Json::Text(s)) if !s.trim().is_empty() => s.clone(),
        _ => return Err(format!("task {id:?} needs a \"prompt\" with some text")),
    };
    let title = match entry.get("title") {
        None | Some(Json::Null) => id.clone(),
        Some(Json::Text(s)) => s.clone(),
        Some(_) => return Err(format!("the \"title\" of task {id:?} should be text")),
    };
    let priority = match entry.get("priority") {
        None | Some(Json::Null) => 0.0,
        Some(Json::Number(n)) => *n,
        Some(_) => return Err(format!("the \"priority\" of task {id:?} should be a number")),
    };
    let after = match entry.get("after") {
        None | Some(Json::Null) => Vec::new(),
        Some(Json::Text(s)) if s.trim().is_empty() => Vec::new(),
        Some(Json::List(list)) => list
            .iter()
            .map(id_text)
            .collect::<Option<Vec<_>>>()
            .ok_or_else(|| format!("the \"after\" of task {id:?} should list task ids"))?,
        Some(single) => vec![id_text(single)
            .ok_or_else(|| format!("the \"after\" of task {id:?} should list task ids"))?],
    };
    Ok(Task {
        id,
        title,
        prompt,
        priority,
        after,
    })
}

// ---------------------------------------------------------------- items

#[derive(Clone, Debug, PartialEq)]
enum State {
    Waiting,
    Taken {
        worker: String,
        taken_at: f64,
    },
    Reported {
        worker: String,
        taken_at: f64,
        report: Report,
        reported_at: f64,
    },
    Cancelled {
        cancelled_at: f64,
    },
}

#[derive(Clone, Debug, PartialEq)]
struct Report {
    text: String,
    outcome: String,
    key: String,
}

/// One dispatch of one task. Title and prompt are copied, so later edits to the
/// task file do not change work that has already been handed out.
#[derive(Clone, Debug, PartialEq)]
struct Item {
    number: u64,
    task: String,
    title: String,
    prompt: String,
    priority: f64,
    queued_at: f64,
    state: State,
}

fn item_id(number: u64) -> String {
    format!("q{number}")
}

fn parse_item_id(id: &str) -> Option<u64> {
    let number: u64 = id.strip_prefix('q')?.parse().ok()?;
    // Only the exact spelling counts: not q01 or q+1.
    (number > 0 && item_id(number) == id).then_some(number)
}

impl Item {
    fn id(&self) -> String {
        item_id(self.number)
    }

    /// What agents see.
    fn to_public_fields(&self) -> Vec<(String, Json)> {
        vec![
            field("id", self.id()),
            field("task", self.task.as_str()),
            field("title", self.title.as_str()),
            field("prompt", self.prompt.as_str()),
            field("priority", self.priority),
            field("queued_at", self.queued_at),
        ]
    }

    fn to_public(&self) -> Json {
        Json::Object(self.to_public_fields())
    }

    /// What is kept on disk.
    fn to_stored(&self) -> Json {
        let mut fields = self.to_public_fields();
        match &self.state {
            State::Waiting => fields.push(field("state", "waiting")),
            State::Taken { worker, taken_at } => {
                fields.push(field("state", "taken"));
                fields.push(field("worker", worker.as_str()));
                fields.push(field("taken_at", *taken_at));
            }
            State::Reported {
                worker,
                taken_at,
                report,
                reported_at,
            } => {
                fields.push(field("state", "reported"));
                fields.push(field("worker", worker.as_str()));
                fields.push(field("taken_at", *taken_at));
                fields.push(field("outcome", report.outcome.as_str()));
                fields.push(field("text", report.text.as_str()));
                fields.push(field("key", report.key.as_str()));
                fields.push(field("reported_at", *reported_at));
            }
            State::Cancelled { cancelled_at } => {
                fields.push(field("state", "cancelled"));
                fields.push(field("cancelled_at", *cancelled_at));
            }
        }
        Json::Object(fields)
    }

    fn from_stored(json: &Json) -> Result<Item, String> {
        let text = |name: &str| match json.get(name) {
            Some(Json::Text(s)) => Ok(s.clone()),
            _ => Err(format!("{name:?} is missing or is not text")),
        };
        let number = |name: &str| match json.get(name) {
            Some(Json::Number(n)) => Ok(*n),
            _ => Err(format!("{name:?} is missing or is not a number")),
        };
        let state = match text("state")?.as_str() {
            "waiting" => State::Waiting,
            "taken" => State::Taken {
                worker: text("worker")?,
                taken_at: number("taken_at")?,
            },
            "reported" => State::Reported {
                worker: text("worker")?,
                taken_at: number("taken_at")?,
                report: Report {
                    text: text("text")?,
                    outcome: text("outcome")?,
                    key: text("key")?,
                },
                reported_at: number("reported_at")?,
            },
            "cancelled" => State::Cancelled {
                cancelled_at: number("cancelled_at")?,
            },
            other => return Err(format!("unknown state {other:?}")),
        };
        Ok(Item {
            number: parse_item_id(&text("id")?).ok_or("the id is not valid")?,
            task: text("task")?,
            title: text("title")?,
            prompt: text("prompt")?,
            priority: number("priority")?,
            queued_at: number("queued_at")?,
            state,
        })
    }
}

// ---------------------------------------------------------------- storage

enum SaveError {
    /// The previous version is still in place.
    NotSaved(io::Error),
    /// The new version is in place but may not survive a power cut.
    Uncertain(io::Error),
}

fn encode_record(item: &Item) -> String {
    let body = item.to_stored().to_string();
    let header = Json::Object(vec![
        field("format", RECORD_FORMAT),
        field("version", RECORD_VERSION),
        field("crc32", format!("{:08x}", crc32(body.as_bytes()))),
    ]);
    format!("{header}\n{body}\n")
}

fn decode_record(text: &str) -> Result<Item, String> {
    let (header, body) = text.split_once('\n').ok_or("it is cut short")?;
    let header = parse_json(header).map_err(|e| format!("bad header: {e}"))?;
    if header.get("format") != Some(&Json::Text(RECORD_FORMAT.to_string())) {
        return Err("it is not an errand-board item".to_string());
    }
    match header.get("version") {
        Some(Json::Number(v)) if *v == RECORD_VERSION => {}
        Some(Json::Number(v)) => {
            return Err(format!("it has version {v}, which this build cannot read"))
        }
        _ => return Err("bad header: no version".to_string()),
    }
    let body = body.strip_suffix('\n').ok_or("it is cut short")?;
    let sum = Json::Text(format!("{:08x}", crc32(body.as_bytes())));
    if header.get("crc32") != Some(&sum) {
        return Err("the checksum does not match".to_string());
    }
    Item::from_stored(&parse_json(body)?)
}

fn crc32(bytes: &[u8]) -> u32 {
    let mut crc = u32::MAX;
    for &byte in bytes {
        crc ^= u32::from(byte);
        for _ in 0..8 {
            let mask = (crc & 1).wrapping_neg();
            crc = (crc >> 1) ^ (0xEDB8_8320 & mask);
        }
    }
    !crc
}

/// Makes renames and new names inside a folder permanent.
#[cfg(unix)]
fn sync_dir(dir: &Path) -> io::Result<()> {
    File::open(dir)?.sync_all()
}

#[cfg(not(unix))]
fn sync_dir(_dir: &Path) -> io::Result<()> {
    Ok(())
}

fn save_item(dir: &Path, item: &Item) -> Result<(), SaveError> {
    let target = dir.join(format!("{}.json", item.id()));
    let temporary = dir.join(format!("{}.json.tmp", item.id()));
    let write = || -> io::Result<()> {
        let mut file = File::create(&temporary)?;
        file.write_all(encode_record(item).as_bytes())?;
        file.sync_all()?;
        drop(file);
        fs::rename(&temporary, &target)
    };
    if let Err(e) = write() {
        // A leftover is harmless: it is never read, and the next save replaces it.
        let _ = fs::remove_file(&temporary);
        return Err(SaveError::NotSaved(e));
    }
    sync_dir(dir).map_err(SaveError::Uncertain)
}

fn prepare_folder(data: &Path) -> io::Result<PathBuf> {
    let dir = data.join("items");
    let created: Vec<&Path> = dir
        .ancestors()
        .take_while(|p| !p.as_os_str().is_empty() && !p.exists())
        .collect();
    fs::create_dir_all(&dir)?;
    for folder in created {
        match folder.parent() {
            Some(parent) if !parent.as_os_str().is_empty() => sync_dir(parent)?,
            _ => sync_dir(Path::new("."))?,
        }
    }
    // Also settles any rename that an earlier run did not get to finish syncing.
    sync_dir(&dir)?;
    Ok(dir)
}

fn load_items(dir: &Path) -> Result<Vec<Item>, String> {
    let unreadable = |e: io::Error| format!("cannot read {}: {e}", dir.display());
    let mut files = BTreeMap::new();
    for entry in fs::read_dir(dir).map_err(unreadable)? {
        let entry = entry.map_err(unreadable)?;
        let name = entry.file_name();
        let number = name
            .to_str()
            .and_then(|n| n.strip_suffix(".json"))
            .and_then(parse_item_id);
        if let Some(number) = number {
            files.insert(number, entry.path());
        }
    }

    let mut items = Vec::with_capacity(files.len());
    let mut problems = Vec::new();
    let mut expected = 1;
    for (number, path) in files {
        // Items are numbered without gaps and never deleted by the server.
        if number != expected {
            problems.push(format!(
                "{} is missing",
                dir.join(format!("{}.json", item_id(expected))).display()
            ));
        }
        expected = number.saturating_add(1);
        let loaded = fs::read(&path)
            .map_err(|e| e.to_string())
            .and_then(|bytes| String::from_utf8(bytes).map_err(|_| "it is not UTF-8".to_string()))
            .and_then(|text| decode_record(&text));
        match loaded {
            Ok(item) if item.number == number => items.push(item),
            Ok(item) => problems.push(format!("{}: it holds {}", path.display(), item.id())),
            Err(e) => problems.push(format!("{}: {e}", path.display())),
        }
    }
    if problems.is_empty() {
        Ok(items)
    } else {
        Err(format!(
            "saved data is damaged; nothing was changed. Restore these files, then start again:\n  {}",
            problems.join("\n  ")
        ))
    }
}

// ---------------------------------------------------------------- board

struct Board {
    dir: PathBuf,
    /// Item number n is at index n - 1.
    items: Vec<Item>,
    /// Set when memory and disk may disagree. Nothing is answered after that.
    broken: Option<String>,
}

/// What the items say about one task.
#[derive(Default)]
struct Standing<'a> {
    active: Option<&'a Item>,
    outcome: Option<&'a str>,
}

impl Standing<'_> {
    fn succeeded(&self) -> bool {
        self.outcome.is_some_and(is_success)
    }
}

fn is_success(outcome: &str) -> bool {
    SUCCESS_WORDS
        .iter()
        .any(|word| outcome.trim().eq_ignore_ascii_case(word))
}

fn standings(items: &[Item]) -> HashMap<&str, Standing<'_>> {
    let mut map: HashMap<&str, Standing> = HashMap::new();
    for item in items {
        let standing = map.entry(item.task.as_str()).or_default();
        match &item.state {
            State::Waiting | State::Taken { .. } => standing.active = Some(item),
            State::Reported { report, .. } => standing.outcome = Some(&report.outcome),
            State::Cancelled { .. } => {}
        }
    }
    map
}

/// Why a task has to wait for another one, if it does.
fn blocker(task: &Task, tasks: &[Task], standings: &HashMap<&str, Standing>) -> Option<String> {
    task.after.iter().find_map(|needed| {
        let standing = standings.get(needed.as_str());
        if standing.is_some_and(Standing::succeeded) {
            return None;
        }
        let detail = match standing.and_then(|s| s.outcome) {
            Some(outcome) => format!("whose last outcome was {outcome:?}"),
            None if tasks.iter().any(|t| t.id == *needed) => "which is not done".to_string(),
            None => "which is not in the task file".to_string(),
        };
        Some(format!("task {:?} comes after {needed:?}, {detail}", task.id))
    })
}

fn choose<'t>(
    items: &[Item],
    tasks: &'t [Task],
    wanted: Option<&str>,
) -> Result<&'t Task, Refusal> {
    let standings = standings(items);

    if let Some(id) = wanted {
        let task = tasks
            .iter()
            .find(|t| t.id == id)
            .ok_or_else(|| Refusal::not_found(format!("there is no task {id:?}")))?;
        if let Some(item) = standings.get(id).and_then(|s| s.active) {
            return Err(Refusal::conflict(format!(
                "task {id:?} is already out as {}",
                item.id()
            )));
        }
        return match blocker(task, tasks, &standings) {
            Some(reason) => Err(Refusal::conflict(reason)),
            None => Ok(task),
        };
    }

    let mut best: Option<&Task> = None;
    let mut reasons = Vec::new();
    for task in tasks {
        if let Some(standing) = standings.get(task.id.as_str()) {
            if standing.active.is_some() || standing.succeeded() {
                continue;
            }
            if let Some(outcome) = standing.outcome {
                reasons.push(format!(
                    "task {:?} ended with {outcome:?} and has to be dispatched by name",
                    task.id
                ));
                continue;
            }
        }
        if let Some(reason) = blocker(task, tasks, &standings) {
            reasons.push(reason);
            continue;
        }
        if best.map_or(true, |b| task.priority > b.priority) {
            best = Some(task);
        }
    }
    best.ok_or_else(|| {
        let mut message = "no task is ready".to_string();
        if !reasons.is_empty() {
            let shown = reasons.len().min(5);
            message.push_str(": ");
            message.push_str(&reasons[..shown].join("; "));
            if reasons.len() > shown {
                message.push_str(&format!("; and {} more", reasons.len() - shown));
            }
        }
        Refusal::conflict(message)
    })
}

impl Board {
    fn open(data: &Path) -> Result<Board, String> {
        let dir = prepare_folder(data)
            .map_err(|e| format!("cannot use the data folder {}: {e}", data.display()))?;
        let items = load_items(&dir)?;
        Ok(Board {
            dir,
            items,
            broken: None,
        })
    }

    fn check(&self) -> Result<(), Refusal> {
        match &self.broken {
            Some(problem) => Err(Refusal::new(500, problem.clone())),
            None => Ok(()),
        }
    }

    fn find(&self, id: &str) -> Result<&Item, Refusal> {
        self.check()?;
        parse_item_id(id)
            .and_then(|number| usize::try_from(number - 1).ok())
            .and_then(|index| self.items.get(index))
            .ok_or_else(|| Refusal::not_found(format!("there is no queue item {id:?}")))
    }

    /// Saves first and only then changes memory, so nobody is told of unsaved work.
    fn commit(&mut self, item: Item) -> Result<(), Refusal> {
        self.check()?;
        match save_item(&self.dir, &item) {
            Ok(()) => {
                let existing = self.items.iter_mut().rev().find(|i| i.number == item.number);
                match existing {
                    Some(slot) => *slot = item,
                    None => self.items.push(item),
                }
                Ok(())
            }
            Err(SaveError::NotSaved(e)) => {
                let message = format!("could not save {}, nothing changed: {e}", item.id());
                eprintln!("errand-board: {message}");
                Err(Refusal::new(500, message))
            }
            Err(SaveError::Uncertain(e)) => {
                let message = format!(
                    "cannot tell whether {} was saved ({e}); restart the server",
                    item.id()
                );
                eprintln!("errand-board: {message}");
                self.broken = Some(message.clone());
                Err(Refusal::new(500, message))
            }
        }
    }

    fn dispatch(&mut self, tasks: &[Task], wanted: Option<&str>) -> Result<Json, Refusal> {
        self.check()?;
        let task = choose(&self.items, tasks, wanted)?;
        let item = Item {
            number: self.items.len() as u64 + 1,
            task: task.id.clone(),
            title: task.title.clone(),
            prompt: task.prompt.clone(),
            priority: task.priority,
            queued_at: unix_now(),
            state: State::Waiting,
        };
        let answer = Json::Object(vec![
            field("id", item.id()),
            field("task", item.task.as_str()),
        ]);
        self.commit(item)?;
        Ok(answer)
    }

    fn waiting(&self) -> Result<Json, Refusal> {
        self.check()?;
        let items = self
            .items
            .iter()
            .filter(|item| item.state == State::Waiting)
            .map(Item::to_public)
            .collect();
        Ok(Json::Object(vec![field("items", Json::List(items))]))
    }

    fn take(&mut self, id: &str, body: &Json) -> Result<Json, Refusal> {
        let item = self.find(id)?;
        let worker = required_name(body, "worker")?;
        let answer = Json::Object(vec![field("item", item.to_public())]);
        match &item.state {
            State::Waiting => {
                let mut taken = item.clone();
                taken.state = State::Taken {
                    worker,
                    taken_at: unix_now(),
                };
                self.commit(taken)?;
                Ok(answer)
            }
            // The holder asking again most likely lost our first answer.
            State::Taken { worker: holder, .. } if *holder == worker => Ok(answer),
            State::Taken { .. } => Err(Refusal::conflict(format!(
                "{id} has been taken by another worker"
            ))),
            State::Reported { .. } => Err(Refusal::conflict(format!("{id} is finished"))),
            State::Cancelled { .. } => Err(Refusal::conflict(format!("{id} was cancelled"))),
        }
    }

    fn report(&mut self, id: &str, body: &Json) -> Result<Json, Refusal> {
        let item = self.find(id)?;
        let worker = required_name(body, "worker")?;
        let report = Report {
            text: required_text(body, "text")?,
            outcome: required_name(body, "outcome")?,
            key: required_name(body, "key")?,
        };
        match &item.state {
            State::Taken {
                worker: holder,
                taken_at,
            } if *holder == worker => {
                let mut reported = item.clone();
                reported.state = State::Reported {
                    worker,
                    taken_at: *taken_at,
                    report,
                    reported_at: unix_now(),
                };
                self.commit(reported)?;
                Ok(ok())
            }
            State::Reported {
                worker: holder,
                report: earlier,
                ..
            } if *holder == worker && earlier.key == report.key => Ok(ok()),
            State::Taken { .. } => Err(Refusal::conflict(format!(
                "{id} was taken by another worker"
            ))),
            State::Reported { .. } => Err(Refusal::conflict(format!(
                "{id} already has its report"
            ))),
            State::Waiting => Err(Refusal::conflict(format!("{id} has not been taken yet"))),
            State::Cancelled { .. } => Err(Refusal::conflict(format!("{id} was cancelled"))),
        }
    }

    fn cancel(&mut self, id: &str) -> Result<Json, Refusal> {
        let item = self.find(id)?;
        match &item.state {
            State::Waiting | State::Taken { .. } => {
                let mut cancelled = item.clone();
                cancelled.state = State::Cancelled {
                    cancelled_at: unix_now(),
                };
                self.commit(cancelled)?;
                Ok(ok())
            }
            State::Cancelled { .. } => Ok(ok()),
            State::Reported { .. } => Err(Refusal::conflict(format!(
                "{id} is finished and cannot be cancelled"
            ))),
        }
    }
}

fn ok() -> Json {
    Json::Object(vec![field("ok", Json::Bool(true))])
}

fn required_text(body: &Json, name: &str) -> Result<String, Refusal> {
    match body.get(name) {
        Some(Json::Text(s)) => Ok(s.clone()),
        Some(_) => Err(Refusal::conflict(format!("{name:?} must be text"))),
        None => Err(Refusal::conflict(format!("{name:?} is missing"))),
    }
}

fn required_name(body: &Json, name: &str) -> Result<String, Refusal> {
    let text = required_text(body, name)?;
    if text.trim().is_empty() {
        return Err(Refusal::conflict(format!("{name:?} must not be empty")));
    }
    Ok(text)
}

// ---------------------------------------------------------------- HTTP

struct Head {
    method: String,
    path: String,
    headers: Vec<(String, String)>,
}

impl Head {
    fn header(&self, name: &str) -> Option<&str> {
        self.headers
            .iter()
            .find(|(n, _)| n.eq_ignore_ascii_case(name))
            .map(|(_, value)| value.as_str())
    }
}

enum Action<'a> {
    Dispatch,
    Queue,
    Take(&'a str),
    Report(&'a str),
    Cancel(&'a str),
}

fn route(head: &Head) -> Option<Action<'_>> {
    let path = head.path.split('?').next().unwrap_or_default();
    let parts: Vec<&str> = path.split('/').collect();
    match (head.method.as_str(), parts.as_slice()) {
        ("POST", ["", "api", "dispatch"]) => Some(Action::Dispatch),
        ("GET", ["", "api", "queue"]) => Some(Action::Queue),
        ("POST", ["", "api", "queue", id, "take"]) => Some(Action::Take(id)),
        ("POST", ["", "api", "queue", id, "report"]) => Some(Action::Report(id)),
        ("POST", ["", "api", "queue", id, "cancel"]) => Some(Action::Cancel(id)),
        _ => None,
    }
}

/// Answers one request and closes the connection.
fn serve(stream: &TcpStream, app: &App) -> io::Result<()> {
    stream.set_read_timeout(Some(IO_TIMEOUT))?;
    stream.set_write_timeout(Some(IO_TIMEOUT))?;
    let mut reader = BufReader::new(stream);

    let result = match read_head(&mut reader) {
        Ok(None) => return Ok(()),
        Ok(Some(head)) => answer(&head, &mut reader, stream, app),
        Err(refusal) => Err(refusal),
    };
    let (status, body) = match result {
        Ok(body) => (200, body),
        Err(refusal) => (
            refusal.status,
            Json::Object(vec![field("error", refusal.message)]),
        ),
    };
    write_response(stream, status, &body.to_string())?;

    // Closing with unread input can make the client lose the answer, so read
    // what is left, within reason.
    stream.shutdown(Shutdown::Write)?;
    stream.set_read_timeout(Some(Duration::from_millis(500)))?;
    io::copy(&mut reader.take(2 * MAX_BODY as u64), &mut io::sink())?;
    Ok(())
}

fn answer(
    head: &Head,
    reader: &mut impl BufRead,
    stream: &TcpStream,
    app: &App,
) -> Result<Json, Refusal> {
    if !authorized(head, &app.token) {
        return Err(Refusal::new(401, "the token is missing or wrong"));
    }
    let action = route(head).ok_or_else(|| {
        Refusal::not_found(format!("there is nothing at {} {}", head.method, head.path))
    })?;
    if matches!(action, Action::Queue) {
        return app.board().waiting();
    }

    let bytes = read_body(head, reader, stream)?;
    let body = if bytes.is_empty() && matches!(action, Action::Dispatch | Action::Cancel(_)) {
        // Nothing in the body is required for these two.
        Json::Object(Vec::new())
    } else {
        parse_body(&bytes)?
    };

    match action {
        Action::Queue => app.board().waiting(),
        Action::Take(id) => app.board().take(id, &body),
        Action::Report(id) => app.board().report(id, &body),
        Action::Cancel(id) => app.board().cancel(id),
        Action::Dispatch => {
            let wanted = match body.get("task") {
                None | Some(Json::Null) => None,
                Some(value) => Some(
                    id_text(value)
                        .ok_or_else(|| Refusal::conflict("\"task\" must be a task id"))?,
                ),
            };
            let tasks = load_tasks(&app.tasks).map_err(Refusal::conflict)?;
            app.board().dispatch(&tasks, wanted.as_deref())
        }
    }
}

fn authorized(head: &Head, token: &str) -> bool {
    let Some((scheme, given)) = head
        .header("authorization")
        .and_then(|value| value.split_once(' '))
    else {
        return false;
    };
    let (given, token) = (given.trim().as_bytes(), token.as_bytes());
    // Compare every byte, so timing does not tell how much of a guess was right.
    scheme.eq_ignore_ascii_case("bearer")
        && given.len() == token.len()
        && given.iter().zip(token).fold(0, |diff, (a, b)| diff | (a ^ b)) == 0
}

fn parse_body(bytes: &[u8]) -> Result<Json, Refusal> {
    let text =
        std::str::from_utf8(bytes).map_err(|_| Refusal::bad_request("the body is not UTF-8"))?;
    match parse_json(text) {
        Ok(object @ Json::Object(_)) => Ok(object),
        Ok(_) => Err(Refusal::bad_request("the body must be a JSON object")),
        Err(e) => Err(Refusal::bad_request(format!("the body is not JSON: {e}"))),
    }
}

/// Reads one line without its ending. `None` means the input ended before it began.
fn read_line(reader: &mut impl BufRead, limit: usize) -> Result<Option<Vec<u8>>, Refusal> {
    let mut line = Vec::new();
    reader
        .by_ref()
        .take(limit as u64)
        .read_until(b'\n', &mut line)
        .map_err(|e| Refusal::bad_request(format!("could not read the request: {e}")))?;
    if line.is_empty() && limit > 0 {
        return Ok(None);
    }
    if line.pop() != Some(b'\n') {
        return Err(Refusal::bad_request("the request is cut short or too long"));
    }
    if line.last() == Some(&b'\r') {
        line.pop();
    }
    Ok(Some(line))
}

fn read_head(reader: &mut impl BufRead) -> Result<Option<Head>, Refusal> {
    let Some(first) = read_line(reader, MAX_HEAD)? else {
        return Ok(None);
    };
    let mut left = MAX_HEAD.saturating_sub(first.len());
    let first = String::from_utf8_lossy(&first).into_owned();
    let mut words = first.split_whitespace();
    let (method, path) = match (words.next(), words.next(), words.next()) {
        (Some(method), Some(path), Some(version)) if version.starts_with("HTTP/1.") => {
            (method.to_string(), path.to_string())
        }
        _ => return Err(Refusal::bad_request("this is not an HTTP/1.1 request")),
    };

    let mut headers = Vec::new();
    loop {
        let line = read_line(reader, left)?
            .ok_or_else(|| Refusal::bad_request("the request is cut short"))?;
        if line.is_empty() {
            break;
        }
        left = left.saturating_sub(line.len() + 2);
        let line = String::from_utf8_lossy(&line);
        let (name, value) = line
            .split_once(':')
            .ok_or_else(|| Refusal::bad_request("a header line has no colon"))?;
        headers.push((name.to_string(), value.trim().to_string()));
    }
    Ok(Some(Head {
        method,
        path,
        headers,
    }))
}

fn read_body(
    head: &Head,
    reader: &mut impl BufRead,
    mut stream: &TcpStream,
) -> Result<Vec<u8>, Refusal> {
    let too_large = || Refusal::new(413, format!("the body is over {MAX_BODY} bytes"));
    let chunked = match head.header("transfer-encoding") {
        None => false,
        Some(value) if value.eq_ignore_ascii_case("chunked") => true,
        Some(_) => return Err(Refusal::bad_request("unsupported transfer encoding")),
    };
    let length = match head.header("content-length") {
        None => 0,
        Some(value) => value
            .parse::<usize>()
            .map_err(|_| Refusal::bad_request("the content length is not a number"))?,
    };
    if !chunked && length > MAX_BODY {
        return Err(too_large());
    }
    // curl waits for this before it sends a large body.
    if head
        .header("expect")
        .is_some_and(|v| v.eq_ignore_ascii_case("100-continue"))
    {
        stream
            .write_all(b"HTTP/1.1 100 Continue\r\n\r\n")
            .map_err(|e| Refusal::bad_request(format!("the connection failed: {e}")))?;
    }

    let mut body = Vec::new();
    if !chunked {
        read_exactly(reader, length, &mut body)?;
        return Ok(body);
    }
    let cut_short = || Refusal::bad_request("the body is cut short");
    loop {
        let line = read_line(reader, 1024)?.ok_or_else(cut_short)?;
        let line = String::from_utf8_lossy(&line);
        let size = line.split(';').next().unwrap_or_default().trim();
        let size = usize::from_str_radix(size, 16)
            .map_err(|_| Refusal::bad_request("a chunk size is not a number"))?;
        if size > MAX_BODY - body.len() {
            return Err(too_large());
        }
        if size == 0 {
            break;
        }
        read_exactly(reader, size, &mut body)?;
        if !read_line(reader, 2)?.ok_or_else(cut_short)?.is_empty() {
            return Err(Refusal::bad_request("a chunk is longer than it says"));
        }
    }
    // Trailing headers are allowed; they are not used.
    let mut left = MAX_HEAD;
    loop {
        let line = read_line(reader, left)?.ok_or_else(cut_short)?;
        if line.is_empty() {
            return Ok(body);
        }
        left = left.saturating_sub(line.len() + 2);
    }
}

fn read_exactly(
    reader: &mut impl BufRead,
    length: usize,
    body: &mut Vec<u8>,
) -> Result<(), Refusal> {
    let read = reader
        .by_ref()
        .take(length as u64)
        .read_to_end(body)
        .map_err(|e| Refusal::bad_request(format!("could not read the body: {e}")))?;
    if read == length {
        Ok(())
    } else {
        Err(Refusal::bad_request("the body is cut short"))
    }
}

fn write_response(mut stream: &TcpStream, status: u16, body: &str) -> io::Result<()> {
    let reason = match status {
        200 => "OK",
        400 => "Bad Request",
        401 => "Unauthorized",
        404 => "Not Found",
        409 => "Conflict",
        413 => "Content Too Large",
        _ => "Internal Server Error",
    };
    let challenge = if status == 401 {
        "WWW-Authenticate: Bearer\r\n"
    } else {
        ""
    };
    let response = format!(
        "HTTP/1.1 {status} {reason}\r\n\
         Content-Type: application/json\r\n\
         Content-Length: {}\r\n\
         Cache-Control: no-store\r\n\
         {challenge}Connection: close\r\n\r\n{body}",
        body.len()
    );
    stream.write_all(response.as_bytes())?;
    stream.flush()
}

// ---------------------------------------------------------------- JSON

#[derive(Clone, Debug, PartialEq)]
enum Json {
    Null,
    Bool(bool),
    Number(f64),
    Text(String),
    List(Vec<Json>),
    Object(Vec<(String, Json)>),
}

impl From<&str> for Json {
    fn from(value: &str) -> Self {
        Json::Text(value.to_string())
    }
}

impl From<String> for Json {
    fn from(value: String) -> Self {
        Json::Text(value)
    }
}

impl From<f64> for Json {
    fn from(value: f64) -> Self {
        Json::Number(value)
    }
}

fn field(name: &str, value: impl Into<Json>) -> (String, Json) {
    (name.to_string(), value.into())
}

impl Json {
    /// The value under a name. If a name is repeated, the last one counts.
    fn get(&self, name: &str) -> Option<&Json> {
        match self {
            Json::Object(fields) => fields.iter().rev().find(|(n, _)| n == name).map(|(_, v)| v),
            _ => None,
        }
    }
}

impl fmt::Display for Json {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Json::Null => f.write_str("null"),
            Json::Bool(b) => write!(f, "{b}"),
            Json::Number(n) => write!(f, "{n}"),
            Json::Text(s) => write_json_text(f, s),
            Json::List(items) => {
                f.write_str("[")?;
                for (i, item) in items.iter().enumerate() {
                    if i > 0 {
                        f.write_str(",")?;
                    }
                    write!(f, "{item}")?;
                }
                f.write_str("]")
            }
            Json::Object(fields) => {
                f.write_str("{")?;
                for (i, (name, value)) in fields.iter().enumerate() {
                    if i > 0 {
                        f.write_str(",")?;
                    }
                    write_json_text(f, name)?;
                    write!(f, ":{value}")?;
                }
                f.write_str("}")
            }
        }
    }
}

fn write_json_text(f: &mut fmt::Formatter<'_>, text: &str) -> fmt::Result {
    use fmt::Write as _;
    f.write_char('"')?;
    for c in text.chars() {
        match c {
            '"' => f.write_str("\\\"")?,
            '\\' => f.write_str("\\\\")?,
            '\n' => f.write_str("\\n")?,
            '\r' => f.write_str("\\r")?,
            '\t' => f.write_str("\\t")?,
            c if c < ' ' => write!(f, "\\u{:04x}", u32::from(c))?,
            c => f.write_char(c)?,
        }
    }
    f.write_char('"')
}

/// Parses a whole JSON text. Errors say the line and column.
fn parse_json(text: &str) -> Result<Json, String> {
    let mut parser = Parser { text, at: 0 };
    let result = parser.value(0).and_then(|value| {
        parser.skip_space();
        if parser.at == text.len() {
            Ok(value)
        } else {
            Err("there is something extra after the end".to_string())
        }
    });
    result.map_err(|message| {
        let before = &text.as_bytes()[..parser.at.min(text.len())];
        let line = before.iter().filter(|&&b| b == b'\n').count() + 1;
        let column = before
            .iter()
            .rev()
            .take_while(|&&b| b != b'\n')
            .filter(|&&b| b & 0xC0 != 0x80)
            .count()
            + 1;
        format!("line {line}, column {column}: {message}")
    })
}

struct Parser<'a> {
    text: &'a str,
    at: usize,
}

impl Parser<'_> {
    fn peek(&self) -> Option<u8> {
        self.text.as_bytes().get(self.at).copied()
    }

    fn eat(&mut self, byte: u8) -> bool {
        let found = self.peek() == Some(byte);
        if found {
            self.at += 1;
        }
        found
    }

    fn skip_space(&mut self) {
        while matches!(self.peek(), Some(b' ' | b'\t' | b'\n' | b'\r')) {
            self.at += 1;
        }
    }

    fn value(&mut self, depth: usize) -> Result<Json, String> {
        if depth > MAX_JSON_DEPTH {
            return Err("it is nested too deeply".to_string());
        }
        self.skip_space();
        match self.peek() {
            None => Err("it ends too early".to_string()),
            Some(b'{') => self.object(depth),
            Some(b'[') => self.list(depth),
            Some(b'"') => self.string().map(Json::Text),
            Some(b'-' | b'0'..=b'9') => self.number(),
            Some(_) => {
                for (word, value) in [
                    ("null", Json::Null),
                    ("true", Json::Bool(true)),
                    ("false", Json::Bool(false)),
                ] {
                    if self.text[self.at..].starts_with(word) {
                        self.at += word.len();
                        return Ok(value);
                    }
                }
                Err("expected a value".to_string())
            }
        }
    }

    fn list(&mut self, depth: usize) -> Result<Json, String> {
        self.at += 1;
        let mut items = Vec::new();
        self.skip_space();
        if self.eat(b']') {
            return Ok(Json::List(items));
        }
        loop {
            items.push(self.value(depth + 1)?);
            self.skip_space();
            if self.eat(b']') {
                return Ok(Json::List(items));
            }
            if !self.eat(b',') {
                return Err("expected ',' or ']'".to_string());
            }
        }
    }

    fn object(&mut self, depth: usize) -> Result<Json, String> {
        self.at += 1;
        let mut fields = Vec::new();
        self.skip_space();
        if self.eat(b'}') {
            return Ok(Json::Object(fields));
        }
        loop {
            self.skip_space();
            if self.peek() != Some(b'"') {
                return Err("expected a name in double quotes".to_string());
            }
            let name = self.string()?;
            self.skip_space();
            if !self.eat(b':') {
                return Err("expected ':'".to_string());
            }
            fields.push((name, self.value(depth + 1)?));
            self.skip_space();
            if self.eat(b'}') {
                return Ok(Json::Object(fields));
            }
            if !self.eat(b',') {
                return Err("expected ',' or '}'".to_string());
            }
        }
    }

    fn digits(&mut self) -> Result<(), String> {
        let start = self.at;
        while matches!(self.peek(), Some(b'0'..=b'9')) {
            self.at += 1;
        }
        if self.at == start {
            Err("expected a digit".to_string())
        } else {
            Ok(())
        }
    }

    fn number(&mut self) -> Result<Json, String> {
        let start = self.at;
        self.eat(b'-');
        if self.eat(b'0') {
            if matches!(self.peek(), Some(b'0'..=b'9')) {
                return Err("a number cannot start with 0".to_string());
            }
        } else {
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
        match self.text[start..self.at].parse::<f64>() {
            Ok(n) if n.is_finite() => Ok(Json::Number(n)),
            _ => Err("the number is too large".to_string()),
        }
    }

    fn string(&mut self) -> Result<String, String> {
        self.at += 1;
        let mut out = String::new();
        loop {
            let start = self.at;
            while matches!(self.peek(), Some(b) if b != b'"' && b != b'\\' && b >= b' ') {
                self.at += 1;
            }
            out.push_str(&self.text[start..self.at]);
            match self.peek() {
                Some(b'"') => {
                    self.at += 1;
                    return Ok(out);
                }
                Some(b'\\') => {
                    self.at += 1;
                    out.push(self.escape()?);
                }
                Some(_) => {
                    return Err("text cannot contain a raw line break or tab; use \\n or \\t".to_string())
                }
                None => return Err("the text has no closing quote".to_string()),
            }
        }
    }

    fn escape(&mut self) -> Result<char, String> {
        let c = match self.peek() {
            Some(b'"') => '"',
            Some(b'\\') => '\\',
            Some(b'/') => '/',
            Some(b'b') => '\u{8}',
            Some(b'f') => '\u{c}',
            Some(b'n') => '\n',
            Some(b'r') => '\r',
            Some(b't') => '\t',
            Some(b'u') => {
                self.at += 1;
                return self.unicode_escape();
            }
            _ => return Err("unknown escape after '\\'".to_string()),
        };
        self.at += 1;
        Ok(c)
    }

    fn hex4(&mut self) -> Result<u32, String> {
        let digits = self
            .text
            .get(self.at..self.at + 4)
            .filter(|d| d.bytes().all(|b| b.is_ascii_hexdigit()))
            .ok_or("expected four hex digits after \\u")?;
        let code = u32::from_str_radix(digits, 16).map_err(|e| e.to_string())?;
        self.at += 4;
        Ok(code)
    }

    fn unicode_escape(&mut self) -> Result<char, String> {
        let first = self.hex4()?;
        if (0xD800..0xDC00).contains(&first) && self.text[self.at..].starts_with("\\u") {
            let resume = self.at;
            self.at += 2;
            let second = self.hex4()?;
            if (0xDC00..0xE000).contains(&second) {
                let code = 0x10000 + ((first - 0xD800) << 10) + (second - 0xDC00);
                return Ok(char::from_u32(code).unwrap_or(char::REPLACEMENT_CHARACTER));
            }
            self.at = resume;
        }
        // Half a pair has no character of its own. Agents that cut text short do
        // send these, and losing a whole report over one would be worse.
        Ok(char::from_u32(first).unwrap_or(char::REPLACEMENT_CHARACTER))
    }
}

// ---------------------------------------------------------------- tests

#[cfg(test)]
mod tests {
    use super::*;

    const TASKS: &str = r#"[
        {"id": "a", "title": "A", "prompt": "do a", "priority": 1},
        {"id": "b", "prompt": "do b", "priority": 9, "after": ["a"]},
        {"id": "c", "prompt": "do c", "priority": 5}
    ]"#;

    fn folder(name: &str) -> PathBuf {
        let dir = env::temp_dir().join(format!("errand-board-{}-{name}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        dir
    }

    fn body(text: &str) -> Json {
        parse_json(text).unwrap()
    }

    #[test]
    fn json_round_trip() {
        let text = r#"{"a":[1,-2.5,null,true],"b":"x\n\"\\ é 😀"}"#;
        assert_eq!(body(text).to_string(), text);
        assert_eq!(body(r#""\ud83d\ude00""#), Json::from("😀"));
        for bad in ["", "[1,]", "01", "{\"a\"}", "\"\\u12\"", "1 2", "[é]"] {
            assert!(parse_json(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn work_flows_and_survives_a_restart() {
        let data = folder("flow");
        let tasks = parse_tasks(TASKS).unwrap();
        let mut board = Board::open(&data).unwrap();

        let first = board.dispatch(&tasks, None).unwrap();
        assert_eq!(first.get("task"), Some(&Json::from("c")));
        assert_eq!(board.dispatch(&tasks, Some("b")).unwrap_err().status, 409);
        assert_eq!(board.dispatch(&tasks, Some("zzz")).unwrap_err().status, 404);
        board.dispatch(&tasks, None).unwrap();

        board.take("q2", &body(r#"{"worker":"w1"}"#)).unwrap();
        let other = board.take("q2", &body(r#"{"worker":"w2"}"#));
        assert_eq!(other.unwrap_err().status, 409);
        let report = body(r#"{"worker":"w1","text":"hi","outcome":"done","key":"k"}"#);
        board.report("q2", &report).unwrap();

        let mut board = Board::open(&data).unwrap();
        board.report("q2", &report).unwrap();
        let next = board.dispatch(&tasks, None).unwrap();
        assert_eq!(next.get("task"), Some(&Json::from("b")));
        assert_eq!(next.get("id"), Some(&Json::from("q3")));
        let _ = fs::remove_dir_all(&data);
    }

    #[test]
    fn damage_is_reported_and_left_alone() {
        let data = folder("damage");
        let tasks = parse_tasks(TASKS).unwrap();
        Board::open(&data).unwrap().dispatch(&tasks, None).unwrap();
        let path = data.join("items").join("q1.json");
        let damaged = fs::read_to_string(&path).unwrap().replace("do c", "do x");
        fs::write(&path, &damaged).unwrap();
        assert!(Board::open(&data).is_err());
        assert_eq!(fs::read_to_string(&path).unwrap(), damaged);
        let _ = fs::remove_dir_all(&data);
    }
}
```

I had no way to run anything here, so this hasn't been compiled or tested. To build it, run `rustc --edition 2021 -O main.rs -o errand-board`. For the included tests, run `rustc --edition 2021 --test main.rs && ./main`.

Where the pages left things open, I chose:

- **Priority:** a higher number goes first, ties go in file order, and a missing priority counts as 0.
- **Ready:** a task is ready when everything in its `after` list was last reported a success and it isn't already out. Dispatching by name still respects `after`, but it can rerun a finished task.
- **Outcomes:** any text is kept word for word. Only words like `done`, `ok`, `success` or `completed` unlock later tasks. Anything else counts as unsuccessful, and that task is only retried when dispatched by name.
- **Retries:** if the worker holding an item takes it again, it gets the same item back, in case the first answer was lost. This means each agent needs its own `worker` name. Report keys count per item.
- **Cancel:** this also works on taken items, so a vanished worker can't block a task. The task then becomes ready again.
- **Mistakes in the task file:** dispatch is refused with a 409 that says where the mistake is. The rest of the server keeps working.
- **Damaged data:** the server won't start. It names the bad files and leaves them untouched.
- **Extra status codes:** a failed save returns 500, and a body over 8 MB returns 413.

The API has no request for reading reports back, and I didn't add one. They are kept as readable JSON in `DATA/items/`, one file per item. Run only one server per `DATA` folder, because nothing stops a second one on a different port.