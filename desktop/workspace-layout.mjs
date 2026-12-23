import fs from "node:fs";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
export function folderName(name) {
  let value = String(name)
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, "_")
    .replace(/^[. ]+|[. ]+$/g, "")
    .slice(0, 70)
    .replace(/[. ]+$/g, "");
  if (!value || /^(con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/i.test(value))
    value = "Project_" + value;
  return value;
}
export function within(root, target) {
  const base = path.resolve(root),
    full = path.resolve(base, target);
  if (!full.startsWith(base + path.sep))
    throw Error("Workspace path is outside its root");
  let current = base;
  for (const part of path.relative(base, full).split(path.sep)) {
    current = path.join(current, part);
    if (fs.existsSync(current) && fs.lstatSync(current).isSymbolicLink())
      throw Error("Linked workspace directories cannot be migrated");
  }
  return full;
}
export function saveMap(
  file,
  data,
  io = fs,
  pause = (ms) =>
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms),
) {
  const text = JSON.stringify(data, null, 2);
  try {
    if (io.readFileSync(file, "utf8") === text) return false;
  } catch (e) {
    if (e.code !== "ENOENT") throw e;
  }
  const temp = file + "." + randomUUID() + ".tmp";
  try {
    io.writeFileSync(temp, text, { flag: "wx" });
    for (let attempt = 0; ; attempt++) {
      try {
        io.renameSync(temp, file);
        return true;
      } catch (e) {
        if (!["EPERM", "EACCES", "EBUSY"].includes(e.code) || attempt === 5)
          throw e;
        pause(25 * 2 ** attempt);
      }
    }
  } catch (e) {
    try {
      io.unlinkSync(temp);
    } catch {}
    if (["EPERM", "EACCES", "EBUSY"].includes(e.code))
      throw new Error(
        "Windows is locking the workspace index. Wait for OneDrive to finish syncing, then click Refresh. Existing files and the previous index were preserved.",
        { cause: e },
      );
    throw e;
  }
}
export function workspaceRoot(base, url, health) {
  if (!health.workspaceId || !/^[a-f0-9-]{36}$/.test(health.workspaceId))
    throw Error("Host needs the workspace-layout update before connecting");
  fs.mkdirSync(base, { recursive: true });
  const mapFile = path.join(base, ".forge-workspaces.json"),
    map = fs.existsSync(mapFile)
      ? JSON.parse(fs.readFileSync(mapFile, "utf8"))
      : {};
  const key = health.workspaceId,
    old = within(
      base,
      createHash("sha256").update(url).digest("hex").slice(0, 12),
    );
  let name = map[key] || folderName(health.workspaceName || "UAV Forge");
  let target = within(base, name);
  if (
    !map[key] &&
    fs.existsSync(target) &&
    (!fs.existsSync(path.join(target, ".forge-vault-id")) ||
      fs.readFileSync(path.join(target, ".forge-vault-id"), "utf8") !== key)
  ) {
    name += " (" + key.slice(0, 8) + ")";
    target = within(base, name);
  }
  map[key] = name;
  saveMap(mapFile, map);
  if (!fs.existsSync(target) && fs.existsSync(old)) {
    try {
      fs.renameSync(old, target);
    } catch {
      throw Error(
        "Close SOLIDWORKS and Explorer windows using the old workspace, then reconnect to migrate it safely.",
      );
    }
  }
  fs.mkdirSync(target, { recursive: true });
  fs.writeFileSync(path.join(target, ".forge-vault-id"), key);
  map[key] = name;
  saveMap(mapFile, map);
  return target;
}
