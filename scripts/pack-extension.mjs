import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const extensionDir = path.join(root, "extension");
const publicDir = path.join(root, "public");
const zipPath = path.join(publicDir, "orrery-extension.zip");
const hashPath = path.join(publicDir, "orrery-extension.sha256");
const excluded = new Set(["README.md", "package.json", "selftest.mjs"]);

function packedFiles(dir) {
  return readdirSync(dir, { withFileTypes: true })
    .sort((a, b) => a.name.localeCompare(b.name))
    .flatMap((entry) => {
      if (entry.name.startsWith(".")) return [];
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) return packedFiles(fullPath);
      if (entry.isFile() && !(dir === extensionDir && excluded.has(entry.name))) {
        return [path.relative(root, fullPath).split(path.sep).join("/")];
      }
      return [];
    });
}

function packedHash(files) {
  const hash = createHash("sha256");
  for (const file of files) {
    hash.update(file);
    hash.update("\0");
    hash.update(readFileSync(path.join(root, file)));
    hash.update("\0");
  }
  return hash.digest("hex");
}

const files = packedFiles(extensionDir);
if (!files.length) throw new Error("No extension files to pack");
mkdirSync(publicDir, { recursive: true });
rmSync(zipPath, { force: true });
execFileSync("zip", ["-q", zipPath, ...files], { cwd: root });
writeFileSync(hashPath, `${packedHash(files)}\n`);
console.log(`Packed ${files.length} files into public/orrery-extension.zip`);
