import { save } from "@tauri-apps/plugin-dialog";

import type {
  Collection_Serialize,
  Environment_Serialize,
  Item_Serialize,
} from "./ipc/bindings";
import {
  exportPostmanCollection,
  exportPostmanEnvironment,
} from "./ipc/postman";
import { useDialogStore } from "@/stores/dialog";
import { useToastStore } from "@/stores/toast";

function authHasSecret(auth: {
  password?: string;
  token?: string;
  value?: string;
}): boolean {
  return Boolean(auth.password || auth.token || auth.value);
}

export function collectionContainsSecrets(collection: Collection_Serialize): boolean {
  const itemHasSecret = (items: Item_Serialize[]): boolean =>
    items.some((item) => {
      if (item.type === "folder") {
        return (
          item.variables.some((variable) => variable.secret) ||
          authHasSecret(item.auth) ||
          itemHasSecret(item.items)
        );
      }
      return authHasSecret(item.auth);
    });

  return (
    collection.variables.some((variable) => variable.secret) ||
    authHasSecret(collection.auth) ||
    itemHasSecret(collection.items)
  );
}

export function environmentContainsSecrets(
  environment: Environment_Serialize,
): boolean {
  return environment.values.some((variable) => variable.secret);
}

function fileName(name: string, suffix: string): string {
  const withoutInvalid = name
    .trim()
    .replace(/[<>:"/\\|?*]/g, "-")
    .replace(/\s+/g, " ");
  const safe = [...withoutInvalid]
    .map((character) =>
      character.charCodeAt(0) < 32 ? "-" : character,
    )
    .join("")
    .slice(0, 120);
  return `${safe || "nixman"}${suffix}`;
}

async function confirmSecrets(): Promise<boolean> {
  return useDialogStore.getState().confirm({
    title: "Export secrets?",
    message:
      "This export contains secret values and auth credentials as plaintext. Anyone with the file can read them.",
    confirmLabel: "Export anyway",
  });
}

export async function exportCollectionToPostman(
  collection: Collection_Serialize,
): Promise<void> {
  if (collectionContainsSecrets(collection) && !(await confirmSecrets())) {
    return;
  }
  const path = await save({
    title: "Export Postman collection",
    defaultPath: fileName(collection.name, ".postman_collection.json"),
    filters: [{ name: "Postman collection", extensions: ["json"] }],
  });
  if (typeof path !== "string" || !path.trim()) {
    return;
  }
  try {
    const report = await exportPostmanCollection(collection.id, path);
    useToastStore
      .getState()
      .push(`Collection exported (${report.bytes} bytes)`, "success");
  } catch (error) {
    useToastStore
      .getState()
      .push(error instanceof Error ? error.message : String(error), "error");
  }
}

export async function exportEnvironmentToPostman(
  environment: Environment_Serialize,
): Promise<void> {
  if (
    environmentContainsSecrets(environment) &&
    !(await confirmSecrets())
  ) {
    return;
  }
  const path = await save({
    title: "Export Postman environment",
    defaultPath: fileName(environment.name, ".postman_environment.json"),
    filters: [{ name: "Postman environment", extensions: ["json"] }],
  });
  if (typeof path !== "string" || !path.trim()) {
    return;
  }
  try {
    const report = await exportPostmanEnvironment(environment.id, path);
    useToastStore
      .getState()
      .push(`Environment exported (${report.bytes} bytes)`, "success");
  } catch (error) {
    useToastStore
      .getState()
      .push(error instanceof Error ? error.message : String(error), "error");
  }
}
