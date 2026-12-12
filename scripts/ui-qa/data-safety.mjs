import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { homedir, platform } from "node:os";

/**
 * The QA build must never point at the developer's own library, so the harness
 * fingerprints the real app data directory before and after a run and fails on
 * any change outside the response cache, which the app prunes by itself.
 */

const VOLATILE = /(^|[\\/])temp([\\/]|$)/;

export function appDataDir(identifier) {
  if (platform() === "win32") {
    return join(process.env.APPDATA ?? "", identifier);
  }
  if (platform() === "darwin") {
    return join(homedir(), "Library", "Application Support", identifier);
  }
  return join(process.env.XDG_DATA_HOME ?? join(homedir(), ".local", "share"), identifier);
}

function walk(root, out = []) {
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    const full = join(root, entry.name);
    if (entry.isDirectory()) {
      walk(full, out);
    } else {
      out.push(full);
    }
  }
  return out;
}

export function fingerprint(root) {
  if (!existsSync(root)) {
    return { missing: true, files: new Map() };
  }
  const files = new Map();
  for (const file of walk(root)) {
    if (VOLATILE.test(relative(root, file))) {
      continue;
    }
    const stat = statSync(file);
    files.set(relative(root, file), {
      hash: createHash("sha256").update(readFileSync(file)).digest("hex").slice(0, 16),
      size: stat.size,
    });
  }
  return { missing: false, files };
}

/** Lines describing added, removed or modified files; empty means untouched. */
export function diffFingerprints(before, after) {
  const changes = [];
  if (before.missing !== after.missing) {
    changes.push(`directory presence changed: ${before.missing} -> ${after.missing}`);
  }
  for (const [name, entry] of after.files) {
    const previous = before.files.get(name);
    if (!previous) {
      changes.push(`added ${name}`);
    } else if (previous.hash !== entry.hash) {
      changes.push(`modified ${name}`);
    }
  }
  for (const name of before.files.keys()) {
    if (!after.files.has(name)) {
      changes.push(`removed ${name}`);
    }
  }
  return changes;
}
