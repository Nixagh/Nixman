import { createHash } from "node:crypto";
import { readdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";

const root = path.resolve(process.argv[2] ?? "target/release/bundle");
const extensions = new Set([
  ".msi",
  ".exe",
  ".dmg",
  ".appimage",
  ".deb",
  ".rpm",
  ".tar.gz",
]);

async function walk(directory) {
  const entries = await readdir(directory);
  const files = [];
  for (const entry of entries) {
    const full = path.join(directory, entry);
    const info = await stat(full);
    if (info.isDirectory()) {
      files.push(...(await walk(full)));
    } else if (
      [...extensions].some((extension) =>
        entry.toLowerCase().endsWith(extension),
      )
    ) {
      files.push(full);
    }
  }
  return files;
}

try {
  await stat(root);
} catch {
  console.error(`Bundle directory not found: ${root}`);
  process.exit(1);
}

const files = (await walk(root)).sort();
if (files.length === 0) {
  console.error(`No installer artifacts found under ${root}`);
  process.exit(1);
}

const lines = [];
for (const file of files) {
  const hash = createHash("sha256")
    .update(await readFile(file))
    .digest("hex");
  const relative = path.relative(root, file).split(path.sep).join("/");
  lines.push(`${hash}  ${relative}`);
  console.log(`${hash}  ${relative}`);
}

const output = path.join(root, "SHA256SUMS.txt");
await writeFile(output, `${lines.join("\n")}\n`, "utf8");
console.log(`Wrote ${output}`);
