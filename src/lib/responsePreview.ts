export type ResponsePreviewKind = "html" | "image" | "pdf";

export const RESPONSE_PREVIEW_MAX_BYTES = 10 * 1024 * 1024;

export function responsePreviewKind(mime: string | null): ResponsePreviewKind | null {
  const normalized = (mime ?? "").split(";", 1)[0]?.trim().toLowerCase() ?? "";
  if (normalized === "text/html" || normalized === "application/xhtml+xml") {
    return "html";
  }
  if (normalized === "application/pdf") {
    return "pdf";
  }
  if (normalized.startsWith("image/")) {
    return "image";
  }
  return null;
}
