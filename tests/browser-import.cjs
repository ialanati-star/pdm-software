const { _electron } = require("playwright");
const fs = require("node:fs"),
  path = require("node:path"),
  os = require("node:os"),
  assert = require("node:assert/strict");
(async () => {
  const root = path.resolve(__dirname, ".."),
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), "forge-browser-import-"));
  const { createServer } = await import(
    require("node:url").pathToFileURL(path.join(root, "server/index.mjs"))
  );
  const { hash } = await import(
    require("node:url").pathToFileURL(path.join(root, "server/vault.mjs"))
  );
  const { server, vault } = createServer({
    root: path.join(tmp, "vault"),
    staticDir: path.join(root, "dist"),
  });
  const admin = vault.addUser({
    name: "Import test",
    email: "import@example.test",
    password: "Import-test-2026",
    role: "admin",
  });
  const project = vault.createProject(admin, { name: "Plane import test" });
  vault.folder(admin, project.id, "Aircraft");
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  let app;
  try {
    app = await _electron.launch({
      executablePath: path.join(
        root,
        "node_modules/electron/dist/electron.exe",
      ),
      args: [root],
      env: {
        ...process.env,
        FORGE_PROFILE: path.join(tmp, "profile"),
        FORGE_SERVER: "http://127.0.0.1:" + server.address().port,
      },
    });
    const newWindow = app.waitForEvent("window");
    await app.evaluate(({ BrowserWindow }, url) => {
      const w = new BrowserWindow({
        show: false,
        width: 1460,
        height: 940,
        webPreferences: { nodeIntegration: false, contextIsolation: true },
      });
      w.loadURL(url);
    }, "http://127.0.0.1:" + server.address().port);
    const page = await newWindow;
    await page.route("**/api/projects/*/catalog", (r) =>
      r.fulfill({ json: { status: "failed" } }),
    );
    await page.getByLabel("Email address").fill("import@example.test");
    await page.getByLabel("Password", { exact: true }).fill("Import-test-2026");
    await page.getByRole("button", { name: "Sign in to vault" }).click();
    await page.locator(".folder-nav").getByRole("button", { name: "Aircraft", exact: true }).click();
    await page.evaluate(() => {
      window.showDirectoryPicker = undefined;
    });
    const chooser = page.waitForEvent("filechooser");
    await page.locator(".add-menu > summary").click();
    await page.getByTitle("Import complete folder").click();
    const source = process.env.FORGE_IMPORT_SOURCE;
    if (!source) throw Error("FORGE_IMPORT_SOURCE required");
    await (await chooser).setFiles(source);
    await page
      .getByText(/files imported with their original folder paths/)
      .waitFor({ timeout: 120000 });
    const expected = [];
    function walk(dir, rel = "") {
      for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
        const name = rel + item.name;
        if (item.isDirectory()) walk(path.join(dir, item.name), name + "/");
        else
          expected.push({
            path: "Aircraft/" + name,
            hash: hash(fs.readFileSync(path.join(dir, item.name))),
          });
      }
    }
    walk(source);
    const actual = vault
      .snapshot(project.id)
      .files.map((f) => ({ path: f.path, hash: f.hash }));
    const sort = (a) => a.sort((a, b) => a.path.localeCompare(b.path));
    assert.deepEqual(sort(actual), sort(expected));
    await page.evaluate(() => {
      window.showDirectoryPicker = async () => ({
        async *values() {
          yield { kind: "directory", name: "Empty folder", async *values() {} };
          yield {
            kind: "directory",
            name: "Exact Names",
            async *values() {
              yield {
                kind: "file",
                name: "Example.SLDPRT",
                getFile: async () => new File(["test"], "Example.SLDPRT"),
              };
            },
          };
        },
      });
    });
    await page.locator(".add-menu > summary").click();
    await page.getByTitle("Import complete folder").click();
    await page
      .getByText("1 files imported with their original folder paths.", {
        exact: true,
      })
      .waitFor();
    const final = vault.snapshot(project.id);
    assert.ok(final.folders.includes("Aircraft/Empty folder"));
    assert.ok(
      final.files.some((f) => f.path === "Aircraft/Exact Names/Example.SLDPRT"),
    );
    console.log(
      "PASS: directory handle import retains empty directories and exact names.",
    );
    console.log(
      "PASS: browser folder import preserved all " +
        actual.length +
        " file paths and SHA-256 hashes inside selected destination.",
    );
  } finally {
    if (app) await app.close();
    await new Promise((r) => server.close(r));
    vault.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
