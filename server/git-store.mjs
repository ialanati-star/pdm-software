import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { randomUUID, createHash } from "node:crypto";

export function lfsObject(root, hash) {
  if (!/^[a-f0-9]{64}$/.test(hash)) throw Error("Invalid content hash");
  return path.join(
    root,
    "lfs",
    "objects",
    hash.slice(0, 2),
    hash.slice(2, 4),
    hash,
  );
}
export class GitStore {
  constructor(root) {
    this.branches = new Map();
    this.root = path.resolve(root);
    const standard =
      process.platform === "win32"
        ? [
            path.join(
              process.env.ProgramFiles || "C:\\Program Files",
              "Git",
              "cmd",
              "git.exe",
            ),
            path.join(
              process.env.LOCALAPPDATA || "",
              "Programs",
              "Git",
              "cmd",
              "git.exe",
            ),
          ].find((p) => fs.existsSync(p))
        : null;
    this.executable = process.env.FORGE_GIT || standard || "git";
    this.env = Object.fromEntries(
      Object.entries(process.env).filter(
        ([k]) => !k.toUpperCase().startsWith("GIT_"),
      ),
    );
    Object.assign(this.env, {
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_CONFIG_GLOBAL: process.platform === "win32" ? "NUL" : "/dev/null",
      GIT_TERMINAL_PROMPT: "0",
    });
    this.run(null, ["--version"]);
    this.run(null, ["lfs", "version"]);
    fs.mkdirSync(path.join(this.root, "repos"), { recursive: true });
  }
  repo(id) {
    if (!/^[a-f0-9-]{36}$/.test(id)) throw Error("Invalid project ID");
    id = this.branches.get(id)?.root_id || id;
    return path.join(this.root, "repos", id + ".git");
  }
  run(id, args, input, env = {}) {
    try {
      return execFileSync(
        this.executable,
        [...(id ? ["--git-dir=" + this.repo(id)] : []), ...args],
        {
          input,
          encoding: "utf8",
          windowsHide: true,
          timeout: 120000,
          maxBuffer: 16 * 1024 * 1024,
          env: { ...this.env, ...env },
          stdio: ["pipe", "pipe", "pipe"],
        },
      ).trim();
    } catch (e) {
      throw Error(
        "Git/LFS operation failed: " +
          (e.stderr?.toString().trim() || e.message),
      );
    }
  }
  ensure(id) {
    const repo = this.repo(id);
    if (!fs.existsSync(path.join(repo, "HEAD")))
      this.run(null, ["init", "--bare", "--initial-branch=main", repo]);
    // Shared standard LFS storage; never run prune on individual repositories.
    this.run(id, ["config", "lfs.storage", path.join(this.root, "lfs")]);
    this.run(id, ["config", "gc.auto", "0"]);
    this.run(id, ["config", "core.logAllRefUpdates", "true"]);
  }
  put(buffer) {
    const hash = createHash("sha256").update(buffer).digest("hex"),
      target = lfsObject(this.root, hash);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    if (fs.existsSync(target)) {
      if (
        createHash("sha256").update(fs.readFileSync(target)).digest("hex") !==
        hash
      )
        throw Error("Stored LFS object is corrupted");
    } else {
      const temp = target + "." + randomUUID() + ".tmp";
      try {
        fs.writeFileSync(temp, buffer, { flag: "wx" });
        fs.renameSync(temp, target);
      } finally {
        if (fs.existsSync(temp)) fs.unlinkSync(temp);
      }
    }
    return { hash, size: buffer.length };
  }
  commit(id, parent, files, user, message, created) {
    this.ensure(id);
    const index = path.join(this.repo(id), "forge-index-" + randomUUID());
    const env = { GIT_INDEX_FILE: index };
    try {
      this.run(
        id,
        ["read-tree", ...(parent ? [parent] : ["--empty"])],
        undefined,
        env,
      );
      let entries = "";
      if (!parent) {
        const attrs = this.run(
          id,
          ["hash-object", "-w", "--stdin"],
          "* filter=lfs diff=lfs merge=lfs -text\n.gitattributes -filter -diff -merge text\n",
        );
        entries += "100644 " + attrs + "\t.gitattributes\0";
      }
      for (const f of files) {
        if (f.deleted) {
          entries += "0 " + "0".repeat(40) + "\t" + f.path + "\0";
          continue;
        }
        const data = fs.readFileSync(lfsObject(this.root, f.hash));
        if (
          data.length !== f.size ||
          createHash("sha256").update(data).digest("hex") !== f.hash
        )
          throw Error("Missing or corrupted LFS content: " + f.path);
        const pointer = `version https://git-lfs.github.com/spec/v1\noid sha256:${f.hash}\nsize ${f.size}\n`;
        const blob = this.run(id, ["hash-object", "-w", "--stdin"], pointer);
        entries += "100644 " + blob + "\t" + f.path + "\0";
      }
      this.run(id, ["update-index", "-z", "--index-info"], entries, env);
      const tree = this.run(id, ["write-tree"], undefined, env);
      const clean = (s) =>
        String(s)
          .replace(/[<>\r\n\0]/g, " ")
          .trim();
      return this.run(
        id,
        ["commit-tree", tree, ...(parent ? ["-p", parent] : [])],
        message + "\n",
        {
          GIT_AUTHOR_NAME: clean(user.name),
          GIT_AUTHOR_EMAIL: clean(user.email),
          GIT_AUTHOR_DATE: created,
          GIT_COMMITTER_NAME: "UAV Forge PDM",
          GIT_COMMITTER_EMAIL: "pdm@uavforge.local",
          GIT_COMMITTER_DATE: created,
        },
      );
    } finally {
      for (const f of [index, index + ".lock"])
        if (fs.existsSync(f)) fs.unlinkSync(f);
    }
  }
  setHead(id, commit) {
    const ref = "refs/heads/" + (this.branches.get(id)?.name || "main");
    this.run(
      id,
      commit ? ["update-ref", ref, commit] : ["update-ref", "-d", ref],
    );
  }
}
