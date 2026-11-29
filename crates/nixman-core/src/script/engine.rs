use std::{
    cell::RefCell,
    collections::BTreeMap,
    time::{Duration, Instant},
};

use boa_engine::{Context, JsNativeError, JsResult, JsString, JsValue, NativeFunction, Source};
use serde::Deserialize;
use serde_json::json;

use super::{
    ScriptAuxRequest, ScriptConsoleEntry, ScriptError, ScriptHeader, ScriptRequest, ScriptRunInput,
    ScriptRunOutput, ScriptScopeVariable, ScriptScopes, ScriptSendBridge, ScriptTestResult,
    remaining_ms,
};

const PRELUDE: &str = include_str!("prelude.js");
const MAX_CONSOLE_ENTRIES: usize = 500;
const MAX_CONSOLE_CHARS: usize = 10 * 1024;
const MAX_SENDS: u32 = 10;

struct RawTest {
    name: String,
    passed: bool,
    error: String,
    duration_ms: u32,
}

struct Host {
    request: ScriptRequest,
    response: Option<super::ScriptResponse>,
    scopes: ScriptScopes,
    tests: Vec<RawTest>,
    console: Vec<(String, String)>,
    send_count: u32,
    allow_send: bool,
    timeout: Duration,
    started: Instant,
    bridge: ScriptSendBridge,
}

struct ScriptOutcome {
    request: Option<ScriptRequest>,
    scopes: Option<ScriptScopes>,
    tests: Vec<RawTest>,
    console: Vec<(String, String)>,
    error: Option<String>,
    elapsed: Duration,
}

thread_local! {
    static HOST: RefCell<Option<Host>> = const { RefCell::new(None) };
}

pub(super) fn run_blocking(
    input: ScriptRunInput,
    bridge: ScriptSendBridge,
) -> Result<ScriptRunOutput, crate::error::CoreError> {
    let started = Instant::now();
    let timeout = Duration::from_millis(u64::from(input.timeout_ms));
    let mut request = input.request.clone();
    let mut scopes = input.scopes.clone();
    let mut tests = Vec::new();
    let mut console = Vec::new();
    let mut errors = Vec::new();

    for script in &input.scripts {
        let host = Host {
            request: request.clone(),
            response: input.response.clone(),
            scopes: scopes.clone(),
            tests: Vec::new(),
            console: Vec::new(),
            send_count: 0,
            allow_send: input.allow_send_request,
            timeout,
            started: Instant::now(),
            bridge: bridge.clone(),
        };
        let outcome = execute_script(script, host);

        if let Some(updated) = outcome.request {
            request = updated;
        }
        if let Some(updated) = outcome.scopes {
            scopes = updated;
        }
        for test in outcome.tests {
            tests.push(ScriptTestResult {
                name: test.name,
                source: script.label.clone(),
                passed: test.passed,
                duration_ms: test.duration_ms,
                error_message: if test.error.is_empty() {
                    None
                } else {
                    Some(test.error)
                },
            });
        }
        for (level, message) in outcome.console {
            if console.len() >= MAX_CONSOLE_ENTRIES {
                break;
            }
            console.push(ScriptConsoleEntry {
                level,
                message,
                source: script.label.clone(),
            });
        }
        if let Some(message) = outcome.error {
            errors.push(ScriptError {
                source: script.label.clone(),
                message,
            });
        }
        if outcome.elapsed >= timeout {
            errors.push(ScriptError {
                source: script.label.clone(),
                message: format!("Script timed out after {} ms", input.timeout_ms),
            });
        }
    }

    console.truncate(MAX_CONSOLE_ENTRIES);
    Ok(ScriptRunOutput {
        request,
        scopes,
        tests,
        console,
        errors,
        duration_ms: started.elapsed().as_millis().min(u128::from(u32::MAX)) as u32,
    })
}

