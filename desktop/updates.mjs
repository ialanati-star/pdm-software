import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
export function releaseInfo(directory) {
  const manifest = path.join(directory, "latest.json");
  if (!fs.existsSync(manifest)) return null;
  const m = JSON.parse(fs.readFileSync(manifest, "utf8"));
  if (
    !/^\d+\.\d+\.\d+$/.test(m.version) ||
    !/^installer-[0-9a-f]{64}\.exe$/.test(m.file) ||
    !/^[a-f0-9]{64}$/.test(m.sha256) ||
    !Number.isSafeInteger(m.size) ||
    m.size < 1 ||
    m.size > 512 * 1024 * 1024
  )
    throw Error("Invalid update manifest");
  if (m.file !== `installer-${m.sha256}.exe`)
    throw Error("Invalid update filename");
  const file = path.join(directory, m.file);
  if (!fs.existsSync(file) || fs.statSync(file).size !== m.size)
    throw Error("Update package unavailable");
  return { version: m.version, sha256: m.sha256, size: m.size, file: m.file };
}
export function newerVersion(next, current) {
  if (!/^\d+\.\d+\.\d+$/.test(next) || !/^\d+\.\d+\.\d+$/.test(current))
    return false;
  const a = next.split(".").map(Number),
    b = current.split(".").map(Number);
  for (let i = 0; i < 3; i++) {
    if (a[i] !== b[i]) return a[i] > b[i];
  }
  return false;
}
export async function downloadInstaller({
  base,
  token,
  release,
  destination,
  onProgress = () => {},
}) {
  const u = new URL(base);
  if (
    u.protocol !== "https:" &&
    !(u.protocol === "http:" && ["localhost", "127.0.0.1"].includes(u.hostname))
  )
    throw Error("Updates require HTTPS");
  if (
    !/^installer-[a-f0-9]{64}\.exe$/.test(release.file) ||
    release.file !== `installer-${release.sha256}.exe` ||
    !Number.isSafeInteger(release.size) ||
    release.size < 1 ||
    release.size > 512 * 1024 * 1024
  )
    throw Error("Invalid update metadata");
  fs.mkdirSync(destination, { recursive: true });
  const target = path.join(destination, release.file),
    partial = target + ".partial";
  const response = await fetch(base + "/api/updates/" + release.sha256, {
    headers: { Authorization: "Bearer " + token },
    redirect: "error",
    signal: AbortSignal.timeout(600000),
  });
  if (!response.ok)
    throw Error("Update download failed (" + response.status + ")");
  const fd = fs.openSync(partial, "w"),
    digest = createHash("sha256");
  let count = 0;
  try {
    for await (const chunk of response.body) {
      count += chunk.length;
      if (count > release.size) throw Error("Update size mismatch");
      fs.writeSync(fd, chunk);
      digest.update(chunk);
      onProgress(count, release.size);
    }
    if (count !== release.size || digest.digest("hex") !== release.sha256)
      throw Error("Update integrity check failed");
  } catch (e) {
    fs.closeSync(fd);
    fs.rmSync(partial, { force: true });
    throw e;
  }
  fs.closeSync(fd);
  fs.renameSync(partial, target);
  return target;
}
