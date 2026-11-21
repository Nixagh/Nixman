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

export function formatJson(value: string): { value: string } | { error: string } {
  try {
    return { value: JSON.stringify(JSON.parse(value), null, 2) };
  } catch (error) {
    return { error: error instanceof Error ? error.message : "Invalid JSON." };
  }
}
