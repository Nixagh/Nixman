use std::{
    collections::{HashMap, VecDeque},
    path::PathBuf,
    sync::{Arc, Mutex},
};

use crate::oauth2::{OAuth2Service, ReqwestTransport};
use nixman_core::{
    grpc::CompiledProtos,
    http::HttpEngine,
    model::{BodyKind, ResponseEnvelope},
    secrets::{OsSecretStore, SecretStore},
    storage::{Library, history::HistoryStore, runs::RunStore},
    ws::WsHandle,
};
use tauri::Manager;
use tokio::sync::Semaphore;
use tokio_util::sync::CancellationToken;

const MAX_CACHED_RESPONSES: usize = 20;

#[derive(Clone)]
pub struct CachedResponse {
    pub path: PathBuf,
    pub charset: Option<String>,
    pub truncated: bool,
    pub kind: BodyKind,
}

#[derive(Default)]
struct ResponseCache {
    order: VecDeque<String>,
    entries: HashMap<String, CachedResponse>,
}

pub struct AppState {
    pub engine: Arc<HttpEngine>,
    pub semaphore: Arc<Semaphore>,
    pub cancellations: Arc<Mutex<HashMap<String, CancellationToken>>>,
    pub ws_connections: Arc<Mutex<HashMap<String, Arc<WsHandle>>>>,
    pub ws_connect_lock: Arc<tokio::sync::Mutex<()>>,
    pub grpc_protos: Arc<Mutex<HashMap<String, Arc<CompiledProtos>>>>,
    cache: Arc<Mutex<ResponseCache>>,
    pub responses_dir: PathBuf,
    pub config_dir: PathBuf,
    pub library: Mutex<Library>,
    pub history: HistoryStore,
    pub runs: RunStore,
    pub secret_store: Arc<dyn SecretStore>,
    pub oauth2: Arc<OAuth2Service>,
    pub data_operation: Arc<tokio::sync::RwLock<()>>,
}

impl AppState {
    pub fn new(app: &tauri::AppHandle) -> Result<Self, Box<dyn std::error::Error>> {
        let app_data_dir = nixman_core::storage::resolve_data_root(
            &app.path().app_config_dir()?,
            &app.path().app_data_dir()?,
        )?;
        let responses_dir = app_data_dir.join("temp").join("responses");
        std::fs::create_dir_all(&responses_dir)?;
        clean_response_dir(&responses_dir);
        let cookie_path = app_data_dir.join("cookies").join("default.json");
        if let Some(parent) = cookie_path.parent() {
            std::fs::create_dir_all(parent)?;
        }
        let library = Library::load(&app_data_dir)?;
        let history = HistoryStore::new(app_data_dir.join("history.jsonl"));
        if let Err(error) = history.compact(library.settings().history_max_entries) {
            tracing::warn!(%error, "failed to compact history");
        }
        let runs = RunStore::new(app_data_dir.join("runs.jsonl"));
        if let Err(error) = runs.compact(library.settings().runs_max_per_target) {
            tracing::warn!(%error, "failed to compact run records");
        }

        let secret_store: Arc<dyn SecretStore> = Arc::new(OsSecretStore::new());
        let oauth2 = Arc::new(OAuth2Service::new(
            secret_store.clone(),
            Arc::new(ReqwestTransport::new()?),
        ));

        Ok(Self {
            engine: Arc::new(HttpEngine::with_default_cookie_file(Some(cookie_path))?),
            semaphore: Arc::new(Semaphore::new(6)),
            cancellations: Arc::new(Mutex::new(HashMap::new())),
            ws_connections: Arc::new(Mutex::new(HashMap::new())),
            ws_connect_lock: Arc::new(tokio::sync::Mutex::new(())),
            grpc_protos: Arc::new(Mutex::new(HashMap::new())),
            cache: Arc::new(Mutex::new(ResponseCache::default())),
            responses_dir,
            config_dir: app.path().app_config_dir()?,
            library: Mutex::new(library),
            history,
            runs,
            secret_store,
            oauth2,
            data_operation: Arc::new(tokio::sync::RwLock::new(())),
        })
    }

    pub fn shutdown_ws(&self) {
        let connections = self
            .ws_connections
            .lock()
            .unwrap_or_else(|poison| poison.into_inner());
        for connection in connections.values() {
            connection.abort();
        }
    }

    pub fn output_path(&self, request_id: &str) -> PathBuf {
        self.responses_dir.join(format!("{request_id}.bin"))
    }

    pub fn store_response(&self, request_id: &str, envelope: &ResponseEnvelope, path: PathBuf) {
        let mut cache = self.lock_cache();

        if cache.entries.len() >= MAX_CACHED_RESPONSES
            && let Some(oldest) = cache.order.pop_front()
            && let Some(entry) = cache.entries.remove(&oldest)
        {
            let _ = std::fs::remove_file(entry.path);
        }

        cache.entries.insert(
            request_id.to_owned(),
            CachedResponse {
                path,
                charset: envelope.body.charset.clone(),
                truncated: envelope.body.truncated,
                kind: envelope.body.kind,
            },
        );
        cache.order.push_back(request_id.to_owned());
    }

    pub fn cached_response(&self, request_id: &str) -> Option<CachedResponse> {
        self.lock_cache().entries.get(request_id).cloned()
    }

    fn lock_cache(&self) -> std::sync::MutexGuard<'_, ResponseCache> {
        self.cache
            .lock()
            .unwrap_or_else(|poison| poison.into_inner())
    }
}

fn clean_response_dir(dir: &std::path::Path) {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };

    for entry in entries.flatten() {
        if entry
            .file_type()
            .map(|kind| kind.is_file())
            .unwrap_or(false)
        {
            let _ = std::fs::remove_file(entry.path());
        }
    }
}
