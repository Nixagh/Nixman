import { resolveJsonFilterPath } from "./jsonFilter";

export type JsonFilterCompletion = {
  label: string;
  text: string;
  detail: string;
  kind: "key" | "wildcard";
};

type Delimiter = { index: number; kind: "dot" | "bracket" };

function lastDelimiter(input: string, cursor: number): Delimiter | null {
  let quote = "";
  let escaped = false;
  let last: Delimiter | null = null;
  for (let index = 0; index < cursor; index += 1) {
    const char = input[index];
    if (quote) {
      if (escaped) {
        escaped = false;
      } else if (char === "\\") {
        escaped = true;
      } else if (char === quote) {
        quote = "";
      }
      continue;
    }
    if (char === '"' || char === "'") {
      quote = char;
    } else if (char === ".") {
      last = { index, kind: "dot" };
    } else if (char === "[") {
      last = { index, kind: "bracket" };
    }
  }
  return last;
}

function bracketClosed(input: string, start: number, cursor: number): boolean {
  let quote = "";
  let escaped = false;
  for (let index = start + 1; index < cursor; index += 1) {
    const char = input[index];
    if (quote) {
      if (escaped) {
        escaped = false;
      } else if (char === "\\") {
        escaped = true;
      } else if (char === quote) {
        quote = "";
      }
    } else if (char === '"' || char === "'") {
      quote = char;
    } else if (char === "]") {
      return true;
    }
  }
  return false;
}

function resolveContext(source: string, path: string): unknown {
  try {
    return resolveJsonFilterPath(source, path);
  } catch {
    return undefined;
  }
}

function isContainer(value: unknown): boolean {
  return value !== null && typeof value === "object";
}

function valueKind(value: unknown): string {
  if (Array.isArray(value)) return "array";
  if (value === null) return "null";
  return typeof value;
}

function valuesDetail(values: unknown[]): string {
  const kinds = new Set(values.map(valueKind));
  const first = [...kinds][0];
  return kinds.size === 1 && first ? first : "mixed";
}

function wildcardEntries(context: unknown[]): Array<[string, unknown[]]> {
  const entries = new Map<string, unknown[]>();
  for (const item of context) {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      continue;
    }
    for (const [key, value] of Object.entries(item as Record<string, unknown>)) {
      const values = entries.get(key) ?? [];
      values.push(value);
      entries.set(key, values);
    }
  }
  return [...entries.entries()].sort(([left], [right]) => left.localeCompare(right));
}

function completion(
  input: string,
  cursor: number,
  from: number,
  insert: string,
  label: string,
  kind: JsonFilterCompletion["kind"],
  detail: string,
): JsonFilterCompletion {
  return {
    label,
    text: `${input.slice(0, from)}${insert}${input.slice(cursor)}`,
    detail,
    kind,
  };
}

function usable(
  items: JsonFilterCompletion[],
  input: string,
): JsonFilterCompletion[] {
  return items.filter((item) => item.text !== input);
}

export function completeJsonFilter(
  source: string,
  input: string,
  cursor = input.length,
): JsonFilterCompletion[] {
  const position = Math.max(0, Math.min(cursor, input.length));
  const delimiter = lastDelimiter(input, position);
  const incompleteBracket =
    delimiter?.kind === "bracket" &&
    !bracketClosed(input, delimiter.index, position);
  const candidatePath = input.slice(0, position);
  const trimmedPath = candidatePath.trimEnd();
  const pathLooksComplete =
    !incompleteBracket && !trimmedPath.endsWith(".") && !trimmedPath.endsWith("[");
  let activeDelimiter: Delimiter | null = null;
  let basePath = candidatePath;
  let partialFrom = position;
  let context = pathLooksComplete
    ? resolveContext(source, candidatePath)
    : undefined;

  if (!isContainer(context)) {
    // The typed text is still a partial key, so only the container before it
    // can be resolved. Without a separator that container is the document root
    // and the whole input is the partial key.
    activeDelimiter =
      delimiter && (delimiter.kind === "dot" || incompleteBracket)
        ? delimiter
        : null;
    if (activeDelimiter) {
      basePath = candidatePath.slice(0, activeDelimiter.index);
      partialFrom = activeDelimiter.index + 1;
    } else {
      basePath = "";
      partialFrom = 0;
    }
    context = resolveContext(source, basePath);
    if (!isContainer(context)) {
      return [];
    }
  }

  const partial = input
    .slice(partialFrom, position)
    .trim()
    .replace(/^['"]/, "");
  const normalized = partial.toLowerCase();

  if (Array.isArray(context)) {
    const wildcardPath = /\[\*\]\s*$/.test(basePath);
    if (wildcardPath) {
      return usable(
        wildcardEntries(context)
          .filter(([key]) => key.toLowerCase().startsWith(normalized))
          .map(([key, values]) => {
            const identifier = /^[A-Za-z_$][\w$]*$/.test(key);
            let from = partialFrom;
            let insert: string;
            if (activeDelimiter?.kind === "bracket") {
              insert = `${JSON.stringify(key)}]`;
            } else if (identifier) {
              insert = `${activeDelimiter ? "" : "."}${key}`;
            } else {
              if (activeDelimiter?.kind === "dot") {
                from = activeDelimiter.index;
              }
              insert = `[${JSON.stringify(key)}]`;
            }
            return completion(
              input,
              position,
              from,
              insert,
              key,
              "key",
              valuesDetail(values),
            );
          }),
        input,
      );
    }

    if (!context.some((item) => item !== null && typeof item === "object")) {
      return [];
    }
    const from = activeDelimiter
      ? activeDelimiter.index + (activeDelimiter.kind === "bracket" ? 1 : 0)
      : partialFrom;
    const insert = activeDelimiter
      ? activeDelimiter.kind === "bracket"
        ? "*]"
        : "[*]"
      : "[*]";
    return [completion(input, position, from, insert, "[*]", "wildcard", "array")];
  }

  if (typeof context !== "object") {
    return [];
  }

  return usable(
    Object.entries(context as Record<string, unknown>)
      .filter(([key]) => key.toLowerCase().startsWith(normalized))
      .sort(([left], [right]) => left.localeCompare(right))
      .slice(0, 50)
      .map(([key, value]) => {
        const identifier = /^[A-Za-z_$][\w$]*$/.test(key);
        let from = partialFrom;
        let insert: string;
        if (activeDelimiter?.kind === "bracket") {
          insert = `${JSON.stringify(key)}]`;
        } else if (identifier) {
          const lead = activeDelimiter ? "" : basePath.trim() ? "." : "";
          insert = `${lead}${key}`;
        } else {
          if (activeDelimiter?.kind === "dot") {
            from = activeDelimiter.index;
          }
          insert = `[${JSON.stringify(key)}]`;
        }
        return completion(
          input,
          position,
          from,
          insert,
          key,
          "key",
          valueKind(value),
        );
      }),
    input,
  );
}
