import { spawnSync } from "node:child_process";

const isWindows = process.platform === "win32";
const npmCommand = isWindows ? (process.env.ComSpec ?? "cmd.exe") : "npm";
const npmArgs = isWindows ? ["/d", "/s", "/c", "npm run check"] : ["run", "check"];
const cargo = "cargo";

const steps = [
  ["Frontend checks", npmCommand, npmArgs],
  ["Rust formatting", cargo, ["fmt", "--all", "--", "--check"]],
  [
    "Rust clippy",
    cargo,
    ["clippy", "--workspace", "--all-targets", "--", "-D", "warnings"],
  ],
  ["Rust tests", cargo, ["test", "--workspace"]],
  ["Dependency policy", cargo, ["deny", "check"]],
  ["Typed bindings", process.execPath, ["scripts/check-bindings.mjs"]],
];

for (const [label, command, args] of steps) {
  console.log(`\n== ${label} ==`);
  const result = spawnSync(command, args, {
    stdio: "inherit",
  });
  if (result.status !== 0) {
    console.error(`\n${label} failed.`);
    process.exit(result.status ?? 1);
  }
}
console.log("\nAll verification steps passed.");
