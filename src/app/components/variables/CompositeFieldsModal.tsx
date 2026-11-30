import { Plus, X } from "lucide-react";
import { useState } from "react";

import {
  COMPOSITE_DESCRIPTIONS,
  COMPOSITE_KINDS,
  COMPOSITE_LABELS,
  appendCompositeField,
  parseComposite,
  removeCompositeField,
  serializeComposite,
  updateCompositeField,
  type CompositeKind,
  type CompositeValue,
} from "@/lib/compositeValue";
import type { ScopeVariable } from "@/lib/variables";

import { TemplateEditor } from "../request/TemplateEditor";
import { Modal } from "../ui/Modal";
import { SelectMenu } from "../ui/SelectMenu";

type CompositeFieldsModalProps = {
  title: string;
  source: string;
  kind: CompositeKind;
  variables: ScopeVariable[];
  onVariableClick?: (token: string) => void;
  applyLabel?: string;
  zClass?: string;
  onApply: (next: string) => void;
  onClose: () => void;
};

const KIND_OPTIONS = [
  {
    label: "Field shape",
    options: COMPOSITE_KINDS.map((kind) => ({
      value: kind,
      label: COMPOSITE_LABELS[kind],
      description: COMPOSITE_DESCRIPTIONS[kind],
    })),
  },
];

const FIELD_COLUMNS =
  "grid grid-cols-[minmax(80px,0.8fr)_minmax(140px,1.5fr)_26px] items-center gap-2";

