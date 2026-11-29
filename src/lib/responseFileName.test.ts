import { describe, expect, it } from "vitest";

import { mimeExtension, responseFileName } from "./responseFileName";

describe("response file names", () => {
  it("uses Content-Type extensions with MIME parameters", () => {
    expect(mimeExtension("application/json; charset=utf-8")).toBe("json");
    expect(mimeExtension("application/problem+json")).toBe("json");
    expect(mimeExtension("image/png")).toBe("png");
    expect(mimeExtension("application/pdf")).toBe("pdf");
    expect(mimeExtension("application/octet-stream")).toBe("bin");
  });

  it("keeps an existing URL filename and otherwise appends the MIME extension", () => {
    expect(responseFileName("https://example.test/report.pdf", "application/pdf")).toBe("report.pdf");
    expect(responseFileName("https://example.test/users", "application/json")).toBe("users.json");
    expect(responseFileName("https://example.test/", "image/png")).toBe("response.png");
  });
});
