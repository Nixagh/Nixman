use std::{
    collections::HashMap,
    fs::{self, OpenOptions},
    io::Write,
    path::{Path, PathBuf},
};

use crate::{
    error::{CoreError, CoreResult},
    model::{RunRecord, RunStepRecord},
};

const MAX_RUNS_BYTES: u64 = 5 * 1024 * 1024;
const MAX_STORED_STEPS: usize = 5_000;
const MAX_LABEL_CHARS: usize = 120;
const MAX_NAME_CHARS: usize = 120;
const MAX_URL_CHARS: usize = 500;
const MAX_ERROR_CHARS: usize = 300;
/// Matches the shell's outbound HTTP permit count, so a stored run cannot claim more
/// parallelism than the transport could ever have honoured.
const MAX_CONCURRENCY: u32 = 6;

/// Append-only JSONL of finished runs, newest entry last. Metadata only: the caller
/// has already redacted secrets out of every stored string.
pub struct RunStore {
    path: PathBuf,
}

impl RunStore {
    pub fn new(path: PathBuf) -> Self {
        Self { path }
    }

    pub fn list(&self) -> CoreResult<Vec<RunRecord>> {
        let content = match fs::read_to_string(&self.path) {
            Ok(content) => content,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
            Err(error) => {
                return Err(CoreError::Io(format!(
                    "cannot read runs {}: {error}",
                    self.path.display()
                )));
            }
        };

        let mut records = Vec::new();
        for (index, line) in content.lines().enumerate() {
            if line.trim().is_empty() {
                continue;
            }
            match serde_json::from_str::<RunRecord>(line) {
                Ok(record) => records.push(record),
                Err(error) => tracing::warn!(
                    path = %self.path.display(),
                    line = index + 1,
                    %error,
                    "skipping corrupt run record"
                ),
            }
        }
        Ok(records)
    }

    /// Stores one run, then trims its target so a busy collection cannot grow the file forever.
    pub fn append(&self, record: &RunRecord, max_per_target: u32) -> CoreResult<()> {
        if record.id.trim().is_empty() {
            return Err(CoreError::Validation("run id is required".to_owned()));
        }
        if record.collection_id.trim().is_empty() {
            return Err(CoreError::Validation(
                "run collection is required".to_owned(),
            ));
        }

        if let Some(parent) = self.path.parent() {
            fs::create_dir_all(parent).map_err(|error| {
                CoreError::Io(format!(
                    "cannot create runs directory {}: {error}",
                    parent.display()
                ))
            })?;
        }

        let mut options = OpenOptions::new();
        options.create(true).append(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.mode(0o600);
        }
        let mut file = options.open(&self.path).map_err(|error| {
            CoreError::Io(format!("cannot open runs {}: {error}", self.path.display()))
        })?;
        let line = serde_json::to_vec(&sanitize(record))
            .map_err(|error| CoreError::Io(format!("cannot encode run record: {error}")))?;
        file.write_all(&line)
            .and_then(|_| file.write_all(b"\n"))
            .and_then(|_| file.flush())
            .map_err(|error| {
                CoreError::Io(format!(
                    "cannot append runs {}: {error}",
                    self.path.display()
                ))
            })?;

        self.compact(max_per_target)
    }

    pub fn delete(&self, ids: &[String]) -> CoreResult<usize> {
        let wanted: HashMap<&str, ()> = ids.iter().map(|id| (id.as_str(), ())).collect();
        let records = self.list()?;
        let kept: Vec<&RunRecord> = records
            .iter()
            .filter(|record| !wanted.contains_key(record.id.as_str()))
            .collect();
        let removed = records.len() - kept.len();
        if removed > 0 {
            self.rewrite(&kept)?;
        }
        Ok(removed)
    }

    /// Clears every run, or only the runs of one collection when given.
    pub fn clear(&self, collection_id: Option<&str>) -> CoreResult<usize> {
        let records = self.list()?;
        let kept: Vec<&RunRecord> = match collection_id {
            Some(collection_id) if !collection_id.trim().is_empty() => records
                .iter()
                .filter(|record| record.collection_id != collection_id)
                .collect(),
            _ => Vec::new(),
        };
        let removed = records.len() - kept.len();
        if removed > 0 {
            self.rewrite(&kept)?;
        }
        Ok(removed)
    }

