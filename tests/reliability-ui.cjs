const { _electron } = require("playwright");
const fs = require("node:fs"),
  path = require("node:path"),
  os = require("node:os"),
  assert = require("node:assert/strict");
(async () => {
  const root = path.resolve(__dirname, ".."),
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), "forge-review-ui-"));
  const { createServer } = await import(
    require("node:url").pathToFileURL(path.join(root, "server/index.mjs"))
  );
  const { server, vault } = createServer({
    root: path.join(tmp, "vault"),
    staticDir: path.join(root, "dist"),
  });
  const admin = vault.addUser({
    name: "Review",
    email: "review@example.test",
    password: "Review-isolated-2026",
    role: "admin",
  });
  const p = vault.createProject(admin, { name: "Review project" }),
    blob = vault.put(Buffer.from("fixture"));
  vault.checkin(admin, p.id, {
    files: [{ path: "part.SLDPRT", hash: blob.hash }],
    message: "Initial",
    device: "seed",
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const url = "http://127.0.0.1:" + server.address().port;
  let app,
    closed = false;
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
        FORGE_WORKSPACE: path.join(tmp, "workspace"),
        FORGE_SERVER: url,
      },
    });
    const desktop = await app.firstWindow();
    await desktop.getByLabel("Email address").fill("review@example.test");
    await desktop
      .getByLabel("Password", { exact: true })
      .fill("Review-isolated-2026");
    await desktop.getByLabel("Stay signed in for 30 days").check();
    await desktop.getByRole("button", { name: "Sign in to vault" }).click();
    await desktop
      .getByRole("heading", { name: "Review project", exact: true })
      .waitFor();
    const pending = app.waitForEvent("window");
    await app.evaluate(({ BrowserWindow }, url) => {
      const w = new BrowserWindow({
        show: false,
        width: 1460,
        height: 940,
        webPreferences: { nodeIntegration: false, contextIsolation: true },
      });
      w.loadURL(url);
    }, url);
    const page = await pending;
    await page.route("**/api/projects/*/catalog", (r) =>
      r.fulfill({ json: { status: "failed" } }),
    );
    await page.getByLabel("Email address").fill("review@example.test");
    await page
      .getByLabel("Password", { exact: true })
      .fill("Review-isolated-2026");
    await page.getByRole("button", { name: "Sign in to vault" }).click();
    await page
      .getByRole("heading", { name: "Review project", exact: true })
      .waitFor();
    let graphCalls = 0;
    await page.route("**/api/projects/*/graph", (route) => {
      graphCalls++;
      return route.fulfill(
        graphCalls === 1
          ? { status: 503, json: { error: "Temporary interruption" } }
          : { json: vault.combinedHistory(p.id) },
      );
    });
    await page.getByRole("button", { name: "History", exact: true }).click();
    await page.getByRole("alert").waitFor();
    await page.waitForTimeout(16000);
    console.log(
      "GRAPH_RECOVERY:",
      JSON.stringify({
        graphCalls,
        errorStillVisible: await page.getByRole("alert").isVisible(),
        text: (await page.getByRole("alert").count())
          ? await page.getByRole("alert").textContent()
          : "",
      }),
    );
    await page
      .getByRole("button", { name: "Project files", exact: true })
      .click();
    const branch = vault.createBranch(admin, p.id, "another-member-test");
    await page.getByRole("button", { name: "History", exact: true }).click();
    await page
      .locator(".branch-legend")
      .getByRole("button", { name: "another-member-test", exact: true })
      .click();
    await page.waitForFunction(
      (id) =>
        document.querySelector('select[aria-label="Branch"]').value === id,
      branch.id,
    );
    console.log(
      "NEW_BRANCH_NAVIGATION:",
      JSON.stringify({
        branchInGraph: true,
        expected: branch.id,
        selected: await page.getByLabel("Branch", { exact: true }).inputValue(),
      }),
    );
    assert.equal(await page.getByRole("alert").count(), 0);
    assert.ok(graphCalls >= 2);
    await new Promise((r) => server.close(r));
    closed = true;
    await desktop.getByTitle("Sign out").click();
    await desktop.getByRole("status").waitFor();
    assert.equal(fs.existsSync(path.join(tmp, "profile/session.bin")), false);
    await desktop.getByRole("button", { name: "Sign in to vault" }).waitFor();
    console.log(
      "OFFLINE_LOGOUT:",
      JSON.stringify({
        savedSessionRemains: fs.existsSync(
          path.join(tmp, "profile/session.bin"),
        ),
        signInVisible: await desktop
          .getByRole("button", { name: "Sign in to vault" })
          .count(),
      }),
    );
    await page.getByTitle("Sign out").click();
    await page.getByRole("button", { name: "Sign in to vault" }).waitFor();
    assert.equal(
      await page.evaluate(() => localStorage.getItem("forge:signed-out")),
      "1",
    );
    await new Promise((r) =>
      server.listen(Number(new URL(url).port), "127.0.0.1", r),
    );
    closed = false;
    await page.reload();
    await page.getByRole("button", { name: "Sign in to vault" }).waitFor();
    assert.equal(
      await page.evaluate(() => localStorage.getItem("forge:signed-out")),
      null,
    );
    console.log(
      "PASS: graph reconnect, external branch navigation, offline desktop/browser logout and deferred browser revocation.",
    );
  } finally {
    if (app) await app.close();
    if (!closed) await new Promise((r) => server.close(r));
    vault.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
