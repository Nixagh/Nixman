import type {
  CompletionContext,
  CompletionResult,
} from "@codemirror/autocomplete";

type ScriptCompletion = {
  label: string;
  detail: string;
  apply?: string;
};

const scopeMethods = (scope: string): ScriptCompletion[] =>
  ["get", "set", "unset", "has", "clear", "toObject", "replaceIn"].map(
    (method) => ({
      label: `${scope}.${method}`,
      detail: method === "replaceIn" ? "string" : "method",
    }),
  );

const SCRIPT_COMPLETIONS: ScriptCompletion[] = [
  {
    label: "pm.test",
    detail: "test block",
    apply: "pm.test('test name', () => {\n\tpm.expect(pm.response.code).to.equal(200);\n});",
  },
  {
    label: "pm.expect",
    detail: "assertion",
    apply: "pm.expect(value)",
  },
  {
    label: "pm.sendRequest",
    detail: "async request",
    apply: "pm.sendRequest('https://api.example.com', (error, response) => {\n\tif (!error) {\n\t\tconsole.log(response.json());\n\t}\n});",
  },
  ...scopeMethods("pm.environment"),
  ...scopeMethods("pm.collectionVariables"),
  ...scopeMethods("pm.globals"),
  ...scopeMethods("pm.variables"),
  {
    label: "pm.request.method",
    detail: "string",
  },
  {
    label: "pm.request.url",
    detail: "string",
  },
  {
    label: "pm.request.headers.get",
    detail: "method",
  },
  {
    label: "pm.request.headers.has",
    detail: "method",
  },
  {
    label: "pm.request.headers.add",
    detail: "method",
  },
  {
    label: "pm.request.headers.upsert",
    detail: "method",
  },
  {
    label: "pm.request.headers.remove",
    detail: "method",
  },
  {
    label: "pm.request.headers.toObject",
    detail: "method",
  },
  {
    label: "pm.response.code",
    detail: "number",
  },
  {
    label: "pm.response.status",
    detail: "string",
  },
  {
    label: "pm.response.responseTime",
    detail: "number",
  },
  {
    label: "pm.response.responseSize",
    detail: "number",
  },
  {
    label: "pm.response.headers.get",
    detail: "method",
  },
  {
    label: "pm.response.headers.has",
    detail: "method",
  },
  {
    label: "pm.response.json",
    detail: "method",
  },
  {
    label: "pm.response.text",
    detail: "method",
  },
  {
    label: "console.log",
    detail: "log",
  },
  {
    label: "console.warn",
    detail: "warn",
  },
  {
    label: "console.error",
    detail: "error",
  },
  {
    label: "console.info",
    detail: "info",
  },
  {
    label: "console.debug",
    detail: "debug",
  },
];

export function scriptCompletion(
  context: CompletionContext,
): CompletionResult | null {
  const match = context.matchBefore(/[\w$.]*/);
  if (!match || (match.from === match.to && !context.explicit)) {
    return null;
  }
  const typed = match.text.toLowerCase();
  const options = SCRIPT_COMPLETIONS.filter((option) =>
    option.label.toLowerCase().startsWith(typed),
  ).map((option) => ({
    label: option.label,
    detail: option.detail,
    type: "function",
    apply: option.apply ?? option.label,
  }));
  if (options.length === 0) {
    return null;
  }
  return {
    from: match.from,
    options,
    validFor: /^[\w$.]*$/,
  };
}
