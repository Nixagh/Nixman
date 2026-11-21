import { describe, expect, it } from "vitest";

import {
  joinPath,
  sanitizeFileName,
  timestampedFileName,
} from "./savePaths";

describe("save paths", () => {
  it("joins a directory and file without duplicate slashes", () => {
    expect(joinPath("C:/downloads/", "body.json")).toBe(
      "C:/downloads/body.json",
    );
    expect(joinPath("", "body.json")).toBe("body.json");
  });

  it("sanitizes unsafe file names and path separators", () => {
    expect(sanitizeFileName("../evil:name?.json")).toBe(
      ".._evil_name_.json",
    );
    expect(sanitizeFileName("   ")).toBe("response.bin");
  });

  it("adds a deterministic timestamp without losing the extension", () => {
    expect(
      timestampedFileName(
        "users.json",
        new Date(2026, 10, 21, 9, 8, 7, 6),
      ),
    ).toBe("users-20261121-090807006.json");
  });
});
