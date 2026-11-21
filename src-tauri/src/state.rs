use std::{
    collections::{HashMap, VecDeque},
    path::PathBuf,
    sync::{Arc, Mutex},
};

use nixman_core::{
    http::HttpEngine,
    model::{BodyKind, ResponseEnvelope},
    storage::Library,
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
    cache: Arc<Mutex<ResponseCache>>,
    pub responses_dir: PathBuf,
    pub library: Mutex<Library>,
}

impl AppState {
    pub fn new(app: &tauri::AppHandle) -> Result<Self, Box<dyn std::error::Error>> {
        let app_data_dir = app.path().app_data_dir()?;
        let responses_dir = app_data_dir.join("temp").join("responses");
        std::fs::create_dir_all(&responses_dir)?;
        clean_response_dir(&responses_dir);
        let library = Library::load(&app_data_dir)?;

        Ok(Self {
            engine: Arc::new(HttpEngine::with_defaults()?),
            semaphore: Arc::new(Semaphore::new(6)),
            cancellations: Arc::new(Mutex::new(HashMap::new())),
            cache: Arc::new(Mutex::new(ResponseCache::default())),
            responses_dir,
            library: Mutex::new(library),
        })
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