fn execute_script(script: &super::ScriptSource, host: Host) -> ScriptOutcome {
    let script_started = Instant::now();
    let loop_limit = (host.timeout.as_millis() as u64)
        .saturating_mul(400)
        .max(100_000);
    HOST.with(|cell| {
        *cell.borrow_mut() = Some(host);
    });

    let input_json = HOST.with(|cell| {
        cell.borrow()
            .as_ref()
            .map(js_input_json)
            .unwrap_or_else(|| "{}".to_owned())
    });
    let evaluation = (|| -> Result<(), String> {
        let mut context = Context::default();
        register_host_functions(&mut context).map_err(|error| error.to_string())?;
        let mut limits = context.runtime_limits();
        limits.set_loop_iteration_limit(loop_limit);
        limits.set_recursion_limit(256);
        context.set_runtime_limits(limits);

        let bootstrap = format!("var __nix_input = {input_json};");
        context
            .eval(Source::from_bytes(bootstrap.as_bytes()))
            .map_err(|error| error.to_string())?;
        context
            .eval(Source::from_bytes(PRELUDE.as_bytes()))
            .map_err(|error| format!("script prelude failed: {error}"))?;

        let result = context.eval(Source::from_bytes(script.source.as_bytes()));
        let jobs = context.run_jobs();
        let flush = context.eval(Source::from_bytes(b"__nix_flushNow();"));

        result.map_err(|error| error.to_string())?;
        jobs.map_err(|error| error.to_string())?;
        flush.map_err(|error| format!("cannot apply script changes: {error}"))?;
        Ok(())
    })();

    let host = HOST.with(|cell| cell.borrow_mut().take());
    let elapsed = script_started.elapsed();
    let (request, scopes, tests, console) = match host {
        Some(host) => (
            Some(host.request),
            Some(host.scopes),
            host.tests,
            host.console,
        ),
        None => (None, None, Vec::new(), Vec::new()),
    };

    let error = evaluation.err().map(|message| {
        if message
            .to_ascii_lowercase()
            .contains("loop iteration limit")
        {
            "Script timed out: loop iteration limit exceeded".to_owned()
        } else {
            message
        }
    });

    ScriptOutcome {
        request,
        scopes,
        tests,
        console,
        error,
        elapsed,
    }
}

fn register_host_functions(context: &mut Context) -> JsResult<()> {
    context.register_global_builtin_callable(
        JsString::from("__nix_log"),
        2,
        NativeFunction::from_fn_ptr(native_log),
    )?;
    context.register_global_builtin_callable(
        JsString::from("__nix_record_test"),
        4,
        NativeFunction::from_fn_ptr(native_record_test),
    )?;
    context.register_global_builtin_callable(
        JsString::from("__nix_flush"),
        1,
        NativeFunction::from_fn_ptr(native_flush),
    )?;
    context.register_global_builtin_callable(
        JsString::from("__nix_send_request"),
        1,
        NativeFunction::from_fn_ptr(native_send_request),
    )?;
    Ok(())
}

fn js_input_json(host: &Host) -> String {
    json!({
        "request": host.request,
        "response": host.response,
        "scopes": {
            "environment": to_map(&host.scopes.environment),
            "collection": to_map(&host.scopes.collection),
            "globals": to_map(&host.scopes.globals),
            "runtime": to_map(&host.scopes.runtime),
        },
    })
    .to_string()
}

fn to_map(values: &[ScriptScopeVariable]) -> BTreeMap<String, String> {
    values
        .iter()
        .map(|variable| (variable.key.clone(), variable.value.clone()))
        .collect()
}

fn from_map(values: &BTreeMap<String, serde_json::Value>) -> Vec<ScriptScopeVariable> {
    values
        .iter()
        .map(|(key, value)| ScriptScopeVariable {
            key: key.clone(),
            value: match value {
                serde_json::Value::String(text) => text.clone(),
                serde_json::Value::Null => String::new(),
                other => other.to_string(),
            },
            secret_ref: None,
        })
        .collect()
}

fn native_log(_this: &JsValue, args: &[JsValue], context: &mut Context) -> JsResult<JsValue> {
    let level = arg_string(args, 0, context);
    let mut message = arg_string(args, 1, context);
    if message.chars().count() > MAX_CONSOLE_CHARS {
        message = message.chars().take(MAX_CONSOLE_CHARS).collect();
    }
    HOST.with(|cell| {
        if let Some(host) = cell.borrow_mut().as_mut()
            && host.console.len() < MAX_CONSOLE_ENTRIES
        {
            host.console.push((level, message));
        }
    });
    Ok(JsValue::undefined())
}

