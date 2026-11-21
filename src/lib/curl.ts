import { defaultAuth, type AuthDraft } from "./auth";
import { createBodyRow, type BodyEntryRow, type RawLanguage } from "./body";
import type { RequestSettings_Serialize } from "./ipc/bindings";
import type { BodyMode } from "./requestTypes";

export type ParsedCurl = {
  method: string;
  url: string;
  headers: Array<{ key: string; value: string }>;
  bodyMode: BodyMode;
  bodyText: string;
  bodyLanguage: RawLanguage;
  bodyEntries: BodyEntryRow[];
  auth: AuthDraft;
  settings: Partial<RequestSettings_Serialize>;
  warnings: string[];
};

export type CurlParseResult =
  | { ok: true; request: ParsedCurl }
  | { ok: false; error: string };

const NO_ARG_FLAGS = new Set([
  "-L",
  "--location",
  "-k",
  "--insecure",
  "--compressed",
  "-s",
  "--silent",
  "-S",
  "--show-error",
  "-i",
  "--include",
  "-v",
  "--verbose",
  "-f",
  "--fail",
  "-N",
  "--no-buffer",
  "-g",
  "--globoff",
  "-4",
  "--ipv4",
  "-6",
  "--ipv6",
  "--http1.0",
  "--http1.1",
  "--http2",
  "--http2-prior-knowledge",
  "--tlsv1.2",
  "--tlsv1.3",
]);

const VALUE_FLAGS = new Set([
  "-o",
  "--output",
  "-w",
  "--write-out",
  "--connect-timeout",
  "--retry",
  "--retry-delay",
  "--cacert",
  "--capath",
  "--cert",
  "--key",
  "--proxy",
  "-x",
  "--proxy-user",
  "-U",
  "--resolve",
  "--interface",
  "--limit-rate",
  "--max-redirs",
  "--range",
  "-r",
  "--upload-file",
  "-T",
  "--continue-at",
  "-C",
  "--config",
  "-K",
  "--dump-header",
  "-D",
  "--trace",
  "--trace-ascii",
  "--stderr",
  "--oauth2-bearer",
]);

const SHORT_VALUE_FLAGS = new Set(["X", "H", "d", "u", "F", "b", "A", "e", "x"]);

export function looksLikeCurl(text: string): boolean {
  return /^\s*(?:\$\s*)?curl(?:\.exe)?\s/i.test(text);
}

