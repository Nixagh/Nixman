//! Variable resolution: `{{var}}` substitution, dynamic variables and scopes.

use std::{
    collections::{HashMap, HashSet},
    time::{SystemTime, UNIX_EPOCH},
};

use time::{OffsetDateTime, format_description::well_known::Rfc3339};
use uuid::Uuid;

use crate::model::{HeaderEntry, RequestBody, RequestSpec};

/// Resolve a template using the supplied variables and dynamic `{{$...}}` values.
///
/// Unknown tokens are left untouched and returned once in the missing list.
pub fn resolve_template(
    template: &str,
    variables: &HashMap<String, String>,
) -> (String, Vec<String>) {
    let mut output = String::with_capacity(template.len());
    let mut missing = Vec::new();
    let mut seen_missing = HashSet::new();
    let mut cursor = 0usize;

    while let Some(start) = template[cursor..].find("{{") {
        let start = cursor + start;
        output.push_str(&template[cursor..start]);

        let Some(end) = template[start + 2..].find("}}") else {
            output.push_str(&template[start..]);
            return (output, missing);
        };
        let end = start + 2 + end;
        let token = template[start + 2..end].trim();

        if token.is_empty() {
            output.push_str(&template[start..end + 2]);
            cursor = end + 2;
            continue;
        }

        if let Some(value) = dynamic_value(token) {
            output.push_str(&value);
        } else if let Some(value) = variables.get(token) {
            output.push_str(value);
        } else {
            output.push_str(&template[start..end + 2]);
            if seen_missing.insert(token.to_owned()) {
                missing.push(token.to_owned());
            }
        }

        cursor = end + 2;
    }

    output.push_str(&template[cursor..]);
    (output, missing)
}

/// Resolve every templated field of a request; returns the missing variable names.
pub fn resolve_spec(
    mut spec: RequestSpec,
    variables: &[HeaderEntry],
) -> (RequestSpec, Vec<String>) {
    let values: HashMap<String, String> = variables
        .iter()
        .filter(|entry| entry.enabled && !entry.key.trim().is_empty())
        .map(|entry| (entry.key.trim().to_owned(), entry.value.clone()))
        .collect();

    let mut missing = Vec::new();
    let mut record = |tokens: Vec<String>| {
        for token in tokens {
            if !missing.contains(&token) {
                missing.push(token);
            }
        }
    };

    let (url, tokens) = resolve_template(&spec.url, &values);
    spec.url = url;
    record(tokens);

    for entry in spec.query.iter_mut().filter(|entry| entry.enabled) {
        let (key, tokens) = resolve_template(&entry.key, &values);
        entry.key = key;
        record(tokens);
        let (value, tokens) = resolve_template(&entry.value, &values);
        entry.value = value;
        record(tokens);
    }

    for header in spec.headers.iter_mut().filter(|header| header.enabled) {
        let (key, tokens) = resolve_template(&header.key, &values);
        header.key = key;
        record(tokens);
        let (value, tokens) = resolve_template(&header.value, &values);
        header.value = value;
        record(tokens);
    }

    match &mut spec.body {
        RequestBody::None => {}
        RequestBody::Raw { content, .. } => {
            let (resolved, tokens) = resolve_template(content, &values);
            *content = resolved;
            record(tokens);
        }
        RequestBody::Urlencoded { entries } => {
            for entry in entries.iter_mut().filter(|entry| entry.enabled) {
                let (resolved, tokens) = resolve_template(&entry.key, &values);
                entry.key = resolved;
                record(tokens);
                let (resolved, tokens) = resolve_template(&entry.value, &values);
                entry.value = resolved;
                record(tokens);
            }
        }
        RequestBody::FormData { entries } => {
            for entry in entries.iter_mut().filter(|entry| entry.enabled) {
                let (resolved, tokens) = resolve_template(&entry.key, &values);
                entry.key = resolved;
                record(tokens);
                let (resolved, tokens) = resolve_template(&entry.value, &values);
                entry.value = resolved;
                record(tokens);
            }
        }
        RequestBody::Binary { file_path } => {
            let (resolved, tokens) = resolve_template(file_path, &values);
            *file_path = resolved;
            record(tokens);
        }
        RequestBody::Graphql {
            query,
            variables,
            operation_name,
        } => {
            let (resolved, tokens) = resolve_template(query, &values);
            *query = resolved;
            record(tokens);
            let (resolved, tokens) = resolve_template(variables, &values);
            *variables = resolved;
            record(tokens);
            let (resolved, tokens) = resolve_template(operation_name, &values);
            *operation_name = resolved;
            record(tokens);
        }
    }

    for field in [
        &mut spec.auth.username,
        &mut spec.auth.password,
        &mut spec.auth.token,
        &mut spec.auth.key,
        &mut spec.auth.value,
    ]
    .into_iter()
    .flatten()
    {
        let (resolved, tokens) = resolve_template(field, &values);
        *field = resolved;
        record(tokens);
    }

    if let Some(config) = &mut spec.auth.oauth2 {
        for field in [
            &mut config.authorization_url,
            &mut config.token_url,
            &mut config.client_id,
        ] {
            let (resolved, tokens) = resolve_template(field, &values);
            *field = resolved;
            record(tokens);
        }
        for scope in &mut config.scopes {
            let (resolved, tokens) = resolve_template(scope, &values);
            *scope = resolved;
            record(tokens);
        }
        if let Some(audience) = &mut config.audience {
            let (resolved, tokens) = resolve_template(audience, &values);
            *audience = resolved;
            record(tokens);
        }
    }

    (spec, missing)
}

