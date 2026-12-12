import { describe, expect, it } from "vitest";

import { responsePreviewKind, RESPONSE_PREVIEW_MAX_BYTES } from "./responsePreview";

describe("response preview classification", () => {
  it("recognizes HTML, images and PDF with MIME parameters", () => {
    expect(responsePreviewKind("text/html; charset=utf-8")).toBe("html");
    expect(responsePreviewKind("application/xhtml+xml")).toBe("html");
    expect(responsePreviewKind("image/png")).toBe("image");
    expect(responsePreviewKind("image/svg+xml")).toBe("image");
    expect(responsePreviewKind("application/pdf")).toBe("pdf");
  });

  it("does not preview unsupported or missing MIME types", () => {
    expect(responsePreviewKind("application/json")).toBeNull();
    expect(responsePreviewKind("application/octet-stream")).toBeNull();
    expect(responsePreviewKind(null)).toBeNull();
  });

  it("keeps the in-memory preview limit bounded", () => {
    expect(RESPONSE_PREVIEW_MAX_BYTES).toBe(10 * 1024 * 1024);
  });
});