export function CompositeFieldsModal({
  title,
  source,
  kind,
  variables,
  onVariableClick,
  applyLabel = "Apply",
  zClass = "z-[100]",
  onApply,
  onClose,
}: CompositeFieldsModalProps) {
  const [parsed, setParsed] = useState<CompositeValue>(() =>
    parseComposite(source, kind),
  );
  const [raw, setRaw] = useState<string | null>(null);

  const text = raw ?? serializeComposite(parsed);
  const changed = text !== source;

  const backToFields = () => {
    setParsed(parseComposite(raw ?? "", parsed.kind));
    setRaw(null);
  };

  const toggleMode = () => {
    if (raw === null) {
      setRaw(serializeComposite(parsed));
    } else {
      backToFields();
    }
  };

  return (
    <Modal
      title={title}
      onClose={onClose}
      widthClass="max-w-[620px]"
      zClass={zClass}
      footer={
        <>
          <button
            type="button"
            onClick={toggleMode}
            className="mr-auto h-[28px] rounded-md px-1.5 text-[11px] text-[var(--text-muted)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]"
          >
            {raw === null ? "Edit as text" : "Edit as fields"}
          </button>
          <button
            type="button"
            onClick={onClose}
            className="h-[28px] rounded-md border border-[var(--border)] px-3 text-[11px] text-[var(--text-muted)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => onApply(text)}
            disabled={!changed}
            className="h-[28px] rounded-md bg-[var(--accent)] px-3 text-[11px] font-semibold text-white hover:bg-[var(--accent-hover)] disabled:opacity-50"
          >
            {applyLabel}
          </button>
        </>
      }
    >
      <div className="flex flex-col gap-2.5 p-4">
        {raw === null ? (
          <>
            <div className="flex items-center gap-2">
              <SelectMenu
                ariaLabel="Field shape"
                value={parsed.kind}
                onValueChange={(next) => setParsed(parseComposite(text, next))}
                options={KIND_OPTIONS}
                triggerClassName="h-[28px] w-[168px] shrink-0 rounded-md border border-[var(--border)] bg-[var(--surface-2)] px-2 text-[11px] text-[var(--text)] outline-none hover:border-[var(--border-strong)] focus:border-[var(--accent)]"
              />
              <span className="min-w-0 flex-1 truncate text-[10px] text-[var(--text-faint)]">
                {COMPOSITE_DESCRIPTIONS[parsed.kind]}
              </span>
            </div>

            <div className="rounded-md border border-[var(--border)]">
              <div
                className={`${FIELD_COLUMNS} border-b border-[var(--border)] bg-[var(--surface-2)] px-2 py-1.5 text-[10px] uppercase tracking-[0.06em] text-[var(--text-faint)]`}
              >
                <span>Field</span>
                <span>Value</span>
                <span />
              </div>
              {parsed.fields.map((field, index) => (
                <div
                  key={field.id}
                  className={`${FIELD_COLUMNS} border-b border-[var(--border)] px-2 last:border-b-0`}
                >
                  <input
                    value={field.key}
                    onChange={(event) =>
                      setParsed((current) =>
                        updateCompositeField(current, field.id, {
                          key: event.target.value,
                        }),
                      )
                    }
                    placeholder="name"
                    spellCheck={false}
                    aria-label={`Field ${index + 1}`}
                    className="h-[28px] w-full min-w-0 rounded-md border border-[var(--border)] bg-[var(--surface-2)] px-2 font-mono text-[11px] outline-none placeholder:text-[var(--text-faint)] focus:border-[var(--accent)]"
                  />
                  <TemplateEditor
                    value={field.value}
                    onChange={(value) =>
                      setParsed((current) =>
                        updateCompositeField(current, field.id, { value }),
                      )
                    }
                    variables={variables}
                    onVariableClick={onVariableClick ?? (() => undefined)}
                    placeholder="value"
                    ariaLabel={`Value ${index + 1}`}
                    variant="compact"
                    className="h-[28px] w-full overflow-hidden"
                  />
                  <button
                    type="button"
                    onClick={() =>
                      setParsed((current) => removeCompositeField(current, field.id))
                    }
                    aria-label={`Remove field ${index + 1}`}
                    className="flex h-6 w-6 items-center justify-center rounded text-[var(--text-faint)] hover:bg-[var(--surface-2)] hover:text-[var(--danger)]"
                  >
                    <X size={12} />
                  </button>
                </div>
              ))}
              {parsed.fields.length === 0 ? (
                <p className="px-2 py-2.5 text-[11px] leading-4 text-[var(--text-faint)]">
                  No fields match this shape. Pick another one, add a field, or edit
                  the value as text.
                </p>
              ) : null}
              <button
                type="button"
                onClick={() => setParsed((current) => appendCompositeField(current))}
                className="flex w-full items-center gap-1.5 border-t border-[var(--border)] px-2 py-1.5 text-left text-[11px] text-[var(--text-muted)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]"
              >
                <Plus size={12} />
                Add field
              </button>
            </div>
          </>
        ) : (
          <textarea
            value={raw}
            onChange={(event) => setRaw(event.target.value)}
            spellCheck={false}
            aria-label="Value as text"
            className="min-h-[112px] w-full resize-y rounded-md border border-[var(--border)] bg-[var(--surface-2)] p-2 font-mono text-[11px] leading-[18px] outline-none focus:border-[var(--accent)]"
          />
        )}

        <div className="flex flex-col gap-1">
          <span className="text-[10px] uppercase tracking-[0.06em] text-[var(--text-faint)]">
            Result
          </span>
          <p
            className={`max-h-[76px] overflow-auto whitespace-pre-wrap break-all rounded-md border px-2 py-1.5 font-mono text-[11px] leading-[18px] ${
              changed
                ? "border-[var(--accent)] bg-[var(--surface-2)] text-[var(--text)]"
                : "border-[var(--border)] bg-[var(--surface-2)] text-[var(--text-muted)]"
            }`}
          >
            {text || "—"}
          </p>
          <span className="text-[10px] leading-4 text-[var(--text-faint)]">
            Separators, spacing and anything the shape does not match stay verbatim, so
            applying untouched fields changes nothing.
          </span>
        </div>
      </div>
    </Modal>
  );
}
