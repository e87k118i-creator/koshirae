import { mkdir, cp, readFile, writeFile, rm } from "node:fs/promises";
import { execFileSync } from "node:child_process";
const args = process.argv.slice(2);
const out = args.includes("--preview") ? "dist/preview" : "dist";
await mkdir(out, { recursive: true });
for (const name of [
  "index.html",
  "update.html",
  "print.html",
  "styles.css",
  "recipe-print.css",
  "manifest.webmanifest",
  "src",
  "public",
  "sw.js",
])
  await cp(name, out + "/" + name, { recursive: true });
let version = "local";
try {
  version = execFileSync("git", ["rev-parse", "--short", "HEAD"])
    .toString()
    .trim();
} catch {}
const sw = await readFile(out + "/sw.js", "utf8");
await writeFile(
  out + "/sw.js",
  sw.replace("BUILD_VERSION", version + "-" + Date.now()),
);
console.log(`Built ${out} (allowlisted app files only)`);
