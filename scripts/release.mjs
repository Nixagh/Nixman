import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";

const args = process.argv.slice(2);
const skipBuild = args.includes("--no-build");
const isWindows = process.platform === "win32";
const npmCommand = isWindows ? (process.env.ComSpec ?? "cmd.exe") : "npm";
const npmArgs = isWindows ? ["/d", "/s", "/c", "npm run tauri build"] : ["run", "tauri", "build"];
const packageJson = JSON.parse(readFileSync("package.json", "utf8"));
const version = packageJson.version;
const bundleRoot = path.resolve("target/release/bundle");
const extensions = new Set([
  ".msi",
  ".exe",
  ".dmg",
  ".appimage",
  ".deb",
  ".rpm",
  ".tar.gz",
]);

function run(command, commandArgs) {
  const result = spawnSync(command, commandArgs, {
    stdio: "inherit",
    env: process.env,
  });
  if (result.status !== 0) {
    process.exit(result.status ?? 1);
  }
}

function collect(directory) {
  const output = [];
  for (const entry of readdirSync(directory)) {
    const full = path.join(directory, entry);
    if (statSync(full).isDirectory()) {
      output.push(...collect(full));
      continue;
    }
    if ([...extensions].some((extension) => entry.toLowerCase().endsWith(extension))) {
      output.push(full);
    }
  }
  return output;
}

if (!skipBuild) {
  console.log(`Building unsigned v${version} bundles…`);
  run(npmCommand, npmArgs);
}
if (!existsSync(bundleRoot)) {
  console.error(`Bundle directory not found: ${bundleRoot}`);
  process.exit(1);
}
const artifacts = collect(bundleRoot);
if (artifacts.length === 0) {
  console.error(`No installer artifacts found in ${bundleRoot}`);
  process.exit(1);
}

const stamp = new Date()
  .toISOString()
  .replace(/[:.]/g, "-")
  .replace("T", "-")
  .slice(0, 19);
let outputDir = path.resolve("release", `v${version}`);
if (existsSync(outputDir)) {
  outputDir = path.resolve("release", `v${version}-${stamp}`);
}
mkdirSync(outputDir, { recursive: true });

const copied = [];
const seen = new Set();
for (const source of artifacts.sort()) {
  let name = path.basename(source);
  if (seen.has(name.toLowerCase())) {
    name = `${path.basename(path.dirname(source))}-${name}`;
  }
  seen.add(name.toLowerCase());
  const destination = path.join(outputDir, name);
  copyFileSync(source, destination);
  copied.push({ name, path: destination, bytes: statSync(destination).size });
}

const hashLines = [];
const manifestFiles = [];
for (const file of copied) {
  const hash = createHash("sha256").update(readFileSync(file.path)).digest("hex");
  hashLines.push(`${hash}  ${file.name}`);
  manifestFiles.push({ name: file.name, bytes: file.bytes, sha256: hash });
}
writeFileSync(
  path.join(outputDir, "SHA256SUMS.txt"),
  `${hashLines.join("\n")}\n`,
  "utf8",
);

const releaseNotes = path.resolve("docs", "releases", `v${version}.md`);
if (existsSync(releaseNotes)) {
  copyFileSync(releaseNotes, path.join(outputDir, `RELEASE_NOTES-v${version}.md`));
}

const commit = spawnSync("git", ["rev-parse", "--short", "HEAD"], {
  encoding: "utf8",
}).stdout?.trim();
writeFileSync(
  path.join(outputDir, "release-manifest.json"),
  `${JSON.stringify(
    {
      version,
      commit: commit || null,
      builtAt: new Date().toISOString(),
      signed: false,
      files: manifestFiles,
    },
    null,
    2,
  )}\n`,
  "utf8",
);

console.log(`\nRelease artifacts copied to ${outputDir}`);
console.log("No tag, push or publication was performed.");
