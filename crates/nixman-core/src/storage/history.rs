use std::{
    fs::{self, OpenOptions},
    io::Write,
    path::{Path, PathBuf},
};

use time::{OffsetDateTime, format_description::well_known::Rfc3339};

use crate::{
    error::{CoreError, CoreResult},
    model::{
        HistoryEntry, HistoryHeader, HistoryMeta, HistoryRequestSnapshot, HistoryResponseSnapshot,
        RequestBody, RequestSpec,
    },
};

const PREVIEW_CHARS: usize = 2_048;
const MAX_HISTORY_BYTES: u64 = 20 * 1024 * 1024;

pub struct HistoryStore {
    path: PathBuf,
}

impl HistoryStore {
    pub fn new(path: PathBuf) -> Self {
        Self { path }
    }

    pub fn list(&self) -> CoreResult<Vec<HistoryEntry>> {
        let content = match fs::read_to_string(&self.path) {
            Ok(content) => content,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
            Err(error) => {
                return Err(CoreError::Io(format!(
                    "cannot read history {}: {error}",
                    self.path.display()
                )));
            }
        };

        let mut entries = Vec::new();
        for (index, line) in content.lines().enumerate() {
            if line.trim().is_empty() {
                continue;
            }
            match serde_json::from_str::<HistoryEntry>(line) {
                Ok(entry) => entries.push(entry),
                Err(error) => tracing::warn!(
                    path = %self.path.display(),
                    line = index + 1,
                    %error,
                    "skipping corrupt history entry"
                ),
            }
        }
        Ok(entries)
    }

