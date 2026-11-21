import { KeyRound, Pencil } from "lucide-react";

import {
  authOverrideHeader,
  authSummary,
  defaultAuth,
  resolveEffectiveAuth,
  type AuthDraft,
  type AuthSource,
} from "@/lib/auth";
import type {
  Collection_Serialize,
  Folder_Serialize,
} from "@/lib/ipc/bindings";
import type { KeyValueRow } from "@/lib/rows";

import { AuthForm } from "../auth/AuthForm";

export function AuthEditor({
  auth,
  onChange,
  collection,
  folders,
  headers,
  onEditSource,
}: {
  auth: AuthDraft;
  onChange: (auth: AuthDraft) => void;
  collection: Collection_Serialize | null;
  folders: Folder_Serialize[];
  headers: KeyValueRow[];
  onEditSource: (source: AuthSource) => void;
}) {
  const effective = resolveEffectiveAuth({
    requestAuth: auth,
    folders,
    collection,
  });
  const inherited = resolveEffectiveAuth({
    requestAuth: defaultAuth(),
    folders,
    collection,
  });
  const warning = authOverrideHeader(effective.auth, headers);
  const canEditSource =
    inherited.level === "folder" || inherited.level === "collection";

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-start gap-2 rounded-md border border-[var(--border)] bg-[var(--surface-2)]/40 px-3 py-2.5">
        <KeyRound
          size={14}
          className="mt-0.5 shrink-0 text-[var(--text-faint)]"
        />
        <div className="min-w-0 flex-1">
          <div className="text-[11px] font-medium text-[var(--text)]">
            {auth.type === "inherit"
              ? `Inherited from ${inherited.label}`
              : `Applied by ${effective.label}`}
          </div>
          <div className="mt-0.5 text-[10px] text-[var(--text-faint)]">
            {auth.type === "inherit"
              ? `${authSummary(inherited.auth)}. Change the auth type to override for this request.`
              : "This request overrides auth inherited from its folders and collection."}
          </div>
        </div>
        {canEditSource ? (
          <button
            type="button"
            onClick={() => onEditSource(inherited)}
            className="flex h-[24px] shrink-0 items-center gap-1 rounded-md border border-[var(--border)] px-2 text-[10px] text-[var(--text-muted)] hover:text-[var(--text)]"
          >
            <Pencil size={10} />
            Edit source
          </button>
        ) : null}
      </div>

      <AuthForm value={auth} onChange={onChange} />

      {warning ? (
        <div className="rounded-md border border-[var(--warning)]/40 bg-[var(--warning)]/10 px-3 py-2 text-[10px] leading-4 text-[var(--warning)]">
          {warning}
        </div>
      ) : null}
    </div>
  );
}
