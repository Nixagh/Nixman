import type { AuthDraft } from "./auth";
import type { BodyEntryRow, RawLanguage } from "./body";
import type { RequestSettings_Serialize } from "./ipc/bindings";
import type { BodyMode } from "./requestTypes";
import type { KeyValueRow } from "./rows";
import { buildUrlWithParams } from "./url";
import type { ScopeVariable } from "./variables";

export type CurlGenerateInput = {
  method: string;
  url: string;
  params: KeyValueRow[];
  headers: KeyValueRow[];
  bodyMode: BodyMode;
  bodyText: string;
  bodyLanguage: RawLanguage;
  bodyEntries: BodyEntryRow[];
  binaryPath: string;
  graphqlQuery: string;
  graphqlVariables: string;
  graphqlOperationName: string;
  auth: AuthDraft;
  settings: RequestSettings_Serialize;
  variables: ScopeVariable[];
};

function shellQuote(value: string): string {
  return `'${value.replace(/'/g, "'\\''")}'`;
}

function tokenPattern(token: string): RegExp {
  return new RegExp(`\\{\\{\\s*${token.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*\\}\\}`, "g");
}

function substitute(text: string, variables: ScopeVariable[]): string {
  let output = text;
  for (const variable of variables) {
    output = output.replace(tokenPattern(variable.key), variable.value);
  }
  return output;
}

function hasHeader(headers: Array<{ key: string; value: string }>, key: string) {
  return headers.some(
    (header) => header.key.toLowerCase() === key.toLowerCase(),
  );
}

function contentLanguageType(language: RawLanguage): string {
  switch (language) {
    case "json":
      return "application/json";
    case "xml":
      return "application/xml";
    case "html":
      return "text/html";
    default:
      return "text/plain";
  }
}

function graphqlPayload(input: CurlGenerateInput): string {
  let variables: unknown = undefined;
  if (input.graphqlVariables.trim()) {
    try {
      variables = JSON.parse(input.graphqlVariables);
    } catch {
      variables = undefined;
    }
  }
  return JSON.stringify(
    {
      query: input.graphqlQuery,
      variables,
      operationName: input.graphqlOperationName || undefined,
    },
    null,
    2,
  );
}

export function generateCurl(input: CurlGenerateInput): string {
  const url = substitute(buildUrlWithParams(input.url, input.params), input.variables);
  const headers = input.headers
    .filter((header) => header.enabled && header.key.trim() !== "")
    .map((header) => ({
      key: header.key.trim(),
      value: substitute(header.value, input.variables),
    }));
  const lines = [`curl --request ${input.method}`, `  --url ${shellQuote(url)}`];

  if (input.auth.type === "bearer" && input.auth.token) {
    if (!hasHeader(headers, "authorization")) {
      headers.push({
        key: "Authorization",
        value: `Bearer ${substitute(input.auth.token, input.variables)}`,
      });
    }
  } else if (input.auth.type === "apiKey" && input.auth.key) {
    if (input.auth.in === "query") {
      lines[1] = `  --url ${shellQuote(
        `${url}${url.includes("?") ? "&" : "?"}${encodeURIComponent(
          input.auth.key,
        )}=${encodeURIComponent(substitute(input.auth.value, input.variables))}`,
      )}`;
    } else if (!hasHeader(headers, input.auth.key)) {
      headers.push({
        key: input.auth.key,
        value: substitute(input.auth.value, input.variables),
      });
    }
  }

  const hasBody =
    input.bodyMode !== "none" &&
    (input.bodyMode !== "raw" || input.bodyText.trim() !== "");
  if (hasBody && input.bodyMode !== "formData" && input.bodyMode !== "binary") {
    const contentType =
      input.bodyMode === "graphql" || input.bodyMode === "raw"
        ? input.bodyMode === "graphql"
          ? "application/json"
          : contentLanguageType(input.bodyLanguage)
        : "application/x-www-form-urlencoded";
    if (!hasHeader(headers, "content-type")) {
      headers.unshift({ key: "Content-Type", value: contentType });
    }
  }

  for (const header of headers) {
    lines.push(`  --header ${shellQuote(`${header.key}: ${header.value}`)}`);
  }

  if (input.auth.type === "basic") {
    lines.push(
      `  --user ${shellQuote(
        `${substitute(input.auth.username, input.variables)}:${substitute(
          input.auth.password,
          input.variables,
        )}`,
      )}`,
    );
  }

  if (input.settings.followRedirects) {
    lines.splice(1, 0, "  --location");
  }
  if (!input.settings.verifyTls) {
    lines.splice(1, 0, "  --insecure");
  }
  if (input.settings.timeoutMs && input.settings.timeoutMs !== 30_000) {
    lines.splice(1, 0, `  --max-time ${input.settings.timeoutMs / 1000}`);
  }

  if (input.bodyMode === "raw" && input.bodyText.trim()) {
    lines.push(
      `  --data-raw ${shellQuote(substitute(input.bodyText, input.variables))}`,
    );
  } else if (input.bodyMode === "graphql") {
    lines.push(`  --data-raw ${shellQuote(graphqlPayload(input))}`);
  } else if (input.bodyMode === "urlencoded") {
    for (const row of input.bodyEntries) {
      if (!row.enabled || row.key.trim() === "") {
        continue;
      }
      lines.push(
        `  --data-urlencode ${shellQuote(
          `${row.key}=${substitute(row.value, input.variables)}`,
        )}`,
      );
    }
  } else if (input.bodyMode === "formData") {
    for (const row of input.bodyEntries) {
      if (!row.enabled || row.key.trim() === "") {
        continue;
      }
      lines.push(
        `  --form ${shellQuote(
          row.type === "file"
            ? `${row.key}=@${row.value}`
            : `${row.key}=${substitute(row.value, input.variables)}`,
        )}`,
      );
    }
  } else if (input.bodyMode === "binary" && input.binaryPath.trim()) {
    lines.push(`  --data-binary ${shellQuote(`@${input.binaryPath}`)}`);
  }

  return lines.join(" \\\n");
}
