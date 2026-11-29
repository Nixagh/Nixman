import type {
  HeaderEntry_Deserialize,
  Variable_Serialize,
} from "./ipc/bindings";

export type VariableScope = "globals" | "collection" | "folder" | "environment";

export type ScopeVariable = {
  key: string;
  value: string;
  secret: boolean;
  secretRef?: string | null;
  scope: VariableScope;
  scopeId?: string;
  scopeLabel: string;
  color?: string;
};

const HEX_COLOR = /^#[0-9a-f]{6}$/i;

export function normalizeEnvironmentColor(
  value: string | null | undefined,
): string | undefined {
  return value && HEX_COLOR.test(value) ? value.toLowerCase() : undefined;
}

export type FolderVariableScope = {
  id: string;
  name: string;
  variables: Variable_Serialize[];
};

export const DYNAMIC_VARIABLES = [
  "$uuid",
  "$guid",
  "$timestamp",
  "$isoTimestamp",
  "$randomInt",
] as const;

export function mergeVariables(input: {
  globals?: Variable_Serialize[];
  collection?: Variable_Serialize[];
  folders?: FolderVariableScope[];
  environment?: Variable_Serialize[];
  environmentColor?: string | null;
}): ScopeVariable[] {
  const merged = new Map<string, ScopeVariable>();

  const add = (
    scope: VariableScope,
    values: Variable_Serialize[] | undefined,
    scopeLabel: string,
    scopeId?: string,
    color?: string,
  ) => {
    for (const variable of values ?? []) {
      const key = variable.key.trim();
      if (!variable.enabled || !key) {
        continue;
      }
      merged.set(key, {
        key,
        value: variable.value,
        secret: variable.secret,
        secretRef: variable.secretRef,
        scope,
        scopeId,
        scopeLabel,
        color,
      });
    }
  };

  add("globals", input.globals, "Globals");
  add("collection", input.collection, "Collection");
  for (const folder of input.folders ?? []) {
    add("folder", folder.variables, folder.name, folder.id);
  }
  add(
    "environment",
    input.environment,
    "Environment",
    undefined,
    normalizeEnvironmentColor(input.environmentColor),
  );

  return [...merged.values()];
}

export function variableColor(variable?: ScopeVariable): string {
  if (!variable) {
    return "var(--var-missing)";
  }
  switch (variable.scope) {
    case "globals":
      return "var(--var-global)";
    case "collection":
      return "var(--var-collection)";
    case "folder":
      return "var(--var-folder)";
    case "environment":
      return variable.color ?? "var(--var-environment)";
  }
}

const SCOPE_COLORS: Record<VariableScope, string> = {
  globals: "var(--var-global)",
  collection: "var(--var-collection)",
  folder: "var(--var-folder)",
  environment: "var(--var-environment)",
};

export function variableScopeColor(
  scope: VariableScope,
  environmentColor?: string | null,
): string {
  return scope === "environment"
    ? normalizeEnvironmentColor(environmentColor) ?? SCOPE_COLORS.environment
    : SCOPE_COLORS[scope];
}

export function isDynamicVariable(token: string): boolean {
  return (DYNAMIC_VARIABLES as readonly string[]).includes(token);
}

export function toHeaderEntries(
  variables: ScopeVariable[],
): HeaderEntry_Deserialize[] {
  return variables.map((variable) => ({
    key: variable.key,
    value: variable.value,
    enabled: true,
    ...(variable.secretRef ? { secretRef: variable.secretRef } : {}),
  }));
}

export function extractTokens(texts: string[]): string[] {
  const tokens = new Set<string>();
  const pattern = /\{\{\s*([^{}]+?)\s*\}\}/g;

  for (const text of texts) {
    for (const match of text.matchAll(pattern)) {
      const token = match[1]?.trim();
      if (token) {
        tokens.add(token);
      }
    }
  }

  return [...tokens];
}

export function missingTokens(
  texts: string[],
  variables: ScopeVariable[],
): string[] {
  const known = new Set(variables.map((variable) => variable.key));
  const dynamic = new Set<string>(DYNAMIC_VARIABLES);

  return extractTokens(texts).filter(
    (token) => !known.has(token) && !dynamic.has(token),
  );
}
