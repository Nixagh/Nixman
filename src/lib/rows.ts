import { newId } from "./id";

export type KeyValueRow = {
  id: string;
  key: string;
  value: string;
  enabled: boolean;
  secretRef?: string;
};

export function createRow(initial: Partial<Omit<KeyValueRow, "id">> = {}): KeyValueRow {
  return {
    id: newId(),
    key: "",
    value: "",
    enabled: true,
    ...initial,
  };
}

/** Keep exactly one empty editable row at the end of a key/value table. */
export function ensureTrailingRow(rows: KeyValueRow[]): KeyValueRow[] {
  const last = rows.at(-1);
  if (!last || last.key !== "" || last.value !== "") {
    return [...rows, createRow()];
  }
  return rows;
}
