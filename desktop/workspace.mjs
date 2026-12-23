import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { folderName, within, saveMap } from "./workspace-layout.mjs";
import { hash, safePath } from "../server/vault.mjs";

export class Workspace {
  constructor(root, api) {
    this.root = path.resolve(root);
    this.api = api;
    this.progress = () => {};
    fs.mkdirSync(this.root, { recursive: true });
    const f = path.join(root, ".forge-device");
    this.device = fs.existsSync(f) ? fs.readFileSync(f, "utf8") : randomUUID();
    if (!fs.existsSync(f)) fs.writeFileSync(f, this.device);
  }
  configureProjects(projects) {
    this.projects = new Map(projects.map((p) => [p.id, p]));
    const file = path.join(this.root, ".forge-projects.json");
    this.layout = fs.existsSync(file)
      ? JSON.parse(fs.readFileSync(file, "utf8"))
      : {};
  }
  dir(project) {
    if (!/^[a-f0-9-]{36}$/.test(project)) throw Error("Invalid project");
    let p = path.join(this.root, project, "main");
    if (this.projects) {
      const info = this.projects.get(project);
      if (!info)
        throw Error("Project no longer available; refresh the project list");
      if (!this.layout[project]) {
        const rootId = info.root_id || info.id;
        const sibling = Object.values(this.layout).find(
          (v) => v.rootId === rootId,
        );
        let group = sibling?.group || folderName(info.name);
        if (
          !sibling &&
          (Object.values(this.layout).some(
            (v) => v.group.toLowerCase() === group.toLowerCase(),
          ) ||
            fs.existsSync(within(this.root, group)))
        )
          group += " (" + rootId.slice(0, 8) + ")";
        const branch = folderName(info.branch || "main"),
          relative = group + "/" + branch;
        this.layout[project] = { rootId, group, relative };
      }
      saveMap(path.join(this.root, ".forge-projects.json"), this.layout);
      const target = within(this.root, this.layout[project].relative),
        legacy = within(this.root, path.join(project, "main"));
      if (fs.existsSync(legacy) && fs.existsSync(target))
        throw Error(
          "Both old and new workspace folders exist. Keep both copies and ask the admin to reconcile them.",
        );
      if (fs.existsSync(legacy)) {
        fs.mkdirSync(path.dirname(target), { recursive: true });
        try {
          fs.renameSync(legacy, target);
        } catch {
          throw Error(
            "Close CAD documents before migrating the local project folder. Existing files were preserved.",
          );
        }
        const parent = within(this.root, project);
        if (fs.readdirSync(parent).length === 0) fs.rmdirSync(parent);
      }
      p = target;
    }
    fs.mkdirSync(p, { recursive: true });
    return p;
  }
  target(project, name) {
    safePath(name);
    const base = this.dir(project),
      target = path.resolve(base, ...name.split("/"));
    if (!target.startsWith(base + path.sep)) throw Error("Unsafe path");
    let current = base;
    for (const segment of name.split("/")) {
      current = path.join(current, segment);
      if (fs.existsSync(current) && fs.lstatSync(current).isSymbolicLink())
        throw Error("Linked files are not supported");
    }
    return target;
  }
  manifest(project) {
    const p = path.join(this.dir(project), ".forge-workspace.json");
    return fs.existsSync(p)
      ? JSON.parse(fs.readFileSync(p, "utf8"))
      : { files: {} };
  }
  save(project, m) {
    const p = path.join(this.dir(project), ".forge-workspace.json");
    saveMap(p, m);
  }
  status(project, files) {
    const m = this.manifest(project);
    return Object.fromEntries(
      files.map((f) => {
        const p = this.target(project, f.path),
          known = m.files[f.path];
        return [
          f.id,
          !fs.existsSync(p)
            ? "Not downloaded"
            : !known
              ? "Untracked local"
              : hash(fs.readFileSync(p)) !== known
                ? "Modified"
                : known !== f.hash
                  ? "Update available"
                  : "Up to date",
        ];
      }),
    );
  }
  async sync(project, files, userId) {
    const m = this.manifest(project),
      jobs = [],
      applied = [];
    const stage = path.join(this.dir(project), ".forge-staging", randomUUID());
    fs.mkdirSync(stage, { recursive: true });
    let retain = false;
    try {
      for (const f of files) {
        this.progress({
          label: "Downloading",
          done: files.indexOf(f),
          total: files.length,
          path: f.path,
        });
        const p = this.target(project, f.path),
          exists = fs.existsSync(p),
          local = exists ? hash(fs.readFileSync(p)) : null,
          known = m.files[f.path];
        if (f.lockUser === userId && f.lockDevice === this.device && exists)
          continue;
        if (exists && local !== known && local !== f.hash)
          throw Error("Local edits protected: " + f.path);
        if (local !== f.hash) {
          const b = await this.api("/objects/" + f.hash, "GET", null, true);
          if (hash(b) !== f.hash) throw Error("Download verification failed");
          const download = path.join(stage, f.id + ".new"),
            backup = path.join(stage, f.id + ".old");
          fs.writeFileSync(download, b);
          jobs.push({ f, p, download, backup, originalHash: local });
        }
      }
      for (const j of jobs) {
        const current = fs.existsSync(j.p) ? hash(fs.readFileSync(j.p)) : null;
        if (current !== j.originalHash)
          throw Error(
            "File changed during download; local edits protected: " + j.f.path,
          );
      }
      for (const j of jobs) {
        fs.mkdirSync(path.dirname(j.p), { recursive: true });
        if (fs.existsSync(j.p)) {
          fs.copyFileSync(j.p, j.backup);
          fs.chmodSync(j.p, 0o666);
        }
        applied.push(j);
        fs.copyFileSync(j.download, j.p);
        fs.chmodSync(j.p, 0o444);
        m.files[j.f.path] = j.f.hash;
      }
      for (const f of files) {
        const p = this.target(project, f.path);
        if (fs.existsSync(p) && hash(fs.readFileSync(p)) === f.hash) {
          m.files[f.path] = f.hash;
          fs.chmodSync(
            p,
            f.lockUser === userId && f.lockDevice === this.device
              ? 0o666
              : 0o444,
          );
        }
      }
      this.save(project, m);
    } catch (e) {
      for (const j of applied.reverse()) {
        try {
          if (fs.existsSync(j.p)) fs.chmodSync(j.p, 0o666);
          if (fs.existsSync(j.backup)) {
            fs.copyFileSync(j.backup, j.p);
            fs.chmodSync(j.p, 0o444);
          } else fs.rmSync(j.p, { force: true });
        } catch {
          retain = true;
        }
      }
      if (retain) e.message += " Recovery files retained at " + stage;
      throw e;
    } finally {
      if (!retain) fs.rmSync(stage, { recursive: true, force: true });
    }
    return this.dir(project);
  }
  async checkoutAssembly(project, selection, userId) {
    const snap = await this.api("/projects/" + project + "/snapshot"),
      manifest = this.manifest(project);
    const candidates = selection.ids.map((id) => {
      const f = snap.files.find((x) => x.id === id);
      if (!f)
        throw Error("A selected file was removed. Refresh and try again.");
      return f;
    });
    for (const f of candidates) {
      if (f.lockUser === userId && f.lockDevice === this.device) continue;
      const p = this.target(project, f.path);
      if (fs.existsSync(p)) {
        const local = hash(fs.readFileSync(p));
        if (local !== f.hash && local !== manifest.files[f.path])
          throw Error(
            "Local edits found; preserve them before checkout: " + f.path,
          );
      }
    }
    let result;
    try {
      result = await this.api(
        "/projects/" + project + "/assembly-checkout",
        "POST",
        { ...selection, device: this.device },
      );
    } catch (e) {
      throw Error(
        e.message +
          " If the connection dropped, click Refresh to check your locks before retrying.",
      );
    }
    try {
      const fresh = result.files.filter((f) => {
        if(result.acquired.includes(f.id))return true;
        const p=this.target(project,f.path);if(!fs.existsSync(p))return true;
        const local=hash(fs.readFileSync(p));return local===f.hash||local===manifest.files[f.path];
      });
      await this.sync(
        project,
        fresh.map((f) => ({ ...f, lockUser: null })),
        userId,
      );
      for (const f of fresh) fs.chmodSync(this.target(project, f.path), 0o666);
    } catch (e) {
      throw Error(
        "Files are reserved to you, but download did not finish. Keep local files and retry assembly checkout to complete it. " +
          e.message,
      );
    }
    return { count: result.files.length, acquired: result.acquired.length };
  }
  async checkout(project, f, userId) {
    const p = this.target(project, f.path),
      m = this.manifest(project);
    if (
      fs.existsSync(p) &&
      hash(fs.readFileSync(p)) !== f.hash &&
      hash(fs.readFileSync(p)) !== m.files[f.path]
    )
      throw Error("Local edits found; preserve them before checkout");
    const current = await this.api("/files/" + f.id + "/checkout", "POST", {
      device: this.device,
    });
    try {
      await this.sync(project, [{ ...current, lockUser: null }], userId);
      fs.chmodSync(p, 0o666);
    } catch (e) {
      await this.api("/files/" + f.id + "/unlock", "POST", {
        device: this.device,
      }).catch(() => {});
      throw e;
    }
  }
  pendingPath(project) {
    return path.join(this.dir(project), ".forge-pending-checkin.json");
  }
  async recoverCheckin(project) {
    const file = this.pendingPath(project);
    if (!fs.existsSync(file)) return null;
    const pending = JSON.parse(fs.readFileSync(file, "utf8"));
    let result;
    try {
      result = await this.api(
        "/projects/" + project + "/checkin",
        "POST",
        pending.payload,
      );
    } catch (e) {
      if (
        e.status >= 400 &&
        e.status < 500 &&
        ![401, 403, 408, 429].includes(e.status)
      ) {
        fs.rmSync(file, { force: true });
        throw e;
      }
      throw Error(
        "Check-in confirmation pending. Reconnect and click Get Latest to recover safely. " +
          e.message,
      );
    }
    if (pending.trackLocal) {
      const m = this.manifest(project);
      for (const c of pending.payload.files) {
        m.files[c.path] = c.hash;
        const p = this.target(project, c.path);
        if (fs.existsSync(p) && hash(fs.readFileSync(p)) === c.hash)
          fs.chmodSync(p, 0o444);
      }
      this.save(project, m);
    }
    fs.rmSync(file, { force: true });
    return { ...result, recovered: true, count: pending.payload.files.length };
  }
  async publish(project, payload, trackLocal = false) {
    const existing = await this.recoverCheckin(project);
    if (existing) return existing;
    const file = this.pendingPath(project);
    fs.writeFileSync(
      file + ".tmp",
      JSON.stringify({
        payload: { ...payload, requestId: randomUUID() },
        trackLocal,
      }),
    );
    fs.renameSync(file + ".tmp", file);
    try {
      return { ...(await this.recoverCheckin(project)), recovered: false };
    } catch (e) {
      if (!fs.existsSync(file)) throw e;
      return this.recoverCheckin(project);
    }
  }
  async checkin(project, files, message) {
    const recovered = await this.recoverCheckin(project);
    if (recovered) return recovered;
    const changes = [];
    for (const f of files) {
      this.progress({
        label: "Checking in",
        done: changes.length,
        total: files.length,
        path: f.path,
      });
      const p = this.target(project, f.path);
      if (!fs.existsSync(p)) throw Error("Local file is missing: " + f.path);
      const bytes = fs.readFileSync(p),
        uploaded = await this.api("/objects", "POST", bytes);
      changes.push({ path: f.path, hash: uploaded.hash, baseHash: f.hash });
    }
    return this.publish(
      project,
      { files: changes, message, device: this.device },
      true,
    );
  }

  async undo(project, f) {
    const bytes = await this.api("/objects/" + f.hash, "GET", null, true);
    if (hash(bytes) !== f.hash) throw Error("Download verification failed");
    const p = this.target(project, f.path);
    if (fs.existsSync(p)) {
      const recovery = path.join(this.dir(project), ".forge-recovery");
      fs.mkdirSync(recovery, { recursive: true });
      fs.copyFileSync(
        p,
        path.join(recovery, Date.now() + "-" + path.basename(p)),
      );
      fs.chmodSync(p, 0o666);
    } else fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, bytes);
    fs.chmodSync(p, 0o444);
    const m = this.manifest(project);
    m.files[f.path] = f.hash;
    this.save(project, m);
    await this.api("/files/" + f.id + "/unlock", "POST", {
      device: this.device,
    });
  }
}
