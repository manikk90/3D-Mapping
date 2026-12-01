// Builds dist-artifact/: the same app as public/, shaped for a claude.ai Artifact.
// The artifact host wraps the page in its own <html>/<head>/<body>, so the page file
// carries only <title>, <style>, the import map and the markup.
import { readFile, writeFile, mkdir, readdir, copyFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const src = join(root, "public"), out = join(root, "dist-artifact");
await rm(out, { recursive: true, force: true });
await mkdir(out, { recursive: true });

let html = await readFile(join(src, "index.html"), "utf8");
html = html
  .replace(/<!doctype html>\s*/i, "")
  .replace(/<html[^>]*>\s*/i, "").replace(/<\/html>\s*/i, "")
  .replace(/<head>\s*/i, "").replace(/<\/head>\s*/i, "")
  .replace(/<body>\s*/i, "").replace(/<\/body>\s*/i, "")
  .replace(/<meta charset[^>]*>\s*/i, "").replace(/<meta name="viewport"[^>]*>\s*/i, "");
await writeFile(join(out, "index.html"), html.trim() + "\n");
for (const f of await readdir(src)) if (f.endsWith(".js")) await copyFile(join(src, f), join(out, f));
console.log("dist-artifact ready:", (await readdir(out)).join(", "));
