import {
  AlertTriangle,
  Loader2,
  RotateCcw,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";

import { getResponseBodyBytes } from "@/lib/ipc/http";
import {
  RESPONSE_PREVIEW_MAX_BYTES,
  responsePreviewKind,
} from "@/lib/responsePreview";

function sandboxHtml(source: string): string {
  const document = new DOMParser().parseFromString(source, "text/html");
  const meta = document.createElement("meta");
  meta.httpEquiv = "Content-Security-Policy";
  meta.content =
    "default-src 'none'; script-src 'none'; style-src 'unsafe-inline'; img-src data: blob:; media-src data: blob:; font-src data:; base-uri 'none'; form-action 'none'";
  document.head.prepend(meta);
  return `<!doctype html>\n${document.documentElement.outerHTML}`;
}

export function VisualPreview({
  requestId,
  mime,
  charset,
  sizeBytes,
  historyText,
  isHistory,
}: {
  requestId: string | null;
  mime: string | null;
  charset: string | null;
  sizeBytes: number;
  historyText: string | null;
  isHistory: boolean;
}) {
  const kind = responsePreviewKind(mime);
  const initialError = !kind
    ? "This response type does not have a visual preview."
    : isHistory
      ? kind === "html"
        ? ""
        : "Body bytes were not retained in history."
      : !requestId
        ? "Response body is no longer available."
        : sizeBytes > RESPONSE_PREVIEW_MAX_BYTES
          ? "Visual preview is limited to 10MB. Save the file to open it externally."
          : "";
  const initialStatus = initialError
    ? "error"
    : isHistory
      ? "ready"
      : "loading";
  const [status, setStatus] = useState<"loading" | "ready" | "error">(initialStatus);
  const [url, setUrl] = useState<string | null>(null);
  const [html, setHtml] = useState<string | null>(
    initialStatus === "ready" && kind === "html"
      ? sandboxHtml(historyText ?? "")
      : null,
  );
  const [truncated, setTruncated] = useState(false);
  const [error, setError] = useState(initialError);
  const [zoom, setZoom] = useState(100);

  useEffect(() => {
    if (initialStatus !== "loading") {
      return;
    }
    let active = true;
    let objectUrl: string | null = null;

    void getResponseBodyBytes(requestId!, RESPONSE_PREVIEW_MAX_BYTES)
      .then((body) => {
        if (!active) return;
        const bytes = Uint8Array.from(atob(body.dataBase64), (char) => char.charCodeAt(0));
        setTruncated(body.truncated);
        if (kind === "html") {
          const decoder = new TextDecoder(body.charset ?? "utf-8");
          setHtml(sandboxHtml(decoder.decode(bytes)));
        } else {
          objectUrl = URL.createObjectURL(new Blob([bytes], { type: mime ?? "application/octet-stream" }));
          setUrl(objectUrl);
        }
        setStatus("ready");
      })
      .catch((caught) => {
        if (!active) return;
        setError(caught instanceof Error ? caught.message : String(caught));
        setStatus("error");
      });

    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [charset, historyText, initialStatus, isHistory, kind, mime, requestId, sizeBytes]);

  const previewLabel = useMemo(
    () => (kind === "html" ? "HTML" : kind === "pdf" ? "PDF" : "Image"),
    [kind],
  );

  if (status === "loading") {
    return (
      <div className="flex flex-1 items-center justify-center gap-2 text-[11px] text-[var(--text-faint)]">
        <Loader2 size={13} className="animate-spin" />
        Loading {previewLabel.toLowerCase()} preview…
      </div>
    );
  }

  if (status === "error") {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center text-[11px] text-[var(--text-faint)]">
        <AlertTriangle size={20} className="text-[var(--warning)]" />
        <p className="max-w-md leading-5">{error}</p>
      </div>
    );
  }

  return (
    <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden bg-[var(--bg)]">
      {truncated ? (
        <div className="border-b border-[var(--warning)]/30 bg-[var(--warning)]/10 px-3 py-1.5 text-[10px] text-[var(--warning)]">
          Preview data is truncated and may be incomplete.
        </div>
      ) : null}
      {kind === "image" ? (
        <div className="pointer-events-none absolute right-2 top-2 z-10 flex items-center gap-1 rounded-md border border-[var(--border)] bg-[var(--surface)]/95 p-0.5 shadow-sm">
          <button
            type="button"
            aria-label="Zoom out response image"
            onClick={() => setZoom((current) => Math.max(25, current - 25))}
            className="pointer-events-auto flex h-6 w-6 items-center justify-center rounded text-[var(--text-muted)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]"
          >
            <ZoomOut size={12} />
          </button>
          <span className="min-w-10 text-center font-mono text-[9px] text-[var(--text-faint)]">
            {zoom}%
          </span>
          <button
            type="button"
            aria-label="Zoom in response image"
            onClick={() => setZoom((current) => Math.min(400, current + 25))}
            className="pointer-events-auto flex h-6 w-6 items-center justify-center rounded text-[var(--text-muted)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]"
          >
            <ZoomIn size={12} />
          </button>
          <button
            type="button"
            aria-label="Reset response image zoom"
            onClick={() => setZoom(100)}
            className="pointer-events-auto flex h-6 w-6 items-center justify-center rounded text-[var(--text-muted)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]"
          >
            <RotateCcw size={11} />
          </button>
        </div>
      ) : null}

      {kind === "html" && html !== null ? (
        <iframe
          title="Sandboxed HTML response preview"
          sandbox=""
          referrerPolicy="no-referrer"
          srcDoc={html}
          className="min-h-0 w-full flex-1 border-0 bg-white"
        />
      ) : kind === "image" && url ? (
        <div className="flex min-h-0 flex-1 items-center justify-center overflow-auto p-6">
          <img
            src={url}
            alt="Response preview"
            referrerPolicy="no-referrer"
            className="max-h-full max-w-full object-contain"
            style={{
              width: `${zoom}%`,
              maxWidth: zoom === 100 ? "100%" : "none",
              maxHeight: zoom === 100 ? "100%" : "none",
            }}
          />
        </div>
      ) : kind === "pdf" && url ? (
        <object
          data={url}
          type="application/pdf"
          aria-label="PDF response preview"
          className="min-h-0 w-full flex-1"
        >
          <div className="flex h-full items-center justify-center px-6 text-center text-[11px] text-[var(--text-faint)]">
            PDF preview is unavailable in this WebView. Save the file to open it externally.
          </div>
        </object>
      ) : null}
    </div>
  );
}
