const {
  app,
  BrowserWindow,
  ipcMain,
  dialog,
  shell,
  safeStorage,
} = require("electron");
const path = require("node:path"),
  fs = require("node:fs");
const { pathToFileURL } = require("node:url");
if (process.env.FORGE_PROFILE)
  app.setPath("userData", process.env.FORGE_PROFILE);
let win,
  base,
  token = "",
  user,
  workspace,
  host,
  config,
  hostSetupToken,
  hostOrigin,
  updating = false;
const sessionPath = () => path.join(app.getPath("userData"), "session.bin");
function clearSavedSession() {
  fs.rmSync(sessionPath(), { force: true });
}
async function request(route, method = "GET", body = null, binary = false) {
  if (!/^\/[a-zA-Z0-9/_-]+$/.test(route)) throw Error("Invalid endpoint");
  const raw = Buffer.isBuffer(body),
    r = await fetch(base + "/api" + route, {
      method,
      headers: {
        ...(token ? { Authorization: "Bearer " + token } : {}),
        ...(route === "/setup" && base === hostOrigin && hostSetupToken
          ? { "X-Forge-Setup": hostSetupToken }
          : {}),
        ...(body
          ? {
              "Content-Type": raw
                ? "application/octet-stream"
                : "application/json",
            }
          : {}),
      },
      body: body ? (raw ? body : JSON.stringify(body)) : undefined,
    });
  if (!r.ok) {
    const e = await r.json().catch(() => ({ error: "Server unavailable" }));
    const error = Error(e.error || "Request failed");
    error.status = r.status;
    throw error;
  }
  return binary ? Buffer.from(await r.arrayBuffer()) : r.json();
}
function validServer(url) {
  const u = new URL(url);
  if (u.username || u.password || u.search || u.hash || u.pathname !== "/")
    throw Error("Enter only the server address");
  if (
    u.protocol !== "https:" &&
    !(u.protocol === "http:" && ["localhost", "127.0.0.1"].includes(u.hostname))
  )
    throw Error("Use HTTPS for a remote server");
  return u.origin;
}
async function resetWorkspace(candidate = base) {
  if (!candidate) {
    workspace = null;
    return;
  }
  const { Workspace } = await import("./workspace.mjs");
  const { workspaceRoot } = await import("./workspace-layout.mjs");
  const healthResponse = await fetch(candidate + "/api/health", {
    signal: AbortSignal.timeout(5000),
  });
  if (!healthResponse.ok) throw Error("Host unavailable");
  const health = await healthResponse.json();

  workspace = new Workspace(
    workspaceRoot(
      process.env.FORGE_WORKSPACE ||
        path.join(app.getPath("documents"), "UAV Forge PDM"),
      candidate,
      health,
    ),
    request,
  );
  workspace.progress = (data) => win?.webContents.send("forge-progress", data);
}
if (!app.requestSingleInstanceLock()) app.quit();
else
  app
    .whenReady()
    .then(async () => {
      const hostMode =
        process.argv.includes("--host") || process.env.FORGE_HOST === "1";
      const hostPort = Number(process.env.FORGE_HOST_PORT ?? 4319);
      config = path.join(app.getPath("userData"), "server.json");
      base = hostMode
        ? "http://127.0.0.1:" + hostPort
        : process.env.FORGE_SERVER ||
          (fs.existsSync(config)
            ? JSON.parse(fs.readFileSync(config)).server
            : "");
      if (hostMode) {
        const running = hostPort !== 0 && await fetch(base + "/api/health")
          .then(response => response.ok).catch(() => false);
        if (!running) {
          const { createServer } = await import("../server/index.mjs");
          host = createServer({
            root:
              process.env.FORGE_DATA ||
              path.join(app.getPath("userData"), "vault"),
            staticDir: path.join(__dirname, "../dist"),
            publicMode: true,
          });
          hostSetupToken = host.setupToken;
          await new Promise((resolve, reject) => {
            host.server.once("error", reject);
            host.server.listen(hostPort, "127.0.0.1", resolve);
          });
          base = hostOrigin = "http://127.0.0.1:" + host.server.address().port;
        }
      }
      await resetWorkspace().catch(() => {
        workspace = null;
      });
      ipcMain.handle("forge", async (event, { action, args = [] }) => {
        if (
          !win ||
          event.sender !== win.webContents ||
          event.senderFrame !== win.webContents.mainFrame
        )
          throw Error("Untrusted desktop request");
        if (action === "connection")
          return {
            server: base,
            device: workspace?.device || "",
            workspace: workspace?.root || "Choose a server first",
            hosting: !!host,
          };
        if (action === "resume") {
          if (
            !fs.existsSync(sessionPath()) ||
            !safeStorage.isEncryptionAvailable()
          )
            return null;
          let saved;
          try {
            saved = JSON.parse(
              safeStorage.decryptString(fs.readFileSync(sessionPath())),
            );
          } catch {
            clearSavedSession();
            return null;
          }
          if (saved.server !== base) return null;
          token = saved.token;
          try {
            user = await request("/me");
            return user;
          } catch (e) {
            token = "";
            user = null;
            if (e.status === 401) {
              clearSavedSession();
              return null;
            }
            throw e;
          }
        }
        if (action === "connect") {
          const candidate = validServer(args[0]);
          const previous = workspace;
          try {
            await resetWorkspace(candidate);
            fs.writeFileSync(config, JSON.stringify({server:candidate}));
          } catch(error) {workspace=previous;throw error;}
          clearSavedSession();
          base=candidate;token="";user=null;
          return request("/health");
        }
        if (action === "api") {
          const [route, method, body] = args;
          if (route === "/logout") {
            const authorization = token,
              server = base;
            clearSavedSession();
            token = "";
            user = null;
            try {
              const r = await fetch(server + "/api/logout", {
                method: "POST",
                headers: { Authorization: "Bearer " + authorization },
                signal: AbortSignal.timeout(3000),
              });
              return { ok: true, remoteRevoked: r.ok || r.status === 401 };
            } catch {
              return { ok: true, remoteRevoked: false };
            }
          }
          const result = await request(route, method, body);
          if (route === "/projects" && (!method || method === "GET")) {
            if (!workspace) await resetWorkspace();
            workspace.configureProjects(result);
          }
          if (route === "/login") {
            token = result.token;
            user = result.user;
            clearSavedSession();
            if (body?.remember === "on") {
              if (!safeStorage.isEncryptionAvailable())
                throw Error(
                  "Secure session storage is unavailable. Sign in without Stay signed in.",
                );
              fs.writeFileSync(
                sessionPath(),
                safeStorage.encryptString(
                  JSON.stringify({ server: base, token }),
                ),
              );
            }
            return { user };
          }
          if (route === "/logout") {
            clearSavedSession();
            token = "";
            user = null;
          }
          return result;
        }
        if (!user) throw Error("Sign in first");
        if (action === "update") {
          if (host)
            throw Error(
              "Update the host manually so member connections are not interrupted.",
            );
          if (updating) throw Error("An update is already running");
          updating = true;
          try {
            const { newerVersion, downloadInstaller } =
              await import("./updates.mjs");
            const { release } = await request("/updates");
            if (!release || !newerVersion(release.version, app.getVersion()))
              return {
                message: "You’re up to date (" + app.getVersion() + ").",
              };
            const choice = await dialog.showMessageBox(win, {
              type: "question",
              buttons: ["Download update", "Cancel"],
              defaultId: 0,
              cancelId: 1,
              title: "App update",
              message: "Update to " + release.version + "?",
              detail:
                "Save your CAD work first. The installer will open after the download is verified. Your local files and settings are kept.",
            });
            if (choice.response !== 0) return { message: "Update cancelled." };
            const installer = await downloadInstaller({
              base,
              token,
              release,
              destination: path.join(app.getPath("userData"), "updates"),
              onProgress: (done, total) =>
                win?.webContents.send("forge-progress", {
                  label: "Downloading update",
                  done,
                  total,
                  path: release.version,
                }),
            });
            if (!app.isPackaged)
              return {
                message:
                  "Update verified. Install updates from the packaged app.",
              };
            const confirm = await dialog.showMessageBox(win, {
              type: "question",
              buttons: ["Close app and install", "Later"],
              defaultId: 1,
              cancelId: 1,
              message: "Update ready",
              detail:
                "Close your CAD documents before installing. This will close UAV Forge PDM and open the Windows installer.",
            });
            if (confirm.response !== 0)
              return {
                message:
                  "Update downloaded. Click Check for updates when ready to install.",
              };
            const child = require("node:child_process").spawn(installer, [], {
              detached: true,
              stdio: "ignore",
              windowsHide: false,
            });
            await new Promise((resolve, reject) => {
              child.once("spawn", resolve);
              child.once("error", reject);
            });
            child.unref();
            app.quit();
            return { message: "Installer started." };
          } finally {
            updating = false;
          }
        }
        const [project, files, message] = args;
        if (action === "status") return workspace.status(project, files);
        if (action === "workspaceStatus") {
          return {
            files: workspace.status(project, files),
            missingFolders: args[2].filter(folder => !fs.existsSync(workspace.target(project, folder))).length,
            pendingCheckin: fs.existsSync(workspace.pendingPath(project)),
          };
        }
        if (action === "sync") {
          await workspace.recoverCheckin(project);
          const snap = await request("/projects/" + project + "/snapshot");
          for (const f of snap.folders)
            fs.mkdirSync(workspace.target(project, f), { recursive: true });
          return workspace.sync(project, snap.files, user.id);
        }
        if (action === "reviewDownload") {
          const review = await request("/reviews/" + args[0]);
          const { Workspace } = await import("./workspace.mjs");
          const { within } = await import("./workspace-layout.mjs");
          const reviewWorkspace = new Workspace(
            within(workspace.root, "Review snapshots"),
            async (route, method, body, binary) =>
              request("/reviews/" + review.id + route, method, body, binary),
          );
          await reviewWorkspace.sync(review.id, review.files, null);
          await shell.openPath(reviewWorkspace.dir(review.id));
          return {
            message:
              "Downloaded the submitted revision as read-only review copies. Your working branch files were not changed.",
          };
        }
        if (action === "assemblyCheckout")
          return workspace.checkoutAssembly(project, files, user.id);
        if (action === "checkout")
          return workspace.checkout(project, files, user.id);
        if (action === "checkin")
          return workspace.checkin(project, files, message);
        if (action === "undo") {
          const snap = await request("/projects/" + project + "/snapshot"),
            current = snap.files.find((f) => f.id === files.id);
          if (
            !current ||
            current.lockUser !== user.id ||
            current.lockDevice !== workspace.device
          )
            throw Error("You do not own this checkout in this workspace");
          return workspace.undo(project, current);
        }
        if (action === "folder") {
          await shell.openPath(workspace.dir(project));
          return;
        }
        if (action === "open") {
          const snap = await request("/projects/" + project + "/snapshot"),
            current = snap.files.find((f) => f.id === files.id);
          if (!current) throw Error("File no longer exists");
          const target = workspace.target(project, current.path);
          if (!/\.(sldprt|sldasm|slddrw|step|stp|iges|igs)$/i.test(target))
            throw Error("Only CAD files can be opened from the vault");
          if (!fs.existsSync(target)) throw Error("Click Get Latest first");
          const owned =
            current.lockUser === user.id &&
            current.lockDevice === workspace.device;
          fs.chmodSync(target, owned ? 0o666 : 0o444);
          const error = await shell.openPath(target);
          if (error)
            throw Error(
              "Install or associate SOLIDWORKS with this file type. " + error,
            );
          return;
        }
        if (action === "import") {
          const recovered = await workspace.recoverCheckin(project);
          if (recovered) return recovered;
          const result = await dialog.showOpenDialog(win, {
            title: files ? "Import complete project folder" : "Add CAD files",
            properties: files
              ? ["openDirectory"]
              : ["openFile", "multiSelections"],
          });
          if (result.canceled) return { cancelled: true };
          const list = [],
            importedFolders = [];
          const prefix = args[2] ? args[2] + "/" : "";
          function walk(folder, relative = "") {
            for (const item of fs.readdirSync(folder, {
              withFileTypes: true,
            })) {
              if (item.isSymbolicLink() || item.name.startsWith(".")) continue;
              const full = path.join(folder, item.name),
                rel = relative + item.name;
              if (item.isDirectory()) {
                importedFolders.push(rel);
                walk(full, rel + "/");
              } else list.push({ full, path: rel });
            }
          }
          if (files) walk(result.filePaths[0], prefix);
          else
            for (const full of result.filePaths)
              list.push({ full, path: prefix + path.basename(full) });
          const { safePath } = await import("../server/vault.mjs");
          for (const f of list) safePath(f.path);
          if (!list.length) throw Error("No files found");
          const snapshot = await request("/projects/" + project + "/snapshot");
          if (
            list.some((f) =>
              snapshot.files.some(
                (x) => x.path.toLowerCase() === f.path.toLowerCase(),
              ),
            )
          )
            throw Error(
              "Import contains existing files. Use checkout and check-in to update them.",
            );
          const changes = [];
          for (const f of list) {
            workspace.progress({
              label: "Uploading",
              done: changes.length,
              total: list.length,
              path: f.path,
            });
            if (fs.statSync(f.full).size > 512 * 1024 * 1024)
              throw Error("File exceeds 512 MB: " + f.path);
            const uploaded = await request(
              "/objects",
              "POST",
              fs.readFileSync(f.full),
            );
            changes.push({ path: f.path, hash: uploaded.hash });
          }
          await workspace.publish(project, {
            files: changes,
            folders: importedFolders,
            message: "Imported " + changes.length + " project files",
            device: workspace.device,
          });
          return { count: changes.length };
        }
        throw Error("Unknown desktop action");
      });
      win = new BrowserWindow({
        width: 1460,
        height: 940,
        minWidth: 1060,
        minHeight: 720,
        backgroundColor: "#f1f4f8",
        title: "UAV Forge · Design Vault",
        autoHideMenuBar: true,
        webPreferences: {
          preload: path.join(__dirname, "preload.cjs"),
          contextIsolation: true,
          nodeIntegration: false,
          sandbox: true,
        },
      });
      win.webContents.session.setPermissionRequestHandler(
        (_wc, _permission, callback) => callback(false),
      );
      win.webContents.session.setPermissionCheckHandler(() => false);
      win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
      win.webContents.on("will-navigate", (e) => e.preventDefault());
      if (process.env.FORGE_DEV_URL) win.loadURL(process.env.FORGE_DEV_URL);
      else win.loadFile(path.join(__dirname, "../dist/index.html"));
    })
    .catch((error) => {
      dialog.showErrorBox(
        "UAV Forge host could not start",
        error.message +
          "\nThe host needs Git and Git LFS installed and available on PATH.",
      );
      app.quit();
    });
app.on("window-all-closed", () => app.quit());
app.on("before-quit", () => {
  host?.server.close();
});
