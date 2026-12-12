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
// The generator always emits LF, while a checkout with core.autocrlf can hold CRLF.
const sameContent =
  before.toString("utf8").replace(/\r\n/g, "\n") === after.toString("utf8").replace(/\r\n/g, "\n");
if (!sameContent) {
  console.error(
    "Generated bindings changed. Commit src/lib/ipc/bindings.ts before release.",
  );
  process.exit(1);
}
console.log("Typed bindings are up to date.");
