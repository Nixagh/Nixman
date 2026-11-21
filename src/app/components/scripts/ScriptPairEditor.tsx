import { AlertTriangle, Code2, Wand2 } from "lucide-react";
import { useState } from "react";

import type { Scripts_Serialize } from "@/lib/ipc/bindings";
import type { ScopeVariable } from "@/lib/variables";

import { TemplateEditor } from "../request/TemplateEditor";

const UNSUPPORTED_APIS = [
  "require(",
  "pm.visualizer",
  "pm.execution",
  "setTimeout(",
  "setInterval(",
  "pm.cookies.set",
  "cheerio",
  "lodash",
  "xml2js",
];

const SNIPPETS = [
  {
    label: "Status test",
    code: "pm.test('status is 200', () => pm.expect(pm.response.code).to.equal(200));\n",
    phase: "tests" as const,
  },
  {
    label: "JSON test",
    code: "pm.test('has id', () => {\n  const data = pm.response.json();\n  pm.expect(data).to.have.property('id');\n});\n",
    phase: "tests" as const,
  },
  {
    label: "Set environment",
    code: "pm.environment.set('token', pm.response.json().token);\n",
    phase: "tests" as const,
  },
  {
    label: "Console",
    code: "console.log('debug', pm.variables.toObject());\n",
    phase: "preRequest" as const,
  },
];

export function ScriptPairEditor({
  scripts,
  onChange,
  variables = [],
  onVariableClick,
  labelPrefix = "",
}: {
  scripts: Scripts_Serialize;
  onChange: (scripts: Scripts_Serialize) => void;
  variables?: ScopeVariable[];
  onVariableClick?: (token: string) => void;
  labelPrefix?: string;
}) {
  const [tab, setTab] = useState<"preRequest" | "tests">("preRequest");
  const source = scripts[tab];
  const warnings = UNSUPPORTED_APIS.filter((needle) => source.includes(needle));

  const update = (value: string) =>
    onChange({ ...scripts, [tab]: value });

  const insertSnippet = (phase: "preRequest" | "tests", code: string) => {
    setTab(phase);
    onChange({
      ...scripts,
      [phase]: scripts[phase] + (scripts[phase] ? "\n" : "") + code,
    });
  };

  return (
    <div className="flex min-h-[260px] flex-1 flex-col gap-2">
      <div className="sticky top-0 z-20 flex flex-col gap-2 bg-[var(--surface)] pb-1">
        <div className="flex flex-wrap items-center gap-1">
          {(
            [
              ["preRequest", "Pre-request"],
              ["tests", "Tests"],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={`flex h-[26px] items-center gap-1.5 rounded-md border px-2.5 text-[10px] ${
                tab === id
                  ? "border-[var(--accent)] bg-[var(--accent)]/10 text-[var(--text)]"
                  : "border-[var(--border)] text-[var(--text-muted)] hover:text-[var(--text)]"
              }`}
            >
              {label}
              {scripts[id].trim() ? (
                <span className="h-1 w-1 rounded-full bg-[var(--accent)]" />
              ) : null}
            </button>
          ))}

          <div className="ml-auto flex items-center gap-1">
            <Wand2 size={11} className="text-[var(--text-faint)]" />
            {SNIPPETS.map((snippet) => (
              <button
                key={snippet.label}
                type="button"
                onClick={() => insertSnippet(snippet.phase, snippet.code)}
                className="h-[24px] rounded border border-[var(--border)] px-1.5 text-[9px] text-[var(--text-muted)] hover:text-[var(--text)]"
              >
                {snippet.label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-center gap-2 rounded-md border border-[var(--border)] bg-[var(--surface-2)]/40 px-2.5 py-1.5 text-[9px] text-[var(--text-faint)]">
          <Code2 size={11} />
          {tab === "preRequest"
            ? "Runs before the request. Can change method, URL, headers and variables."
            : "Runs after the response. Use pm.test and pm.expect for assertions."}
        </div>
      </div>

      <TemplateEditor
        key={tab}
        value={source}
        onChange={update}
        variables={variables}
        onVariableClick={onVariableClick ?? (() => undefined)}
        placeholder={
          tab === "preRequest"
            ? "pm.environment.set('token', '...');"
            : "pm.test('status is 200', () => pm.expect(pm.response.code).to.equal(200));"
        }
        ariaLabel={`${labelPrefix}${labelPrefix ? " " : ""}${tab === "preRequest" ? "pre-request" : "tests"} script`}
        variant="body"
        language="javascript"
        className="min-h-[240px] flex-1 overflow-hidden rounded-md border border-[var(--border)] bg-[var(--surface-2)] focus-within:border-[var(--accent)]"
      />

      {warnings.length > 0 ? (
        <div className="flex items-start gap-2 rounded-md border border-[var(--warning)]/40 bg-[var(--warning)]/10 px-3 py-2 text-[10px] leading-4 text-[var(--warning)]">
          <AlertTriangle size={12} className="mt-0.5 shrink-0" />
          Postman API may not be supported: {warnings.join(", ")}.
        </div>
      ) : null}
    </div>
  );
}
