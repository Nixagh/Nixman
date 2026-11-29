use std::{sync::Arc, time::Duration};

use serde::{Deserialize, Serialize};

use crate::error::{CoreError, CoreResult};

mod engine;

#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ScriptSource {
    pub label: String,
    pub source: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum ScriptPhase {
    PreRequest,
    Test,
}

#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ScriptHeader {
    pub key: String,
    pub value: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ScriptRequest {
    pub method: String,
    pub url: String,
    #[serde(default)]
    pub headers: Vec<ScriptHeader>,
    pub body: Option<String>,
    pub auth_type: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ScriptResponse {
    pub code: u16,
    pub status: String,
    pub response_time_ms: u32,
    pub response_size: u32,
    #[serde(default)]
    pub headers: Vec<ScriptHeader>,
    #[serde(default)]
    pub cookies: Vec<String>,
    pub body: Option<String>,
    pub body_truncated: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ScriptScopeVariable {
    pub key: String,
    pub value: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub secret_ref: Option<String>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase", default)]
pub struct ScriptScopes {
    pub environment: Vec<ScriptScopeVariable>,
    pub collection: Vec<ScriptScopeVariable>,
    pub globals: Vec<ScriptScopeVariable>,
    pub runtime: Vec<ScriptScopeVariable>,
}

#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ScriptRunInput {
    pub phase: ScriptPhase,
    pub scripts: Vec<ScriptSource>,
    pub request: ScriptRequest,
    pub response: Option<ScriptResponse>,
    pub scopes: ScriptScopes,
    pub timeout_ms: u32,
    pub allow_send_request: bool,
}

#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ScriptTestResult {
    pub name: String,
    pub source: String,
    pub passed: bool,
    pub duration_ms: u32,
    pub error_message: Option<String>,
}

#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ScriptConsoleEntry {
    pub level: String,
    pub message: String,
    pub source: String,
}