function tokenize(source: string): string[] {
  const normalized = source
    .replace(/\r\n/g, "\n")
    .replace(/\\\n/g, " ")
    .replace(/\^\n/g, " ")
    .replace(/`\n/g, " ")
    .replace(/\n/g, " ");
  const tokens: string[] = [];
  let current = "";
  let quote: "'" | '"' | null = null;
  let escaped = false;

  for (let index = 0; index < normalized.length; index += 1) {
    const char = normalized[index];
    if (char === undefined) {
      continue;
    }
    if (escaped) {
      current += char;
      escaped = false;
      continue;
    }
    if (char === "\\" && quote !== "'") {
      const next = normalized[index + 1];
      const escapable = quote
        ? next === '"' || next === "\\"
        : next !== undefined &&
          (/\s/.test(next) || next === '"' || next === "'" || next === "\\");
      if (escapable) {
        escaped = true;
      } else {
        current += "\\";
      }
      continue;
    }
    if (quote) {
      if (char === quote) {
        quote = null;
      } else {
        current += char;
      }
      continue;
    }
    if (char === "'" || char === '"') {
      quote = char;
      continue;
    }
    if (/\s/.test(char)) {
      if (current) {
        tokens.push(current);
        current = "";
      }
      continue;
    }
    current += char;
  }
  if (quote) {
    throw new Error("Unterminated quote in cURL command");
  }
  if (escaped) {
    current += "\\";
  }
  if (current) {
    tokens.push(current);
  }
  return tokens;
}

function headerValue(
  headers: Array<{ key: string; value: string }>,
  name: string,
): string {
  return (
    headers.find((header) => header.key.toLowerCase() === name.toLowerCase())
      ?.value ?? ""
  );
}

function upsertHeader(
  headers: Array<{ key: string; value: string }>,
  key: string,
  value: string,
) {
  const existing = headers.find(
    (header) => header.key.toLowerCase() === key.toLowerCase(),
  );
  if (existing) {
    existing.value = value;
  } else {
    headers.push({ key, value });
  }
}

function appendQuery(url: string, data: string): string {
  if (!data) {
    return url;
  }
  return `${url}${url.includes("?") ? "&" : "?"}${data}`;
}

function formEntry(value: string): BodyEntryRow {
  const equals = value.indexOf("=");
  const key = equals === -1 ? value : value.slice(0, equals);
  let raw = equals === -1 ? "" : value.slice(equals + 1);
  const file = raw.startsWith("@") || raw.startsWith("<");
  if (file) {
    raw = raw.slice(1).split(";")[0] ?? "";
  }
  return createBodyRow({
    key,
    value: raw,
    type: file ? "file" : "text",
  });
}

function urlencodedEntries(data: string): BodyEntryRow[] {
  return data
    .split("&")
    .filter((part) => part !== "")
    .map((part) => {
      const equals = part.indexOf("=");
      const key = equals === -1 ? part : part.slice(0, equals);
      const value = equals === -1 ? "" : part.slice(equals + 1);
      const decode = (input: string) => {
        try {
          return decodeURIComponent(input.replace(/\+/g, " "));
        } catch {
          return input;
        }
      };
      return createBodyRow({ key: decode(key), value: decode(value) });
    });
}

function rawLanguage(contentType: string, body: string): RawLanguage {
  if (contentType.includes("json")) {
    return "json";
  }
  if (contentType.includes("xml")) {
    return "xml";
  }
  if (contentType.includes("html")) {
    return "html";
  }
  if (!contentType) {
    const trimmed = body.trimStart();
    if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
      try {
        JSON.parse(body);
        return "json";
      } catch {
        return "text";
      }
    }
  }
  return "text";
}

export function parseCurl(source: string): CurlParseResult {
  if (!looksLikeCurl(source)) {
    return { ok: false, error: "Command must start with curl" };
  }
  let tokens: string[];
  try {
    tokens = tokenize(source);
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : String(error),
    };
  }
  tokens = tokens.filter((token) => token !== "$");
  if (!tokens[0] || !/^curl(?:\.exe)?$/i.test(tokens[0])) {
    return { ok: false, error: "Command must start with curl" };
  }

  let method = "";
  let url = "";
  let user = "";
  let oauthToken = "";
  let useGet = false;
  let head = false;
  let followRedirects: boolean | undefined;
  let verifyTls: boolean | undefined;
  let timeoutMs: number | undefined;
  const headers: Array<{ key: string; value: string }> = [];
  const dataParts: string[] = [];
  const forms: string[] = [];
  const warnings: string[] = [];

  for (let index = 1; index < tokens.length; index += 1) {
    let token = tokens[index];
    if (token === undefined) {
      continue;
    }
    let inlineValue: string | undefined;

    if (token.startsWith("--") && token.includes("=")) {
      const equals = token.indexOf("=");
      inlineValue = token.slice(equals + 1);
      token = token.slice(0, equals);
    } else if (
      token.startsWith("-") &&
      !token.startsWith("--") &&
      token.length > 2 &&
      SHORT_VALUE_FLAGS.has(token[1] ?? "")
    ) {
      inlineValue = token.slice(2);
      token = token.slice(0, 2);
    }
    const nextValue = () => {
      if (inlineValue !== undefined) {
        return inlineValue;
      }
      const next = tokens[index + 1];
      if (next === undefined) {
        return "";
      }
      index += 1;
      return next;
    };

    if (token === "-X" || token === "--request") {
      method = nextValue().toUpperCase();
    } else if (token === "-H" || token === "--header") {
      const header = nextValue();
      const colon = header.indexOf(":");
      if (colon > 0) {
        headers.push({
          key: header.slice(0, colon).trim(),
          value: header.slice(colon + 1).trim(),
        });
      }
    } else if (
      token === "-d" ||
      token === "--data" ||
      token === "--data-raw" ||
      token === "--data-binary" ||
      token === "--data-ascii" ||
      token === "--data-urlencode"
    ) {
      const value = nextValue();
      if (value.startsWith("@") && value !== "@-") {
        warnings.push(`File payload ${value} was kept as literal text`);
      }
      dataParts.push(value);
    } else if (token === "-F" || token === "--form") {
      forms.push(nextValue());
    } else if (token === "--json") {
      const value = nextValue();
      dataParts.push(value);
      if (!headerValue(headers, "content-type")) {
        upsertHeader(headers, "Content-Type", "application/json");
      }
      if (!headerValue(headers, "accept")) {
        upsertHeader(headers, "Accept", "application/json");
      }
    } else if (token === "-u" || token === "--user") {
      user = nextValue();
    } else if (token === "--oauth2-bearer") {
      oauthToken = nextValue();
    } else if (token === "-b" || token === "--cookie") {
      const value = nextValue();
      if (value.includes("=")) {
        upsertHeader(headers, "Cookie", value);
      } else {
        warnings.push(`Cookie file ${value} is not supported`);
      }
    } else if (token === "-A" || token === "--user-agent") {
      upsertHeader(headers, "User-Agent", nextValue());
    } else if (token === "-e" || token === "--referer") {
      upsertHeader(headers, "Referer", nextValue());
    } else if (token === "--url") {
      url = nextValue();
    } else if (token === "-G" || token === "--get") {
      useGet = true;
    } else if (token === "-I" || token === "--head") {
      head = true;
    } else if (token === "-L" || token === "--location") {
      followRedirects = true;
    } else if (token === "-k" || token === "--insecure") {
      verifyTls = false;
    } else if (token === "--max-time") {
      const seconds = Number(nextValue());
      if (Number.isFinite(seconds) && seconds > 0) {
        timeoutMs = Math.round(seconds * 1000);
      }
    } else if (token === "--compressed") {
      if (!headerValue(headers, "accept-encoding")) {
        upsertHeader(headers, "Accept-Encoding", "gzip, deflate, br");
      }
    } else if (
      token.startsWith("-") &&
      !token.startsWith("--") &&
      token.length > 2 &&
      [...token.slice(1)].every((char) => "sSLkivfNg46".includes(char))
    ) {
      for (const char of token.slice(1)) {
        if (char === "L") {
          followRedirects = true;
        } else if (char === "k") {
          verifyTls = false;
        }
      }
    } else if (token.startsWith("-") && token.length > 1) {
      if (NO_ARG_FLAGS.has(token)) {
        continue;
      }
      if (VALUE_FLAGS.has(token)) {
        nextValue();
        warnings.push(`Unsupported option ${token} was ignored`);
        continue;
      }
      warnings.push(`Unsupported option ${token} was ignored`);
    } else if (!url) {
      url = token;
    } else {
      warnings.push("Only the first URL was imported");
    }
  }

  if (!url.trim()) {
    return { ok: false, error: "cURL command has no URL" };
  }

  let data = dataParts.join("&");
  if (useGet && data) {
    url = appendQuery(url, data);
    data = "";
  }

  const contentType = headerValue(headers, "content-type").toLowerCase();
  let bodyMode: BodyMode = "none";
  let bodyText = "";
  let bodyLanguage: RawLanguage = "text";
  let bodyEntries: BodyEntryRow[] = [];

  if (forms.length > 0) {
    bodyMode = "formData";
    bodyEntries = forms.map(formEntry);
  } else if (data) {
    if (contentType.includes("x-www-form-urlencoded")) {
      bodyMode = "urlencoded";
      bodyEntries = urlencodedEntries(data);
    } else if (
      !contentType &&
      /^[^=&\s]+=[^&]*(?:&[^=&\s]+=[^&]*)*$/.test(data)
    ) {
      bodyMode = "urlencoded";
      bodyEntries = urlencodedEntries(data);
    } else {
      bodyMode = "raw";
      bodyText = data;
      bodyLanguage = rawLanguage(contentType, data);
    }
  }

  const auth = defaultAuth();
  const userColon = user.indexOf(":");
  if (user) {
    auth.type = "basic";
    auth.username = userColon === -1 ? user : user.slice(0, userColon);
    auth.password = userColon === -1 ? "" : user.slice(userColon + 1);
  } else if (oauthToken) {
    auth.type = "bearer";
    auth.token = oauthToken;
  }

  const settings: Partial<RequestSettings_Serialize> = {};
  if (followRedirects !== undefined) {
    settings.followRedirects = followRedirects;
  }
  if (verifyTls !== undefined) {
    settings.verifyTls = verifyTls;
  }
  if (timeoutMs !== undefined) {
    settings.timeoutMs = Math.max(1_000, Math.min(600_000, timeoutMs));
  }

  return {
    ok: true,
    request: {
      method:
        method ||
        (useGet
          ? "GET"
          : head
            ? "HEAD"
            : bodyMode !== "none" || forms.length || dataParts.length
              ? "POST"
              : "GET"),
      url,
      headers,
      bodyMode,
      bodyText,
      bodyLanguage,
      bodyEntries,
      auth,
      settings,
      warnings,
    },
  };
}
