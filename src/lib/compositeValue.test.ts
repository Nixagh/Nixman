import { describe, expect, it } from "vitest";

import {
  appendCompositeField,
  canEditComposite,
  COMPOSITE_KINDS,
  detectCompositeKind,
  parseComposite,
  removeCompositeField,
  reparseAs,
  serializeComposite,
  updateCompositeField,
  type CompositeKind,
} from "./compositeValue";

const ROUND_TRIP: Record<CompositeKind, string[]> = {
  cookie: [
    "",
    "sid=abc",
    "a=1; b=2",
    "a=1;b=2",
    "a=1;  b=2  ;  c=3",
    ";a=1",
    "a=1;",
    "a=1; ;b=2",
    "sid=abc; HttpOnly; secure",
    "a=",
    "=b",
    "a=b=c",
    "  a = 1 ; b = 2 ",
    "x=1;\ty=2",
    "weird ; value",
    "=",
    "=;",
    "a=1;;=;b=2",
  ],
  query: [
    "",
    "a=1",
    "a=1&b=2",
    "?a=1&b=2",
    "?a=1&&b=2&",
    "&a=1",
    "https://api.dev/v1?x=1&y=2#frag",
    "q=a%20b&lang=vi&empty=",
    "flag&b=2",
    "a=1&  &b=2",
    "=&",
    "a=1&=&b=2",
  ],
  headers: [
    "",
    "X-A: 1",
    "X-A: 1\r\nX-B: 2",
    "X-A: 1\nX-B: 2\n",
    "X-A:1\nX-B:2\n",
    "X-A:   spaced   \n",
    "X-A: 1\r\n\r\n",
    "X-Long: a\r\n   b",
    "NoColon\nX: 1",
    "X-A: 1\n\nX-B: 2",
    "X-Token: {{token}}\r\n",
  ],
  auth: [
    "",
    "Bearer abc",
    "Basic dXNlcjpwYXNz",
    "Bearer  spaced",
    "Bearer ",
    "  Basic x  ",
    "a b c d",
    "Bearer eyJ.abc",
    "Digest",
  ],
};