#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ScriptError {
    pub source: String,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ScriptRunOutput {
    pub request: ScriptRequest,
    pub scopes: ScriptScopes,
    pub tests: Vec<ScriptTestResult>,
    pub console: Vec<ScriptConsoleEntry>,
    pub errors: Vec<ScriptError>,
    pub duration_ms: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScriptAuxRequest {
    pub url: String,
    pub method: String,
    #[serde(default)]
    pub headers: Vec<ScriptHeader>,
    pub body: Option<String>,
    pub timeout_ms: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScriptAuxResponse {
    pub code: u16,
    pub status: String,
    pub headers: Vec<ScriptHeader>,
    pub body: String,
    pub response_time_ms: u32,
    pub response_size: u32,
}

pub type ScriptSendBridge =
    Arc<dyn Fn(ScriptAuxRequest) -> Result<ScriptAuxResponse, String> + Send + Sync>;

pub async fn run_scripts(
    input: ScriptRunInput,
    bridge: ScriptSendBridge,
) -> CoreResult<ScriptRunOutput> {
    if input
        .scripts
        .iter()
        .any(|script| script.source.len() > 1024 * 1024)
    {
        return Err(CoreError::Validation(
            "script exceeds the 1MB limit".to_owned(),
        ));
    }
    if input.timeout_ms < 500 || input.timeout_ms > 30_000 {
        return Err(CoreError::Validation(
            "script timeout must be between 500 and 30000 ms".to_owned(),
        ));
    }

    tokio::task::spawn_blocking(move || engine::run_blocking(input, bridge))
        .await
        .map_err(|error| CoreError::Internal(format!("script worker failed: {error}")))?
}

pub(crate) fn remaining_ms(started: std::time::Instant, timeout: Duration) -> u32 {
    timeout
        .saturating_sub(started.elapsed())
        .as_millis()
        .min(u128::from(u32::MAX)) as u32
}

#[cfg(test)]
mod tests {
    use std::{sync::Arc, time::Instant};

    use super::*;

    fn request() -> ScriptRequest {
        ScriptRequest {
            method: "GET".to_owned(),
            url: "https://api.test/users".to_owned(),
            headers: vec![ScriptHeader {
                key: "Accept".to_owned(),
                value: "application/json".to_owned(),
            }],
            body: None,
            auth_type: "none".to_owned(),
        }
    }

    fn response() -> ScriptResponse {
        ScriptResponse {
            code: 200,
            status: "OK".to_owned(),
            response_time_ms: 12,
            response_size: 11,
            headers: vec![ScriptHeader {
                key: "content-type".to_owned(),
                value: "application/json".to_owned(),
            }],
            cookies: vec!["session=abc".to_owned()],
            body: Some(r#"{"id":42,"name":"nixman"}"#.to_owned()),
            body_truncated: false,
        }
    }

    fn input(
        phase: ScriptPhase,
        source: &str,
        response_value: Option<ScriptResponse>,
    ) -> ScriptRunInput {
        ScriptRunInput {
            phase,
            scripts: vec![ScriptSource {
                label: "request".to_owned(),
                source: source.to_owned(),
            }],
            request: request(),
            response: response_value,
            scopes: ScriptScopes {
                environment: vec![ScriptScopeVariable {
                    key: "base".to_owned(),
                    value: "https://api.test".to_owned(),
                    secret_ref: None,
                }],
                collection: Vec::new(),
                globals: Vec::new(),
                runtime: Vec::new(),
            },
            timeout_ms: 5_000,
            allow_send_request: true,
        }
    }

    fn empty_bridge() -> ScriptSendBridge {
        Arc::new(|_| Err("network should not be called".to_owned()))
    }

    #[tokio::test]
    async fn pre_request_mutates_request_and_scopes() {
        let source = r#"
            pm.environment.set('token', 'abc');
            pm.variables.set('local', 'yes');
            pm.request.method = 'POST';
            pm.request.url = pm.environment.replaceIn('https://api.test/{{token}}');
            pm.request.headers.upsert({ key: 'X-Token', value: pm.variables.get('local') });
            console.log('prepared', { local: pm.variables.get('local') });
        "#;
        let output = run_scripts(input(ScriptPhase::PreRequest, source, None), empty_bridge())
            .await
            .expect("run");

        assert_eq!(output.request.method, "POST");
        assert!(output.request.url.contains("api.test"));
        assert_eq!(output.request.headers[1].key, "X-Token");
        assert_eq!(output.request.headers[1].value, "yes");
        assert!(
            output
                .scopes
                .environment
                .iter()
                .any(|variable| { variable.key == "token" && variable.value == "abc" })
        );
        assert!(
            output
                .scopes
                .runtime
                .iter()
                .any(|variable| { variable.key == "local" && variable.value == "yes" })
        );
        assert_eq!(output.console[0].level, "log");
        assert!(output.console[0].message.contains("prepared"));
        assert!(output.errors.is_empty());
    }

    #[tokio::test]
    async fn tests_assertions_console_and_async_failure() {
        let source = r#"
            pm.test('status', () => pm.expect(pm.response.code).to.equal(200));
            pm.test('json', () => {
              const data = pm.response.json();
              pm.expect(data.id).to.be.a('number');
              pm.expect(data).to.have.property('id', 42);
              pm.expect(data.name).to.include('nix');
            });
            pm.test('failure', () => pm.expect(1).to.equal(2));
            pm.test('async', () => Promise.resolve());
            console.warn('hello', { a: 1 });
            pm.environment.set('after', '1');
        "#;
        let output = run_scripts(
            input(ScriptPhase::Test, source, Some(response())),
            empty_bridge(),
        )
        .await
        .expect("run");
        assert_eq!(output.tests.len(), 4);
        assert!(output.tests[0].passed && output.tests[1].passed);
        assert!(!output.tests[2].passed);
        assert!(!output.tests[3].passed);
        assert!(
            output.tests[3]
                .error_message
                .as_deref()
                .is_some_and(|message| message.contains("Async"))
        );
        assert!(output.console[0].message.contains("hello"));
        assert!(
            output
                .scopes
                .environment
                .iter()
                .any(|variable| { variable.key == "after" && variable.value == "1" })
        );
    }

    #[tokio::test]
    async fn promise_jobs_run_before_flush() {
        let source = r#"
            Promise.resolve().then(() => {
              pm.variables.set('asyncValue', '42');
            });
        "#;
        let output = run_scripts(input(ScriptPhase::PreRequest, source, None), empty_bridge())
            .await
            .expect("run");
        assert!(
            output
                .scopes
                .runtime
                .iter()
                .any(|variable| { variable.key == "asyncValue" && variable.value == "42" })
        );
    }

    #[tokio::test]
    async fn sandbox_hides_host_capabilities() {
        let source = r#"
            pm.test('sandbox', () => {
              pm.expect(typeof require).to.equal('undefined');
              pm.expect(typeof process).to.equal('undefined');
              pm.expect(typeof fetch).to.equal('undefined');
              pm.expect(typeof XMLHttpRequest).to.equal('undefined');
              pm.expect(typeof setTimeout).to.equal('undefined');
              pm.expect(typeof setInterval).to.equal('undefined');
            });
            try { require('fs'); } catch (error) {
              pm.test('require throws', () => pm.expect(error).to.be.ok);
            }
        "#;
        let output = run_scripts(
            input(ScriptPhase::Test, source, Some(response())),
            empty_bridge(),
        )
        .await
        .expect("run");
        assert!(output.errors.is_empty());
        assert!(output.tests.iter().all(|test| test.passed));
    }

    #[tokio::test]
    async fn send_request_bridge_is_limited_to_ten() {
        let calls = Arc::new(std::sync::atomic::AtomicU32::new(0));
        let counter = calls.clone();
        let bridge: ScriptSendBridge = Arc::new(move |request| {
            counter.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
            Ok(ScriptAuxResponse {
                code: 200,
                status: "OK".to_owned(),
                headers: Vec::new(),
                body: format!(r#"{{"url":"{}"}}"#, request.url),
                response_time_ms: 1,
                response_size: 10,
            })
        });
        let source = r#"
            for (let i = 0; i < 11; i += 1) {
              pm.sendRequest('https://api.test/' + i, function (error, result) {
                if (error) {
                  pm.test('limit', () => pm.expect(error.message).to.include('limit'));
                } else {
                  pm.test('send' + i, () => pm.expect(result.code).to.equal(200));
                }
              });
            }
        "#;
        let output = run_scripts(input(ScriptPhase::Test, source, Some(response())), bridge)
            .await
            .expect("run");
        assert_eq!(calls.load(std::sync::atomic::Ordering::SeqCst), 10);
        assert_eq!(output.tests.len(), 11);
        assert!(output.tests.iter().all(|test| test.passed));
    }

    #[tokio::test]
    async fn send_request_can_be_disabled() {
        let calls = Arc::new(std::sync::atomic::AtomicU32::new(0));
        let counter = calls.clone();
        let bridge: ScriptSendBridge = Arc::new(move |_| {
            counter.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
            Err("unexpected".to_owned())
        });
        let source = r#"
            pm.sendRequest('https://api.test', function (error) {
              pm.test('disabled', () => pm.expect(error.message).to.include('disabled'));
            });
        "#;
        let mut script_input = input(ScriptPhase::Test, source, Some(response()));
        script_input.allow_send_request = false;
        let output = run_scripts(script_input, bridge).await.expect("run");
        assert_eq!(calls.load(std::sync::atomic::Ordering::SeqCst), 0);
        assert!(output.tests[0].passed);
    }

    #[tokio::test]
    async fn script_run_overhead_is_bounded() {
        let script_input = input(
            ScriptPhase::PreRequest,
            "pm.variables.set('tiny', '1');",
            None,
        );
        let started = Instant::now();
        for _ in 0..5 {
            run_scripts(script_input.clone(), empty_bridge())
                .await
                .expect("run");
        }
        let per_run = started.elapsed().as_millis() / 5;
        println!("tiny script per-run overhead: {per_run} ms");
        assert!(per_run < 300, "script overhead was {per_run} ms");
    }

    #[tokio::test]
    async fn runaway_loop_is_stopped() {
        let mut script_input = input(ScriptPhase::PreRequest, "while (true) {}", None);
        script_input.timeout_ms = 500;
        let started = Instant::now();
        let output = run_scripts(script_input, empty_bridge())
            .await
            .expect("run");
        assert!(
            output
                .errors
                .iter()
                .any(|error| error.message.to_lowercase().contains("timed out")),
            "errors: {:?}",
            output.errors
        );
        assert!(started.elapsed().as_secs_f64() < 5.5);
    }
}
