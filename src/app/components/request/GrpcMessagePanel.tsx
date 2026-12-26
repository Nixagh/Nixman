import { Braces, Wand2 } from "lucide-react";
import { useMemo } from "react";

import { formatJson } from "@/lib/body";
import type { ScopeVariable } from "@/lib/variables";
import { TemplateEditor } from "./TemplateEditor";

export function GrpcMessagePanel({
  message,
  sample,
  variables,
  onChange,
  onVariableClick,
}: {
  message: string;
  sample: string | null;
  variables: ScopeVariable[];
  onChange: (message: string) => void;
  onVariableClick: (token: string) => void;
}) {
  const problem = useMemo(() => {
    const result = formatJson(message);
    return "error" in result ? result.error : null;
  }, [message]);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex h-[var(--compact-height)] shrink-0 items-center gap-2 border-b border-[var(--border)] px-3">
        <span className="text-[10px] text-[var(--text-faint)]">
          Request message as JSON · <code className="font-mono">{"{{variable}}"}</code> resolves
          before sending
        </span>
        <div className="flex-1" />
        {sample ? (
          <button
            type="button"
            onClick={() => onChange(sample)}
            title="Replace with a sample built from the message descriptor"
            className="flex h-[22px] items-center gap-1.5 rounded-md border border-[var(--border)] px-2 text-[10px] text-[var(--text-muted)] hover:border-[var(--border-strong)] hover:text-[var(--text)]"
          >
            <Braces size={11} />
            Insert sample
          </button>
        ) : null}
        <button
          type="button"
          onClick={() => {
            const result = formatJson(message);
            if ("value" in result) {
              onChange(result.value);
            }
          }}
          disabled={problem !== null}
          title="Format JSON"
          className="flex h-[22px] items-center gap-1.5 rounded-md border border-[var(--border)] px-2 text-[10px] text-[var(--text-muted)] hover:border-[var(--border-strong)] hover:text-[var(--text)] disabled:opacity-40"
        >
          <Wand2 size={11} />
          Format
        </button>
      </div>

      <TemplateEditor
        value={message}
        onChange={onChange}
        variables={variables}
        onVariableClick={onVariableClick}
        placeholder='{ "name": "Ada" }'
        ariaLabel="gRPC request message"
        variant="body"
        language="json"
        className="min-h-0 flex-1"
      />

      <div
        className={`flex h-[var(--compact-height)] shrink-0 items-center gap-2 border-t border-[var(--border)] px-3 text-[10px] ${
          problem ? "text-[var(--danger)]" : "text-[var(--text-faint)]"
        }`}
      >
        {problem ? (
          <span className="selectable truncate" title={problem}>
            Message is not valid JSON · {problem}
          </span>
        ) : (
          <span>Field names follow the .proto, including <code className="font-mono">snake_case</code>.</span>
        )}
      </div>
    </div>
  );
}
