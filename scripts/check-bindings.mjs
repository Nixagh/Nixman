import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";

const target = path.resolve("src/lib/ipc/bindings.ts");
const before = readFileSync(target);
const result = spawnSync(
  "cargo",
  [
    "run",
    "--manifest-path",
    "src-tauri/Cargo.toml",
    "--bin",
    "export_bindings",
  ],
  { stdio: "inherit" },
);
if (result.status !== 0) {
  process.exit(result.status ?? 1);
}
const after = readFileSync(target);
if (!before.equals(after)) {
  console.error(
    "Generated bindings changed. Commit src/lib/ipc/bindings.ts before release.",
  );
  process.exit(1);
}
console.log("Typed bindings are up to date.");
