Save this as `main.rs` and build it with `rustc --edition 2021 -O main.rs -o errand-board`. I had no compiler here, so it hasn't been compiled or run. The tests at the bottom run with `rustc --edition 2021 --test main.rs -o tests && ./tests`.

```rust
//! Errand board: hands work to AI agents over HTTP and remembers what they said.
//!
//! Environment:
//!   PORT   port to listen on (127.0.0.1 only)
//!   TOKEN  the bearer token every request must carry
//!   TASKS  path of the hand-edited JSON list of tasks (only ever read)
//!   DATA   folder for everything the server keeps
//!
//! Each dispatched item lives in its own file, `DATA/items/ID.json`. A save
//! writes a temporary file, syncs it, renames it over the old one and syncs the
//! folder, so an answer of 200 means the change is on disk. The first line of a
//! file holds a format version and a checksum; the second holds the item.

use std::collections::HashMap;
use std::env;
use std::fmt;
use std::fs::{self, File};
use std::io::{self, BufRead, BufReader, Read, Write};
use std::net::{Ipv4Addr, Shutdown, TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::process::ExitCode;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::thread;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

const MAX_HEAD: usize = 32 * 1024;
/// Also the limit on how long a report may be.
const MAX_BODY: usize = 1024 * 1024;
const MAX_DRAIN: u64 = 64 * 1024 * 1024;
const MAX_CONNECTIONS: usize = 256;
const IO_TIMEOUT: Duration = Duration::from_secs(15);
const DRAIN_TIMEOUT: Duration = Duration::from_secs(1);

fn main() -> ExitCode {
    match run() {
        Ok(()) => ExitCode::SUCCESS,
        Err(message) => {
            log(format_args!("errand-board: {message}"));
            ExitCode::FAILURE
        }
    }
}

fn run() -> Result<(), String> {
    let port_text = text_setting("PORT")?;
    let port: u16 = port_text
        .trim()
        .parse()
        .map_err(|_| format!("PORT must be a number from 0 to 65535, not {port_text:?}"))?;
    let token = text_setting("TOKEN")?;
    let tasks = path_setting("TASKS")?;
    let data = path_setting("DATA")?;

    // Bind first: a second copy started by accident stops before touching DATA.
    let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, port))
        .map_err(|e| format!("cannot listen on 127.0.0.1:{port}: {e}"))?;
    let address = listener
        .local_addr()
        .map_err(|e| format!("cannot tell which address is in use: {e}"))?;
    let board = Board::open(&data)?;
    log(format_args!(
        "errand-board: listening on http://{address} with {} saved item(s)",
        board.items.len()
    ));

    let server = Arc::new(Server {
        token,
        tasks,
        board: Mutex::new(board),
    });
    for connection in listener.incoming() {
        match connection {
            Ok(stream) => accept(&server, stream),
            Err(e) => {
                log(format_args!("errand-board: cannot accept a connection: {e}"));
                thread::sleep(Duration::from_millis(50));
            }
        }
    }
    Ok(())
}

fn text_setting(name: &str) -> Result<String, String> {
    match env::var(name) {
        Ok(value) if !value.trim().is_empty() => Ok(value),
        Ok(_) | Err(env::VarError::NotPresent) => Err(format!("{name} is not set")),
        Err(env::VarError::NotUnicode(_)) => Err(format!("{name} is not valid text")),
    }
}

fn path_setting(name: &str) -> Result<PathBuf, String> {
    match env::var_os(name) {
        Some(value) if !value.is_empty() => Ok(PathBuf::from(value)),
        _ => Err(format!("{name} is not set")),
    }
}

/// Like `eprintln!`, but a closed stderr is not a reason to panic.
fn log(message: fmt::Arguments<'_>) {
    let _ = writeln!(io::stderr(), "{message}");
}

// ---------------------------------------------------------------------------
// Refusals
// ---------------------------------------------------------------------------

/// Any answer other than success.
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

// ---------------------------------------------------------------------------
// The list of tasks
// ---------------------------------------------------------------------------

#[derive(Debug)]
struct Task {
    id: String,
    title: String,
    prompt: String,
    /// Larger is more important. Ties go to whichever is listed first.
    priority: f64,
    after: Vec<String>,
}

fn read_tasks(path: &Path) -> Result<Vec<Task>, Refusal> {
    fs::read_to_string(path)
        .map_err(|e| e.to_string())
        .and_then(|text| parse_tasks(&text))
        .map_err(|e| Refusal::conflict(format!("the list of tasks cannot be read: {e}")))
}

/// Forgives slips whose meaning is plain: trailing commas, raw line breaks in
/// strings, a missing title or priority, a priority in quotes, a number as an
/// id, and a lone id for `after`. Anything that would need guessing is an error.
fn parse_tasks(text: &str) -> Result<Vec<Task>, String> {
    let text = text.strip_prefix('\u{feff}').unwrap_or(text);
    let Json::Arr(entries) = Json::parse_lenient(text)? else {
        return Err("it must be a JSON list".into());
    };

    let mut tasks: Vec<Task> = Vec::with_capacity(entries.len());
    for (index, entry) in entries.iter().enumerate() {
        let position = index + 1;
        if !matches!(entry, Json::Obj(_)) {
            return Err(format!("entry {position} is not an object"));
        }
        let id = entry
            .get("id")
            .and_then(label)
            .ok_or_else(|| format!("entry {position} has no usable id"))?;
        if tasks.iter().any(|task| task.id == id) {
            return Err(format!("two tasks have the id {id:?}"));
        }
        let prompt = entry
            .get("prompt")
            .and_then(Json::as_str)
            .filter(|prompt| !prompt.trim().is_empty())
            .ok_or_else(|| format!("task {id:?} has no prompt"))?
            .to_owned();
        let title = entry
            .get("title")
            .and_then(label)
            .unwrap_or_else(|| id.clone());
        let priority = parse_priority(entry.get("priority"))
            .ok_or_else(|| format!("the priority of task {id:?} is not a number"))?;
        let after = parse_after(entry.get("after"))
            .ok_or_else(|| format!("`after` in task {id:?} is not a list of ids"))?;
        tasks.push(Task {
            id,
            title,
            prompt,
            priority,
            after,
        });
    }
    Ok(tasks)
}

fn label(value: &Json) -> Option<String> {
    match value {
        Json::Str(text) if !text.trim().is_empty() => Some(text.trim().to_owned()),
        Json::Num(number) => Some(number.to_string()),
        _ => None,
    }
}

fn parse_priority(value: Option<&Json>) -> Option<f64> {
    match value {
        None => Some(0.0),
        Some(Json::Num(number)) => Some(*number),
        Some(Json::Str(text)) => text.trim().parse().ok().filter(|n: &f64| n.is_finite()),
        Some(_) => None,
    }
}

fn parse_after(value: Option<&Json>) -> Option<Vec<String>> {
    match value {
        None => Some(Vec::new()),
        Some(Json::Arr(ids)) => ids.iter().map(label).collect(),
        Some(Json::Str(text)) if text.trim().is_empty() => Some(Vec::new()),
        Some(single) => label(single).map(|id| vec![id]),
    }
}

// ---------------------------------------------------------------------------
// Items
// ---------------------------------------------------------------------------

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

    fn parse(text: &str) -> Option<Self> {
        Some(match text {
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
        self.status().as_str()
    }

    fn parse(text: &str) -> Option<Self> {
        match text {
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

/// What a worker sends.
#[derive(Debug)]
struct Report {
    worker: String,
    text: String,
    outcome: Option<Outcome>,
    key: Option<String>,
}

/// A report as it was kept.
#[derive(Debug, Clone)]
struct Message {
    at: String,
    worker: String,
    text: String,
    outcome: Option<Outcome>,
    key: Option<String>,
}

impl Message {
    fn to_json(&self) -> Json {
        object([
            ("at", string(&self.at)),
            ("worker", string(&self.worker)),
            ("text", string(&self.text)),
            ("outcome", optional(self.outcome.map(Outcome::as_str))),
            ("key", optional(self.key.as_deref())),
        ])
    }

    fn from_json(value: &Json) -> Result<Self, String> {
        let outcome = match value.get("outcome") {
            None => None,
            Some(outcome) => Some(
                outcome
                    .as_str()
                    .and_then(Outcome::parse)
                    .ok_or("a message has an unknown outcome")?,
            ),
        };
        Ok(Message {
            at: stored_text(value, "at")?,
            worker: stored_text(value, "worker")?,
            text: stored_text(value, "text")?,
            outcome,
            key: value.get("key").and_then(Json::as_str).map(str::to_owned),
        })
    }
}

/// One dispatch of a task, with the prompt as it read at that moment.
#[derive(Debug, Clone)]
struct Item {
    id: usize,
    task: String,
    title: String,
    prompt: String,
    status: Status,
    worker: Option<String>,
    created: String,
    messages: Vec<Message>,
}

impl Item {
    fn to_json(&self) -> Json {
        object([
            ("id", Json::Str(self.id.to_string())),
            ("task", string(&self.task)),
            ("title", string(&self.title)),
            ("prompt", string(&self.prompt)),
            ("status", string(self.status.as_str())),
            ("worker", optional(self.worker.as_deref())),
            ("created", string(&self.created)),
            (
                "messages",
                Json::Arr(self.messages.iter().map(Message::to_json).collect()),
            ),
        ])
    }

    fn from_json(value: &Json) -> Result<Self, String> {
        let status = Status::parse(&stored_text(value, "status")?).ok_or("unknown status")?;
        let worker = value
            .get("worker")
            .and_then(Json::as_str)
            .map(str::to_owned);
        if worker.is_none() && matches!(status, Status::Taken | Status::Done | Status::Failed) {
            return Err("it was started but names no worker".into());
        }
        let Some(Json::Arr(messages)) = value.get("messages") else {
            return Err("it has no list of messages".into());
        };
        Ok(Item {
            id: parse_id(&stored_text(value, "id")?).ok_or("its id is not a number")?,
            task: stored_text(value, "task")?,
            title: stored_text(value, "title")?,
            prompt: stored_text(value, "prompt")?,
            status,
            worker,
            created: stored_text(value, "created")?,
            messages: messages
                .iter()
                .map(Message::from_json)
                .collect::<Result<_, _>>()?,
        })
    }
}

fn stored_text(value: &Json, name: &str) -> Result<String, String> {
    value
        .get(name)
        .and_then(Json::as_str)
        .map(str::to_owned)
        .ok_or_else(|| format!("`{name}` is missing"))
}

/// Accepts only the exact spelling the server hands out: no signs or zeros.
fn parse_id(text: &str) -> Option<usize> {
    text.parse()
        .ok()
        .filter(|id: &usize| *id > 0 && id.to_string() == text)
}

// ---------------------------------------------------------------------------
// Storage
// ---------------------------------------------------------------------------

const FILE_KIND: &str = "errand-board-item";
const FILE_VERSION: &str = "1";

struct Store {
    folder: PathBuf,
    /// Set when a save may or may not have reached the disk. Memory and disk
    /// could then disagree, so nothing more is saved until a restart.
    uncertain: Option<String>,
}

impl Store {
    /// Loads every item, in order of id. Damage is an error, and is not touched.
    fn open(data: &Path) -> Result<(Self, Vec<Item>), String> {
        let folder = data.join("items");
        create_folder(&folder).map_err(|e| format!("cannot create {}: {e}", folder.display()))?;

        let unreadable = |e: io::Error| format!("cannot read {}: {e}", folder.display());
        let mut items = Vec::new();
        let mut problems = Vec::new();
        for entry in fs::read_dir(&folder).map_err(unreadable)? {
            let path = entry.map_err(unreadable)?.path();
            let name = path.file_name().and_then(|n| n.to_str()).unwrap_or("");
            if name.ends_with(".tmp") {
                continue; // A save that was interrupted and never confirmed.
            }
            let Some(id) = name.strip_suffix(".json").and_then(parse_id) else {
                log(format_args!(
                    "errand-board: ignoring unfamiliar file {}",
                    path.display()
                ));
                continue;
            };
            match load_item(&path, id) {
                Ok(item) => items.push(item),
                Err(e) => problems.push(format!("{}: {e}", path.display())),
            }
        }

        items.sort_by_key(|item| item.id);
        // Ids run 1, 2, 3... and items are never deleted, so a gap is a loss.
        if problems.is_empty() {
            if let Some((index, _)) = items
                .iter()
                .enumerate()
                .find(|(index, item)| item.id != index + 1)
            {
                let missing = folder.join(format!("{}.json", index + 1));
                problems.push(format!("{}: the file is missing", missing.display()));
            }
        }
        if !problems.is_empty() {
            return Err(format!(
                "saved data is damaged; nothing was changed. Repair or restore it, then start again:\n  {}",
                problems.join("\n  ")
            ));
        }
        let store = Store {
            folder,
            uncertain: None,
        };
        Ok((store, items))
    }

    fn save(&mut self, item: &Item) -> Result<(), String> {
        if let Some(reason) = &self.uncertain {
            return Err(format!(
                "an earlier save could not be confirmed ({reason}); restart the server"
            ));
        }
        let path = self.folder.join(format!("{}.json", item.id));
        let temporary = self.folder.join(format!("{}.json.tmp", item.id));
        let body = item.to_json().to_string();
        let contents = format!(
            "{FILE_KIND} {FILE_VERSION} {:016x}\n{body}\n",
            checksum(body.as_bytes())
        );

        let replaced = write_synced(&temporary, contents.as_bytes())
            .and_then(|()| fs::rename(&temporary, &path));
        if let Err(e) = replaced {
            // The old version is untouched; only our own leftovers go.
            let _ = fs::remove_file(&temporary);
            return Err(e.to_string());
        }
        sync_folder(&self.folder).map_err(|e| {
            let reason = e.to_string();
            self.uncertain = Some(reason.clone());
            reason
        })
    }
}

fn load_item(path: &Path, id: usize) -> Result<Item, String> {
    let text = fs::read_to_string(path).map_err(|e| e.to_string())?;
    let (header, rest) = text.split_once('\n').ok_or("the file is cut short")?;
    let mut fields = header.split(' ');
    if fields.next() != Some(FILE_KIND) {
        return Err("it does not start like a saved item".into());
    }
    match fields.next() {
        Some(FILE_VERSION) => {}
        Some(other) => return Err(format!("it uses format {other:?}, unknown to this version")),
        None => return Err("it has no format version".into()),
    }
    let body = rest.strip_suffix('\n').ok_or("the file is cut short")?;
    let expected = format!("{:016x}", checksum(body.as_bytes()));
    if fields.next() != Some(expected.as_str()) {
        return Err("the checksum does not match".into());
    }
    let item = Item::from_json(&Json::parse(body)?)?;
    if item.id != id {
        return Err(format!("it holds item {} instead", item.id));
    }
    Ok(item)
}

fn write_synced(path: &Path, contents: &[u8]) -> io::Result<()> {
    let mut file = File::create(path)?;
    file.write_all(contents)?;
    file.sync_all()
}

/// Creates a folder and any missing parents, so that they survive a crash too.
fn create_folder(path: &Path) -> io::Result<()> {
    if path.is_dir() {
        return Ok(());
    }
    let parent = match path.parent() {
        Some(parent) if !parent.as_os_str().is_empty() => parent,
        _ => Path::new("."),
    };
    create_folder(parent)?;
    fs::create_dir(path)?;
    sync_folder(parent)
}

#[cfg(unix)]
fn sync_folder(path: &Path) -> io::Result<()> {
    File::open(path)?.sync_all()
}

/// Elsewhere a folder cannot be opened and synced like a file.
#[cfg(not(unix))]
fn sync_folder(_path: &Path) -> io::Result<()> {
    Ok(())
}

/// 64-bit FNV-1a: catches accidental damage, which is all it is for.
fn checksum(bytes: &[u8]) -> u64 {
    bytes.iter().fold(0xcbf2_9ce4_8422_2325, |hash, byte| {
        (hash ^ u64::from(*byte)).wrapping_mul(0x0000_0100_0000_01b3)
    })
}

// ---------------------------------------------------------------------------
// The board
// ---------------------------------------------------------------------------

/// Every item ever dispatched; item `n` sits at index `n - 1`.
struct Board {
    items: Vec<Item>,
    store: Store,
}

impl Board {
    fn open(data: &Path) -> Result<Self, String> {
        let (store, items) = Store::open(data)?;
        Ok(Board { items, store })
    }

    fn find(&self, id: usize) -> Result<&Item, Refusal> {
        id.checked_sub(1)
            .and_then(|index| self.items.get(index))
            .ok_or_else(|| Refusal::not_found(format!("there is no item {id}")))
    }

    fn waiting(&self) -> impl Iterator<Item = &Item> {
        self.items
            .iter()
            .filter(|item| item.status == Status::Waiting)
    }

    /// Saves first and remembers second, so memory never runs ahead of the disk.
    fn commit(&mut self, item: Item) -> Result<(), Refusal> {
        self.store.save(&item).map_err(|e| {
            log(format_args!("errand-board: cannot save item {}: {e}", item.id));
            Refusal::new(500, format!("the change could not be saved: {e}"))
        })?;
        let index = item.id - 1;
        match self.items.get_mut(index) {
            Some(slot) => *slot = item,
            None => self.items.push(item),
        }
        Ok(())
    }

    /// Queues the named task, or the best one that is ready. Returns the item's id.
    fn dispatch(&mut self, tasks: &[Task], wanted: Option<&str>) -> Result<usize, Refusal> {
        // Later items overwrite earlier ones: a task stands where its latest run does.
        let latest: HashMap<&str, Status> = self
            .items
            .iter()
            .map(|item| (item.task.as_str(), item.status))
            .collect();

        let task = match wanted {
            Some(name) => {
                let task = tasks
                    .iter()
                    .find(|task| task.id == name)
                    .ok_or_else(|| Refusal::not_found(format!("there is no task {name:?}")))?;
                if let Some(status @ (Status::Waiting | Status::Taken)) = latest.get(name) {
                    return Err(Refusal::conflict(format!(
                        "task {name:?} is already {}",
                        status.as_str()
                    )));
                }
                task
            }
            None => best_ready(tasks, &latest)
                .ok_or_else(|| Refusal::conflict(why_nothing_is_ready(tasks, &latest)))?,
        };

        let id = self.items.len() + 1;
        let item = Item {
            id,
            task: task.id.clone(),
            title: task.title.clone(),
            prompt: task.prompt.clone(),
            status: Status::Waiting,
            worker: None,
            created: timestamp(),
            messages: Vec::new(),
        };
        self.commit(item)?;
        Ok(id)
    }

    fn take(&mut self, id: usize, worker: String) -> Result<&Item, Refusal> {
        let item = self.find(id)?;
        if item.status != Status::Waiting {
            return Err(Refusal::conflict(format!(
                "item {id} is already {}",
                item.status.as_str()
            )));
        }
        let mut updated = item.clone();
        updated.status = Status::Taken;
        updated.worker = Some(worker);
        self.commit(updated)?;
        self.find(id)
    }

    fn report(&mut self, id: usize, report: Report) -> Result<(), Refusal> {
        let item = self.find(id)?;
        if item.worker.as_deref() != Some(report.worker.as_str()) {
            return Err(Refusal::conflict(format!(
                "item {id} was not taken by {:?}",
                report.worker
            )));
        }
        let repeated = report.key.is_some() && item.messages.iter().any(|m| m.key == report.key);
        if repeated {
            return Ok(());
        }

        let mut updated = item.clone();
        // Only the first outcome counts, and a cancelled item stays cancelled.
        if let (Status::Taken, Some(outcome)) = (updated.status, report.outcome) {
            updated.status = outcome.status();
        }
        updated.messages.push(Message {
            at: timestamp(),
            worker: report.worker,
            text: report.text,
            outcome: report.outcome,
            key: report.key,
        });
        self.commit(updated)
    }

    /// Cancelling twice is fine: the caller already has what it asked for.
    fn cancel(&mut self, id: usize) -> Result<(), Refusal> {
        let item = self.find(id)?;
        match item.status {
            Status::Cancelled => Ok(()),
            Status::Done | Status::Failed => Err(Refusal::conflict(format!(
                "item {id} is already {}",
                item.status.as_str()
            ))),
            Status::Waiting | Status::Taken => {
                let mut updated = item.clone();
                updated.status = Status::Cancelled;
                self.commit(updated)
            }
        }
    }
}

fn best_ready<'a>(tasks: &'a [Task], latest: &HashMap<&str, Status>) -> Option<&'a Task> {
    tasks
        .iter()
        .filter(|task| !latest.contains_key(task.id.as_str()))
        .filter(|task| blocker(task, latest).is_none())
        .reduce(|best, task| {
            if task.priority > best.priority {
                task
            } else {
                best
            }
        })
}

/// The first thing a task still waits for. Finished tasks count even after
/// somebody has tidied them out of the list.
fn blocker<'a>(task: &'a Task, latest: &HashMap<&str, Status>) -> Option<&'a str> {
    task.after
        .iter()
        .map(String::as_str)
        .find(|id| latest.get(id) != Some(&Status::Done))
}

/// Spells out what is holding things up, so that a typo in `after` shows.
fn why_nothing_is_ready(tasks: &[Task], latest: &HashMap<&str, Status>) -> String {
    let reasons: Vec<String> = tasks
        .iter()
        .filter(|task| !latest.contains_key(task.id.as_str()))
        .filter_map(|task| {
            let id = blocker(task, latest)?;
            let state = match latest.get(id) {
                Some(status) => status.as_str(),
                None if tasks.iter().any(|other| other.id == id) => "not dispatched yet",
                None => "not in the list",
            };
            Some(format!("{:?} comes after {id:?} ({state})", task.id))
        })
        .take(5)
        .collect();
    if reasons.is_empty() {
        "no task is ready: every task has been dispatched before".into()
    } else {
        format!("no task is ready: {}", reasons.join(", "))
    }
}

/// The current time in UTC, such as `2030-01-31T12:00:00.000Z`.
fn timestamp() -> String {
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default();
    format_time(now.as_secs(), now.subsec_millis())
}

fn format_time(seconds: u64, millis: u32) -> String {
    // Howard Hinnant's days-to-civil algorithm, for dates from 1970 on.
    let days = seconds / 86_400 + 719_468;
    let era = days / 146_097;
    let day_of_era = days % 146_097;
    let year_of_era =
        (day_of_era - day_of_era / 1_460 + day_of_era / 36_524 - day_of_era / 146_096) / 365;
    let day_of_year = day_of_era - (365 * year_of_era + year_of_era / 4 - year_of_era / 100);
    let shifted_month = (5 * day_of_year + 2) / 153;
    let day = day_of_year - (153 * shifted_month + 2) / 5 + 1;
    let month = if shifted_month < 10 {
        shifted_month + 3
    } else {
        shifted_month - 9
    };
    let year = year_of_era + era * 400 + u64::from(month <= 2);
    format!(
        "{year:04}-{month:02}-{day:02}T{:02}:{:02}:{:02}.{millis:03}Z",
        seconds / 3_600 % 24,
        seconds / 60 % 60,
        seconds % 60
    )
}

// ---------------------------------------------------------------------------
// The API
// ---------------------------------------------------------------------------

struct Server {
    token: String,
    tasks: PathBuf,
    board: Mutex<Board>,
}

impl Server {
    /// The board only changes after a successful save, in one step, so it is
    /// sound even if a thread panicked while holding the lock.
    fn board(&self) -> MutexGuard<'_, Board> {
        self.board.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn authorized(&self, header: Option<&str>) -> bool {
        header
            .and_then(|value| value.trim().split_once(' '))
            .filter(|(scheme, _)| scheme.eq_ignore_ascii_case("bearer"))
            .map_or(false, |(_, token)| {
                same_secret(token.trim(), self.token.trim())
            })
    }

    fn answer(&self, head: &Head, body: &[u8]) -> Result<Json, Refusal> {
        let path = head.target.split('?').next().unwrap_or("");
        let segments: Vec<&str> = path.strip_prefix('/').unwrap_or("").split('/').collect();
        match (head.method.as_str(), segments.as_slice()) {
            ("POST", ["api", "dispatch"]) => self.dispatch(body),
            ("GET", ["api", "queue"]) => {
                let items = self.board().waiting().map(Item::to_json).collect();
                Ok(object([("items", Json::Arr(items))]))
            }
            ("GET", ["api", "queue", id]) => {
                let id = path_id(id)?;
                Ok(object([("item", self.board().find(id)?.to_json())]))
            }
            ("POST", ["api", "queue", id, "take"]) => {
                let id = path_id(id)?;
                let worker = required_name(&json_object(body)?, "worker")?;
                Ok(object([("item", self.board().take(id, worker)?.to_json())]))
            }
            ("POST", ["api", "queue", id, "report"]) => {
                let id = path_id(id)?;
                let report = parse_report(&json_object(body)?)?;
                self.board().report(id, report)?;
                Ok(object([("ok", Json::Bool(true))]))
            }
            ("POST", ["api", "queue", id, "cancel"]) => {
                let id = path_id(id)?;
                // Cancelling needs no body, but one that is sent must make sense.
                if !body.is_empty() {
                    json_object(body)?;
                }
                self.board().cancel(id)?;
                Ok(object([("ok", Json::Bool(true))]))
            }
            (method, _) => Err(Refusal::not_found(format!("there is no {method} {path}"))),
        }
    }

    fn dispatch(&self, body: &[u8]) -> Result<Json, Refusal> {
        let wanted = optional_text(&json_object(body)?, "task")?;
        // Read afresh each time, so that edits count at once.
        let tasks = read_tasks(&self.tasks)?;
        let mut board = self.board();
        let id = board.dispatch(&tasks, wanted.as_deref())?;
        let item = board.find(id)?;
        Ok(object([
            ("id", Json::Str(id.to_string())),
            ("task", string(&item.task)),
        ]))
    }
}

/// Compares without revealing, through timing, how much of a guess was right.
fn same_secret(a: &str, b: &str) -> bool {
    a.len() == b.len()
        && a.bytes()
            .zip(b.bytes())
            .fold(0, |difference, (x, y)| difference | (x ^ y))
            == 0
}

fn path_id(text: &str) -> Result<usize, Refusal> {
    parse_id(text).ok_or_else(|| Refusal::not_found(format!("there is no item {text:?}")))
}

fn json_object(body: &[u8]) -> Result<Json, Refusal> {
    let text = std::str::from_utf8(body)
        .map_err(|_| Refusal::bad_request("the body is not valid UTF-8"))?;
    match Json::parse(text) {
        Ok(value @ Json::Obj(_)) => Ok(value),
        Ok(_) => Err(Refusal::bad_request("the body must be a JSON object")),
        Err(e) => Err(Refusal::bad_request(format!("the body is not JSON: {e}"))),
    }
}

/// A field that may be left out; `null` counts as left out.
fn optional_text(body: &Json, name: &str) -> Result<Option<String>, Refusal> {
    match body.get(name) {
        None => Ok(None),
        Some(Json::Str(text)) => Ok(Some(text.clone())),
        Some(_) => Err(Refusal::bad_request(format!("`{name}` must be a string"))),
    }
}

fn required_text(body: &Json, name: &str) -> Result<String, Refusal> {
    optional_text(body, name)?.ok_or_else(|| Refusal::bad_request(format!("`{name}` is missing")))
}

fn required_name(body: &Json, name: &str) -> Result<String, Refusal> {
    let text = required_text(body, name)?;
    if text.trim().is_empty() {
        return Err(Refusal::bad_request(format!("`{name}` is blank")));
    }
    Ok(text)
}

fn parse_report(body: &Json) -> Result<Report, Refusal> {
    let outcome = match optional_text(body, "outcome")? {
        None => None,
        Some(text) => Some(Outcome::parse(&text).ok_or_else(|| {
            Refusal::bad_request("`outcome` must be \"done\" or \"failed\", or left out")
        })?),
    };
    let key = optional_text(body, "key")?;
    // A client with a blank key by mistake would lose every report but the first.
    if key.as_deref().map_or(false, |key| key.trim().is_empty()) {
        return Err(Refusal::bad_request("`key` is blank; leave it out instead"));
    }
    Ok(Report {
        worker: required_name(body, "worker")?,
        text: required_text(body, "text")?,
        outcome,
        key,
    })
}

// ---------------------------------------------------------------------------
// HTTP: one request per connection
// ---------------------------------------------------------------------------

struct Head {
    method: String,
    target: String,
    authorization: Option<String>,
    length: Option<usize>,
    chunked: bool,
    expects_continue: bool,
}

enum ReadError {
    /// The connection failed; there is nobody to answer.
    Io(io::Error),
    Refused(Refusal),
}

impl From<io::Error> for ReadError {
    fn from(error: io::Error) -> Self {
        ReadError::Io(error)
    }
}

impl From<Refusal> for ReadError {
    fn from(refusal: Refusal) -> Self {
        ReadError::Refused(refusal)
    }
}

fn accept(server: &Arc<Server>, stream: TcpStream) {
    // Each connection's thread holds one reference, so this counts them.
    if Arc::strong_count(server) > MAX_CONNECTIONS {
        let _ = stream.set_write_timeout(Some(DRAIN_TIMEOUT));
        let _ = respond(&stream, &Err(Refusal::new(503, "too many connections")));
        return;
    }
    let server = Arc::clone(server);
    let spawned = thread::Builder::new().spawn(move || {
        // An error here means the client went away; it can ask again.
        let _ = serve(&server, &stream);
    });
    if let Err(e) = spawned {
        log(format_args!("errand-board: cannot start a thread: {e}"));
    }
}

fn serve(server: &Server, stream: &TcpStream) -> io::Result<()> {
    stream.set_read_timeout(Some(IO_TIMEOUT))?;
    stream.set_write_timeout(Some(IO_TIMEOUT))?;
    let mut reader = BufReader::new(stream);
    match receive(server, &mut reader, stream) {
        Ok((head, body)) => respond(stream, &server.answer(&head, &body)),
        Err(ReadError::Io(e)) => Err(e),
        Err(ReadError::Refused(refusal)) => {
            respond(stream, &Err(refusal))?;
            // Closing with unread input resets the connection, and the client
            // could lose the answer. Let it finish talking first.
            stream.shutdown(Shutdown::Write)?;
            stream.set_read_timeout(Some(DRAIN_TIMEOUT))?;
            io::copy(&mut reader.take(MAX_DRAIN), &mut io::sink())?;
            Ok(())
        }
    }
}

fn receive(
    server: &Server,
    reader: &mut impl BufRead,
    stream: &TcpStream,
) -> Result<(Head, Vec<u8>), ReadError> {
    let head = read_head(reader)?;
    if !server.authorized(head.authorization.as_deref()) {
        return Err(Refusal::new(401, "the token is missing or wrong").into());
    }
    let body = read_body(reader, stream, &head)?;
    Ok((head, body))
}

fn read_head(reader: &mut impl BufRead) -> Result<Head, ReadError> {
    let mut budget = MAX_HEAD;
    let request_line = read_line(reader, &mut budget)?;
    let parts: Vec<&str> = request_line.split_whitespace().collect();
    let (method, target) = match parts.as_slice() {
        [method, target, version] if version.starts_with("HTTP/1.") => (*method, *target),
        _ => return Err(Refusal::bad_request("this is not an HTTP/1.1 request").into()),
    };
    let mut head = Head {
        method: method.to_owned(),
        target: target.to_owned(),
        authorization: None,
        length: None,
        chunked: false,
        expects_continue: false,
    };

    loop {
        let line = read_line(reader, &mut budget)?;
        if line.is_empty() {
            break;
        }
        let (name, value) = line
            .split_once(':')
            .ok_or_else(|| Refusal::bad_request("a header has no colon"))?;
        let value = value.trim();
        match name.to_ascii_lowercase().as_str() {
            "authorization" => head.authorization = Some(value.to_owned()),
            "content-length" => {
                let length = value
                    .parse()
                    .map_err(|_| Refusal::bad_request("Content-Length is not a usable number"))?;
                if head.length.map_or(false, |earlier| earlier != length) {
                    return Err(Refusal::bad_request("Content-Length is given twice").into());
                }
                head.length = Some(length);
            }
            "transfer-encoding" => {
                if !value.eq_ignore_ascii_case("chunked") {
                    return Err(Refusal::bad_request("unsupported Transfer-Encoding").into());
                }
                head.chunked = true;
            }
            "expect" => head.expects_continue = value.eq_ignore_ascii_case("100-continue"),
            _ => {}
        }
    }
    if head.chunked && head.length.is_some() {
        return Err(
            Refusal::bad_request("Content-Length and Transfer-Encoding do not mix").into(),
        );
    }
    Ok(head)
}

fn read_line(reader: &mut impl BufRead, budget: &mut usize) -> Result<String, ReadError> {
    let mut line = Vec::new();
    let count = reader
        .by_ref()
        .take(*budget as u64)
        .read_until(b'\n', &mut line)?;
    if line.last() != Some(&b'\n') {
        return Err(if count == *budget {
            Refusal::new(431, "the request headers are too long").into()
        } else {
            io::Error::from(io::ErrorKind::UnexpectedEof).into()
        });
    }
    *budget -= count;
    line.pop();
    if line.last() == Some(&b'\r') {
        line.pop();
    }
    Ok(String::from_utf8_lossy(&line).into_owned())
}

fn read_body(
    reader: &mut impl BufRead,
    mut stream: &TcpStream,
    head: &Head,
) -> Result<Vec<u8>, ReadError> {
    let length = head.length.unwrap_or(0);
    if length > MAX_BODY {
        return Err(too_long().into());
    }
    if head.expects_continue && (head.chunked || length > 0) {
        stream.write_all(b"HTTP/1.1 100 Continue\r\n\r\n")?;
    }
    if head.chunked {
        return read_chunks(reader);
    }
    let mut body = vec![0; length];
    reader.read_exact(&mut body)?;
    Ok(body)
}

fn read_chunks(reader: &mut impl BufRead) -> Result<Vec<u8>, ReadError> {
    let mut body = Vec::new();
    loop {
        let line = read_line(reader, &mut MAX_HEAD.clone())?;
        let size = line.split(';').next().unwrap_or("").trim();
        let size = usize::from_str_radix(size, 16)
            .map_err(|_| Refusal::bad_request("a chunk has no usable size"))?;
        if size == 0 {
            break;
        }
        let start = body.len();
        let end = start.saturating_add(size);
        if end > MAX_BODY {
            return Err(too_long().into());
        }
        body.resize(end, 0);
        reader.read_exact(&mut body[start..])?;
        if !read_line(reader, &mut MAX_HEAD.clone())?.is_empty() {
            return Err(Refusal::bad_request("a chunk is longer than its size").into());
        }
    }
    let mut budget = MAX_HEAD;
    while !read_line(reader, &mut budget)?.is_empty() {}
    Ok(body)
}

fn too_long() -> Refusal {
    Refusal::new(413, format!("the body is longer than {MAX_BODY} bytes"))
}

fn respond(mut stream: &TcpStream, answer: &Result<Json, Refusal>) -> io::Result<()> {
    let (status, body) = match answer {
        Ok(body) => (200, body.to_string()),
        Err(refusal) => (
            refusal.status,
            object([("error", string(&refusal.message))]).to_string(),
        ),
    };
    let reason = match status {
        200 => "OK",
        400 => "Bad Request",
        401 => "Unauthorized",
        404 => "Not Found",
        409 => "Conflict",
        413 => "Content Too Large",
        431 => "Request Header Fields Too Large",
        503 => "Service Unavailable",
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
         {challenge}\
         Connection: close\r\n\r\n\
         {body}",
        body.len()
    );
    stream.write_all(response.as_bytes())
}

// ---------------------------------------------------------------------------
// JSON
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, PartialEq)]
enum Json {
    Null,
    Bool(bool),
    Num(f64),
    Str(String),
    Arr(Vec<Json>),
    Obj(Vec<(String, Json)>),
}

fn object<const N: usize>(fields: [(&str, Json); N]) -> Json {
    Json::Obj(
        fields
            .into_iter()
            .map(|(name, value)| (name.to_owned(), value))
            .collect(),
    )
}

fn string(text: &str) -> Json {
    Json::Str(text.to_owned())
}

fn optional(text: Option<&str>) -> Json {
    text.map_or(Json::Null, string)
}

impl Json {
    fn parse(text: &str) -> Result<Json, String> {
        Parser::new(text, false).document()
    }

    /// Also accepts trailing commas and raw control characters in strings.
    fn parse_lenient(text: &str) -> Result<Json, String> {
        Parser::new(text, true).document()
    }

    /// A field of an object. Absent and `null` are the same thing here, and the
    /// last of several fields with one name wins.
    fn get(&self, name: &str) -> Option<&Json> {
        let Json::Obj(fields) = self else {
            return None;
        };
        fields
            .iter()
            .rev()
            .find(|(field, _)| field == name)
            .map(|(_, value)| value)
            .filter(|value| **value != Json::Null)
    }

    fn as_str(&self) -> Option<&str> {
        match self {
            Json::Str(text) => Some(text),
            _ => None,
        }
    }
}

impl fmt::Display for Json {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Json::Null => f.write_str("null"),
            Json::Bool(value) => write!(f, "{value}"),
            Json::Num(value) => write!(f, "{value}"),
            Json::Str(text) => write_string(f, text),
            Json::Arr(values) => {
                f.write_str("[")?;
                for (index, value) in values.iter().enumerate() {
                    if index > 0 {
                        f.write_str(",")?;
                    }
                    write!(f, "{value}")?;
                }
                f.write_str("]")
            }
            Json::Obj(fields) => {
                f.write_str("{")?;
                for (index, (name, value)) in fields.iter().enumerate() {
                    if index > 0 {
                        f.write_str(",")?;
                    }
                    write_string(f, name)?;
                    write!(f, ":{value}")?;
                }
                f.write_str("}")
            }
        }
    }
}

fn write_string(f: &mut fmt::Formatter<'_>, text: &str) -> fmt::Result {
    use fmt::Write;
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

/// Deep enough for anything sensible, shallow enough to never exhaust the stack.
const MAX_DEPTH: usize = 64;

struct Parser<'a> {
    text: &'a str,
    /// Always on a character boundary when text is sliced.
    position: usize,
    lenient: bool,
}

impl<'a> Parser<'a> {
    fn new(text: &'a str, lenient: bool) -> Self {
        Parser {
            text,
            position: 0,
            lenient,
        }
    }

    fn document(mut self) -> Result<Json, String> {
        let value = self.value(0)?;
        self.skip_space();
        if self.peek().is_some() {
            return Err(self.error("unexpected text after the end"));
        }
        Ok(value)
    }

    fn error(&self, message: &str) -> String {
        let before = &self.text.as_bytes()[..self.position.min(self.text.len())];
        let line = before.iter().filter(|byte| **byte == b'\n').count() + 1;
        format!("{message} (line {line})")
    }

    fn peek(&self) -> Option<u8> {
        self.text.as_bytes().get(self.position).copied()
    }

    fn eat(&mut self, byte: u8) -> bool {
        let found = self.peek() == Some(byte);
        if found {
            self.position += 1;
        }
        found
    }

    fn skip_space(&mut self) {
        while matches!(self.peek(), Some(b' ' | b'\t' | b'\n' | b'\r')) {
            self.position += 1;
        }
    }

    fn value(&mut self, depth: usize) -> Result<Json, String> {
        if depth > MAX_DEPTH {
            return Err(self.error("nested too deeply"));
        }
        self.skip_space();
        match self.peek() {
            None => Err(self.error("it ends too early")),
            Some(b'{') => self.object(depth),
            Some(b'[') => self.array(depth),
            Some(b'"') => self.string().map(Json::Str),
            Some(b'-' | b'0'..=b'9') => self.number(),
            Some(_) => self.word(),
        }
    }

    fn object(&mut self, depth: usize) -> Result<Json, String> {
        self.position += 1;
        let mut fields = Vec::new();
        loop {
            self.skip_space();
            if (fields.is_empty() || self.lenient) && self.eat(b'}') {
                return Ok(Json::Obj(fields));
            }
            if self.peek() != Some(b'"') {
                return Err(self.error("expected a field name in double quotes"));
            }
            let name = self.string()?;
            self.skip_space();
            if !self.eat(b':') {
                return Err(self.error("expected a colon after a field name"));
            }
            fields.push((name, self.value(depth + 1)?));
            self.skip_space();
            if self.eat(b'}') {
                return Ok(Json::Obj(fields));
            }
            if !self.eat(b',') {
                return Err(self.error("expected a comma or a closing brace"));
            }
        }
    }

    fn array(&mut self, depth: usize) -> Result<Json, String> {
        self.position += 1;
        let mut values = Vec::new();
        loop {
            self.skip_space();
            if (values.is_empty() || self.lenient) && self.eat(b']') {
                return Ok(Json::Arr(values));
            }
            values.push(self.value(depth + 1)?);
            self.skip_space();
            if self.eat(b']') {
                return Ok(Json::Arr(values));
            }
            if !self.eat(b',') {
                return Err(self.error("expected a comma or a closing bracket"));
            }
        }
    }

    fn word(&mut self) -> Result<Json, String> {
        let rest = &self.text.as_bytes()[self.position..];
        for (word, value) in [
            ("true", Json::Bool(true)),
            ("false", Json::Bool(false)),
            ("null", Json::Null),
        ] {
            if rest.starts_with(word.as_bytes()) {
                self.position += word.len();
                return Ok(value);
            }
        }
        Err(self.error("expected a value"))
    }

    fn number(&mut self) -> Result<Json, String> {
        let start = self.position;
        self.eat(b'-');
        let leading_zero = self.peek() == Some(b'0');
        let whole = self.digits();
        let mut valid = whole == 1 || (whole > 1 && !leading_zero);
        if self.eat(b'.') {
            valid &= self.digits() > 0;
        }
        if self.eat(b'e') || self.eat(b'E') {
            if !self.eat(b'+') {
                self.eat(b'-');
            }
            valid &= self.digits() > 0;
        }
        self.text[start..self.position]
            .parse()
            .ok()
            .filter(|number: &f64| valid && number.is_finite())
            .map(Json::Num)
            .ok_or_else(|| self.error("a number is malformed"))
    }

    fn digits(&mut self) -> usize {
        let start = self.position;
        while matches!(self.peek(), Some(b'0'..=b'9')) {
            self.position += 1;
        }
        self.position - start
    }

    fn string(&mut self) -> Result<String, String> {
        self.position += 1;
        let mut result = String::new();
        loop {
            let start = self.position;
            while let Some(byte) = self.peek() {
                if byte == b'"' || byte == b'\\' || (byte < b' ' && !self.lenient) {
                    break;
                }
                self.position += 1;
            }
            // Every stop above is at an ASCII byte or the end: a valid boundary.
            result.push_str(&self.text[start..self.position]);
            match self.peek() {
                None => return Err(self.error("a string is never closed")),
                Some(b'"') => {
                    self.position += 1;
                    return Ok(result);
                }
                Some(b'\\') => {
                    self.position += 1;
                    result.push(self.escape()?);
                }
                Some(_) => return Err(self.error("a string has a raw control character")),
            }
        }
    }

    fn escape(&mut self) -> Result<char, String> {
        let byte = self
            .peek()
            .ok_or_else(|| self.error("a string is never closed"))?;
        let c = match byte {
            b'"' => '"',
            b'\\' => '\\',
            b'/' => '/',
            b'b' => '\u{8}',
            b'f' => '\u{c}',
            b'n' => '\n',
            b'r' => '\r',
            b't' => '\t',
            b'u' => {
                self.position += 1;
                return self.unicode_escape();
            }
            _ => return Err(self.error("a string has an unknown escape")),
        };
        self.position += 1;
        Ok(c)
    }

    fn unicode_escape(&mut self) -> Result<char, String> {
        let first = self.hex4()?;
        let code = if (0xd800..0xdc00).contains(&first) {
            let second = if self.eat(b'\\') && self.eat(b'u') {
                self.hex4()?
            } else {
                0
            };
            if !(0xdc00..0xe000).contains(&second) {
                return Err(self.error("a string has half of a surrogate pair"));
            }
            0x10000 + ((first - 0xd800) << 10) + (second - 0xdc00)
        } else {
            first
        };
        char::from_u32(code).ok_or_else(|| self.error("a string has half of a surrogate pair"))
    }

    fn hex4(&mut self) -> Result<u32, String> {
        let mut code = 0;
        for _ in 0..4 {
            let digit = self
                .peek()
                .and_then(|byte| char::from(byte).to_digit(16))
                .ok_or_else(|| self.error("a \\u escape needs four hex digits"))?;
            code = code * 16 + digit;
            self.position += 1;
        }
        Ok(code)
    }
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

#[cfg(test)]
mod tests {
    use super::*;

    const TASKS: &str = r#"[
        { "id": "a", "title": "A", "prompt": "do a", "priority": 1 },
        { "id": "b", "prompt": "do b", "priority": "9", "after": "a" },
        { "id": "c", "prompt": "do c", "priority": 5, "after": [], },
    ]"#;

    fn scratch(name: &str) -> PathBuf {
        let path = env::temp_dir().join(format!("errand-board-{}-{name}", std::process::id()));
        let _ = fs::remove_dir_all(&path);
        path
    }

    fn report(worker: &str, outcome: Option<Outcome>, key: Option<&str>) -> Report {
        Report {
            worker: worker.into(),
            text: "hello".into(),
            outcome,
            key: key.map(str::to_owned),
        }
    }

    #[test]
    fn json_round_trips_and_rejects_nonsense() {
        let text = r#"{"a":[1,-2.5,true,null],"b":"\"\\\n\u0001é😀"}"#;
        assert_eq!(Json::parse(text).unwrap().to_string(), text);
        assert_eq!(Json::parse(r#""\ud83d\ude00""#).unwrap(), string("😀"));
        for bad in ["", "{", "[1,]", "01", "1.", "\"\\ud83d\"", "{} x", "nul"] {
            assert!(Json::parse(bad).is_err(), "{bad:?} was accepted");
        }
        assert!(Json::parse(&"[".repeat(100_000)).is_err());
    }

    #[test]
    fn times_are_formatted() {
        assert_eq!(format_time(0, 0), "1970-01-01T00:00:00.000Z");
        assert_eq!(format_time(951_782_400, 7), "2000-02-29T00:00:00.007Z");
    }

    #[test]
    fn work_goes_round_and_survives_a_restart() {
        let data = scratch("journey");
        let tasks = parse_tasks(TASKS).unwrap();
        let mut board = Board::open(&data).unwrap();

        // "b" matters most but comes after "a", so "c" goes first.
        assert_eq!(board.dispatch(&tasks, None).unwrap(), 1);
        assert_eq!(board.find(1).unwrap().task, "c");
        assert_eq!(board.dispatch(&tasks, Some("c")).unwrap_err().status, 409);
        assert_eq!(board.dispatch(&tasks, Some("?")).unwrap_err().status, 404);
        assert_eq!(board.dispatch(&tasks, None).unwrap(), 2);
        assert_eq!(board.dispatch(&tasks, None).unwrap_err().status, 409);

        board.take(2, "w".into()).unwrap();
        assert_eq!(board.take(2, "w".into()).unwrap_err().status, 409);
        assert_eq!(board.report(2, report("x", None, None)).unwrap_err().status, 409);
        board.report(2, report("w", Some(Outcome::Done), Some("k"))).unwrap();
        board.report(2, report("w", Some(Outcome::Failed), Some("k"))).unwrap();
        board.report(2, report("w", Some(Outcome::Failed), None)).unwrap();

        board.take(1, "w".into()).unwrap();
        board.cancel(1).unwrap();
        board.report(1, report("w", Some(Outcome::Done), None)).unwrap();
        drop(board);

        let mut board = Board::open(&data).unwrap();
        assert_eq!(board.find(2).unwrap().status, Status::Done);
        assert_eq!(board.find(2).unwrap().messages.len(), 2);
        assert_eq!(board.find(1).unwrap().status, Status::Cancelled);
        assert_eq!(board.find(1).unwrap().messages.len(), 1);
        assert_eq!(board.dispatch(&tasks, None).unwrap(), 3);
        assert_eq!(board.find(3).unwrap().task, "b");
        let _ = fs::remove_dir_all(&data);
    }

    #[test]
    fn damage_is_reported_and_left_alone() {
        let data = scratch("damage");
        let tasks = parse_tasks(TASKS).unwrap();
        let mut board = Board::open(&data).unwrap();
        board.dispatch(&tasks, None).unwrap();
        drop(board);

        let path = data.join("items").join("1.json");
        let damaged = fs::read_to_string(&path).unwrap().replace("do c", "do x");
        fs::write(&path, &damaged).unwrap();
        assert!(Board::open(&data).is_err());
        assert_eq!(fs::read_to_string(&path).unwrap(), damaged);
        let _ = fs::remove_dir_all(&data);
    }
}
```

