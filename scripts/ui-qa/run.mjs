import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { platform } from "node:os";
import { fileURLToPath, pathToFileURL } from "node:url";

import {
  clickAt,
  clickButton,
  connect,
  MODIFIERS,
  pressKey,
  screenshot,
  typeInto,
  waitFor,
  wait,
} from "./cdp.mjs";
import { appDataDir, diffFingerprints, fingerprint } from "./data-safety.mjs";

/**
 * Drives the real built app instead of a replica page: builds Nixman under an
 * isolated identifier, starts it with a WebView2 debugging port, runs the specs
 * in scripts/ui-qa/specs, then proves the developer's own library was untouched.
 *
 *   node scripts/ui-qa/run.mjs [--spec=composite-fields] [--no-build] [--keep]
 */

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, "..", "..");
const isWindows = platform() === "win32";

const args = process.argv.slice(2);
const flag = (name, fallback) => {
  const hit = args.find((entry) => entry.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : fallback;
};
const has = (name) => args.includes(`--${name}`);

const identifier = flag("identifier", "dev.nixman.qa");
const port = Number(flag("port", "9344"));
const shotsDir = flag("shots", join(repoRoot, "target", "ui-qa", "shots"));
const only = flag("spec", null);
const binary = join(
  repoRoot,
  "target",
  "release",
  isWindows ? "nixman.exe" : "nixman",
);

function fail(message) {
  console.error(`\nui-qa: ${message}`);
  process.exit(1);
}

const configOverride = join(repoRoot, "target", "ui-qa", "tauri.qa.json");
mkdirSync(dirname(configOverride), { recursive: true });
writeFileSync(configOverride, `${JSON.stringify({ identifier }, null, 2)}\n`);

if (!has("no-build")) {
  console.log(`== Building ${identifier} (release, no bundle) ==`);
  // The CLI is started through node so the config path reaches it unquoted.
  const tauriCli = join(repoRoot, "node_modules", "@tauri-apps", "cli", "tauri.js");
  const build = spawnSync(
    process.execPath,
    [tauriCli, "build", "--config", configOverride, "--no-bundle"],
    { cwd: repoRoot, stdio: "inherit" },
  );
  if (build.status !== 0) {
    fail("release build failed");
  }
}
if (!existsSync(binary)) {
  fail(`no binary at ${binary}; run without --no-build`);
}

const productionIdentifier = JSON.parse(
  readFileSync(join(repoRoot, "src-tauri", "tauri.conf.json"), "utf8"),
).identifier;
if (identifier === productionIdentifier) {
  fail(`refusing to run against the real app identifier ${identifier}`);
}
const realDir = appDataDir(productionIdentifier);
const qaDir = appDataDir(identifier);
const beforeReal = fingerprint(realDir);
console.log(`\nReal library ${realDir} (${beforeReal.files.size} files) will be re-checked afterwards.`);
console.log(`QA library   ${qaDir}`);

if (!has("keep-data")) {
  if (basename(qaDir) !== identifier || qaDir === realDir) {
    fail(`refusing to clear ${qaDir}; it does not look like a disposable QA directory`);
  }
  if (existsSync(qaDir)) {
    rmSync(qaDir, { recursive: true, force: true });
    console.log("Cleared the previous QA library (pass --keep-data to keep it).");
  }
}

console.log(`\n== Launching ${binary} on port ${port} ==`);
const child = spawn(binary, [], {
  cwd: dirname(binary),
  detached: !isWindows,
  stdio: "ignore",
  env: {
    ...process.env,
    WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port} --remote-allow-origins=*`,
  },
});

let connection = null;
const results = [];
let crashed = null;

const stopApp = () => {
  if (has("keep") || !child.pid) {
    return;
  }
  try {
    if (isWindows) {
      spawnSync("taskkill", ["/PID", String(child.pid), "/T", "/F"], { stdio: "ignore" });
    } else {
      process.kill(-child.pid, "SIGTERM");
    }
  } catch {
    /* the app may already be gone */
  }
};

try {
  connection = await connect(port, { timeoutMs: 40000 });
  console.log(`Connected to ${connection.url}`);

  // The page exists long before React has hydrated and the boot splash fades, so
  // every spec would otherwise run against an empty window.
  const ready = await waitFor(
    connection.evaluate,
    `!document.getElementById("boot-splash") && !!document.querySelector('button[aria-label="New request"]')`,
    60000,
  );
  if (!ready) {
    const shot = await screenshot(connection.send, shotsDir, "boot-timeout");
    fail(`the app never finished booting; see ${shot}`);
  }
  console.log("App booted: splash removed and the sidebar is rendered.");

  const specsDir = join(here, "specs");
  const files = readdirSync(specsDir)
    .filter((name) => name.endsWith(".mjs"))
    .filter((name) => !only || name === `${only}.mjs`);
  if (files.length === 0) {
    fail(`no spec matched ${only ?? "scripts/ui-qa/specs/*.mjs"}`);
  }

  for (const file of files) {
    const spec = await import(pathToFileURL(join(specsDir, file)).href);
    const check = (name, ok, detail) => {
      const passed = Boolean(ok);
      results.push({ spec: spec.name, name, passed, detail });
      console.log(`${passed ? "PASS" : "FAIL"}  ${name}  ${JSON.stringify(detail ?? null)}`);
      return passed;
    };
    console.log(`\n== ${spec.name} ==`);
    try {
      await spec.run({
        evaluate: connection.evaluate,
        send: connection.send,
        clickAt,
        clickButton,
        typeInto,
        pressKey,
        waitFor,
        wait,
        check,
        fail,
        mod: MODIFIERS,
        shotsDir,
        shot: (name) => screenshot(connection.send, shotsDir, `${spec.name}-${name}`),
        dataDir: qaDir,
        readDataFile: (relativePath) => {
          const full = join(qaDir, relativePath);
          return existsSync(full) ? readFileSync(full, "utf8") : null;
        },
      });
    } catch (error) {
      crashed = `${file}: ${error instanceof Error ? error.message : String(error)}`;
      results.push({ spec: spec.name, name: "spec crashed", passed: false, detail: crashed });
      console.log(`FAIL  ${spec.name} crashed  ${crashed}`);
      await screenshot(connection.send, shotsDir, `${spec.name}-crash`).catch(() => null);
    }
  }
} catch (error) {
  crashed = error instanceof Error ? error.message : String(error);
} finally {
  connection?.close();
  stopApp();
}

const afterReal = fingerprint(realDir);
const realChanges = diffFingerprints(beforeReal, afterReal);

console.log(`\nSUMMARY ${results.filter((entry) => entry.passed).length}/${results.length} checks passed`);
for (const entry of results.filter((item) => !item.passed)) {
  console.log(`  failed: ${entry.spec} / ${entry.name}`);
}
if (realChanges.length === 0) {
  console.log(`Real library untouched: ${realDir} unchanged (${afterReal.files.size} files).`);
} else {
  console.log(`Real library changed in ${realChanges.length} ways:`);
  for (const line of realChanges) {
    console.log(`  ${line}`);
  }
}

if (crashed) {
  console.error(`\nui-qa aborted: ${crashed}`);
  process.exit(1);
}
process.exit(results.every((entry) => entry.passed) && realChanges.length === 0 ? 0 : 1);