describe("composite value parsing", () => {
  it("reproduces the source string byte for byte", () => {
    for (const [kind, samples] of Object.entries(ROUND_TRIP)) {
      for (const sample of samples) {
        expect(serializeComposite(parseComposite(sample, kind as CompositeKind))).toBe(
          sample,
        );
      }
    }
  });

  it("keeps untouched fields verbatim when one value changes", () => {
    const parsed = parseComposite("sid=abc; theme=dark; Secure", "cookie");
    const target = parsed.fields.find((field) => field.key === "theme");
    expect(target).toBeDefined();
    const next = updateCompositeField(parsed, target!.id, { value: "light" });
    expect(serializeComposite(next)).toBe("sid=abc; theme=light; Secure");
  });

  it("splits headers into name and value while preserving the separator", () => {
    const parsed = parseComposite("X-A: 1\r\nX-B: 2", "headers");
    expect(
      parsed.fields.map((field) => [field.key, field.join, field.value, field.trail]),
    ).toEqual([
      ["X-A", ": ", "1", "\r\n"],
      ["X-B", ": ", "2", ""],
    ]);
  });

  it("peels a URL base into the query prefix", () => {
    const parsed = parseComposite("https://api.dev/v1?x=1&y=2", "query");
    expect(parsed.prefix).toBe("https://api.dev/v1?");
    expect(parsed.fields.map((field) => field.key)).toEqual(["x", "y"]);
  });

  it("adds rows that stay silent until they are filled in", () => {
    const cookie = appendCompositeField(parseComposite("a=1; b=2", "cookie"));
    expect(serializeComposite(cookie)).toBe("a=1; b=2");
    expect(cookie.fields).toHaveLength(3);
    expect(cookie.fields[2]).toMatchObject({ lead: "; ", join: "=" });
    expect(
      serializeComposite(updateCompositeField(cookie, cookie.fields[2]!.id, { key: "c" })),
    ).toBe("a=1; b=2; c=");

    const headers = appendCompositeField(parseComposite("X-A: 1", "headers"));
    expect(serializeComposite(headers)).toBe("X-A: 1");
    expect(headers.fields[0]!.trail).toBe("");
    expect(
      serializeComposite(updateCompositeField(headers, headers.fields[1]!.id, { key: "X-B" })),
    ).toBe("X-A: 1\nX-B: ");
  });

  it("keeps a trailing line break when the last row is removed", () => {
    const parsed = parseComposite("X-A: 1\r\nX-B: 2\r\n", "headers");
    const next = removeCompositeField(parsed, parsed.fields[1]!.id);
    expect(next.fields).toHaveLength(1);
    expect(serializeComposite(next)).toBe("X-A: 1\r\n");
  });

  it("drops the orphaned separator when the first row is removed", () => {
    const parsed = parseComposite("a=1; b=2", "cookie");
    const next = removeCompositeField(parsed, parsed.fields[0]!.id);
    expect(serializeComposite(next)).toBe("b=2");
    const empty = removeCompositeField(next, next.fields[0]!.id);
    expect(empty.fields).toHaveLength(0);
    expect(serializeComposite(empty)).toBe("");
  });

  it("folds stray separators into the neighbouring text instead of empty rows", () => {
    const parsed = parseComposite("a=1;;b=2; ", "cookie");
    expect(parsed.fields.map((field) => field.key)).toEqual(["a", "b"]);
    expect(serializeComposite(parsed)).toBe("a=1;;b=2; ");
  });

  it("keeps fragments that have no key and no value as plain text", () => {
    const query = parseComposite("a=1&=&b=2", "query");
    expect(query.fields.map((field) => field.key)).toEqual(["a", "b"]);
    expect(serializeComposite(query)).toBe("a=1&=&b=2");

    const headers = parseComposite("X-A: 1\n:\nX-B: 2", "headers");
    expect(headers.fields.map((field) => field.key)).toEqual(["X-A", "X-B"]);
    expect(serializeComposite(headers)).toBe("X-A: 1\n:\nX-B: 2");
  });

  it("re-parses the current text when the kind changes", () => {
    const cookie = parseComposite("a=1; b=2", "cookie");
    const edited = updateCompositeField(cookie, cookie.fields[0]!.id, { value: "9" });
    const asQuery = reparseAs(edited, "query");
    expect(asQuery.kind).toBe("query");
    expect(serializeComposite(asQuery)).toBe("a=9; b=2");
    expect(asQuery.fields).toHaveLength(1);
  });

  it("supports variable tokens inside field values", () => {
    const parsed = parseComposite("sid={{session}}; csrf={{tokens.csrf}}", "cookie");
    expect(parsed.fields.map((field) => field.value)).toEqual([
      "{{session}}",
      "{{tokens.csrf}}",
    ]);
    expect(serializeComposite(parsed)).toBe("sid={{session}}; csrf={{tokens.csrf}}");
  });
});

describe("composite kind detection", () => {
  it("uses the variable key first", () => {
    expect(detectCompositeKind("cookie", "sid=abc")).toBe("cookie");
    expect(detectCompositeKind("Cookie", "{{cookie}}")).toBe("cookie");
    expect(detectCompositeKind("Authorization", "sess_abcdef")).toBe("auth");
    expect(detectCompositeKind("query_string", "a=1")).toBe("query");
    expect(detectCompositeKind("headers", "X-A: 1")).toBe("headers");
  });

  it("sniffs the shape without a key hint", () => {
    expect(detectCompositeKind("", "a=1; b=2")).toBe("cookie");
    expect(detectCompositeKind("", "a=1&b=2")).toBe("query");
    expect(detectCompositeKind("", "Bearer eyJhbGci.abc")).toBe("auth");
    expect(detectCompositeKind("", "X-A: 1\r\nX-B: 2")).toBe("headers");
    expect(detectCompositeKind("", "https://api.dev/v1?x=1&y=2")).toBe("query");
  });

  it("leaves plain values alone", () => {
    expect(detectCompositeKind("", "hello world")).toBeNull();
    expect(detectCompositeKind("", "https://api.dev/v1/users")).toBeNull();
    expect(detectCompositeKind("", "plain-token-value")).toBeNull();
    expect(detectCompositeKind("baseUrl", "https://api.dev")).toBeNull();
    expect(detectCompositeKind("", "")).toBeNull();
    expect(detectCompositeKind("cookie", "")).toBeNull();
  });

  it("gates the fields editor on a parsable value", () => {
    expect(canEditComposite("Cookie", "sid=abc; t=1")).toBe(true);
    expect(canEditComposite("Cookie", "")).toBe(false);
    expect(canEditComposite("cookie", "sid=1")).toBe(true);
    expect(canEditComposite("note", "just text")).toBe(false);
  });
});

