import type {
  FormEntry_Deserialize,
  HeaderEntry_Deserialize,
} from "./ipc/bindings";
import { createRow, type KeyValueRow } from "./rows";

export type RawLanguage = "json" | "xml" | "html" | "text";
export type BodyEntryKind = "text" | "file";
export type BodyEntryRow = KeyValueRow & { type: BodyEntryKind };

export const BODY_MODES = [
  { id: "none", label: "None" },
  { id: "raw", label: "Raw" },
  { id: "urlencoded", label: "URL encoded" },
  { id: "formData", label: "Form data" },
  { id: "binary", label: "Binary" },
  { id: "graphql", label: "GraphQL" },
] as const;

export const RAW_LANGUAGES: Array<{ id: RawLanguage; label: string }> = [
  { id: "json", label: "JSON" },
  { id: "xml", label: "XML" },
  { id: "html", label: "HTML" },
  { id: "text", label: "Text" },
];

export function createBodyRow(
  entry: Partial<Omit<BodyEntryRow, "id">> = {},
): BodyEntryRow {
  return {
    ...createRow({
      key: entry.key ?? "",
      value: entry.value ?? "",
      enabled: entry.enabled ?? true,
    }),
    type: entry.type === "file" ? "file" : "text",
  };
}

export function ensureBodyTrailingRow(rows: BodyEntryRow[]): BodyEntryRow[] {
  const next = [...rows];
  const last = next[next.length - 1];
  if (!last || last.key !== "" || last.value !== "") {
    next.push(createBodyRow());
  }
  return next;
}

export function bodyRowsFromHeaderEntries(
  entries: HeaderEntry_Deserialize[],
): BodyEntryRow[] {
  return ensureBodyTrailingRow(
    entries.map((entry) =>
      createBodyRow({
        key: entry.key,
        value: entry.value,
        enabled: entry.enabled,
        type: "text",
      }),
    ),
  );
}

export function bodyRowsFromFormEntries(
  entries: FormEntry_Deserialize[],
): BodyEntryRow[] {
  return ensureBodyTrailingRow(
    entries.map((entry) =>
      createBodyRow({
        key: entry.key,
        value: entry.value,
        enabled: entry.enabled,
        type: entry.type === "file" ? "file" : "text",
      }),
    ),
  );
}

export function normalizeRawLanguage(
  value: string | undefined,
  content = "",
): RawLanguage {
  if (value === "json" || value === "xml" || value === "html" || value === "text") {
    return value;
  }
  const trimmed = content.trimStart();
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    try {
      JSON.parse(content);
      return "json";
    } catch {
      return "text";
    }
  }
  if (trimmed.startsWith("<")) {
    return "xml";
  }
  return "text";
}

export function graphqlVariablesError(value: string): string | null {
  if (!value.trim()) {
    return null;
  }
  try {
    const parsed = JSON.parse(value) as unknown;
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
      return "GraphQL variables must be a JSON object.";
    }
    return null;
  } catch (error) {
    return error instanceof Error ? error.message : "Invalid JSON.";
  }
}

const BARE_TEMPLATE_PATTERN = /^\{\{[^{}\r\n]*\}\}/;
const FORMAT_PLACEHOLDER_PATTERN = /^"__NIXMAN_TEMPLATE_(\d+)__"/;

function protectBareTemplates(value: string): {
  text: string;
  tokens: string[];
} {
  const tokens: string[] = [];
  let text = "";
  let inString = false;
  let escaped = false;
  for (let index = 0; index < value.length; ) {
    const char = value[index] ?? "";
    if (inString) {
      text += char;
      if (escaped) {
        escaped = false;
      } else if (char === "\\") {
        escaped = true;
      } else if (char === '"') {
        inString = false;
      }
      index += 1;
      continue;
    }
    if (char === '"') {
      inString = true;
      text += char;
      index += 1;
      continue;
    }
    if (char === "{" && value[index + 1] === "{") {
      const match = BARE_TEMPLATE_PATTERN.exec(value.slice(index));
      if (match) {
        text += `"__NIXMAN_TEMPLATE_${tokens.length}__"`;
        tokens.push(match[0]);
        index += match[0].length;
        continue;
      }
    }
    text += char;
    index += 1;
  }
  return { text, tokens };
}

function restoreBareTemplates(value: string, tokens: string[]): string {
  if (tokens.length === 0) {
    return value;
  }
  let result = "";
  let index = 0;
  while (index < value.length) {
    const char = value[index] ?? "";
    if (char === '"') {
      const match = FORMAT_PLACEHOLDER_PATTERN.exec(value.slice(index));
      if (match) {
        const token = tokens[Number(match[1])];
        if (token !== undefined) {
          result += token;
          index += match[0].length;
          continue;
        }
      }
    }
    result += char;
    index += 1;
  }
  return result;
}

export function formatJson(value: string): { value: string } | { error: string } {
  const { text, tokens } = protectBareTemplates(value);
  try {
    const parsed = JSON.stringify(JSON.parse(text), null, 2);
    return { value: restoreBareTemplates(parsed, tokens) };
  } catch (error) {
    return { error: error instanceof Error ? error.message : "Invalid JSON." };
  }
}
