import { describe, expect, it } from "vitest";

import { normalizeFolderPath } from "./SettingsModal";

describe("normalizeFolderPath", () => {
  it("preserves normal Windows and POSIX paths", () => {
    expect(normalizeFolderPath(String.raw`C:\Users\Nixman\Library`)).toBe(
      String.raw`C:\Users\Nixman\Library`,
    );
    expect(normalizeFolderPath(String.raw`\\server\share\Library`)).toBe(
      String.raw`\\server\share\Library`,
    );
    expect(normalizeFolderPath("/home/nixman/Library")).toBe(
      "/home/nixman/Library",
    );
  });

  it("removes the verbatim prefix from drive paths", () => {
    expect(normalizeFolderPath(String.raw`\\?\C:\Users\Nixman\AppData`)).toBe(
      String.raw`C:\Users\Nixman\AppData`,
    );
    expect(normalizeFolderPath(String.raw`\\?\c:\Users\Nixman\Library`)).toBe(
      String.raw`c:\Users\Nixman\Library`,
    );
  });

  it("converts verbatim UNC paths to ordinary UNC paths", () => {
    expect(normalizeFolderPath(String.raw`\\?\UNC\server\share\Library`)).toBe(
      String.raw`\\server\share\Library`,
    );
    expect(normalizeFolderPath(String.raw`\\?\unc\server\share\Data`)).toBe(
      String.raw`\\server\share\Data`,
    );
  });

  it("does not reinterpret unrelated prefixes", () => {
    expect(normalizeFolderPath(String.raw`\\?\Volume{1234}\Data`)).toBe(
      String.raw`\\?\Volume{1234}\Data`,
    );
    expect(normalizeFolderPath("")).toBe("");
  });
});
