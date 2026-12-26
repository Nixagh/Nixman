import { FilePlus2, FileUp, Trash2 } from "lucide-react";
import { open } from "@tauri-apps/plugin-dialog";
import { useState } from "react";

import { newProtoFile, protoFileSize } from "@/lib/grpc";
import { readProtoFile } from "@/lib/ipc/grpc";
import type { ProtoCatalog, ProtoFile } from "@/lib/ipc/bindings";
import { useGrpcStore } from "@/stores/grpc";
import { useLibraryStore } from "@/stores/library";
import { useToastStore } from "@/stores/toast";

import { TemplateEditor } from "./TemplateEditor";
import type { ScopeVariable } from "@/lib/variables";

const STARTER_PROTO = `syntax = "proto3";

package example;

service Greeter {
  rpc SayHello (HelloRequest) returns (HelloReply);
}

message HelloRequest {
  string name = 1;
}

message HelloReply {
  string message = 1;
}
`;

export function GrpcProtosPanel({
  collectionId,
  files,
  catalog,
  compileError,
  variables,
  onVariableClick,
}: {
  collectionId: string | null;
  files: ProtoFile[];
  catalog: ProtoCatalog | null;
  compileError: string | null;
  variables: ScopeVariable[];
  onVariableClick: (token: string) => void;
}) {
  const [storedId, setStoredId] = useState<string | null>(files[0]?.id ?? null);
  // The list can lose the file being edited (remove, or a collection loaded elsewhere), so the
  // active id falls back while rendering instead of being repaired by an effect afterwards.
  const selectedId = files.some((file) => file.id === storedId) ? storedId : (files[0]?.id ?? null);
  const selected = files.find((file) => file.id === selectedId) ?? null;
  const [draft, setDraft] = useState<{ id: string; name: string; content: string } | null>(null);
  const buffer = draft && draft.id === selectedId ? draft.content : (selected?.content ?? "");
  const nameBuffer = draft && draft.id === selectedId ? draft.name : (selected?.name ?? "");
  const [busy, setBusy] = useState(false);

  if (!collectionId) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-2 px-6 text-center">
        <p className="text-[11px] text-[var(--text-muted)]">
          .proto files belong to a collection, so this request needs a home first.
        </p>
        <p className="text-[10px] text-[var(--text-faint)]">
          Save the request into a collection (Ctrl+S), then add its protos here.
        </p>
      </div>
    );
  }

  const persist = async (next: ProtoFile[]) => {
    setBusy(true);
    try {
      const ok = await useLibraryStore
        .getState()
        .updateCollection(collectionId, (current) => ({ ...current, protoFiles: next }));
      if (!ok) {
        return false;
      }
      await useGrpcStore.getState().recompile(collectionId, next);
      return true;
    } finally {
      setBusy(false);
    }
  };

  const addBlank = async () => {
    const taken = new Set(files.map((file) => file.name));
    let index = files.length + 1;
    while (taken.has(`service-${index}.proto`)) {
      index += 1;
    }
    const file = newProtoFile(`service-${index}.proto`, STARTER_PROTO);
    if (await persist([...files, file])) {
      setStoredId(file.id);
    }
  };

  const addFromFile = async () => {
    const picked = await open({
      multiple: false,
      filters: [{ name: "Protobuf schema", extensions: ["proto"] }],
    });
    if (typeof picked !== "string") {
      return;
    }
    try {
      const content = await readProtoFile(picked);
      const name = picked.split(/[\\/]/).pop() || "service.proto";
      const file = newProtoFile(name, content);
      if (await persist([...files, file])) {
        setStoredId(file.id);
      }
    } catch (error) {
      useToastStore.getState().push(messageOf(error), "error");
    }
  };

  const remove = async (id: string) => {
    await persist(files.filter((file) => file.id !== id));
  };

  const editName = (value: string) =>
    setDraft({ id: selectedId ?? "", name: value, content: buffer });
  const editContent = (value: string) =>
    setDraft({ id: selectedId ?? "", name: nameBuffer, content: value });

  const saveEdits = async () => {
    const ok = await persist(
      files.map((file) =>
        file.id === selectedId
          ? {
              ...file,
              name: nameBuffer.trim() || file.name,
              content: buffer,
              sizeBytes: protoFileSize(buffer),
            }
          : file,
      ),
    );
    // A saved draft stops being one, so the editor reads from the collection again and picks up
    // whatever the compiler and the stored file agree on.
    if (ok) {
      setDraft(null);
    }
  };

  const dirty =
    selected !== null && (buffer !== selected.content || nameBuffer !== selected.name);

  return (
    <div className="flex min-h-0 flex-1">
      <div className="flex w-[220px] shrink-0 flex-col border-r border-[var(--border)]">
        <div className="flex h-[var(--compact-height)] shrink-0 items-center gap-1 border-b border-[var(--border)] px-2">
          <span className="text-[10px] font-medium text-[var(--text-muted)]">
            {files.length} file{files.length === 1 ? "" : "s"}
          </span>
          <div className="flex-1" />
          <button
            type="button"
            onClick={() => void addFromFile()}
            disabled={busy}
            aria-label="Add proto from file"
            title="Add .proto from file"
            className="flex h-[22px] w-[22px] items-center justify-center rounded text-[var(--text-muted)] hover:bg-[var(--surface-2)] hover:text-[var(--text)] disabled:opacity-40"
          >
            <FileUp size={12} />
          </button>
          <button
            type="button"
            onClick={() => void addBlank()}
            disabled={busy}
            aria-label="Add empty proto"
            title="Add empty .proto"
            className="flex h-[22px] w-[22px] items-center justify-center rounded text-[var(--text-muted)] hover:bg-[var(--surface-2)] hover:text-[var(--text)] disabled:opacity-40"
          >
            <FilePlus2 size={12} />
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-auto">
          {files.length === 0 ? (
            <p className="px-3 py-2 text-[10px] leading-4 text-[var(--text-faint)]">
              No protos yet. Add a .proto file, or paste a schema here. Everything the compiler
              sees stays inside this collection.
            </p>
          ) : (
            files.map((file) => {
              const summary = catalog?.files.find((item) => item.name === file.name);
              const active = file.id === selectedId;
              return (
                <div
                  key={file.id}
                  className={`group flex items-center gap-1 border-b border-[var(--border)]/50 px-2 py-1.5 ${
                    active ? "bg-[var(--surface-2)]" : "hover:bg-[var(--surface-2)]/60"
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => setStoredId(file.id)}
                    className="min-w-0 flex-1 text-left"
                  >
                    <span className="block truncate font-mono text-[10px] text-[var(--text)]">
                      {file.name}
                    </span>
                    <span className="block truncate text-[9px] text-[var(--text-faint)]">
                      {summary
                        ? `${summary.package || "(no package)"} · ${summary.servicesCount} svc · ${summary.messagesCount} msg`
                        : `${formatKib(file.sizeBytes)} · not compiled`}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void remove(file.id)}
                    disabled={busy}
                    aria-label={`Remove ${file.name}`}
                    className="flex h-[20px] w-[20px] shrink-0 items-center justify-center rounded text-[var(--text-faint)] opacity-0 hover:bg-[var(--danger)]/10 hover:text-[var(--danger)] focus:opacity-100 group-hover:opacity-100 disabled:opacity-0"
                  >
                    <Trash2 size={11} />
                  </button>
                </div>
              );
            })
          )}
        </div>

        {compileError ? (
          <div className="max-h-[160px] shrink-0 overflow-auto border-t border-[var(--danger)]/30 bg-[var(--danger)]/10 px-2 py-1.5 text-[9px] leading-4 text-[var(--danger)]">
            <span className="selectable break-all whitespace-pre-wrap">{compileError}</span>
          </div>
        ) : null}
      </div>

      <div className="flex min-w-0 flex-1 flex-col">
        {selected ? (
          <>
            <div className="flex h-[var(--compact-height)] shrink-0 items-center gap-2 border-b border-[var(--border)] px-3">
              <input
                value={nameBuffer}
                onChange={(event) => editName(event.target.value)}
                aria-label="Proto file name"
                className="h-[22px] w-[220px] rounded-md border border-[var(--border)] bg-[var(--surface-2)] px-2 font-mono text-[10px] text-[var(--text)] outline-none focus:border-[var(--accent)]"
              />
              <span className="text-[9px] text-[var(--text-faint)]">
                {formatKib(protoFileSize(buffer))}
                {dirty ? " · unsaved" : ""}
              </span>
              <div className="flex-1" />
              <button
                type="button"
                onClick={() => void saveEdits()}
                disabled={!dirty || busy}
                className="h-[22px] rounded-md bg-[var(--accent)] px-2.5 text-[10px] font-medium text-white hover:bg-[var(--accent-hover)] disabled:opacity-40"
              >
                {busy ? "Compiling…" : "Save & compile"}
              </button>
            </div>
            <TemplateEditor
              value={buffer}
              onChange={editContent}
              variables={variables}
              onVariableClick={onVariableClick}
              placeholder="syntax = &quot;proto3&quot;;"
              ariaLabel="Proto source"
              variant="body"
              language="text"
              className="min-h-0 flex-1"
            />
          </>
        ) : (
          <div className="flex flex-1 items-center justify-center px-6 text-center text-[11px] text-[var(--text-faint)]">
            Select or add a .proto file to edit its schema.
          </div>
        )}
      </div>
    </div>
  );
}

function formatKib(bytes: number): string {
  return bytes < 1024 ? `${bytes} B` : `${(bytes / 1024).toFixed(1)} KiB`;
}

function messageOf(error: unknown): string {
  if (error && typeof error === "object") {
    const record = error as Record<string, unknown>;
    if (typeof record.message === "string") {
      return typeof record.code === "string" ? `${record.code}: ${record.message}` : record.message;
    }
  }
  return error instanceof Error ? error.message : String(error);
}
