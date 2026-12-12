/** Pure helpers behind the response JSON tree. */

export type JsonKind = "object" | "array" | "string" | "number" | "boolean" | "null";

export function jsonKind(value: unknown): JsonKind {
  if (value === null) {
    return "null";
  }
  if (Array.isArray(value)) {
    return "array";
  }
  switch (typeof value) {
    case "number":
      return "number";
    case "boolean":
      return "boolean";
    case "object":
      return "object";
    default:
      return "string";
  }
}

export function isContainer(value: unknown): boolean {
  const kind = jsonKind(value);
  return kind === "object" || kind === "array";
}

export function childCount(value: unknown): number {
  if (Array.isArray(value)) {
    return value.length;
  }
  if (value && typeof value === "object") {
    return Object.keys(value).length;
  }
  return 0;
}

/** Object keys and array indices in render order. */
export function childEntries(value: unknown): { key: string; value: unknown }[] {
  if (Array.isArray(value)) {
    return value.map((item, index) => ({ key: String(index), value: item }));
  }
  if (value && typeof value === "object") {
    return Object.entries(value as Record<string, unknown>).map(
      ([key, item]) => ({ key, value: item }),
    );
  }
  return [];
}

/** What goes into the variable: bare scalars, compact JSON for containers. */
export function valueToText(value: unknown): string {
  if (typeof value === "string") {
    return value;
  }
  if (isContainer(value)) {
    return JSON.stringify(value) ?? "";
  }
  return String(value);
}

const PREVIEW_LIMIT = 120;

/** Short single-line rendering of a value. */
export function valuePreview(value: unknown): string {
  const kind = jsonKind(value);
  const size = childCount(value);
  if (kind === "array") {
    return `${size} items`;
  }
  if (kind === "object") {
    return `${size} keys`;
  }
  if (kind === "null") {
    return "null";
  }
  const flat = String(value).replace(/\s+/g, " ");
  const clipped = flat.length > PREVIEW_LIMIT ? `${flat.slice(0, PREVIEW_LIMIT)}…` : flat;
  return kind === "string" ? `"${clipped}"` : clipped;
}

/** Beyond this many siblings the tree shows a summary row instead. */
export const MAX_TREE_SIBLINGS = 200;

const GENERIC_NAMES = new Set([
  "id",
  "ids",
  "uuid",
  "name",
  "value",
  "type",
  "key",
  "slug",
  "code",
  "status",
  "title",
  "url",
]);

function singularize(text: string): string {
  if (/ies$/.test(text) && text.length > 4) {
    return `${text.slice(0, -3)}y`;
  }
  if (/s$/.test(text) && text.length > 3) {
    return text.slice(0, -1);
  }
  return text;
}

function toIdentifier(text: string): string {
  const cleaned = text
    .replace(/[^A-Za-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  if (!cleaned) {
    return "";
  }
  return /^[0-9]/.test(cleaned) ? `_${cleaned}` : cleaned;
}

/**
 * Names a variable after where the value came from. Array indices never make
 * good identifiers, and a bare `id` would collide across the response, so a
 * generic leaf borrows its parent: `data.items[0].id` becomes `item_id`.
 */
export function suggestVariableName(path: string[]): string {
  const named = path.filter((segment) => !/^\d+$/.test(segment));
  const leaf = named[named.length - 1] ?? "";
  const parent = named[named.length - 2] ?? "";
  const base = toIdentifier(leaf) || "value";
  if (!parent || !GENERIC_NAMES.has(leaf.toLowerCase())) {
    return base;
  }
  const owner = toIdentifier(singularize(parent.toLowerCase()));
  return owner ? `${owner}_${base}` : base;
}