    pub fn append(&self, entry: &HistoryEntry) -> CoreResult<()> {
        if let Some(parent) = self.path.parent() {
            fs::create_dir_all(parent).map_err(|error| {
                CoreError::Io(format!(
                    "cannot create history directory {}: {error}",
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
            CoreError::Io(format!(
                "cannot open history {}: {error}",
                self.path.display()
            ))
        })?;
        let line = serde_json::to_vec(entry)
            .map_err(|error| CoreError::Io(format!("cannot encode history entry: {error}")))?;
        file.write_all(&line)
            .and_then(|_| file.write_all(b"\n"))
            .and_then(|_| file.flush())
            .map_err(|error| {
                CoreError::Io(format!(
                    "cannot append history {}: {error}",
                    self.path.display()
                ))
            })
    }

    pub fn clear(&self) -> CoreResult<()> {
        write_atomic(&self.path, &[])
    }

    pub fn compact(&self, max_entries: u32) -> CoreResult<()> {
        let entries = self.list()?;
        if entries.is_empty() {
            return Ok(());
        }

        let mut keep = Vec::new();
        let mut bytes = 0u64;
        for entry in entries.iter().rev() {
            if keep.len() >= max_entries as usize {
                break;
            }
            let size = serde_json::to_vec(entry)
                .map(|line| line.len() as u64 + 1)
                .unwrap_or(1);
            if !keep.is_empty() && bytes + size > MAX_HISTORY_BYTES {
                break;
            }
            bytes += size;
            keep.push(entry);
        }
        keep.reverse();

        if keep.len() == entries.len() {
            return Ok(());
        }

        let mut data = Vec::new();
        for entry in keep {
            serde_json::to_writer(&mut data, &entry)
                .map_err(|error| CoreError::Io(format!("cannot encode history: {error}")))?;
            data.push(b'\n');
        }
        write_atomic(&self.path, &data)
    }
}

pub struct HistoryOutcome<'a> {
    pub status: u16,
    pub status_text: &'a str,
    pub time_ms: u32,
    pub size_bytes: u32,
    pub error: Option<String>,
    pub content_type: Option<&'a str>,
    pub preview: Option<&'a str>,
}

pub fn build_entry(
    meta: &HistoryMeta,
    spec: &RequestSpec,
    secret_values: &[String],
    outcome: HistoryOutcome<'_>,
) -> HistoryEntry {
    let mut secrets: Vec<String> = secret_values
        .iter()
        .map(|value| value.trim().to_owned())
        .filter(|value| !value.is_empty())
        .collect();
    for value in [
        spec.auth.password.as_deref(),
        spec.auth.token.as_deref(),
        spec.auth.value.as_deref(),
    ]
    .into_iter()
    .flatten()
    {
        if !value.trim().is_empty() {
            secrets.push(value.trim().to_owned());
        }
    }
    secrets.sort_by_key(|value| std::cmp::Reverse(value.len()));
    secrets.dedup();

    let redact = |value: &str| -> String {
        let mut redacted = value.to_owned();
        for secret in &secrets {
            redacted = redacted.replace(secret, "***");
        }
        redacted
    };

    let auth_header = spec
        .auth
        .kind
        .eq_ignore_ascii_case("apiKey")
        .then_some(spec.auth.key.as_deref())
        .flatten()
        .filter(|_| {
            spec.auth
                .location
                .as_deref()
                .unwrap_or("header")
                .eq_ignore_ascii_case("header")
        })
        .map(str::to_owned);

    let headers = spec
        .headers
        .iter()
        .filter(|header| header.enabled && !header.key.trim().is_empty())
        .map(|header| {
            let key = header.key.trim();
            let sensitive = key.eq_ignore_ascii_case("authorization")
                || key.eq_ignore_ascii_case("cookie")
                || key.eq_ignore_ascii_case("set-cookie")
                || auth_header
                    .as_deref()
                    .is_some_and(|auth_key| auth_key.eq_ignore_ascii_case(key));
            HistoryHeader {
                key: key.to_owned(),
                value: if sensitive {
                    "[redacted]".to_owned()
                } else {
                    redact(&header.value)
                },
            }
        })
        .collect();

    let (body_preview, body_size) = body_preview(&spec.body);
    let body_preview = truncate_chars(&redact(&body_preview), PREVIEW_CHARS);
    let preview = outcome
        .preview
        .map(|value| truncate_chars(&redact(value), PREVIEW_CHARS))
        .unwrap_or_default();

    HistoryEntry {
        id: uuid::Uuid::now_v7().to_string(),
        ts: OffsetDateTime::now_utc()
            .format(&Rfc3339)
            .unwrap_or_else(|_| OffsetDateTime::now_utc().to_string()),
        name: meta.name.clone(),
        collection_id: meta.collection_id.clone(),
        request_id: meta.request_id.clone(),
        environment_id: meta.environment_id.clone(),
        method: spec.method.to_uppercase(),
        url: redact(&display_url(spec)),
        status: outcome.status,
        status_text: outcome.status_text.to_owned(),
        time_ms: outcome.time_ms,
        size_bytes: outcome.size_bytes,
        error: outcome.error.map(|value| redact(&value)),
        request: HistoryRequestSnapshot {
            headers,
            auth_type: if spec.auth.kind.trim().is_empty() {
                "none".to_owned()
            } else {
                spec.auth.kind.clone()
            },
            body_preview,
            body_size,
        },
        response: HistoryResponseSnapshot {
            content_type: outcome.content_type.map(str::to_owned),
            preview,
        },
    }
}

fn display_url(spec: &RequestSpec) -> String {
    let entries: Vec<_> = spec
        .query
        .iter()
        .filter(|entry| entry.enabled && !entry.key.trim().is_empty())
        .collect();
    if entries.is_empty() {
        return spec.url.clone();
    }

    let mut serializer = url::form_urlencoded::Serializer::new(String::new());
    for entry in entries {
        serializer.append_pair(entry.key.trim(), &entry.value);
    }
    let query = serializer.finish();
    let separator = if spec.url.contains('?') { '&' } else { '?' };
    format!("{}{separator}{query}", spec.url)
}

fn body_preview(body: &RequestBody) -> (String, u32) {
    let preview = match body {
        RequestBody::None => String::new(),
        RequestBody::Raw { content, .. } => content.chars().take(PREVIEW_CHARS).collect(),
        RequestBody::Urlencoded { entries } => {
            let mut serializer = url::form_urlencoded::Serializer::new(String::new());
            for entry in entries
                .iter()
                .filter(|entry| entry.enabled && !entry.key.trim().is_empty())
            {
                serializer.append_pair(entry.key.trim(), &entry.value);
            }
            serializer.finish()
        }
        RequestBody::FormData { entries } => entries
            .iter()
            .filter(|entry| entry.enabled && !entry.key.trim().is_empty())
            .map(|entry| format!("{}={}", entry.key.trim(), entry.value))
            .collect::<Vec<_>>()
            .join("\n"),
        RequestBody::Binary { file_path } => format!("[file] {file_path}"),
        RequestBody::Graphql {
            query,
            variables,
            operation_name,
        } => format!("{query}\nvariables: {variables}\noperationName: {operation_name}")
            .trim()
            .to_owned(),
    };
    let size = preview.len().min(u32::MAX as usize) as u32;
    (preview, size)
}

fn truncate_chars(value: &str, max: usize) -> String {
    let mut output = value.chars().take(max).collect::<String>();
    if value.chars().count() > max {
        output.push('…');
    }
    output
}

fn write_atomic(path: &Path, data: &[u8]) -> CoreResult<()> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|error| {
            CoreError::Io(format!(
                "cannot create history directory {}: {error}",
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
    use crate::model::{Auth, HeaderEntry, NetworkOptions};

    fn spec() -> RequestSpec {
        RequestSpec {
            method: "POST".to_owned(),
            url: "https://api.test/login?existing=1".to_owned(),
            query: vec![HeaderEntry {
                key: "tenant".to_owned(),
                value: "acme".to_owned(),
                enabled: true,
                secret_ref: None,
            }],
            headers: vec![
                HeaderEntry {
                    key: "Authorization".to_owned(),
                    value: "Bearer super-secret".to_owned(),
                    enabled: true,
                    secret_ref: None,
                },
                HeaderEntry {
                    key: "X-Trace".to_owned(),
                    value: "visible".to_owned(),
                    enabled: true,
                    secret_ref: None,
                },
            ],
            body: RequestBody::Raw {
                content: r#"{"password":"super-secret","keep":"value"}"#.to_owned(),
                language: "json".to_owned(),
            },
            auth: Auth {
                kind: "bearer".to_owned(),
                token: Some("super-secret".to_owned()),
                ..Auth::default()
            },
            network: NetworkOptions::default(),
            timeout_ms: 30_000,
        }
    }

    fn meta() -> HistoryMeta {
        HistoryMeta {
            name: "Login".to_owned(),
            collection_id: Some("collection".to_owned()),
            request_id: Some("request".to_owned()),
            environment_id: None,
        }
    }

    #[test]
    fn redacts_headers_and_secret_values() {
        let entry = build_entry(
            &meta(),
            &spec(),
            &["another-secret".to_owned()],
            HistoryOutcome {
                status: 200,
                status_text: "OK",
                time_ms: 12,
                size_bytes: 34,
                error: None,
                content_type: Some("application/json"),
                preview: Some(r#"{"token":"another-secret"}"#),
            },
        );

        assert_eq!(entry.request.headers[0].value, "[redacted]");
        assert!(entry.url.contains("tenant=acme"));
        assert!(!entry.request.body_preview.contains("super-secret"));
        assert!(entry.request.body_preview.contains("keep"));
        assert!(!entry.response.preview.contains("another-secret"));
        assert!(!entry.ts.is_empty());
    }

    #[test]
    fn appends_lists_and_clears() {
        let dir = tempfile::tempdir().expect("temp dir");
        let store = HistoryStore::new(dir.path().join("history.jsonl"));
        let entry = build_entry(
            &meta(),
            &spec(),
            &[],
            HistoryOutcome {
                status: 200,
                status_text: "OK",
                time_ms: 1,
                size_bytes: 2,
                error: None,
                content_type: None,
                preview: None,
            },
        );
        store.append(&entry).expect("append");
        store.append(&entry).expect("append");
        assert_eq!(store.list().expect("list").len(), 2);

        store.clear().expect("clear");
        assert!(store.list().expect("list").is_empty());
    }

    #[test]
    fn compacts_oldest_entries() {
        let dir = tempfile::tempdir().expect("temp dir");
        let store = HistoryStore::new(dir.path().join("history.jsonl"));
        for _ in 0..5 {
            let entry = build_entry(
                &meta(),
                &spec(),
                &[],
                HistoryOutcome {
                    status: 200,
                    status_text: "OK",
                    time_ms: 1,
                    size_bytes: 2,
                    error: None,
                    content_type: None,
                    preview: None,
                },
            );
            store.append(&entry).expect("append");
        }
        store.compact(2).expect("compact");
        assert_eq!(store.list().expect("list").len(), 2);
    }
}