    /// Keeps the newest `max_per_target` runs for each collection/folder, within a file budget.
    pub fn compact(&self, max_per_target: u32) -> CoreResult<()> {
        let records = self.list()?;
        if records.is_empty() {
            return Ok(());
        }

        let mut per_target: HashMap<String, u32> = HashMap::new();
        let mut keep: Vec<&RunRecord> = Vec::new();
        let mut bytes = 0u64;
        for record in records.iter().rev() {
            let counter = per_target.entry(target_key(record)).or_insert(0);
            if *counter >= max_per_target.max(1) {
                continue;
            }
            let size = serde_json::to_vec(record)
                .map(|line| line.len() as u64 + 1)
                .unwrap_or(1);
            if !keep.is_empty() && bytes + size > MAX_RUNS_BYTES {
                break;
            }
            *counter += 1;
            bytes += size;
            keep.push(record);
        }
        keep.reverse();

        if keep.len() == records.len() {
            return Ok(());
        }
        self.rewrite(&keep)
    }

    fn rewrite(&self, records: &[&RunRecord]) -> CoreResult<()> {
        let mut data = Vec::new();
        for record in records {
            serde_json::to_writer(&mut data, record)
                .map_err(|error| CoreError::Io(format!("cannot encode runs: {error}")))?;
            data.push(b'\n');
        }
        write_atomic(&self.path, &data)
    }
}

fn target_key(record: &RunRecord) -> String {
    format!(
        "{}:{}",
        record.collection_id,
        record
            .folder_id
            .clone()
            .unwrap_or_else(|| "root".to_owned())
    )
}

fn truncate(value: &str, max: usize) -> String {
    let mut output = value.chars().take(max).collect::<String>();
    if value.chars().count() > max {
        output.push('…');
    }
    output
}

/// Bounds what one bad run can add to the store; the labels come from user-owned names.
fn sanitize(record: &RunRecord) -> RunRecord {
    let mut clean = record.clone();
    clean.label = truncate(clean.label.trim(), MAX_LABEL_CHARS);
    clean.options.concurrency = clean.options.concurrency.clamp(1, MAX_CONCURRENCY);
    clean.steps.truncate(MAX_STORED_STEPS);
    for step in &mut clean.steps {
        sanitize_step(step);
    }
    clean
}

fn sanitize_step(step: &mut RunStepRecord) {
    step.name = truncate(step.name.trim(), MAX_NAME_CHARS);
    step.method = step.method.trim().to_uppercase();
    step.url = truncate(step.url.trim(), MAX_URL_CHARS);
    step.error = step
        .error
        .as_deref()
        .map(|error| truncate(error.trim(), MAX_ERROR_CHARS));
}

