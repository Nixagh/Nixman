import type { Variable_Serialize } from "./ipc/bindings";
import { newId } from "./id";

export type VariableRow = Variable_Serialize & { id: string };

export function emptyVariableRow(): VariableRow {
  return { id: newId(), key: "", value: "", enabled: true, secret: false };
}

export function variableRowsFrom(values: Variable_Serialize[]): VariableRow[] {
  const rows = values.map((value) => ({ ...value, id: newId() }));
  const last = rows.at(-1);
  if (!last || last.key !== "" || last.value !== "") {
    rows.push(emptyVariableRow());
  }
  return rows;
}

export function variablesFromRows(rows: VariableRow[]): Variable_Serialize[] {
  return rows
    .filter((row) => row.key.trim() !== "")
    .map((row) => ({
      key: row.key.trim(),
      value: row.value,
      enabled: row.enabled,
      secret: row.secret,
      ...(row.secretRef ? { secretRef: row.secretRef } : {}),
    }));
}
