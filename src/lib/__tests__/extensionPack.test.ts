import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const root = path.resolve(__dirname, "../../..");
const extensionDir = path.join(root, "extension");
const zipPath = path.join(root, "public/orrery-extension.zip");
const hashPath = path.join(root, "public/orrery-extension.sha256");
const excluded = new Set(["README.md", "package.json", "selftest.mjs"]);

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true })
    .sort((a, b) => a.name.localeCompare(b.name))
    .flatMap((entry) => {
      if (entry.name.startsWith(".")) return [];
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) return sourceFiles(fullPath);
      if (entry.isFile() && !(dir === extensionDir && excluded.has(entry.name))) {
        return [path.relative(root, fullPath).split(path.sep).join("/")];
      }
      return [];
    });
}

function digest(files: string[], read: (file: string) => Buffer): string {
  const hash = createHash("sha256");
  for (const file of files) {
    hash.update(file);
    hash.update("\0");
    hash.update(read(file));
    hash.update("\0");
  }
  return hash.digest("hex");
}

describe("packed browser extension", () => {
  it("matches the current packed files and contents", () => {
    const files = sourceFiles(extensionDir);
    const archiveFiles = execFileSync("unzip", ["-Z1", zipPath], { encoding: "utf8" }).trim().split("\n").sort();
    expect(archiveFiles).toEqual(files);

    const sourceHash = digest(files, (file) => readFileSync(path.join(root, file)));
    const archiveHash = digest(files, (file) => execFileSync("unzip", ["-p", zipPath, file]));
    const recordedHash = readFileSync(hashPath, "utf8").trim();
    expect(recordedHash).toBe(sourceHash);
    expect(recordedHash).toBe(archiveHash);
  });
});
