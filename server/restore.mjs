import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { hash } from "./vault.mjs";
import { GitStore, lfsObject } from "./git-store.mjs";
export function restore(backup, destination) {
  const source = path.resolve(backup),
    target = path.resolve(destination);
  if (fs.existsSync(target))
    throw Error(
      "Restore into a new, nonexistent directory. Stop the host before switching its data directory.",
    );
  if (!fs.existsSync(path.join(source, "vault.sqlite")))
    throw Error("Backup database missing");
  const db = new DatabaseSync(path.join(source, "vault.sqlite"), {
    readOnly: true,
  });
  try {
    if (db.prepare("PRAGMA integrity_check").get().integrity_check !== "ok")
      throw Error("Database integrity check failed");
    for (const { hash: h } of db
      .prepare("SELECT DISTINCT hash FROM versions")
      .all()) {
      if (!/^[a-f0-9]{64}$/.test(h)) throw Error("Invalid object reference");
      const current = lfsObject(source, h);
      const f = fs.existsSync(current)
        ? current
        : path.join(source, "objects", h);
      if (!fs.existsSync(f) || hash(fs.readFileSync(f)) !== h)
        throw Error("Missing or corrupted object: " + h);
    }
    if (
      db.prepare("SELECT 1 FROM sqlite_master WHERE name='git_commits'").get()
    ) {
      const git = new GitStore(source);
      if (
        db
          .prepare("SELECT 1 FROM sqlite_master WHERE name='project_branches'")
          .get()
      )
        for (const b of db.prepare("SELECT * FROM project_branches").all())
          git.branches.set(b.project_id, b);
      for (const { project_id } of db
        .prepare("SELECT DISTINCT project_id FROM git_commits")
        .all())
        git.run(project_id, ["fsck", "--full"]);
      for (const c of db.prepare("SELECT * FROM git_commits").all()) {
        git.run(c.project_id, ["cat-file", "-e", c.oid + "^{commit}"]);
        for (const f of db
          .prepare(
            "SELECT f.path,v.hash,v.size FROM versions v JOIN files f ON f.id=v.file_id WHERE v.batch=?",
          )
          .all(c.batch)) {
          const hasDeletes = db
            .prepare("SELECT 1 FROM sqlite_master WHERE name='deleted_files'")
            .get();
          if (
            hasDeletes &&
            db
              .prepare(
                db
                  .prepare(
                    "SELECT 1 FROM sqlite_master WHERE name='deletion_history'",
                  )
                  .get()
                  ? "SELECT 1 FROM deletion_history WHERE batch=? AND ? IS NOT NULL"
                  : "SELECT 1 FROM deleted_files d JOIN files f ON f.id=d.file_id WHERE d.batch=? AND f.path=?",
              )
              .get(c.batch, f.path)
          ) {
            const paths = git
              .run(c.project_id, ["ls-tree", "-r", "--name-only", c.oid])
              .split("\n");
            if (paths.includes(f.path))
              throw Error("Deleted path remains in Git");
            continue;
          }
          const pointer = git.run(c.project_id, ["show", c.oid + ":" + f.path]);
          if (
            pointer !==
            `version https://git-lfs.github.com/spec/v1\noid sha256:${f.hash}\nsize ${f.size}`
          )
            throw Error("Git pointer does not match version: " + f.path);
        }
      }
    }
  } finally {
    db.close();
  }
  fs.mkdirSync(target, { recursive: true });
  fs.copyFileSync(
    path.join(source, "vault.sqlite"),
    path.join(target, "vault.sqlite"),
  );
  fs.cpSync(path.join(source, "objects"), path.join(target, "objects"), {
    recursive: true,
  });
  for (const name of ["repos", "lfs"])
    if (fs.existsSync(path.join(source, name)))
      fs.cpSync(path.join(source, name), path.join(target, name), {
        recursive: true,
      });
  if (fs.existsSync(path.join(source, "workspace-id")))
    fs.copyFileSync(
      path.join(source, "workspace-id"),
      path.join(target, "workspace-id"),
    );
  const restored = new DatabaseSync(path.join(target, "vault.sqlite"));
  restored.exec("DELETE FROM sessions");
  restored.close();
  return target;
}
if (process.argv[1] && path.basename(process.argv[1]) === "restore.mjs") {
  try {
    if (process.argv.length !== 4)
      throw Error(
        "Usage: node server/restore.mjs <backup-folder> <new-destination>",
      );
    console.log(
      "Verified and restored: " + restore(process.argv[2], process.argv[3]),
    );
  } catch (e) {
    console.error(e.message);
    process.exitCode = 1;
  }
}
