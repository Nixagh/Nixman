import { existsSync, readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import path from "node:path";

const tagOptionIndex = process.argv.indexOf("--tag");
const explicitTag = tagOptionIndex >= 0 ? process.argv[tagOptionIndex + 1] : null;
const refType = explicitTag ? "tag" : process.env.GITHUB_REF_TYPE;
const tag = explicitTag ?? process.env.GITHUB_REF_NAME ?? "";

if (refType !== "tag") {
  console.log("Release metadata guard skipped: not a tag push.");
  process.exit(0);
}

function fail(message) {
  console.error(`Release metadata guard failed: ${message}`);
  process.exit(1);
}

if (!/^v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z.-]+)?$/.test(tag)) {
  fail(`tag "${tag}" is not a valid semantic version such as v1.1.1`);
}
const version = tag.slice(1);

function readJson(file) {
  return JSON.parse(readFileSync(file, "utf8"));
}

const packageJson = readJson("package.json");
const packageLock = readJson("package-lock.json");
const tauriConfig = readJson("src-tauri/tauri.conf.json");
const cargoToml = readFileSync("Cargo.toml", "utf8");
const workspacePackage = cargoToml.match(
  /\[workspace\.package\]([\s\S]*?)(?=\n\[|$)/,
)?.[1];
const cargoVersion = workspacePackage?.match(/^version\s*=\s*"([^"]+)"/m)?.[1];
const cargoLock = readFileSync("Cargo.lock", "utf8");

function lockedVersion(name) {
  return cargoLock.match(
    new RegExp(`\\[\\[package\\]\\]\\s*name = "${name}"\\s*version = "([^"]+)"`),
  )?.[1];
}

const versions = {
  "package.json": packageJson.version,
  "package-lock.json": packageLock.version,
  "package-lock.json packages['']": packageLock.packages?.[""]?.version,
  "Cargo.toml": cargoVersion,
  "Cargo.lock nixman": lockedVersion("nixman"),
  "Cargo.lock nixman-core": lockedVersion("nixman-core"),
  "tauri.conf.json": tauriConfig.version,
};

for (const [file, actual] of Object.entries(versions)) {
  if (actual !== version) {
    fail(`${file} version "${actual ?? "missing"}" does not match tag version "${version}"`);
  }
}

const releaseNotes = path.join("docs", "releases", `${tag}.md`);
if (!existsSync(releaseNotes)) {
  fail(`release notes are missing: ${releaseNotes}`);
}

const productionRef = process.env.RELEASE_PRODUCTION_REF ?? "origin/production";
const ancestry = spawnSync(
  "git",
  ["merge-base", "--is-ancestor", "HEAD", productionRef],
  { stdio: "inherit" },
);
if (ancestry.status !== 0) {
  fail(`tagged commit is not contained in ${productionRef}`);
}

console.log(`Release metadata guard passed: ${tag} matches all version files and ${productionRef}.`);
