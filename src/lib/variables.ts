import type {
  HeaderEntry_Deserialize,
  Variable_Serialize,
} from "./ipc/bindings";

export type VariableScope = "globals" | "collection" | "environment";

export type ScopeVariable = {
  key: string;
  value: string;
  secret: boolean;
  scope: VariableScope;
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
  environment?: Variable_Serialize[];
}): ScopeVariable[] {
  const merged = new Map<string, ScopeVariable>();
  const scopes: Array<[VariableScope, Variable_Serialize[] | undefined]> = [
    ["globals", input.globals],
    ["collection", input.collection],
    ["environment", input.environment],
  ];

  for (const [scope, values] of scopes) {
    for (const variable of values ?? []) {
      const key = variable.key.trim();
      if (!variable.enabled || !key) {
        continue;
      }
      merged.set(key, {
        key,
        value: variable.value,
        secret: variable.secret,
        scope,
      });
    }
  }

  return [...merged.values()];
}

export function toHeaderEntries(
  variables: ScopeVariable[],
): HeaderEntry_Deserialize[] {
  return variables.map((variable) => ({
    key: variable.key,
    value: variable.value,
    enabled: true,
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
