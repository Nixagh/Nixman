#[cfg(test)]
use std::collections::HashMap;

use crate::model::{Auth, Collection, Environment, Folder, Item, Variable};

use crate::{
    error::{CoreError, CoreResult},
    model::HeaderEntry,
    script::ScriptScopes,
};

pub const KEYCHAIN_SERVICE: &str = "dev.nixman.app";

pub trait SecretStore: Send + Sync {
    fn set(&self, account: &str, value: &str) -> CoreResult<()>;
    fn get(&self, account: &str) -> CoreResult<Option<String>>;
    fn delete(&self, account: &str) -> CoreResult<()>;
}

pub struct OsSecretStore;

impl OsSecretStore {
    pub fn new() -> Self {
        Self
    }
}

impl Default for OsSecretStore {
    fn default() -> Self {
        Self::new()
    }
}

impl SecretStore for OsSecretStore {
    fn set(&self, account: &str, value: &str) -> CoreResult<()> {
        let entry = keyring::Entry::new(KEYCHAIN_SERVICE, account)
            .map_err(|_| CoreError::Keychain("OS keychain is unavailable".to_owned()))?;
        entry
            .set_secret(value.as_bytes())
            .map_err(|_| CoreError::Keychain("could not write to OS keychain".to_owned()))
    }

    fn get(&self, account: &str) -> CoreResult<Option<String>> {
        let entry = keyring::Entry::new(KEYCHAIN_SERVICE, account)
            .map_err(|_| CoreError::Keychain("OS keychain is unavailable".to_owned()))?;
        match entry.get_secret() {
            Ok(value) => String::from_utf8(value)
                .map(Some)
                .map_err(|_| CoreError::Keychain("stored secret is not valid UTF-8".to_owned())),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(_) => Err(CoreError::Keychain(
                "could not read from OS keychain".to_owned(),
            )),
        }
    }

    fn delete(&self, account: &str) -> CoreResult<()> {
        let entry = keyring::Entry::new(KEYCHAIN_SERVICE, account)
            .map_err(|_| CoreError::Keychain("OS keychain is unavailable".to_owned()))?;
        match entry.delete_credential() {
            Ok(()) => Ok(()),
            Err(keyring::Error::NoEntry) => Ok(()),
            Err(_) => Err(CoreError::Keychain(
                "could not delete from OS keychain".to_owned(),
            )),
        }
    }
}

pub fn new_secret_ref() -> String {
    format!("nixman:{}", crate::model::new_id())
}

pub fn protect_variable(
    store: &dyn SecretStore,
    variable: &mut Variable,
    enabled: bool,
) -> CoreResult<()> {
    if !variable.secret {
        if let Some(reference) = variable.secret_ref.take() {
            store.delete(&reference)?;
        }
        return Ok(());
    }
    protect_secret(
        store,
        &mut variable.value,
        &mut variable.secret_ref,
        enabled,
    )
}

pub fn resolve_variable(store: &dyn SecretStore, variable: &mut Variable) -> CoreResult<()> {
    resolve_secret(store, &mut variable.value, &mut variable.secret_ref)
}

fn protect_secret(
    store: &dyn SecretStore,
    value: &mut String,
    reference: &mut Option<String>,
    enabled: bool,
) -> CoreResult<()> {
    if let Some(existing) = reference {
        if !value.is_empty() {
            store.set(existing, value)?;
            value.clear();
        }
        return Ok(());
    }
    if enabled && !value.is_empty() {
        let created = new_secret_ref();
        store.set(&created, value)?;
        value.clear();
        *reference = Some(created);
    }
    Ok(())
}

fn resolve_secret(
    store: &dyn SecretStore,
    value: &mut String,
    reference: &mut Option<String>,
) -> CoreResult<()> {
    let Some(reference) = reference else {
        return Ok(());
    };
    let stored = store
        .get(reference)?
        .ok_or_else(|| CoreError::Keychain("secret reference was not found".to_owned()))?;
    *value = stored;
    Ok(())
}

fn auth_field(kind: &str) -> Option<&'static str> {
    match kind.to_ascii_lowercase().as_str() {
        "basic" => Some("password"),
        "bearer" => Some("token"),
        "apikey" => Some("value"),
        _ => None,
    }
}

