import { Reviews } from "./reviews.mjs";
import { Budget } from "./security.mjs";
import { releaseInfo } from "../desktop/updates.mjs";
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { randomUUID, createHash } from "node:crypto";
import { Vault, hash } from "./vault.mjs";
import { Previews } from "./previews.mjs";
import { gzipSync } from "node:zlib";

export function createServer({
  root = process.env.FORGE_DATA || ".vault",
  staticDir = path.resolve("dist"),
  updatesDir = process.env.FORGE_UPDATES || path.join(root, "updates"),
  minimumFreeBytes = 5 * 1024 ** 3,
  diskFree = () => {
    const stat = fs.statfsSync(root);
    return stat.bavail * stat.bsize;
  },
  loginLimit = 120,
  publicMode = process.env.FORGE_PUBLIC === "1",
  allowPreviewGeneration = !publicMode || process.env.FORGE_ENABLE_PREVIEWS === "1",
} = {}) {
  fs.mkdirSync(root, { recursive: true });
  const identityFile = path.join(root, "workspace-id");
  if (!fs.existsSync(identityFile))
    fs.writeFileSync(identityFile, randomUUID(), { flag: "wx" });
  const workspaceId = fs.readFileSync(identityFile, "utf8").trim(),
    setupToken = randomUUID();
  const vault = new Vault(root),
    previews = new Previews(vault, { allowGeneration: allowPreviewGeneration }),
    attempts = new Map(),
    presence = new Map();
  const reviews = new Reviews(vault);
  const loginBudget = new Budget(loginLimit, 60000),
    requestBudget = new Budget(3000, 60000),
    uploadBudget = new Budget(10 * 1024 ** 3, 3600000);
  const mutationBudget = new Budget(120, 60000),
    backupBudget = new Budget(1, 60000);
  let uploads = 0;
  const uploadsByUser = new Map();
  const server = http.createServer(
    { headersTimeout: 15000, requestTimeout: 600000, maxHeaderSize: 16384 },
    async (req, res) => {
      const send = (status, obj) => {
        const data = JSON.stringify(obj);
        const compressed =
          data.length > 256 * 1024 &&
          /\bgzip\b/.test(req.headers["accept-encoding"] || "");
        res.writeHead(status, {
          "Content-Type": "application/json",
          "Cache-Control": "no-store",
          ...(compressed
            ? { "Content-Encoding": "gzip", Vary: "Accept-Encoding" }
            : {}),
        });
        res.end(compressed ? gzipSync(data) : data);
      };
      const json = async () => {
        let size = 0,
          chunks = [];
        for await (const c of req) {
          size += c.length;
          if (size > 2 * 1024 * 1024) throw Error("Request too large");
          chunks.push(c);
        }
        return JSON.parse(Buffer.concat(chunks).toString() || "{}");
      };
      try {
        res.setHeader("Referrer-Policy", "no-referrer");
        res.setHeader("X-Frame-Options", "DENY");
        res.setHeader("Cache-Control", "no-store");
        if (publicMode)
          res.setHeader("Strict-Transport-Security", "max-age=31536000");
        if (!requestBudget.take()) {
          res.setHeader("Retry-After", "60");
          return send(429, {
            error: "Host request limit reached. Try again shortly.",
          });
        }
        if (
          req.headers.origin &&
          (req.headers.origin === "null" ||
            new URL(req.headers.origin).host !== req.headers.host)
        )
          return send(403, { error: "Cross-origin requests are not allowed" });
        if (req.headers["sec-fetch-site"] === "cross-site")
          return send(403, { error: "Cross-site requests are not allowed" });
        const url = new URL(req.url, "http://localhost"),
          p = url.pathname,
          method = req.method;
        res.setHeader("X-Content-Type-Options", "nosniff");
        res.setHeader(
          "Content-Security-Policy",
          "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'",
        );
        if (p === "/api/health")
          return send(200, {
            ok: true,
            setup: !vault.one("SELECT 1 FROM users LIMIT 1"),
            version: "0.4.3",
            storage: "git-lfs",
            workspaceId,
            workspaceName: "UAV Forge",
          });
        if (p === "/api/setup" && method === "POST") {
          if (publicMode && req.headers["x-forge-setup"] !== setupToken)
            return send(403, {
              error: "Create the first administrator in the host desktop app",
            });
          if (
            !["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(
              req.socket.remoteAddress,
            )
          )
            return send(403, {
              error: "Create the first administrator on the host computer",
            });
          const b = await json();
          if (vault.one("SELECT 1 FROM users LIMIT 1"))
            throw Error("Setup already completed");
          const u = vault.addUser({ ...b, role: "admin" });
          return send(201, { user: u });
        }
        if (p === "/api/login" && method === "POST") {
          if (!loginBudget.take()) {
            res.setHeader("Retry-After", "60");
            return send(429, {
              error: "Host sign-in limit reached. Try again in a minute.",
            });
          }
          const b = await json(),
            now = Date.now();
          for (const [key, value] of attempts)
            if (now - value.since >= 60000) attempts.delete(key);
          const key = String(b.email || "")
            .trim()
            .toLowerCase();
          const a = attempts.get(key) || { count: 0, since: now };
          if (a.count >= 20) {
            res.setHeader(
              "Retry-After",
              String(Math.max(1, Math.ceil((60000 - (now - a.since)) / 1000))),
            );
            return send(429, {
              error:
                "Too many failed attempts for this account. Try again in a minute.",
            });
          }
          let result;
          try {
            result = vault.login(b.email, b.password, b.remember === "on");
            attempts.delete(key);
          } catch (e) {
            a.count++;
            if (attempts.size >= 10000)
              attempts.delete(attempts.keys().next().value);
            attempts.set(key, a);
            throw e;
          }
          if (req.headers["x-forge-client"] === "browser") {
            const secure = !/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(
              req.headers.host || "",
            );
            res.setHeader(
              "Set-Cookie",
              "forge_session=" +
                result.token +
                "; HttpOnly; SameSite=Strict; Path=/api" +
                (secure ? "; Secure" : "") +
                (b.remember === "on" ? "; Max-Age=2592000" : ""),
            );
            return send(200, { user: result.user });
          }
          return send(200, result);
        }
        if (!p.startsWith("/api/")) {
          const rel = p === "/" ? "index.html" : decodeURIComponent(p.slice(1));
          const f = path.resolve(staticDir, rel);
          if (
            !f.startsWith(path.resolve(staticDir) + path.sep) ||
            !fs.existsSync(f) ||
            !fs.statSync(f).isFile()
          )
            return send(404, { error: "Not found" });
          const types = {
            ".html": "text/html",
            ".js": "text/javascript",
            ".css": "text/css",
            ".svg": "image/svg+xml",
            ".png": "image/png",
          };
          res.setHeader(
            "Content-Type",
            types[path.extname(f)] || "application/octet-stream",
          );
          const stream = fs.createReadStream(f);
          stream.on("error", () => res.destroy());
          res.on("close", () => stream.destroy());
          stream.pipe(res);
          return;
        }
        const cookieToken =
          /(?:^|;\s*)forge_session=([a-f0-9]{64})(?:;|$)/.exec(
            req.headers.cookie || "",
          )?.[1];
        if (
          cookieToken &&
          !["GET", "HEAD"].includes(method) &&
          req.headers["x-forge-client"] !== "browser"
        )
          return send(403, { error: "Browser request header required" });
        const token =
            req.headers.authorization?.replace(/^Bearer /, "") || cookieToken,
          user = vault.auth(token);
        if (!user) return send(401, { error: "Sign in to continue" });
        if (
          method === "POST" &&
          (p.startsWith("/api/projects") || p === "/api/backup")
        ) {
          if (!mutationBudget.take())
            return send(429, {
              error: "Host change limit reached. Try again shortly.",
            });
          if (diskFree() < minimumFreeBytes)
            return send(507, {
              error: "Host storage reserve reached. Contact the administrator.",
            });
        }
        if (p === "/api/updates" && method === "GET")
          return send(200, { release: releaseInfo(updatesDir) });
        const updateDownload = p.match(/^\/api\/updates\/([a-f0-9]{64})$/);
        if (updateDownload && method === "GET") {
          const file = path.join(
            updatesDir,
            "installer-" + updateDownload[1] + ".exe",
          );
          if (!fs.existsSync(file))
            return send(404, {
              error: "Update no longer available; check again",
            });
          res.writeHead(200, {
            "Content-Type": "application/octet-stream",
            "Content-Length": fs.statSync(file).size,
            "Cache-Control": "no-store",
          });
          const stream = fs.createReadStream(file);
          stream.on("error", () => res.destroy());
          res.on("close", () => stream.destroy());
          stream.pipe(res);
          return;
        }
        if (p === "/api/me") return send(200, user);
        if (p === "/api/presence") {
          const now = Date.now();
          for (const [key, item] of presence)
            if (now - item.seen > 90000 || !vault.auth(key))
              presence.delete(key);
          if (method === "POST")
            presence.set(token, { userId: user.id, seen: now });
          return send(
            200,
            vault
              .all("SELECT id,name FROM users WHERE active=1 ORDER BY name")
              .map((u) => ({
                ...u,
                online: [...presence.values()].some((p) => p.userId === u.id),
              })),
          );
        }
        const deletion = p.match(/^\/api\/files\/([^/]+)$/);
        if (deletion && method === "DELETE") {
          if (user.role !== "admin")
            return send(403, { error: "Administrator required" });
          const b = await json();
          return send(
            200,
            vault.deleteFile(user, deletion[1], b.confirmation, b.message),
          );
        }
        const previewRoute = p.match(/^\/api\/files\/([^/]+)\/preview$/);
        if (previewRoute) {
          const f = vault.one(
            "SELECT * FROM files WHERE id=?",
            previewRoute[1],
          );
          if (
            !f ||
            vault.one("SELECT 1 FROM deleted_files WHERE file_id=?", f.id)
          )
            return send(404, { error: "File not found" });
          return send(
            200,
            previews.request(f.project_id, f.id, method === "POST"),
          );
        }
        const catalogRoute = p.match(/^\/api\/projects\/([^/]+)\/catalog$/);
        if (catalogRoute)
          return send(
            200,
            previews.request(catalogRoute[1], null, method === "POST"),
          );
        if (p === "/api/logout" && method === "POST") {
          presence.delete(token);
          vault.run("DELETE FROM sessions WHERE token=?", hash(token));
          res.setHeader(
            "Set-Cookie",
            "forge_session=; HttpOnly; SameSite=Strict; Path=/api; Max-Age=0",
          );
          return send(200, { ok: true });
        }
        const account = p.match(/^\/api\/users\/([a-f0-9-]{36})\/access$/);
        if (account && method === "POST") {
          if (user.role !== "admin")
            return send(403, { error: "Administrator required" });
          const b = await json();
          if (typeof b.active !== "boolean")
            throw Error("Specify whether the account should be active");
          if (account[1] === user.id)
            throw Error("You cannot disable your own account");
          if (!vault.one("SELECT id FROM users WHERE id=?", account[1]))
            return send(404, { error: "Account not found" });
          vault.tx(() => {
            vault.run(
              "UPDATE users SET active=? WHERE id=?",
              b.active ? 1 : 0,
              account[1],
            );
            vault.run("DELETE FROM sessions WHERE user_id=?", account[1]);
            vault.event(
              user,
              null,
              "changed account access",
              account[1] + (b.active ? " enabled" : " disabled"),
            );
          });
          return send(200, { ok: true });
        }
        if (p === "/api/users") {
          if (user.role !== "admin")
            return send(403, { error: "Administrator required" });
          if (method === "POST") return send(201, vault.addUser(await json()));
          return send(
            200,
            vault.all(
              "SELECT id,name,email,role,active FROM users ORDER BY name",
            ),
          );
        }
        if (p === "/api/projects") {
          if (method === "POST")
            return send(201, vault.createProject(user, await json()));
          return send(200, vault.projects());
        }
        if (p === "/api/reviewers" && method === "GET")
          return send(
            200,
            vault.all(
              "SELECT id,name FROM users WHERE active=1 AND id<>? ORDER BY name",
              user.id,
            ),
          );
        if (p === "/api/reviews") {
          if (method === "GET") return send(200, reviews.list(user));
          if (method === "POST") {
            if (!mutationBudget.take())
              return send(429, { error: "Too many review requests" });
            return send(201, reviews.create(user, await json()));
          }
        }
        const reviewRoute = p.match(
          /^\/api\/reviews\/([a-f0-9-]{36})(?:\/(seen|respond|objects)(?:\/([a-f0-9]{64}))?)?$/,
        );
        if (reviewRoute) {
          const [, id, action, objectHash] = reviewRoute;
          if (!action && method === "GET")
            return send(200, reviews.detail(user, id));
          if (action === "seen" && method === "POST")
            return send(200, reviews.seen(user, id));
          if (action === "respond" && method === "POST") {
            if (!mutationBudget.take())
              return send(429, { error: "Too many review actions" });
            return send(200, reviews.respond(user, id, await json()));
          }
          if (action === "objects" && objectHash && method === "GET") {
            const r = reviews.detail(user, id);
            if (!r.files.some((f) => f.hash === objectHash))
              return send(404, { error: "Review file not found" });
            const file = vault.object(objectHash);
            res.writeHead(200, {
              "Content-Type": "application/octet-stream",
              "Content-Length": fs.statSync(file).size,
            });
            const stream = fs.createReadStream(file);
            stream.on("error", () => res.destroy());
            res.on("close", () => stream.destroy());
            stream.pipe(res);
            return;
          }
        }
        const recovery = p.match(
          /^\/api\/projects\/([a-f0-9-]{36})\/recovery(?:\/([a-f0-9-]{36}))?$/,
        );
        if (recovery) {
          if (user.role !== "admin")
            return send(403, { error: "Administrator required" });
          if (method === "GET" && !recovery[2])
            return send(200, vault.recoveryBin(user, recovery[1]));
          if (method === "POST" && recovery[2])
            return send(
              200,
              vault.restoreFile(
                user,
                recovery[1],
                recovery[2],
                (await json()).batch,
              ),
            );
        }
        const batchCheckout = p.match(
          /^\/api\/projects\/([^/]+)\/assembly-checkout$/,
        );
        if (batchCheckout && method === "POST")
          return send(
            200,
            vault.checkoutBatch(user, batchCheckout[1], await json()),
          );
        const project = p.match(
          /^\/api\/projects\/([^/]+)(?:\/(snapshot|folders|checkin|activity|history|graph|branches))?$/,
        );
        if (project) {
          const [, id, action] = project;
          if (!action && method === "DELETE") {
            if (user.role !== "admin")
              return send(403, { error: "Administrator required" });
            return send(
              200,
              vault.deleteProject(user, id, (await json()).confirmation),
            );
          }
          if (action === "branches" && method === "POST")
            return send(201, vault.createBranch(user, id, (await json()).name));
          if (action === "snapshot") return send(200, vault.snapshot(id));
          if (action === "activity") return send(200, vault.activity(id));
          if (action === "history") return send(200, vault.projectHistory(id));
          if (action === "graph") return send(200, vault.combinedHistory(id));
          if (method === "POST" && action === "folders") {
            vault.folder(user, id, (await json()).path);
            return send(201, { ok: true });
          }
          if (method === "POST" && action === "checkin")
            return send(200, vault.checkin(user, id, await json()));
        }
        const file = p.match(
          /^\/api\/files\/([^/]+)\/(checkout|unlock|history)$/,
        );
        if (file) {
          const [, id, action] = file;
          if (action === "history") return send(200, vault.history(id));
          if (method === "POST") {
            const b = await json();
            if (action === "checkout")
              return send(200, vault.checkout(user, id, b.device));
            vault.unlock(user, id, b.device, b.force);
            return send(200, { ok: true });
          }
        }
        if (p === "/api/objects" && method === "POST") {
          if (uploads >= 4 || (uploadsByUser.get(user.id) || 0) >= 2)
            return send(429, {
              error: "Too many simultaneous uploads. Retry shortly.",
            });
          if (diskFree() < minimumFreeBytes + 512 * 1024 * 1024)
            return send(507, {
              error: "Host storage reserve reached. Contact the administrator.",
            });
          uploads++;
          uploadsByUser.set(user.id, (uploadsByUser.get(user.id) || 0) + 1);
          try {
            const temp = path.join(vault.root, "upload-" + randomUUID()),
              fd = fs.openSync(temp, "wx"),
              digest = createHash("sha256");
            let size = 0;
            try {
              for await (const c of req) {
                size += c.length;
                if (!uploadBudget.take(c.length))
                  throw Error(
                    "Host hourly upload limit reached. Try again later.",
                  );
                if (diskFree() < minimumFreeBytes)
                  throw Error(
                    "Host storage reserve reached. Contact the administrator.",
                  );
                if (size > 512 * 1024 * 1024)
                  throw Error("Prototype limit: 512 MB per file");
                fs.writeSync(fd, c);
                digest.update(c);
              }
            } catch (e) {
              fs.closeSync(fd);
              fs.rmSync(temp, { force: true });
              throw e;
            }
            fs.closeSync(fd);
            const h = digest.digest("hex"),
              target = vault.object(h);
            try {
              fs.mkdirSync(path.dirname(target), { recursive: true });
              if (fs.existsSync(target)) {
                if (hash(fs.readFileSync(target)) !== h)
                  throw Error("Stored LFS object is corrupted");
              } else fs.renameSync(temp, target);
            } finally {
              if (fs.existsSync(temp)) fs.unlinkSync(temp);
            }
            return send(201, { hash: h, size });
          } finally {
            uploads--;
            const remaining = uploadsByUser.get(user.id) - 1;
            if (remaining) uploadsByUser.set(user.id, remaining);
            else uploadsByUser.delete(user.id);
          }
        }
        const object = p.match(/^\/api\/objects\/([a-f0-9]{64})$/);
        if (object && method === "GET") {
          const h = object[1];
          if (!vault.one("SELECT 1 FROM versions WHERE hash=?", h))
            return send(404, { error: "Version not found" });
          res.setHeader("Content-Type", "application/octet-stream");
          res.setHeader("Content-Length", fs.statSync(vault.object(h)).size);
          const stream = fs.createReadStream(vault.object(h));
          stream.on("error", () => res.destroy());
          res.on("close", () => stream.destroy());
          stream.pipe(res);
          return;
        }
        if (p === "/api/backup" && method === "POST") {
          if (!backupBudget.take())
            return send(429, { error: "Wait one minute between backups" });
          if (user.role !== "admin")
            return send(403, { error: "Administrator required" });
          const target = path.join(
            vault.root,
            "backups",
            new Date().toISOString().replace(/[:.]/g, "-"),
          );
          vault.backup(target);
          return send(201, { path: target });
        }
        send(404, { error: "Route not found" });
      } catch (e) {
        if (!res.headersSent)
          send(400, {
            error: e.message.includes("UNIQUE constraint")
              ? "That name or email already exists"
              : /(?:[A-Z]:[\\/]|SQLITE|Git\/LFS operation failed|EPERM|ENOENT|EACCES|TypeError)/i.test(
                    e.message,
                  )
                ? "Host operation failed. Contact the administrator."
                : e.message,
          });
        else res.destroy();
      }
    },
  );
  server.maxConnections = 128;
  server.maxRequestsPerSocket = 1000;
  server.keepAliveTimeout = 5000;
  return { server, vault, setupToken };
}
if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const { server } = createServer();
  server.listen(
    Number(process.env.PORT || 4319),
    process.env.HOST || "127.0.0.1",
    () =>
      console.log(
        "UAV Forge host listening on port " + (process.env.PORT || 4319),
      ),
  );
}

