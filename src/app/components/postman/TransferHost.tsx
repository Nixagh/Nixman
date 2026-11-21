import { AlertTriangle, CheckCircle2, Copy, FileUp, Loader2 } from "lucide-react";
import { open } from "@tauri-apps/plugin-dialog";

import { useToastStore } from "@/stores/toast";
import { useTransferStore } from "@/stores/transfer";

import { Modal } from "../ui/Modal";

export function TransferHost() {
  const importOpen = useTransferStore((state) => state.importOpen);
  const report = useTransferStore((state) => state.report);

  return (
    <>
      {importOpen ? <ImportDialog /> : null}
      {report ? <ImportReportDialog /> : null}
    </>
  );
}

function ImportDialog() {
  const path = useTransferStore((state) => state.importPath);
  const setPath = useTransferStore((state) => state.setImportPath);
  const importing = useTransferStore((state) => state.importing);
  const error = useTransferStore((state) => state.error);
  const close = useTransferStore((state) => state.closeImport);
  const runImport = useTransferStore((state) => state.runImport);

  const chooseFile = async () => {
    const selected = await open({
      multiple: false,
      title: "Choose a collection, environment or API spec",
      filters: [
        { name: "Postman / OpenAPI", extensions: ["json", "yaml", "yml"] },
      ],
    });
    if (typeof selected === "string") {
      setPath(selected);
    }
  };

  return (
    <Modal
      title="Import collection or API spec"
      onClose={close}
      widthClass="max-w-[540px]"
      footer={
        <>
          <button
            type="button"
            onClick={close}
            disabled={importing}
            className="h-[28px] rounded-md border border-[var(--border)] px-3 text-[11px] text-[var(--text-muted)] hover:bg-[var(--surface-2)] hover:text-[var(--text)] disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => void runImport()}
            disabled={!path.trim() || importing}
            className="flex h-[28px] items-center gap-1.5 rounded-md bg-[var(--accent)] px-3 text-[11px] font-semibold text-white hover:bg-[var(--accent-hover)] disabled:opacity-50"
          >
            {importing ? <Loader2 size={11} className="animate-spin" /> : null}
            {importing ? "Importing…" : "Import"}
          </button>
        </>
      }
    >
      <div className="flex flex-col gap-3 p-4">
        <p className="text-[11px] leading-5 text-[var(--text-muted)]">
          Supports Postman Collection v2.1/v2.0, environments, OpenAPI 3.x and
          Swagger 2.0. Files can be JSON or YAML. Postman v1 and globals are
          rejected with an explanation; unsupported spec features are reported.
        </p>
        <div className="flex items-center gap-2">
          <input
            value={path}
            onChange={(event) => setPath(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                void runImport();
              }
            }}
            placeholder="Choose a JSON/YAML file or drop it anywhere"
            spellCheck={false}
            aria-label="Import file path"
            className="h-[32px] min-w-0 flex-1 rounded-md border border-[var(--border)] bg-[var(--surface-2)] px-2.5 font-mono text-[10px] outline-none placeholder:text-[var(--text-faint)] focus:border-[var(--accent)]"
          />
          <button
            type="button"
            onClick={() => void chooseFile()}
            className="flex h-[32px] items-center gap-1.5 rounded-md border border-[var(--border)] px-2.5 text-[10px] text-[var(--text-muted)] hover:text-[var(--text)]"
          >
            <FileUp size={12} />
            Choose
          </button>
        </div>
        {error ? (
          <div className="flex items-start gap-2 rounded-md border border-[var(--danger)]/40 bg-[var(--danger)]/10 px-3 py-2 text-[10px] leading-4 text-[var(--danger)]">
            <AlertTriangle size={12} className="mt-0.5 shrink-0" />
            {error}
          </div>
        ) : null}
      </div>
    </Modal>
  );
}

