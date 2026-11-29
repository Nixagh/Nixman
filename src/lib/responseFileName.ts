const MIME_EXTENSIONS: Record<string, string> = {
  "application/json": "json",
  "application/problem+json": "json",
  "text/html": "html",
  "application/xhtml+xml": "html",
  "application/xml": "xml",
  "text/xml": "xml",
  "text/csv": "csv",
  "text/plain": "txt",
  "text/markdown": "md",
  "text/yaml": "yaml",
  "application/yaml": "yaml",
  "application/javascript": "js",
  "text/javascript": "js",
  "text/css": "css",
  "application/pdf": "pdf",
  "application/zip": "zip",
  "application/gzip": "gz",
  "application/x-7z-compressed": "7z",
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/gif": "gif",
  "image/webp": "webp",
  "image/svg+xml": "svg",
  "image/avif": "avif",
  "image/bmp": "bmp",
  "image/x-icon": "ico",
  "audio/mpeg": "mp3",
  "audio/wav": "wav",
  "audio/ogg": "ogg",
  "video/mp4": "mp4",
  "video/webm": "webm",
};

export function mimeExtension(mime: string | null): string {
  const normalized = (mime ?? "").split(";", 1)[0]?.trim().toLowerCase() ?? "";
  if (MIME_EXTENSIONS[normalized]) {
    return MIME_EXTENSIONS[normalized];
  }
  const subtype = normalized.split("/", 2)[1];
  if (subtype?.endsWith("+json")) return "json";
  if (subtype?.endsWith("+xml")) return "xml";
  if (normalized.startsWith("text/")) return "txt";
  return "bin";
}

export function responseFileName(finalUrl: string, mime: string | null): string {
  const extension = mimeExtension(mime);
  try {
    const pathname = new URL(finalUrl).pathname;
    const base = pathname.split("/").filter(Boolean).at(-1) ?? "";
    if (base && base.includes(".")) {
      return base;
    }
    if (base) {
      return `${base}.${extension}`;
    }
  } catch {
    // Fall through to a deterministic MIME-based name.
  }
  return `response.${extension}`;
}