fn write_atomic(path: &Path, data: &[u8]) -> CoreResult<()> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|error| {
            CoreError::Io(format!(
                "cannot create runs directory {}: {error}",
                parent.display()
            ))
        })?;
    }
    let temp = path.with_extension("jsonl.tmp");
    fs::write(&temp, data)
        .map_err(|error| CoreError::Io(format!("cannot write {}: {error}", temp.display())))?;
    fs::rename(&temp, path)
        .map_err(|error| CoreError::Io(format!("cannot replace {}: {error}", path.display())))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::{RunOptionsSnapshot, RunPlanInfo, RunStats};
    use std::cell::Cell;

    fn record(counter: &Cell<u32>, collection_id: &str, folder_id: Option<&str>) -> RunRecord {
        let id = {
            let value = counter.get() + 1;
            counter.set(value);
            format!("run-{value}")
        };
        RunRecord {
            id,
            started_at: "2026-12-13T00:00:00Z".to_owned(),
            ended_at: "2026-12-13T00:00:05Z".to_owned(),
            collection_id: collection_id.to_owned(),
            folder_id: folder_id.map(str::to_owned),
            label: "API".to_owned(),
            environment_id: None,
            outcome: "done".to_owned(),
            options: RunOptionsSnapshot {
                iterations: 1,
                delay_ms: 0,
                retries: 0,
                stop_on_failure: false,
                concurrency: 1,
            },
            plan: RunPlanInfo {
                planned: 2,
                skipped: 0,
                deselected: 0,
            },
            stats: RunStats {
                total: 2,
                passed: 2,
                failed: 0,
                avg_ms: 30,
                median_ms: 30,
                p95_ms: 40,
                slowest_ms: 40,
                timed_steps: 2,
                total_bytes: 100,
                duration_ms: 5_000,
                ..RunStats::default()
            },
            steps: vec![RunStepRecord {
                request_id: "req-1".to_owned(),
                name: "Get users".to_owned(),
                method: "get".to_owned(),
                url: "http://127.0.0.1/users".to_owned(),
                iteration: 1,
                status: Some(200),
                time_ms: 30,
                size_bytes: 100,
                passed: 1,
                failed: 0,
                attempts: 1,
                error: None,
            }],
        }
    }

    #[test]
    fn appends_lists_and_deletes() {
        let dir = tempfile::tempdir().expect("temp dir");
        let store = RunStore::new(dir.path().join("runs.jsonl"));
        let counter = Cell::new(0);
        store
            .append(&record(&counter, "coll-a", None), 30)
            .expect("append first");
        store
            .append(&record(&counter, "coll-a", Some("folder-1")), 30)
            .expect("append second");

        let listed = store.list().expect("list");
        assert_eq!(listed.len(), 2);
        assert_eq!(listed[0].steps[0].method, "GET");

        assert_eq!(store.delete(&["run-1".to_owned()]).expect("delete"), 1);
        let after = store.list().expect("list after delete");
        assert_eq!(after.len(), 1);
        assert_eq!(after[0].folder_id.as_deref(), Some("folder-1"));
        assert_eq!(
            store.delete(&["missing".to_owned()]).expect("no-op delete"),
            0
        );
    }

    #[test]
    fn trims_oldest_per_target_only() {
        let dir = tempfile::tempdir().expect("temp dir");
        let store = RunStore::new(dir.path().join("runs.jsonl"));
        let counter = Cell::new(0);
        for _ in 0..4 {
            store
                .append(&record(&counter, "coll-a", None), 2)
                .expect("append root");
        }
        for _ in 0..3 {
            store
                .append(&record(&counter, "coll-a", Some("folder-1")), 2)
                .expect("append folder");
        }

        let listed = store.list().expect("list");
        let roots: Vec<_> = listed
            .iter()
            .filter(|record| record.folder_id.is_none())
            .collect();
        let folders: Vec<_> = listed
            .iter()
            .filter(|record| record.folder_id.as_deref() == Some("folder-1"))
            .collect();
        assert_eq!(roots.len(), 2);
        assert_eq!(folders.len(), 2);
        assert_eq!(roots[0].id, "run-3");
        assert_eq!(folders[0].id, "run-6");
    }

    #[test]
    fn clear_can_scope_to_one_collection() {
        let dir = tempfile::tempdir().expect("temp dir");
        let store = RunStore::new(dir.path().join("runs.jsonl"));
        let counter = Cell::new(0);
        store
            .append(&record(&counter, "coll-a", None), 30)
            .expect("append a");
        store
            .append(&record(&counter, "coll-b", None), 30)
            .expect("append b");

        assert_eq!(store.clear(Some("coll-a")).expect("scoped clear"), 1);
        let listed = store.list().expect("list");
        assert_eq!(listed.len(), 1);
        assert_eq!(listed[0].collection_id, "coll-b");

        assert_eq!(store.clear(None).expect("full clear"), 1);
        assert!(store.list().expect("list after clear").is_empty());
    }

    #[test]
    fn skips_corrupt_lines_and_bounds_text() {
        let dir = tempfile::tempdir().expect("temp dir");
        let path = dir.path().join("runs.jsonl");
        let counter = Cell::new(0);
        let store = RunStore::new(path.clone());
        let mut long = record(&counter, "coll-a", None);
        long.label = "x".repeat(400);
        long.steps[0].error = Some("boom".repeat(300));
        store.append(&long, 30).expect("append");

        fs::write(
            &path,
            format!("not json\n{}", fs::read_to_string(&path).expect("read")),
        )
        .expect("corrupt");

        let listed = store.list().expect("list");
        assert_eq!(listed.len(), 1);
        assert_eq!(listed[0].label.chars().count(), MAX_LABEL_CHARS + 1);
        let error = listed[0].steps[0].error.clone().unwrap_or_default();
        assert_eq!(error.chars().count(), MAX_ERROR_CHARS + 1);
    }

    #[test]
    fn rejects_missing_identifiers() {
        let dir = tempfile::tempdir().expect("temp dir");
        let store = RunStore::new(dir.path().join("runs.jsonl"));
        let counter = Cell::new(0);
        let mut no_id = record(&counter, "coll-a", None);
        no_id.id = String::new();
        assert!(store.append(&no_id, 30).is_err());
        assert!(store.list().expect("list").is_empty());
    }
}
