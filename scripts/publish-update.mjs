import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
const [installer, directory] = process.argv.slice(2);
if (!installer || !directory)
  throw Error(
    "Usage: node scripts/publish-update.mjs <installer.exe> <host-update-directory>",
  );
const pkg = JSON.parse(
    fs.readFileSync(new URL("../package.json", import.meta.url), "utf8"),
  ),
  bytes = fs.readFileSync(installer),
  sha256 = createHash("sha256").update(bytes).digest("hex"),
  file = `installer-${sha256}.exe`;
fs.mkdirSync(directory, { recursive: true });
fs.copyFileSync(installer, path.join(directory, file));
fs.writeFileSync(
  path.join(directory, "latest.json.tmp"),
  JSON.stringify(
    { version: pkg.version, file, sha256, size: bytes.length },
    null,
    2,
  ),
);
fs.renameSync(
  path.join(directory, "latest.json.tmp"),
  path.join(directory, "latest.json"),
);
console.log("Published " + pkg.version + " (" + bytes.length + " bytes)");
