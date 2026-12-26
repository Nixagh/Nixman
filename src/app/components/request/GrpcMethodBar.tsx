import { AlertCircle, Loader2 } from "lucide-react";
import { useState } from "react";

import {
  findCatalogService,
  GRPC_DEADLINE_MAX_MS,
  GRPC_DEADLINE_MIN_MS,
  methodKindLabel,
  normalizeDeadlineMs,
} from "@/lib/grpc";
import type { GrpcServiceInfo, ProtoCatalog } from "@/lib/ipc/bindings";
import type { GrpcDraft } from "@/lib/requestTypes";
import { SelectMenu } from "../ui/SelectMenu";

export function GrpcMethodBar({
  catalog,
  grpc,
  loading,
  compileError,
  onService,
  onMethod,
  onDeadline,
}: {
  catalog: ProtoCatalog | null;
  grpc: GrpcDraft;
  loading: boolean;
  compileError: string | null;
  onService: (service: string) => void;
  onMethod: (method: string) => void;
  onDeadline: (deadlineMs: number) => void;
}) {
  const service = findCatalogService(catalog, grpc.service);
  const services = catalog?.services ?? [];
  const selectedMethod = service?.methods.find((method) => method.name === grpc.method) ?? null;

  return (
    <div className="flex h-[var(--compact-height)] shrink-0 items-center gap-2 border-b border-[var(--border)] bg-[var(--surface)] px-3">
      <SelectMenu
        value={grpc.service}
        onValueChange={onService}
        ariaLabel="gRPC service"
        placeholder={services.length === 0 ? "No services compiled" : "Service…"}
        triggerClassName="h-[22px] w-[240px] min-w-[120px] truncate rounded-md border border-[var(--border)] bg-[var(--surface-2)] px-2 text-[10px] text-[var(--text)] outline-none hover:border-[var(--border-strong)] focus:border-[var(--accent)]"
        contentClassName="w-[300px]"
        options={groupServices(services)}
      />

      <SelectMenu
        value={grpc.method}
        onValueChange={onMethod}
        ariaLabel="gRPC method"
        placeholder={service ? "Method…" : "Pick a service"}
        triggerClassName="h-[22px] w-[200px] min-w-[110px] truncate rounded-md border border-[var(--border)] bg-[var(--surface-2)] px-2 text-[10px] text-[var(--text)] outline-none hover:border-[var(--border-strong)] focus:border-[var(--accent)] disabled:opacity-50"
        contentClassName="w-[320px]"
        options={[
          {
            options: (service?.methods ?? []).map((method) => ({
              value: method.name,
              label: method.name,
              description: methodKindLabel(method.kind),
              disabled: !method.supported,
            })),
          },
        ]}
      />

      {selectedMethod ? (
        <span
          title={`Request path ${selectedMethod.path}`}
          className="shrink-0 rounded border border-[var(--border)] px-1.5 py-0.5 text-[9px] text-[var(--text-muted)]"
        >
          {methodKindLabel(selectedMethod.kind)}
        </span>
      ) : null}

      <div className="flex-1" />

      {loading ? (
        <span className="flex shrink-0 items-center gap-1 text-[10px] text-[var(--text-faint)]">
          <Loader2 size={11} className="animate-spin" />
          Compiling protos
        </span>
      ) : compileError ? (
        <span
          title={compileError}
          className="flex min-w-0 shrink items-center gap-1 text-[10px] text-[var(--danger)]"
        >
          <AlertCircle size={11} className="shrink-0" />
          <span className="truncate">Proto compile failed</span>
        </span>
      ) : services.length === 0 ? (
        <span className="shrink-0 text-[10px] text-[var(--text-faint)]">
          Add .proto files in the Protos tab
        </span>
      ) : (
        <span className="shrink-0 font-mono text-[9px] text-[var(--text-faint)]">
          {services.length} service{services.length === 1 ? "" : "s"}
        </span>
      )}

      <label className="flex shrink-0 items-center gap-1.5 text-[10px] text-[var(--text-muted)]">
        Deadline
        <DeadlineField value={grpc.deadlineMs} onDeadline={onDeadline} />
        ms
      </label>
    </div>
  );
}

/**
 * Keeps the digits being typed instead of snapping them back on every key, which is what
 * makes a short deadline typeable at all; the value settles into range when the field is left.
 */
function DeadlineField({
  value,
  onDeadline,
}: {
  value: number;
  onDeadline: (deadlineMs: number) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);

  return (
    <input
      type="number"
      min={GRPC_DEADLINE_MIN_MS}
      max={GRPC_DEADLINE_MAX_MS}
      step={100}
      value={draft ?? String(value)}
      onChange={(event) => {
        setDraft(event.target.value);
        const next = Number(event.target.value);
        if (
          event.target.value !== "" &&
          Number.isFinite(next) &&
          next >= GRPC_DEADLINE_MIN_MS &&
          next <= GRPC_DEADLINE_MAX_MS
        ) {
          onDeadline(next);
        }
      }}
      onBlur={(event) => {
        const raw = event.target.value;
        setDraft(null);
        // An emptied field is an abandoned edit, so it falls back to the stored deadline
        // rather than to the shortest one the shell accepts.
        if (raw.trim() !== "" && Number.isFinite(Number(raw))) {
          onDeadline(normalizeDeadlineMs(raw));
        }
      }}
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          event.currentTarget.blur();
        }
      }}
      aria-label="gRPC deadline in milliseconds"
      className="h-[22px] w-[72px] rounded-md border border-[var(--border)] bg-[var(--surface-2)] px-1.5 font-mono text-[10px] text-[var(--text)] outline-none focus:border-[var(--accent)]"
    />
  );
}

function groupServices(services: GrpcServiceInfo[]) {
  const byPackage = new Map<string, GrpcServiceInfo[]>();
  for (const service of services) {
    const key = service.package || "(no package)";
    const bucket = byPackage.get(key);
    if (bucket) {
      bucket.push(service);
    } else {
      byPackage.set(key, [service]);
    }
  }
  return [...byPackage.entries()].map(([name, group]) => ({
    label: name,
    options: group.map((service) => ({
      value: service.fullName,
      label: service.name,
      description: `${service.methods.length} method${service.methods.length === 1 ? "" : "s"}`,
    })),
  }));
}
