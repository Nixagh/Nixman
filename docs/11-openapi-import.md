# 11 — OpenAPI / Swagger Import

Nixman can import local OpenAPI and Swagger documents through the same **Import**
dialog used for Postman files. JSON and YAML are supported.

## 1. Supported documents

| Document | Versions |
|---|---|
| OpenAPI | 3.0.x, 3.1.x |
| Swagger | 2.0 |
| Format | JSON, YAML |

Import is local-only: Nixman reads the selected file, converts it to a collection
and never executes scripts or fetches remote `$ref`s.

## 2. Mapping

| Spec | Nixman |
|---|---|
| `info.title` / `info.description` | Collection name / description |
| First `servers[].url` or Swagger `scheme/host/basePath` | Collection variable `baseUrl` |
| Tags | Folder names (first tag per operation); tag descriptions become folder descriptions |
| Operation (`get`, `post`, `put`, `patch`, `delete`, `head`, `options`, `trace`) | Request with method, summary/operationId as name |
| Query parameters | Query rows; required/example values enabled |
| Header parameters | Header rows |
| Path parameters `{id}` | `{{id}}` tokens + collection variables with example/default values |
| Cookie parameters | Warning; not imported |
| OpenAPI `requestBody` JSON | Raw JSON body generated from schema examples/defaults/enums |
| `application/x-www-form-urlencoded` | URL-encoded rows |
| `multipart/form-data` | Form-data rows; `format: binary` becomes a file row |
| Swagger `body` parameter | Raw JSON body |
| Swagger `formData` parameters | Form-data rows |
| `$ref` inside the document | Resolved recursively with cycle/depth limits |
| Schema `example`, `default`, `enum`, `allOf`, `oneOf`, `anyOf` | Example body generation |
| Security: HTTP Basic/Bearer, Swagger basic, API key | Collection auth |
| `security` on an operation | Warning; document-level auth is used |

## 3. Warnings

The import report returns structured warnings such as:

- `OPENAPI_AUTH_UNSUPPORTED` — OAuth2/OpenID or unsupported HTTP scheme.
- `OPENAPI_EXTERNAL_REF` / `OPENAPI_REF_MISSING` — external or missing `$ref`.
- `OPENAPI_MULTIPLE_SERVERS` — only the first server is used.
- `OPENAPI_BASE_URL_MISSING` — fill the generated `baseUrl` variable before sending.
- `OPENAPI_BODY_UNSUPPORTED` — unsupported request body content type.
- `OPENAPI_COOKIE_PARAM` — cookie parameters are skipped.
- `OPENAPI_SECURITY_OVERRIDE` — per-operation security is not applied.
- `OPENAPI_CALLBACKS`, `OPENAPI_WEBHOOKS`, `OPENAPI_LIMIT` — unsupported or
  truncated parts.

## 4. Limits & security

- Import file ≤ 50MB.
- At most 5,000 operations.
- Schema generation depth ≤ 20; object properties capped at 200 per object.
- Remote/external references are never fetched.
- Imported scripts, examples or callbacks are not executed.
- Generated credentials are empty placeholders; the user fills secrets in the
  environment/collection editors.

## 5. Testing

Fixtures live under `crates/nixman-core/tests/fixtures/openapi/`:
`petstore.json` (OpenAPI 3 with refs, path/query/header params, bearer auth),
`swagger.yaml` (Swagger 2 YAML with body/formData and API key), and `oauth.yaml`
(unsupported OAuth warning). Integration tests are in
`crates/nixman-core/tests/openapi_import.rs`.