fn dynamic_value(token: &str) -> Option<String> {
    match token {
        "$uuid" | "$guid" => Some(Uuid::new_v4().to_string()),
        "$timestamp" => SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .ok()
            .map(|duration| duration.as_secs().to_string()),
        "$isoTimestamp" => Some(
            OffsetDateTime::now_utc()
                .format(&Rfc3339)
                .unwrap_or_else(|_| OffsetDateTime::now_utc().to_string()),
        ),
        "$randomInt" => Some((Uuid::new_v4().as_u128() % 1_000).to_string()),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::{HeaderEntry, RequestBody, RequestSpec};

    fn vars(pairs: &[(&str, &str)]) -> Vec<HeaderEntry> {
        pairs
            .iter()
            .map(|(key, value)| HeaderEntry {
                key: (*key).to_owned(),
                value: (*value).to_owned(),
                enabled: true,
                secret_ref: None,
            })
            .collect()
    }

    #[test]
    fn substitutes_values_and_reports_missing_tokens() {
        let values = HashMap::from([
            ("baseUrl".to_owned(), "https://api.test".to_owned()),
            ("token".to_owned(), "abc".to_owned()),
        ]);

        let (resolved, missing) =
            resolve_template("{{baseUrl}}/users/{{id}}?t={{token}}&again={{id}}", &values);

        assert_eq!(resolved, "https://api.test/users/{{id}}?t=abc&again={{id}}");
        assert_eq!(missing, vec!["id".to_owned()]);
    }

    #[test]
    fn resolves_dynamic_variables() {
        let values = HashMap::new();
        let (resolved, missing) = resolve_template(
            "{{$uuid}}|{{$timestamp}}|{{$isoTimestamp}}|{{$randomInt}}",
            &values,
        );
        assert!(missing.is_empty());

        let parts: Vec<&str> = resolved.split('|').collect();
        assert!(Uuid::parse_str(parts[0]).is_ok());
        assert!(parts[1].parse::<u64>().is_ok());
        assert!(parts[2].contains('T'));
        assert!(parts[3].parse::<u32>().is_ok());
    }

    #[test]
    fn resolves_url_headers_and_body() {
        let spec = RequestSpec {
            method: "POST".to_owned(),
            url: "{{baseUrl}}/users".to_owned(),
            query: vec![HeaderEntry {
                key: "tenant".to_owned(),
                value: "{{tenant}}".to_owned(),
                enabled: true,
                secret_ref: None,
            }],
            headers: vec![HeaderEntry {
                key: "Authorization".to_owned(),
                value: "Bearer {{token}}".to_owned(),
                enabled: true,
                secret_ref: None,
            }],
            body: RequestBody::Raw {
                content: r#"{"tenant":"{{tenant}}"}"#.to_owned(),
                language: "json".to_owned(),
            },
            auth: crate::model::Auth::default(),
            network: crate::model::NetworkOptions::default(),
            timeout_ms: 30_000,
        };

        let (resolved, missing) = resolve_spec(
            spec,
            &vars(&[
                ("baseUrl", "https://api.test"),
                ("token", "abc"),
                ("tenant", "acme"),
            ]),
        );

        assert!(missing.is_empty());
        assert_eq!(resolved.url, "https://api.test/users");
        assert_eq!(resolved.query[0].key, "tenant");
        assert_eq!(resolved.query[0].value, "acme");
        assert_eq!(resolved.headers[0].value, "Bearer abc");
        assert_eq!(
            resolved.body,
            RequestBody::Raw {
                content: r#"{"tenant":"acme"}"#.to_owned(),
                language: "json".to_owned(),
            }
        );
    }

    #[test]
    fn resolves_auth_fields() {
        let spec = RequestSpec {
            method: "GET".to_owned(),
            url: "https://api.test".to_owned(),
            query: Vec::new(),
            headers: Vec::new(),
            body: RequestBody::None,
            auth: crate::model::Auth {
                kind: "basic".to_owned(),
                username: Some("{{user}}".to_owned()),
                password: Some("{{password}}".to_owned()),
                ..crate::model::Auth::default()
            },
            network: crate::model::NetworkOptions::default(),
            timeout_ms: 30_000,
        };

        let (resolved, missing) =
            resolve_spec(spec, &vars(&[("user", "alice"), ("password", "s3cret")]));

        assert!(missing.is_empty());
        assert_eq!(resolved.auth.username.as_deref(), Some("alice"));
        assert_eq!(resolved.auth.password.as_deref(), Some("s3cret"));
    }

    #[test]
    fn disabled_variables_are_ignored() {
        let mut entries = vars(&[("token", "abc")]);
        entries[0].enabled = false;
        let (resolved, missing) = resolve_spec(
            RequestSpec {
                method: "GET".to_owned(),
                url: "https://x/{{token}}".to_owned(),
                query: Vec::new(),
                headers: Vec::new(),
                body: RequestBody::None,
                auth: crate::model::Auth::default(),
                network: crate::model::NetworkOptions::default(),
                timeout_ms: 30_000,
            },
            &entries,
        );
        assert_eq!(resolved.url, "https://x/{{token}}");
        assert_eq!(missing, vec!["token".to_owned()]);
    }
}