Where the pages left something open, I chose:

**Tasks**
- **Priority:** a larger number is more important, a missing one counts as 0, and ties go to list order.
- **"Done" after a re-run:** a task's latest dispatch decides. If you re-dispatch a finished task, whatever comes after it waits again.
- **Dispatching by name:** this works even if the tasks it comes after aren't done.
- **Slips in the list:**
  - These are forgiven: trailing commas, raw line breaks in strings, quoted priorities, numeric ids, a single id for `after`, and a missing title.
  - These make the whole list a 409 that says what is wrong: a missing id or prompt, a duplicate id, or a priority that isn't a number.
- **Unknown id in `after`:** that task is held back. When nothing is ready, the refusal says why.

**Requests**
- **Report length:** a request body can be up to 1 MiB; anything longer gets a 413.
- **Cancelling:** cancelling twice answers `{ ok: true }`. Cancelling finished work is a 409.
- **Later outcomes:** they are kept as messages, but the status doesn't change.
- **Empty bodies:** `cancel` accepts one. `dispatch` needs at least `{}`.

**Storage**
- **Damaged or missing item files:** the server refuses to start, names the files and leaves them untouched.
- **One server per `DATA` folder:** a second copy on the same port stops at once, but nothing prevents two servers on different ports from sharing a folder.