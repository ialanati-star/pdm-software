import fs from "node:fs";
import path from "node:path";
import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { hash, safePath } from "./vault.mjs";
export class Previews {
  constructor(vault, { allowGeneration = true } = {}) {
    this.allowGeneration = allowGeneration;
    this.vault = vault;
    this.jobs = new Map();
    this.queue = Promise.resolve();
    this.root = path.join(vault.root, "previews");
    fs.mkdirSync(this.root, { recursive: true });
  }
  request(projectId, fileId = null, retry = false) {
    const snap = this.vault.snapshot(projectId),
      file = fileId ? snap.files.find((f) => f.id === fileId) : null;
    if (fileId && (!file || !/[.]sld(prt|asm)$/i.test(file.path)))
      throw Error("3D preview supports SOLIDWORKS parts and assemblies");
    const source = fs.readFileSync(
      fileURLToPath(new URL("./CadPreview.cs", import.meta.url)),
    );
    const snapshotKey = hash(
      JSON.stringify([projectId, snap.files.map((f) => [f.path, f.hash])]),
    );
    const key = hash(
      JSON.stringify([snapshotKey, file?.path || "catalog", hash(source)]),
    );
    const output = path.join(this.root, key + ".json");
    if (fs.existsSync(output)) {
      if (fs.statSync(output).size > 128 * 1024 * 1024)
        throw Error(
          "Preview is too large. Preview an individual part or subassembly.",
        );
      return {
        status: "ready",
        revision: snap.project.revision,
        ...JSON.parse(fs.readFileSync(output, "utf8")),
      };
    }
    if (!this.allowGeneration)
      return {
        status: "failed",
        error:
          "Preview generation is disabled on this host. No saved preview is available for this revision.",
      };
    if (retry && this.jobs.get(key)?.status === "failed") this.jobs.delete(key);
    if (!this.jobs.has(key)) {
      if (
        [...this.jobs.values()].filter(
          (j) => j.status === "queued" || j.status === "generating",
        ).length >= 4
      )
        throw Error("Preview queue is full. Try again later.");
      const job = { status: "queued", revision: snap.project.revision };
      this.jobs.set(key, job);
      this.queue = this.queue
        .catch(() => {})
        .then(async () => {
          job.status = "generating";
          try {
            const interop =
              process.env.FORGE_SW_INTEROP ||
              "C:\\Program Files\\SOLIDWORKS Corp\\SOLIDWORKS\\SolidWorks.Interop.sldworks.dll";
            if (!fs.existsSync(interop))
              throw Error(
                "SOLIDWORKS is required on the host to generate previews",
              );
            const stage = path.join(this.root, "snapshot-" + snapshotKey);
            fs.mkdirSync(stage, { recursive: true });
            for (const f of snap.files) {
              safePath(f.path);
              const target = path.join(stage, ...f.path.split("/"));
              fs.mkdirSync(path.dirname(target), { recursive: true });
              if (
                !fs.existsSync(target) ||
                hash(fs.readFileSync(target)) !== f.hash
              ) {
                if (fs.existsSync(target)) fs.chmodSync(target, 0o666);
                fs.copyFileSync(this.vault.object(f.hash), target);
                fs.chmodSync(target, 0o444);
              }
            }
            const cs = path.join(
              this.root,
              "CadPreview-" + hash(source).slice(0, 12) + ".cs",
            );
            fs.writeFileSync(cs, source);
            const quote = (s) => "'" + s.replaceAll("'", "''") + "'";
            const command = `$ErrorActionPreference='Stop'; try { [Reflection.Assembly]::LoadFrom(${quote(interop)}) | Out-Null; Add-Type -Path ${quote(cs)} -ReferencedAssemblies ${quote(interop)},'System.Web.Extensions','System.Drawing'; [CadPreview]::Run(${quote(stage)},${quote(file?.path || "catalog")},${quote(output + ".tmp")},${quote(file ? "preview" : "catalog")}) } catch { [Console]::Error.WriteLine($_.Exception.GetBaseException().Message); exit 1 }`;
            const exe = path.join(
              process.env.SystemRoot || "C:\\Windows",
              "System32",
              "WindowsPowerShell",
              "v1.0",
              "powershell.exe",
            );
            await new Promise((resolve, reject) =>
              execFile(
                exe,
                ["-NoProfile", "-NonInteractive", "-Command", command],
                { windowsHide: true, timeout: 180000, maxBuffer: 1024 * 1024 },
                (e, stdout, stderr) =>
                  e ? reject(Error(stderr || e.message)) : resolve(stdout),
              ),
            );
            if (fs.statSync(output + ".tmp").size > 128 * 1024 * 1024)
              throw Error(
                "Preview is too large. Preview an individual part or subassembly.",
              );
            JSON.parse(fs.readFileSync(output + ".tmp", "utf8"));
            fs.renameSync(output + ".tmp", output);
            job.status = "ready";
          } catch (e) {
            job.status = "failed";
            job.error = String(e.message).slice(0, 1600);
          }
        });
    }
    return this.jobs.get(key);
  }
}