pub fn protect_auth(store: &dyn SecretStore, auth: &mut Auth, enabled: bool) -> CoreResult<()> {
    let field = auth_field(&auth.kind);
    if field != Some("password") {
        if let Some(reference) = auth.password_ref.take() {
            store.delete(&reference)?;
        }
        auth.password = None;
    }
    if field != Some("token") {
        if let Some(reference) = auth.token_ref.take() {
            store.delete(&reference)?;
        }
        auth.token = None;
    }
    if field != Some("value") {
        if let Some(reference) = auth.value_ref.take() {
            store.delete(&reference)?;
        }
        auth.value = None;
    }

    match field {
        Some("password") => {
            let mut value = auth.password.take().unwrap_or_default();
            protect_secret(store, &mut value, &mut auth.password_ref, enabled)?;
            if !value.is_empty() {
                auth.password = Some(value);
            }
        }
        Some("token") => {
            let mut value = auth.token.take().unwrap_or_default();
            protect_secret(store, &mut value, &mut auth.token_ref, enabled)?;
            if !value.is_empty() {
                auth.token = Some(value);
            }
        }
        Some("value") => {
            let mut value = auth.value.take().unwrap_or_default();
            protect_secret(store, &mut value, &mut auth.value_ref, enabled)?;
            if !value.is_empty() {
                auth.value = Some(value);
            }
        }
        _ => {}
    }
    Ok(())
}

pub fn resolve_auth(store: &dyn SecretStore, auth: &mut Auth) -> CoreResult<()> {
    let field = auth_field(&auth.kind);
    if field == Some("password") {
        let mut value = auth.password.clone().unwrap_or_default();
        resolve_secret(store, &mut value, &mut auth.password_ref)?;
        auth.password = Some(value);
    }
    if field == Some("token") {
        let mut value = auth.token.clone().unwrap_or_default();
        resolve_secret(store, &mut value, &mut auth.token_ref)?;
        auth.token = Some(value);
    }
    if field == Some("value") {
        let mut value = auth.value.clone().unwrap_or_default();
        resolve_secret(store, &mut value, &mut auth.value_ref)?;
        auth.value = Some(value);
    }
    Ok(())
}

pub fn protect_collection(
    store: &dyn SecretStore,
    collection: &mut Collection,
    enabled: bool,
) -> CoreResult<()> {
    for variable in &mut collection.variables {
        protect_variable(store, variable, enabled)?;
    }
    protect_auth(store, &mut collection.auth, enabled)?;
    protect_items(store, &mut collection.items, enabled)
}

pub fn resolve_collection(store: &dyn SecretStore, collection: &mut Collection) -> CoreResult<()> {
    for variable in &mut collection.variables {
        resolve_variable(store, variable)?;
    }
    resolve_auth(store, &mut collection.auth)?;
    resolve_items(store, &mut collection.items)
}

fn protect_items(store: &dyn SecretStore, items: &mut [Item], enabled: bool) -> CoreResult<()> {
    for item in items {
        match item {
            Item::Folder(folder) => protect_folder(store, folder, enabled)?,
            Item::Request(request) => {
                protect_auth(store, &mut request.auth, enabled)?;
                protect_headers(store, &mut request.headers, enabled)?;
                protect_headers(store, &mut request.url.query, enabled)?;
                if let crate::model::RequestBody::Urlencoded { entries } = &mut request.body {
                    protect_headers(store, entries, enabled)?;
                }
            }
        }
    }
    Ok(())
}

fn protect_headers(
    store: &dyn SecretStore,
    entries: &mut [HeaderEntry],
    enabled: bool,
) -> CoreResult<()> {
    for entry in entries {
        if entry.secret_ref.is_some() {
            protect_secret(store, &mut entry.value, &mut entry.secret_ref, enabled)?;
        }
    }
    Ok(())
}

fn protect_folder(store: &dyn SecretStore, folder: &mut Folder, enabled: bool) -> CoreResult<()> {
    for variable in &mut folder.variables {
        protect_variable(store, variable, enabled)?;
    }
    protect_auth(store, &mut folder.auth, enabled)?;
    protect_items(store, &mut folder.items, enabled)
}

fn resolve_items(store: &dyn SecretStore, items: &mut [Item]) -> CoreResult<()> {
    for item in items {
        match item {
            Item::Folder(folder) => resolve_folder(store, folder)?,
            Item::Request(request) => resolve_auth(store, &mut request.auth)?,
        }
    }
    Ok(())
}

fn resolve_folder(store: &dyn SecretStore, folder: &mut Folder) -> CoreResult<()> {
    for variable in &mut folder.variables {
        resolve_variable(store, variable)?;
    }
    resolve_auth(store, &mut folder.auth)?;
    resolve_items(store, &mut folder.items)
}

pub fn protect_environment(
    store: &dyn SecretStore,
    environment: &mut Environment,
    enabled: bool,
) -> CoreResult<()> {
    for variable in &mut environment.values {
        protect_variable(store, variable, enabled)?;
    }
    Ok(())
}

