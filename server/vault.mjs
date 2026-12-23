import { safeUploadPath } from "./security.mjs";
import { DatabaseSync } from "node:sqlite";
import {
  randomUUID,
  randomBytes,
  scryptSync,
  timingSafeEqual,
  createHash,
} from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { GitStore, lfsObject } from "./git-store.mjs";

export const hash = (b) => createHash("sha256").update(b).digest("hex");
export function safePath(value) {
  if (
    typeof value !== "string" ||
    !value ||
    value.length > 220 ||
    value.includes("\\")
  )
    throw Error("Invalid file path");
  const parts = value.split("/");
  if (
    parts.some(
      (p) =>
        !p ||
        p === "." ||
        p === ".." ||
        /[<>:"|?*\x00-\x1f]/.test(p) ||
        /[. ]$/.test(p) ||
        /^(con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/i.test(p) ||
        p.toLowerCase().startsWith(".forge") ||
        /^(\.git.*|git~\d.*)$/i.test(p) ||
        p.toLowerCase() === ".lfsconfig",
    )
  )
    throw Error("Use a valid Windows file or folder name");
  return value;
}
const stamp = () => new Date().toISOString();
export class Vault {
  constructor(root) {
    this.root = path.resolve(root);
    fs.mkdirSync(path.join(root, "objects"), { recursive: true });
    this.db = new DatabaseSync(path.join(root, "vault.sqlite"));
    this.db
      .exec(`PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;
      CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY,name TEXT NOT NULL,email TEXT UNIQUE NOT NULL,password TEXT NOT NULL,role TEXT NOT NULL,active INTEGER DEFAULT 1);
      CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY,user_id TEXT REFERENCES users(id),expires INTEGER);
      CREATE TABLE IF NOT EXISTS projects(id TEXT PRIMARY KEY,name TEXT NOT NULL,description TEXT,created TEXT,revision INTEGER DEFAULT 0);
      CREATE TABLE IF NOT EXISTS folders(project_id TEXT REFERENCES projects(id),path TEXT COLLATE NOCASE,PRIMARY KEY(project_id,path));
      CREATE TABLE IF NOT EXISTS files(id TEXT PRIMARY KEY,project_id TEXT REFERENCES projects(id),path TEXT COLLATE NOCASE,hash TEXT,size INTEGER,version INTEGER,updated TEXT,author TEXT REFERENCES users(id),UNIQUE(project_id,path));
      CREATE TABLE IF NOT EXISTS locks(file_id TEXT PRIMARY KEY REFERENCES files(id),user_id TEXT REFERENCES users(id),device TEXT,base_hash TEXT,created TEXT);
      CREATE TABLE IF NOT EXISTS versions(id TEXT PRIMARY KEY,file_id TEXT REFERENCES files(id),hash TEXT,size INTEGER,version INTEGER,user_id TEXT REFERENCES users(id),message TEXT,created TEXT,batch TEXT);
      CREATE TABLE IF NOT EXISTS activity(id TEXT PRIMARY KEY,project_id TEXT,user_id TEXT,action TEXT,detail TEXT,created TEXT);
      CREATE TABLE IF NOT EXISTS git_commits(batch TEXT PRIMARY KEY,project_id TEXT REFERENCES projects(id),oid TEXT NOT NULL,parent_oid TEXT,created TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS deleted_files(file_id TEXT PRIMARY KEY REFERENCES files(id),batch TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS deletion_history(batch TEXT PRIMARY KEY REFERENCES git_commits(batch) ON DELETE CASCADE);
      INSERT OR IGNORE INTO deletion_history SELECT batch FROM deleted_files;
      CREATE TABLE IF NOT EXISTS checkin_requests(id TEXT PRIMARY KEY,project_id TEXT REFERENCES projects(id),user_id TEXT REFERENCES users(id),fingerprint TEXT NOT NULL,batch TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS project_branches(project_id TEXT PRIMARY KEY REFERENCES projects(id),root_id TEXT REFERENCES projects(id),name TEXT NOT NULL,base_oid TEXT,UNIQUE(root_id,name));
    `);
    try {
      this.git = new GitStore(this.root);
      for (const b of this.all("SELECT * FROM project_branches"))
        this.git.branches.set(b.project_id, b);
      this.migrateGit();
      this.reconcileGit();
    } catch (e) {
      this.db.close();
      throw e;
    }
  }
  migrateGit() {
    for (const project of this.projects()) {
      this.git.ensure(project.id);
      const rows = this.all(
        "SELECT v.*,f.path,u.name,u.email FROM versions v JOIN files f ON f.id=v.file_id JOIN users u ON u.id=v.user_id WHERE f.project_id=? ORDER BY v.rowid",
        project.id,
      );
      const batches = new Map();
      for (const r of rows) {
        if (!batches.has(r.batch)) batches.set(r.batch, []);
        batches.get(r.batch).push(r);
      }
      for (const [batch, files] of batches) {
        if (this.one("SELECT 1 FROM git_commits WHERE batch=?", batch))
          continue;
        for (const f of files) {
          safePath(f.path);
          if (!fs.existsSync(lfsObject(this.root, f.hash))) {
            const bytes = fs.readFileSync(
              path.join(this.root, "objects", f.hash),
            );
            if (hash(bytes) !== f.hash)
              throw Error("Legacy object is corrupted");
            this.git.put(bytes);
          }
        }
        this.tx(() =>
          this.recordCommit(
            project.id,
            batch,
            files,
            files[0],
            files[0].message,
            files[0].created,
          ),
        );
      }
    }
  }
  recordCommit(project, batch, files, user, message, created) {
    const parent =
      this.one(
        "SELECT oid FROM git_commits WHERE project_id=? ORDER BY rowid DESC LIMIT 1",
        project,
      )?.oid || null;
    const oid = this.git.commit(project, parent, files, user, message, created);
    this.run(
      "INSERT INTO git_commits VALUES(?,?,?,?,?)",
      batch,
      project,
      oid,
      parent,
      created,
    );
    // SQL transaction is the durable publication journal. Startup repairs refs
    // after a crash between updating the Git ref and committing SQLite.
    this.git.setHead(project, oid);
    return oid;
  }
  reconcileGit() {
    for (const p of this.projects()) {
      this.git.ensure(p.id);
      const head = this.one(
        "SELECT oid FROM git_commits WHERE project_id=? ORDER BY rowid DESC LIMIT 1",
        p.id,
      )?.oid;
      this.git.setHead(p.id, head);
    }
  }
  one(sql, ...v) {
    return this.db.prepare(sql).get(...v);
  }
  all(sql, ...v) {
    return this.db.prepare(sql).all(...v);
  }
  run(sql, ...v) {
    return this.db.prepare(sql).run(...v);
  }
  tx(fn) {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const r = fn();
      this.db.exec("COMMIT");
      return r;
    } catch (e) {
      this.db.exec("ROLLBACK");
      if (this.git) this.reconcileGit();
      throw e;
    }
  }
  event(user, project, action, detail) {
    this.run(
      "INSERT INTO activity VALUES(?,?,?,?,?,?)",
      randomUUID(),
      project,
      user.id,
      action,
      detail,
      stamp(),
    );
  }
  addUser({ name, email, password, role = "member" }) {
    if (
      typeof name !== "string" ||
      name.length > 120 ||
      typeof email !== "string" ||
      email.length > 254 ||
      typeof password !== "string" ||
      password.length > 256 ||
      !name?.trim() ||
      !email?.includes("@") ||
      password?.length < 10 ||
      !["admin", "member"].includes(role)
    )
      throw Error(
        "Enter a name, email, and password of at least 10 characters",
      );
    const salt = randomBytes(16).toString("hex");
    const secret = salt + ":" + scryptSync(password, salt, 64).toString("hex");
    const user = {
      id: randomUUID(),
      name: name.trim(),
      email: email.trim().toLowerCase(),
      role,
    };
    this.run(
      "INSERT INTO users(id,name,email,password,role) VALUES(?,?,?,?,?)",
      user.id,
      user.name,
      user.email,
      secret,
      user.role,
    );
    return user;
  }
  login(email, password, remember = false) {
    if (
      typeof email !== "string" ||
      email.length > 254 ||
      typeof password !== "string" ||
      password.length > 256
    )
      throw Error("Email or password is incorrect");
    const u = this.one(
      "SELECT * FROM users WHERE email=? AND active=1",
      String(email).trim().toLowerCase(),
    );
    const [salt, secret] = (u?.password || "invalid:" + "0".repeat(128)).split(
      ":",
    );
    if (
      !timingSafeEqual(
        scryptSync(String(password), salt, 64),
        Buffer.from(secret, "hex"),
      ) ||
      !u
    )
      throw Error("Email or password is incorrect");
    this.run("DELETE FROM sessions WHERE expires<?", Date.now());
    const oldSessions = this.all(
      "SELECT token FROM sessions WHERE user_id=? ORDER BY expires DESC",
      u.id,
    );
    for (const old of oldSessions.slice(19))
      this.run("DELETE FROM sessions WHERE token=?", old.token);
    const token = randomBytes(32).toString("hex");
    this.run(
      "INSERT INTO sessions VALUES(?,?,?)",
      hash(token),
      u.id,
      Date.now() + 86400000 * (remember ? 30 : 7),
    );
    const { password: _, ...user } = u;
    return { token, user };
  }
  auth(token) {
    return this.one(
      "SELECT u.id,u.name,u.email,u.role FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token=? AND s.expires>? AND u.active=1",
      hash(token || ""),
      Date.now(),
    );
  }
  projects() {
    return this.all(
      "SELECT p.*,COALESCE(b.root_id,p.id) root_id,COALESCE(b.name,'main') branch, (SELECT count(*) FROM files f WHERE f.project_id=p.id AND NOT EXISTS(SELECT 1 FROM deleted_files d WHERE d.file_id=f.id)) fileCount FROM projects p LEFT JOIN project_branches b ON b.project_id=p.id ORDER BY p.created",
    );
  }
  project(id) {
    const p = this.one(
      "SELECT p.*,COALESCE(b.root_id,p.id) root_id,COALESCE(b.name,'main') branch FROM projects p LEFT JOIN project_branches b ON b.project_id=p.id WHERE p.id=?",
      id,
    );
    if (!p) throw Error("Project not found");
    return p;
  }
  createProject(user, { name, description = "" }) {
    if (!name?.trim() || name.length > 80)
      throw Error("Project name must be 1–80 characters");
    const id = randomUUID();
    this.run(
      "INSERT INTO projects(id,name,description,created) VALUES(?,?,?,?)",
      id,
      name.trim(),
      description.slice(0, 500),
      stamp(),
    );
    this.event(user, id, "created project", name);
    return this.project(id);
  }
  createBranch(user, projectId, name) {
    const source = this.project(projectId);
    if (source.branch !== "main")
      throw Error("Test branches must start from main");
    if (
      typeof name !== "string" ||
      !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,39}$/.test(name) ||
      name.toLowerCase() === "main"
    )
      throw Error(
        "Use 1–40 letters, numbers, hyphens or underscores; main is reserved",
      );
    if (
      this.one(
        "SELECT 1 FROM project_branches WHERE root_id=? AND lower(name)=lower(?)",
        projectId,
        name,
      )
    )
      throw Error("Branch name already exists");
    const head = this.one(
      "SELECT oid FROM git_commits WHERE project_id=? ORDER BY rowid DESC LIMIT 1",
      projectId,
    )?.oid;
    if (!head) throw Error("Import files into main before creating a branch");
    const id = randomUUID(),
      mapping = { project_id: id, root_id: projectId, name, base_oid: head };
    try {
      return this.tx(() => {
        this.run(
          "INSERT INTO projects(id,name,description,created,revision) VALUES(?,?,?,?,?)",
          id,
          source.name,
          source.description,
          stamp(),
          source.revision,
        );
        this.run(
          "INSERT INTO project_branches VALUES(?,?,?,?)",
          id,
          projectId,
          name,
          head,
        );
        this.git.branches.set(id, mapping);
        const batches = new Map();
        for (const c of this.all(
          "SELECT * FROM git_commits WHERE project_id=? ORDER BY rowid",
          projectId,
        )) {
          const batch = randomUUID();
          batches.set(c.batch, batch);
          this.run(
            "INSERT INTO git_commits VALUES(?,?,?,?,?)",
            batch,
            id,
            c.oid,
            c.parent_oid,
            c.created,
          );
        }
        for (const [source, copy] of batches)
          if (this.one("SELECT 1 FROM deletion_history WHERE batch=?", source))
            this.run("INSERT INTO deletion_history VALUES(?)", copy);
        for (const f of this.all(
          "SELECT * FROM files WHERE project_id=?",
          projectId,
        )) {
          const fileId = randomUUID();
          this.run(
            "INSERT INTO files VALUES(?,?,?,?,?,?,?,?)",
            fileId,
            id,
            f.path,
            f.hash,
            f.size,
            f.version,
            f.updated,
            f.author,
          );
          const deleted = this.one(
            "SELECT batch FROM deleted_files WHERE file_id=?",
            f.id,
          );
          if (deleted)
            this.run(
              "INSERT INTO deleted_files VALUES(?,?)",
              fileId,
              batches.get(deleted.batch),
            );
          for (const v of this.all(
            "SELECT * FROM versions WHERE file_id=? ORDER BY rowid",
            f.id,
          ))
            this.run(
              "INSERT INTO versions VALUES(?,?,?,?,?,?,?,?,?)",
              randomUUID(),
              fileId,
              v.hash,
              v.size,
              v.version,
              v.user_id,
              v.message,
              v.created,
              batches.get(v.batch),
            );
        }
        for (const f of this.all(
          "SELECT path FROM folders WHERE project_id=?",
          projectId,
        ))
          this.run("INSERT INTO folders VALUES(?,?)", id, f.path);
        this.git.setHead(id, head);
        this.event(
          user,
          id,
          "created test branch",
          "Copied committed main: " + name,
        );
        return this.project(id);
      });
    } catch (e) {
      this.git.branches.delete(id);
      this.git.run(projectId, ["update-ref", "-d", "refs/heads/" + name]);
      throw e;
    }
  }
  snapshot(id) {
    const project = this.project(id);
    return {
      project,
      folders: this.all(
        "SELECT path FROM folders WHERE project_id=? ORDER BY path",
        id,
      ).map((x) => x.path),
      files: this.all(
        `SELECT f.*,u.name authorName,l.user_id lockUser,l.device lockDevice,l.created lockTime,lu.name lockName FROM files f JOIN users u ON u.id=f.author LEFT JOIN locks l ON l.file_id=f.id LEFT JOIN users lu ON lu.id=l.user_id WHERE f.project_id=? AND NOT EXISTS(SELECT 1 FROM deleted_files d WHERE d.file_id=f.id) ORDER BY f.path`,
        id,
      ),
    };
  }
  recoveryBin(user, projectId) {
    if (user.role !== "admin") throw Error("Administrator required");
    return this.all(
      "SELECT f.id,f.path,f.version,d.batch,v.created,v.message,u.name deletedBy FROM deleted_files d JOIN files f ON f.id=d.file_id JOIN versions v ON v.batch=d.batch AND v.file_id=f.id JOIN users u ON u.id=v.user_id WHERE f.project_id=? ORDER BY v.created DESC",
      projectId,
    );
  }
  restoreFile(user, projectId, id, batch) {
    if (user.role !== "admin") throw Error("Administrator required");
    return this.tx(() => {
      const f = this.one(
        "SELECT f.* FROM files f JOIN deleted_files d ON d.file_id=f.id WHERE f.project_id=? AND f.id=? AND d.batch=?",
        projectId,
        id,
        batch,
      );
      if (!f)
        throw Error(
          "This deletion is no longer in the recovery bin. Refresh and try again.",
        );
      const restoredPath = f.path.toLowerCase();
      if (
        this.snapshot(projectId).folders.some(
          (folder) =>
            folder.toLowerCase() === restoredPath ||
            folder.toLowerCase().startsWith(restoredPath + "/"),
        )
      )
        throw Error("A folder occupies the original file path");
      const version =
        this.one("SELECT MAX(version) n FROM versions WHERE file_id=?", id).n +
        1;
      const created = stamp(),
        restoreBatch = randomUUID(),
        message = "Restored " + f.path + " from recovery bin";
      this.recordCommit(projectId, restoreBatch, [f], user, message, created);
      this.run(
        "INSERT INTO versions VALUES(?,?,?,?,?,?,?,?,?)",
        randomUUID(),
        id,
        f.hash,
        f.size,
        version,
        user.id,
        message,
        created,
        restoreBatch,
      );
      this.run(
        "UPDATE files SET version=?,updated=?,author=? WHERE id=?",
        version,
        created,
        user.id,
        id,
      );
      this.run("DELETE FROM deleted_files WHERE file_id=?", id);
      this.run("UPDATE projects SET revision=revision+1 WHERE id=?", projectId);
      this.event(user, projectId, "restored file", f.path);
      return { ok: true, version };
    });
  }
  deleteFile(user, id, confirmation, message) {
    if (user.role !== "admin") throw Error("Administrator required");
    return this.tx(() => {
      const f = this.one("SELECT * FROM files WHERE id=?", id);
      if (!f || this.one("SELECT 1 FROM deleted_files WHERE file_id=?", id))
        throw Error("File not found or already deleted");
      if (confirmation !== f.path)
        throw Error("Type the exact file path to confirm deletion");
      if (
        typeof message !== "string" ||
        !message.trim() ||
        message.length > 1000
      )
        throw Error("Enter a deletion reason");
      if (this.one("SELECT 1 FROM locks WHERE file_id=?", id))
        throw Error("Release the checkout before deleting this file");
      const batch = randomUUID(),
        created = stamp();
      this.run("INSERT INTO deleted_files VALUES(?,?)", id, batch);
      this.run(
        "INSERT INTO versions VALUES(?,?,?,?,?,?,?,?,?)",
        randomUUID(),
        id,
        f.hash,
        f.size,
        f.version + 1,
        user.id,
        message.trim(),
        created,
        batch,
      );
      this.recordCommit(
        f.project_id,
        batch,
        [{ ...f, deleted: true }],
        user,
        message.trim(),
        created,
      );
      this.run(
        "UPDATE projects SET revision=revision+1 WHERE id=?",
        f.project_id,
      );
      this.run("INSERT INTO deletion_history VALUES(?)", batch);
      this.event(user, f.project_id, "deleted file", f.path);
      return { ok: true };
    });
  }
  deleteProject(user, projectId, confirmation) {
    if (user.role !== "admin") throw Error("Administrator required");
    const project = this.project(projectId);
    if (project.root_id !== project.id)
      throw Error("Switch to main to delete the whole project");
    if (confirmation !== project.name)
      throw Error("Type the exact project name to confirm deletion");
    const ids = [
      project.id,
      ...this.all(
        "SELECT project_id FROM project_branches WHERE root_id=?",
        project.id,
      ).map((b) => b.project_id),
    ];
    this.tx(() => {
      for (const id of ids) {
        if (
          this.one(
            "SELECT 1 FROM locks l JOIN files f ON f.id=l.file_id WHERE f.project_id=?",
            id,
          )
        )
          throw Error(
            "Release all checkouts in main and its test branches before deleting this project",
          );
      }
      for (const id of ids) {
        this.run(
          "DELETE FROM versions WHERE file_id IN (SELECT id FROM files WHERE project_id=?)",
          id,
        );
        this.run(
          "DELETE FROM deleted_files WHERE file_id IN (SELECT id FROM files WHERE project_id=?)",
          id,
        );
        this.run("DELETE FROM files WHERE project_id=?", id);
        this.run("DELETE FROM folders WHERE project_id=?", id);
        this.run("DELETE FROM checkin_requests WHERE project_id=?", id);
        this.run("DELETE FROM git_commits WHERE project_id=?", id);
        this.run("DELETE FROM activity WHERE project_id=?", id);
      }
      this.run("DELETE FROM project_branches WHERE root_id=?", project.id);
      for (const id of ids) this.run("DELETE FROM projects WHERE id=?", id);
      this.event(
        user,
        project.id,
        "deleted project",
        project.name + " (including " + (ids.length - 1) + " test branches)",
      );
    });
    for (const id of ids) this.git.branches.delete(id);
    // Immutable Git/LFS objects may be shared or useful for recovery. Deletion
    // removes application metadata, never prunes shared storage or local CAD.
    return { ok: true };
  }
  folder(user, projectId, p) {
    this.project(projectId);
    safePath(p);
    const lower = p.toLowerCase();
    if (
      this.all("SELECT path FROM files WHERE project_id=?", projectId).some(
        (f) =>
          lower === f.path.toLowerCase() ||
          lower.startsWith(f.path.toLowerCase() + "/"),
      )
    )
      throw Error("A file already occupies this folder path");
    this.run("INSERT INTO folders VALUES(?,?)", projectId, p);
    this.event(user, projectId, "created folder", p);
  }
  checkoutBatch(user, projectId, { assemblyId, ids, device }) {
    if (typeof device !== "string" || !device || device.length > 100)
      throw Error("Workspace identity is required");
    if (
      !Array.isArray(ids) ||
      !ids.length ||
      ids.length > 5000 ||
      new Set(ids).size !== ids.length ||
      !ids.includes(assemblyId)
    )
      throw Error("Select the assembly and files to check out");
    return this.tx(() => {
      const snap = this.snapshot(projectId),
        assembly = snap.files.find((f) => f.id === assemblyId);
      if (!assembly || !/[.]sldasm$/i.test(assembly.path))
        throw Error("Select a SOLIDWORKS assembly in this branch");
      const selected = ids.map((id) => {
        const f = snap.files.find((x) => x.id === id);
        if (!f || !/[.](sldasm|sldprt|slddrw)$/i.test(f.path))
          throw Error(
            "Selected file is missing or not native CAD in this branch",
          );
        return f;
      });
      const conflicts = selected.filter(
        (f) =>
          f.lockUser && (f.lockUser !== user.id || f.lockDevice !== device),
      );
      if (conflicts.length)
        throw Error(
          "Checkout blocked: " +
            conflicts
              .map((f) => f.path + " — " + (f.lockName || "another workspace"))
              .join("; "),
        );
      const acquired = [];
      for (const f of selected)
        if (!f.lockUser) {
          this.run(
            "INSERT INTO locks VALUES(?,?,?,?,?)",
            f.id,
            user.id,
            device,
            f.hash,
            stamp(),
          );
          this.event(user, projectId, "checked out with assembly", f.path);
          acquired.push(f.id);
        }
      return {
        files: this.snapshot(projectId).files.filter((f) => ids.includes(f.id)),
        acquired,
      };
    });
  }
  checkout(user, id, device) {
    if (!device || device.length > 100)
      throw Error("Workspace identity is required");
    return this.tx(() => {
      const f = this.one("SELECT * FROM files WHERE id=?", id);
      if (!f || this.one("SELECT 1 FROM deleted_files WHERE file_id=?", id))
        throw Error("File not found or deleted");
      if (this.one("SELECT 1 FROM locks WHERE file_id=?", id))
        throw Error("This file is already checked out");
      this.run(
        "INSERT INTO locks VALUES(?,?,?,?,?)",
        id,
        user.id,
        device,
        f.hash,
        stamp(),
      );
      this.event(user, f.project_id, "checked out", f.path);
      return f;
    });
  }
  unlock(user, id, device, force = false) {
    return this.tx(() => {
      const l = this.one("SELECT * FROM locks WHERE file_id=?", id);
      if (!l) throw Error("File is not checked out");
      if (
        !(force && user.role === "admin") &&
        (l.user_id !== user.id || l.device !== device)
      )
        throw Error("Checkout belongs to another user or workspace");
      const f = this.one("SELECT * FROM files WHERE id=?", id);
      this.run("DELETE FROM locks WHERE file_id=?", id);
      this.event(
        user,
        f.project_id,
        force ? "released checkout as admin" : "cancelled checkout",
        f.path,
      );
    });
  }
  object(h) {
    if (!/^[a-f0-9]{64}$/.test(h)) throw Error("Invalid content hash");
    return lfsObject(this.root, h);
  }
  put(buffer) {
    return this.git.put(buffer);
  }
  checkin(
    user,
    projectId,
    { files, message, device, folders = [], requestId },
  ) {
    if (
      typeof message !== "string" ||
      !message.trim() ||
      message.length > 1000 ||
      !Array.isArray(files) ||
      !files.length ||
      files.length > 5000
    )
      throw Error("Select files and enter a change description");
    if (
      requestId !== undefined &&
      (typeof requestId !== "string" || !/^[a-f0-9-]{36}$/.test(requestId))
    )
      throw Error("Invalid check-in request ID");
    const fingerprint = hash(
      JSON.stringify({ files, message, device, folders }),
    );
    if (!Array.isArray(folders) || folders.length > 10000)
      throw Error("Too many folders");
    return this.tx(() => {
      this.project(projectId);
      if (requestId) {
        const receipt = this.one(
          "SELECT * FROM checkin_requests WHERE id=?",
          requestId,
        );
        if (receipt) {
          if (
            receipt.project_id !== projectId ||
            receipt.user_id !== user.id ||
            receipt.fingerprint !== fingerprint
          )
            throw Error("Check-in request ID does not match this submission");
          return { ...this.snapshot(projectId), replayed: true };
        }
      }
      const seen = new Set(),
        batch = randomUUID();
      for (const item of files) {
        safePath(item.path);
        safeUploadPath(item.path);
        const lower = item.path.toLowerCase();
        if (seen.has(lower)) throw Error("Duplicate file path");
        seen.add(lower);
        const object = this.object(item.hash);
        if (!fs.existsSync(object)) throw Error("Upload is incomplete");
        const current = this.one(
          "SELECT * FROM files WHERE project_id=? AND path=?",
          projectId,
          item.path,
        );
        if (
          current &&
          this.one("SELECT 1 FROM deleted_files WHERE file_id=?", current.id)
        )
          throw Error("This path was deleted; use a new filename");
        if (current && current.path !== item.path)
          throw Error(
            "File path capitalization must match the saved path: " +
              current.path,
          );
        if (current) {
          const l = this.one("SELECT * FROM locks WHERE file_id=?", current.id);
          if (!l || l.user_id !== user.id || l.device !== device)
            throw Error(
              "You must own the checkout in this workspace: " + item.path,
            );
          if (item.baseHash !== current.hash || l.base_hash !== current.hash)
            throw Error("File changed on server; refresh before submitting");
        } else if (item.baseHash)
          throw Error("New file cannot have a previous version");
        const collisions = this.all(
          "SELECT path FROM files WHERE project_id=?",
          projectId,
        );
        if (
          collisions.some(
            (f) =>
              f.path.toLowerCase().startsWith(lower + "/") ||
              lower.startsWith(f.path.toLowerCase() + "/"),
          ) ||
          this.all(
            "SELECT path FROM folders WHERE project_id=?",
            projectId,
          ).some(
            (f) =>
              f.path.toLowerCase() === lower ||
              f.path.toLowerCase().startsWith(lower + "/"),
          )
        )
          throw Error("File path conflicts with a folder");
        const id = current?.id || randomUUID(),
          version = (current?.version || 0) + 1,
          now = stamp(),
          size = fs.statSync(object).size;
        this.run(
          "INSERT INTO files VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET hash=excluded.hash,size=excluded.size,version=excluded.version,updated=excluded.updated,author=excluded.author",
          id,
          projectId,
          item.path,
          item.hash,
          size,
          version,
          now,
          user.id,
        );
        this.run(
          "INSERT INTO versions VALUES(?,?,?,?,?,?,?,?,?)",
          randomUUID(),
          id,
          item.hash,
          size,
          version,
          user.id,
          message.trim(),
          now,
          batch,
        );
        this.run("DELETE FROM locks WHERE file_id=?", id);
      }
      for (const folder of folders) {
        safePath(folder);
        if (
          !this.one(
            "SELECT 1 FROM folders WHERE project_id=? AND path=?",
            projectId,
            folder,
          )
        )
          this.folder(user, projectId, folder);
      }
      this.run("UPDATE projects SET revision=revision+1 WHERE id=?", projectId);
      this.recordCommit(
        projectId,
        batch,
        files.map((f) => ({
          ...f,
          size: fs.statSync(this.object(f.hash)).size,
        })),
        user,
        message.trim(),
        stamp(),
      );
      this.event(
        user,
        projectId,
        "checked in",
        `${files.length} file${files.length === 1 ? "" : "s"} · ${message.trim()}`,
      );
      if (requestId)
        this.run(
          "INSERT INTO checkin_requests VALUES(?,?,?,?,?)",
          requestId,
          projectId,
          user.id,
          fingerprint,
          batch,
        );
      return this.snapshot(projectId);
    });
  }
  history(id) {
    return this.all(
      "SELECT v.*,u.name authorName FROM versions v JOIN users u ON u.id=v.user_id WHERE file_id=? ORDER BY version DESC",
      id,
    );
  }
  projectHistory(projectId) {
    this.project(projectId);
    const rows = this.all(
      "SELECT v.*,f.path,u.name authorName FROM versions v JOIN files f ON f.id=v.file_id JOIN users u ON u.id=v.user_id WHERE f.project_id=? ORDER BY (SELECT rowid FROM git_commits g WHERE g.batch=v.batch),v.rowid",
      projectId,
    );
    const batches = new Map();
    for (const row of rows) {
      if (!batches.has(row.batch))
        batches.set(row.batch, {
          id: row.batch,
          message: row.message,
          authorName: row.authorName,
          created: row.created,
          files: [],
        });
      batches.get(row.batch).files.push({
        path: row.path,
        version: row.version,
        hash: row.hash,
        size: row.size,
        deleted: !!this.one(
          "SELECT 1 FROM deletion_history WHERE batch=?",
          row.batch,
        ),
      });
    }
    const commits = [...batches.values()];
    return commits
      .map((c, i) => ({
        ...c,
        revision: i + 1,
        id:
          this.one("SELECT oid FROM git_commits WHERE batch=?", c.id)?.oid ||
          c.id,
        parentId:
          this.one("SELECT parent_oid FROM git_commits WHERE batch=?", c.id)
            ?.parent_oid || null,
        initial: i === 0,
        branch: this.project(projectId).branch,
      }))
      .reverse();
  }
  combinedHistory(projectId) {
    const root = this.project(projectId).root_id;
    const projects = this.projects()
      .filter((p) => p.root_id === root)
      .sort((a, b) =>
        a.id === root
          ? -1
          : b.id === root
            ? 1
            : a.branch.localeCompare(b.branch),
      );
    const nodes = new Map();
    const branches = projects.map((p, lane) => {
      const history = this.projectHistory(p.id);
      for (const commit of history) {
        if (!nodes.has(commit.id))
          nodes.set(commit.id, {
            ...commit,
            lane,
            projectId: p.id,
            branches: [],
          });
        nodes.get(commit.id).branches.push(p.branch);
      }
      return {
        id: p.id,
        name: p.branch,
        lane,
        head: history[0]?.id || null,
        base:
          this.one(
            "SELECT base_oid FROM project_branches WHERE project_id=?",
            p.id,
          )?.base_oid || null,
      };
    });
    const ordered = [],
      visited = new Set();
    const visit = (n) => {
      if (visited.has(n.id)) return;
      visited.add(n.id);
      if (n.parentId && nodes.has(n.parentId)) visit(nodes.get(n.parentId));
      ordered.push(n);
    };
    [...nodes.values()]
      .sort(
        (a, b) =>
          a.created.localeCompare(b.created) || a.id.localeCompare(b.id),
      )
      .forEach(visit);
    return { branches, commits: ordered.reverse() };
  }
  activity(projectId) {
    return this.all(
      "SELECT a.*,u.name authorName FROM activity a JOIN users u ON u.id=a.user_id WHERE a.project_id=? ORDER BY a.created DESC LIMIT 100",
      projectId,
    );
  }
  backup(destination) {
    fs.mkdirSync(destination, { recursive: true });
    const dbPath = path.join(destination, "vault.sqlite");
    if (fs.existsSync(dbPath))
      throw Error("Backup destination already contains a database");
    this.db.prepare("VACUUM INTO ?").run(dbPath);
    fs.cpSync(
      path.join(this.root, "objects"),
      path.join(destination, "objects"),
      { recursive: true },
    );
    if (fs.existsSync(path.join(this.root, "workspace-id")))
      fs.copyFileSync(
        path.join(this.root, "workspace-id"),
        path.join(destination, "workspace-id"),
      );
    for (const name of ["repos", "lfs"])
      if (fs.existsSync(path.join(this.root, name)))
        fs.cpSync(path.join(this.root, name), path.join(destination, name), {
          recursive: true,
        });
    return destination;
  }
  close() {
    this.db.close();
  }
}