fn native_record_test(
    _this: &JsValue,
    args: &[JsValue],
    context: &mut Context,
) -> JsResult<JsValue> {
    let name = arg_string(args, 0, context);
    let passed = args.get(1).is_some_and(JsValue::to_boolean);
    let error = arg_string(args, 2, context);
    let duration = args
        .get(3)
        .and_then(JsValue::as_number)
        .unwrap_or(0.0)
        .clamp(0.0, f64::from(u32::MAX)) as u32;
    HOST.with(|cell| {
        if let Some(host) = cell.borrow_mut().as_mut() {
            host.tests.push(RawTest {
                name,
                passed,
                error,
                duration_ms: duration,
            });
        }
    });
    Ok(JsValue::undefined())
}

fn native_flush(_this: &JsValue, args: &[JsValue], context: &mut Context) -> JsResult<JsValue> {
    let payload = arg_string(args, 0, context);
    let payload = serde_json::from_str::<FlushPayload>(&payload)
        .map_err(|error| js_error(format!("invalid script state: {error}")))?;
    HOST.with(|cell| {
        if let Some(host) = cell.borrow_mut().as_mut() {
            host.request.method = payload.request.method;
            host.request.url = payload.request.url;
            host.request.headers = payload.request.headers;
            host.scopes.environment = from_map(&payload.scopes.environment);
            host.scopes.collection = from_map(&payload.scopes.collection);
            host.scopes.globals = from_map(&payload.scopes.globals);
            host.scopes.runtime = from_map(&payload.scopes.runtime);
        }
    });
    Ok(JsValue::undefined())
}

fn native_send_request(
    _this: &JsValue,
    args: &[JsValue],
    context: &mut Context,
) -> JsResult<JsValue> {
    let payload = arg_string(args, 0, context);
    let payload = serde_json::from_str::<SendPayload>(&payload)
        .map_err(|error| js_error(format!("invalid pm.sendRequest payload: {error}")))?;

    let (bridge, remaining) = HOST.with(|cell| {
        let mut cell = cell.borrow_mut();
        let Some(host) = cell.as_mut() else {
            return Err(js_error("script host is unavailable"));
        };
        if !host.allow_send {
            return Err(js_error("pm.sendRequest is disabled in Settings → Scripts"));
        }
        if host.send_count >= MAX_SENDS {
            return Err(js_error("pm.sendRequest limit of 10 calls reached"));
        }
        let remaining = remaining_ms(host.started, host.timeout);
        if remaining == 0 {
            return Err(js_error("Script timed out before pm.sendRequest"));
        }
        host.send_count += 1;
        Ok((host.bridge.clone(), remaining))
    })?;

    let response = bridge(ScriptAuxRequest {
        url: payload.url,
        method: payload.method,
        headers: payload.headers,
        body: payload.body,
        timeout_ms: remaining,
    })
    .map_err(js_error)?;
    let encoded = serde_json::to_string(&response)
        .map_err(|error| js_error(format!("cannot encode response: {error}")))?;
    Ok(JsString::from(encoded).into())
}

fn arg_string(args: &[JsValue], index: usize, context: &mut Context) -> String {
    args.get(index)
        .cloned()
        .unwrap_or_else(JsValue::undefined)
        .to_string(context)
        .map(|value| value.to_std_string_escaped())
        .unwrap_or_default()
}

fn js_error(message: impl Into<String>) -> boa_engine::JsError {
    JsNativeError::error().with_message(message.into()).into()
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct FlushPayload {
    request: FlushRequest,
    scopes: FlushScopes,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct FlushRequest {
    method: String,
    url: String,
    #[serde(default)]
    headers: Vec<ScriptHeader>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct FlushScopes {
    #[serde(default)]
    environment: BTreeMap<String, serde_json::Value>,
    #[serde(default)]
    collection: BTreeMap<String, serde_json::Value>,
    #[serde(default)]
    globals: BTreeMap<String, serde_json::Value>,
    #[serde(default)]
    runtime: BTreeMap<String, serde_json::Value>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SendPayload {
    url: String,
    method: String,
    #[serde(default)]
    headers: Vec<ScriptHeader>,
    body: Option<String>,
}