pub fn resolve_environment(
    store: &dyn SecretStore,
    environment: &mut Environment,
) -> CoreResult<()> {
    for variable in &mut environment.values {
        resolve_variable(store, variable)?;
    }
    Ok(())
}

pub fn protect_globals(
    store: &dyn SecretStore,
    variables: &mut [Variable],
    enabled: bool,
) -> CoreResult<()> {
    for variable in variables {
        protect_variable(store, variable, enabled)?;
    }
    Ok(())
}

pub fn resolve_globals(store: &dyn SecretStore, variables: &mut [Variable]) -> CoreResult<()> {
    for variable in variables {
        resolve_variable(store, variable)?;
    }
    Ok(())
}

pub fn resolve_variable_entries(
    store: &dyn SecretStore,
    entries: &mut [HeaderEntry],
) -> CoreResult<Vec<String>> {
    let mut secrets = Vec::new();
    for entry in entries {
        if let Some(reference) = &entry.secret_ref {
            let value = store
                .get(reference)?
                .ok_or_else(|| CoreError::Keychain("secret reference was not found".to_owned()))?;
            if !value.is_empty() {
                secrets.push(value.clone());
            }
            entry.value = value;
        }
    }
    Ok(secrets)
}

pub fn resolve_script_scopes(store: &dyn SecretStore, scopes: &mut ScriptScopes) -> CoreResult<()> {
    for scope in [
        &mut scopes.environment,
        &mut scopes.collection,
        &mut scopes.globals,
        &mut scopes.runtime,
    ] {
        for variable in scope {
            if let Some(reference) = &variable.secret_ref {
                variable.value = store.get(reference)?.ok_or_else(|| {
                    CoreError::Keychain("secret reference was not found".to_owned())
                })?;
            }
        }
    }
    Ok(())
}

pub fn restore_script_scopes(resolved: &ScriptScopes, output: &mut ScriptScopes) -> CoreResult<()> {
    for (input_scope, output_scope) in [
        (&resolved.environment, &mut output.environment),
        (&resolved.collection, &mut output.collection),
        (&resolved.globals, &mut output.globals),
        (&resolved.runtime, &mut output.runtime),
    ] {
        let protected_values: Vec<&str> = input_scope
            .iter()
            .filter(|variable| variable.secret_ref.is_some())
            .map(|variable| variable.value.as_str())
            .filter(|value| !value.is_empty())
            .collect();
        for variable in output_scope.iter() {
            if variable.secret_ref.is_none() && protected_values.contains(&variable.value.as_str())
            {
                return Err(CoreError::Validation(
                    "scripts cannot copy OS-keychain secrets into unprotected variables".to_owned(),
                ));
            }
        }
        for variable in output_scope {
            let Some(input) = input_scope
                .iter()
                .find(|candidate| candidate.key == variable.key)
            else {
                continue;
            };
            let Some(reference) = &input.secret_ref else {
                continue;
            };
            if variable.secret_ref.as_ref() != Some(reference) || variable.value != input.value {
                return Err(CoreError::Validation(
                    "scripts cannot modify OS-keychain secrets".to_owned(),
                ));
            }
            variable.value.clear();
            variable.secret_ref = Some(reference.clone());
        }
    }
    Ok(())
}

pub fn redact_collection_secrets(collection: &mut Collection) {
    for variable in &mut collection.variables {
        redact_variable(variable);
    }
    redact_auth(&mut collection.auth);
    redact_items(&mut collection.items);
}

pub fn redact_environment_secrets(environment: &mut Environment) {
    for variable in &mut environment.values {
        redact_variable(variable);
    }
}

pub fn redact_global_secrets(variables: &mut [Variable]) {
    for variable in variables {
        redact_variable(variable);
    }
}

fn redact_variable(variable: &mut Variable) {
    if variable.secret_ref.is_some() {
        variable.value.clear();
    }
}

fn redact_auth(auth: &mut Auth) {
    if auth.password_ref.is_some() {
        auth.password = None;
    }
    if auth.token_ref.is_some() {
        auth.token = None;
    }
    if auth.value_ref.is_some() {
        auth.value = None;
    }
}

fn redact_items(items: &mut [Item]) {
    for item in items {
        match item {
            Item::Folder(folder) => {
                for variable in &mut folder.variables {
                    redact_variable(variable);
                }
                redact_auth(&mut folder.auth);
                redact_items(&mut folder.items);
            }
            Item::Request(request) => {
                redact_auth(&mut request.auth);
                redact_headers(&mut request.headers);
                redact_headers(&mut request.url.query);
                redact_body(&mut request.body);
            }
        }
    }
}

