import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const next = process.argv[2];
if (!next || !/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(next)) {
  console.error("Usage: npm run version:bump -- <semver>");
  console.error("Example: npm run version:bump -- 1.0.1");
  process.exit(1);
}

const files = {
  package: path.resolve("package.json"),
  lock: path.resolve("package-lock.json"),
  cargo: path.resolve("Cargo.toml"),
  tauri: path.resolve("src-tauri/tauri.conf.json"),
};

const packageJson = JSON.parse(readFileSync(files.package, "utf8"));
packageJson.version = next;
writeFileSync(files.package, `${JSON.stringify(packageJson, null, 2)}\n`);

const lock = JSON.parse(readFileSync(files.lock, "utf8"));
lock.version = next;
if (lock.packages?.[""]) {
  lock.packages[""].version = next;
}
writeFileSync(files.lock, `${JSON.stringify(lock, null, 2)}\n`);

const cargo = readFileSync(files.cargo, "utf8");
const updatedCargo = cargo.replace(
  /(\[workspace\.package\][\s\S]*?version = ")[^"]+(")/,
  `$1${next}$2`,
);
if (updatedCargo === cargo) {
  console.error("Could not find [workspace.package] version in Cargo.toml");
  process.exit(1);
}
writeFileSync(files.cargo, updatedCargo);

const tauri = JSON.parse(readFileSync(files.tauri, "utf8"));
tauri.version = next;
writeFileSync(files.tauri, `${JSON.stringify(tauri, null, 2)}\n`);

const lockUpdate = spawnSync(
  "cargo",
  ["metadata", "--no-deps", "--format-version", "1"],
  { stdio: "ignore" },
);
if (lockUpdate.status !== 0) {
  console.warn("Version files updated, but Cargo.lock could not be refreshed.");
}

console.log(`Version updated to ${next}.`);
console.log("Next: update CHANGELOG.md + docs/releases, run npm run verify.");