/** Deterministic LCG so a failure can always be replayed from the seed. */
function makeRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

const FRAGMENTS = [
  "a",
  "sid",
  "1",
  "",
  " ",
  "\t",
  ";",
  "&",
  "=",
  ":",
  "?",
  "#",
  "\n",
  "\r\n",
  "\r",
  "a=1",
  "X-A: 1",
  "Bearer",
  "{{token}}",
  "  ",
  "; ",
  "&&",
  "://",
  "https://api.dev/v1",
];

const SEEDS = [20261212, 987654321, 42424242];

function randomTexts(seed: number, count: number, maxLength: number): string[] {
  const random = makeRandom(seed);
  const texts: string[] = [];
  for (let index = 0; index < count; index += 1) {
    const pieces = Math.floor(random() * maxLength) + 1;
    let text = "";
    for (let piece = 0; piece < pieces; piece += 1) {
      text += FRAGMENTS[Math.floor(random() * FRAGMENTS.length)] ?? "";
    }
    texts.push(text);
  }
  return texts;
}

describe("composite value invariants", () => {
  const texts = SEEDS.flatMap((seed) => randomTexts(seed, 400, 9));

  it("re-serialises every generated string unchanged", () => {
    const failures: string[] = [];
    for (const text of texts) {
      for (const kind of COMPOSITE_KINDS) {
        if (serializeComposite(parseComposite(text, kind)) !== text) {
          failures.push(`${kind}: ${JSON.stringify(text)}`);
        }
      }
    }
    expect(failures).toEqual([]);
  });

  it("keeps the text identical when a field is written back unchanged", () => {
    const failures: string[] = [];
    for (const text of texts) {
      for (const kind of COMPOSITE_KINDS) {
        const parsed = parseComposite(text, kind);
        for (const field of parsed.fields) {
          const touched = serializeComposite(
            updateCompositeField(parsed, field.id, { key: field.key, value: field.value }),
          );
          if (touched !== text) {
            failures.push(`${kind}: ${JSON.stringify(text)} -> ${JSON.stringify(touched)}`);
            break;
          }
        }
      }
    }
    expect(failures).toEqual([]);
  });

  it("adds and removes a blank row without changing the text", () => {
    const failures: string[] = [];
    for (const text of texts) {
      for (const kind of COMPOSITE_KINDS) {
        const parsed = parseComposite(text, kind);
        const appended = appendCompositeField(parsed);
        if (serializeComposite(appended) !== text) {
          failures.push(`append ${kind}: ${JSON.stringify(text)}`);
          continue;
        }
        const extra = appended.fields[appended.fields.length - 1];
        if (extra && serializeComposite(removeCompositeField(appended, extra.id)) !== text) {
          failures.push(`remove ${kind}: ${JSON.stringify(text)}`);
        }
      }
    }
    expect(failures).toEqual([]);
  });

  it("keeps the text when the shape is switched in the editor", () => {
    const failures: string[] = [];
    for (const text of texts) {
      for (const from of COMPOSITE_KINDS) {
        const parsed = parseComposite(text, from);
        for (const to of COMPOSITE_KINDS) {
          const switched = serializeComposite(reparseAs(parsed, to));
          if (switched !== text) {
            failures.push(
              `${from}->${to}: ${JSON.stringify(text)} -> ${JSON.stringify(switched)}`,
            );
          }
        }
      }
    }
    expect(failures).toEqual([]);
  });
});