fn redact_headers(entries: &mut [HeaderEntry]) {
    for entry in entries {
        if entry.secret_ref.is_some() {
            entry.value.clear();
        }
    }
}

fn redact_body(body: &mut crate::model::RequestBody) {
    use crate::model::RequestBody;
    if let RequestBody::Urlencoded { entries } = body {
        redact_headers(entries);
    }
}

#[cfg(test)]
mod tests {
    use std::sync::Mutex;

    use super::*;
    use crate::model::{Collection, Request};

    #[derive(Default)]
    struct MemoryStore(Mutex<HashMap<String, String>>);

    impl SecretStore for MemoryStore {
        fn set(&self, account: &str, value: &str) -> CoreResult<()> {
            self.0
                .lock()
                .unwrap()
                .insert(account.to_owned(), value.to_owned());
            Ok(())
        }

        fn get(&self, account: &str) -> CoreResult<Option<String>> {
            Ok(self.0.lock().unwrap().get(account).cloned())
        }

        fn delete(&self, account: &str) -> CoreResult<()> {
            self.0.lock().unwrap().remove(account);
            Ok(())
        }
    }

    struct FailingStore;

    impl SecretStore for FailingStore {
        fn set(&self, _account: &str, _value: &str) -> CoreResult<()> {
            Err(CoreError::Keychain("unavailable".to_owned()))
        }

        fn get(&self, _account: &str) -> CoreResult<Option<String>> {
            Err(CoreError::Keychain("unavailable".to_owned()))
        }

        fn delete(&self, _account: &str) -> CoreResult<()> {
            Err(CoreError::Keychain("unavailable".to_owned()))
        }
    }

    #[test]
    fn protects_and_resolves_secret_variables() {
        let store = MemoryStore::default();
        let mut variable = Variable {
            key: "token".to_owned(),
            value: "secret".to_owned(),
            enabled: true,
            secret: true,
            secret_ref: None,
        };
        protect_variable(&store, &mut variable, true).unwrap();
        assert!(variable.value.is_empty());
        let reference = variable.secret_ref.clone().unwrap();
        resolve_variable(&store, &mut variable).unwrap();
        assert_eq!(variable.value, "secret");
        assert_eq!(variable.secret_ref.as_deref(), Some(reference.as_str()));
    }

    #[test]
    fn keychain_errors_fail_closed_without_clearing_values() {
        let mut variable = Variable {
            key: "token".to_owned(),
            value: "secret".to_owned(),
            enabled: true,
            secret: true,
            secret_ref: None,
        };
        assert!(protect_variable(&FailingStore, &mut variable, true).is_err());
        assert_eq!(variable.value, "secret");
        assert!(variable.secret_ref.is_none());
    }

    #[test]
    fn scripts_cannot_modify_or_copy_resolved_secrets() {
        let resolved = crate::script::ScriptScopes {
            environment: vec![crate::script::ScriptScopeVariable {
                key: "token".to_owned(),
                value: "secret".to_owned(),
                secret_ref: Some(new_secret_ref()),
            }],
            ..Default::default()
        };
        let mut copied = resolved.clone();
        copied.environment.push(crate::script::ScriptScopeVariable {
            key: "copy".to_owned(),
            value: "secret".to_owned(),
            secret_ref: None,
        });
        assert!(restore_script_scopes(&resolved, &mut copied).is_err());

        let mut renamed = resolved.clone();
        renamed.environment[0].key = "renamed".to_owned();
        renamed.environment[0].secret_ref = None;
        assert!(restore_script_scopes(&resolved, &mut renamed).is_err());

        let mut unchanged = resolved.clone();
        restore_script_scopes(&resolved, &mut unchanged).unwrap();
        assert!(unchanged.environment[0].value.is_empty());
        assert_eq!(
            unchanged.environment[0].secret_ref,
            resolved.environment[0].secret_ref
        );
    }

    #[test]
    fn protects_nested_collection_auth_and_variables() {
        let store = MemoryStore::default();
        let mut collection = Collection::new("Secure");
        collection.variables.push(Variable {
            key: "apiKey".to_owned(),
            value: "key".to_owned(),
            enabled: true,
            secret: true,
            secret_ref: None,
        });
        let mut request = Request::new("Request", "GET", "https://example.test");
        request.auth.kind = "bearer".to_owned();
        request.auth.token = Some("token".to_owned());
        collection.items.push(Item::Request(request));
        protect_collection(&store, &mut collection, true).unwrap();
        resolve_collection(&store, &mut collection).unwrap();
        assert_eq!(collection.variables[0].value, "key");
        let Item::Request(request) = &collection.items[0] else {
            panic!("request expected");
        };
        assert_eq!(request.auth.token.as_deref(), Some("token"));
    }
}