function ImportReportDialog() {
  const report = useTransferStore((state) => state.report)!;
  const close = useTransferStore((state) => state.closeReport);
  const counts = report.counts;

  const copyReport = async () => {
    try {
      await navigator.clipboard.writeText(JSON.stringify(report, null, 2));
      useToastStore.getState().push("Import report copied", "success");
    } catch {
      useToastStore.getState().push("Could not copy report", "error");
    }
  };

  return (
    <Modal
      title="Import complete"
      onClose={close}
      widthClass="max-w-[620px]"
      footer={
        <button
          type="button"
          onClick={close}
          className="h-[28px] rounded-md bg-[var(--accent)] px-3 text-[11px] font-semibold text-white hover:bg-[var(--accent-hover)]"
        >
          Close
        </button>
      }
    >
      <div className="flex max-h-[520px] flex-col gap-3 overflow-auto p-4">
        <div className="flex items-start gap-2">
          <CheckCircle2 size={16} className="mt-0.5 text-[var(--success)]" />
          <div className="min-w-0 flex-1">
            <div className="text-[12px] font-medium text-[var(--text)]">
              {report.name}
            </div>
            <div className="text-[10px] text-[var(--text-faint)]">
              {report.kind} · {report.durationMs} ms · {report.warnings.length}{" "}
              warning(s)
            </div>
          </div>
          <button
            type="button"
            onClick={() => void copyReport()}
            aria-label="Copy import report"
            className="flex h-[24px] items-center gap-1 rounded border border-[var(--border)] px-2 text-[10px] text-[var(--text-muted)] hover:text-[var(--text)]"
          >
            <Copy size={10} />
            Copy JSON
          </button>
        </div>

        <div className="grid grid-cols-4 gap-2">
          <Count label="Folders" value={counts.folders} />
          <Count label="Requests" value={counts.requests} />
          <Count label="Scripts" value={counts.scripts} />
          <Count label="Variables" value={counts.variables} />
        </div>

        {report.containsSecrets ? (
          <div className="rounded-md border border-[var(--warning)]/40 bg-[var(--warning)]/10 px-3 py-2 text-[10px] leading-4 text-[var(--warning)]">
            Imported data contains secret variables or auth credentials. Export
            will warn before writing them as plaintext.
          </div>
        ) : null}

        {report.warnings.length === 0 ? (
          <p className="rounded-md border border-[var(--border)] bg-[var(--surface-2)]/50 px-3 py-2 text-[10px] text-[var(--text-faint)]">
            No compatibility warnings.
          </p>
        ) : (
          <div className="overflow-hidden rounded-md border border-[var(--border)]">
            <div className="border-b border-[var(--border)] bg-[var(--surface-2)] px-3 py-1.5 text-[9px] uppercase tracking-[0.06em] text-[var(--text-faint)]">
              Compatibility warnings
            </div>
            {report.warnings.map((warning, index) => (
              <div
                key={`${warning.code}-${index}`}
                className="border-b border-[var(--border)] px-3 py-2 last:border-b-0"
              >
                <div className="flex items-center gap-2">
                  <span className="rounded border border-[var(--warning)]/40 bg-[var(--warning)]/10 px-1.5 py-px font-mono text-[8px] text-[var(--warning)]">
                    {warning.code}
                  </span>
                  {warning.path ? (
                    <span className="min-w-0 truncate text-[9px] text-[var(--text-faint)]">
                      {warning.path}
                    </span>
                  ) : null}
                </div>
                <p className="mt-1 text-[10px] leading-4 text-[var(--text-muted)]">
                  {warning.message}
                </p>
              </div>
            ))}
          </div>
        )}
      </div>
    </Modal>
  );
}

function Count({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-md border border-[var(--border)] bg-[var(--surface-2)]/50 px-2 py-1.5">
      <div className="text-[15px] font-semibold text-[var(--text)]">{value}</div>
      <div className="text-[9px] uppercase tracking-[0.05em] text-[var(--text-faint)]">
        {label}
      </div>
    </div>
  );
}
