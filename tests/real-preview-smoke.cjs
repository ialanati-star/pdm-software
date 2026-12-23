const { _electron } = require("playwright");
const fs = require("node:fs"),
  path = require("node:path"),
  assert = require("node:assert/strict");
(async () => {
  const root = path.resolve(__dirname, "..");
  const data = process.env.FORGE_CAD_VAULT;
  if (!data)
    throw Error(
      "Set FORGE_CAD_VAULT to the isolated real CAD validation vault",
    );
  const { createServer } = await import(
    require("node:url").pathToFileURL(path.join(root, "server/index.mjs"))
  );
  const { server, vault } = createServer({ root: data });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const tmp = fs.mkdtempSync(
    path.join(require("node:os").tmpdir(), "forge-preview-"),
  );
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
        FORGE_WORKSPACE: path.join(tmp, "workspace"),
        FORGE_SERVER: "http://127.0.0.1:" + server.address().port,
      },
    });
    const page = await app.firstWindow();
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.getByLabel("Email address").fill("cad-test@example.test");
    await page
      .getByLabel("Password", { exact: true })
      .fill("Isolated-test-2026");
    await page.getByRole("button", { name: "Sign in to vault" }).click();
    await page
      .getByRole("textbox", { name: "Search files" })
      .fill("plane assem");
    await page.getByText("plane assem.SLDASM", { exact: true }).click();
    await page.getByRole("button", { name: "Preview", exact:true }).click();
    await page.getByRole("button", { name: "Load 3D preview" }).click();
    const canvas = page.locator(".preview-canvas canvas");
    await canvas.waitFor({ timeout: 120000 });
    await page.getByRole("button", { name: "Expand", exact: true }).click();
    await page.waitForTimeout(1500);
    const before = await canvas.screenshot();
    const box = await canvas.boundingBox();
    await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.5);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.7, box.y + box.height * 0.55, {
      steps: 15,
    });
    await page.mouse.up();
    await page.waitForTimeout(800);
    assert.notDeepEqual(await canvas.screenshot(), before);
    await page.screenshot({
      path: path.join(tmp, "interactive-preview.png"),
      fullPage: true,
    });
    assert.equal(errors.length, 0, errors.join("\n"));
    console.log(
      "PASS: real colored CAD renders in WebGL and responds to rotation. " +
        tmp,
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
