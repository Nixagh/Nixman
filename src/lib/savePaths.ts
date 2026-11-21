import { save } from "@tauri-apps/plugin-dialog";

import type { AppSettings_Serialize } from "./ipc/bindings";

export function joinPath(directory: string, fileName: string): string {
  const trimmed = directory.trim().replace(/[\\/]+$/, "");
  return trimmed ? `${trimmed}/${fileName}` : fileName;
}

export function sanitizeFileName(fileName: string): string {
  const withoutReserved = fileName.replace(/[<>:"/\\|?*]/g, "_");
  const cleaned = [...withoutReserved]
    .map((character) => (character.charCodeAt(0) < 32 ? "_" : character))
    .join("")
    .replace(/[. ]+$/, "")
    .trim();
  return cleaned || "response.bin";
}

export function timestampedFileName(
  fileName: string,
  date: Date = new Date(),
): string {
  const clean = sanitizeFileName(fileName);
  const dot = clean.lastIndexOf(".");
  const base = dot > 0 ? clean.slice(0, dot) : clean;
  const extension = dot > 0 ? clean.slice(dot) : "";
  const stamp = [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, "0"),
    String(date.getDate()).padStart(2, "0"),
    "-",
    String(date.getHours()).padStart(2, "0"),
    String(date.getMinutes()).padStart(2, "0"),
    String(date.getSeconds()).padStart(2, "0"),
    String(date.getMilliseconds()).padStart(3, "0"),
  ].join("");
  return `${base}-${stamp}${extension}`;
}

export async function resolveSavePath(
  settings: AppSettings_Serialize | null,
  title: string,
  suggestedName: string,
): Promise<string | null> {
  const directory = settings?.defaultSavePath?.trim() ?? "";
  const fileName = sanitizeFileName(suggestedName);
  if (settings?.saveWithoutPrompt && directory) {
    return joinPath(directory, timestampedFileName(fileName));
  }
  const selected = await save({
    title,
    defaultPath: directory ? joinPath(directory, fileName) : fileName,
  });
  return typeof selected === "string" && selected.trim() ? selected : null;
}
