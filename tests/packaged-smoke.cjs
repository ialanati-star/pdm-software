const { _electron } = require("playwright");
const fs = require("node:fs"),
  path = require("node:path");
(async () => {
  const root = path.resolve(__dirname, ".."),
    test = fs.mkdtempSync(
      path.join(require("node:os").tmpdir(), "forge-package-"),
    ),
    exe = path.join(root, "release/win-unpacked/UAV Forge PDM.exe");
  let app;
  try {
    app = await _electron.launch({
      executablePath: exe,
      args: [],
      env: {
        ...process.env,
        FORGE_SERVER: "",
        FORGE_PROFILE: path.join(test, "client"),
        FORGE_WORKSPACE: path.join(test, "workspace"),
      },
    });
    let page = await app.firstWindow();
    await page.getByRole("heading", { name: "Connect to host" }).waitFor();
    await page.getByLabel("Team server address").waitFor();
    await app.close();
    app = null;
    console.log("PASS: packaged client starts without creating a local host");
    app = await _electron.launch({
      executablePath: exe,
      args: ["--host"],
      env: {
        ...process.env,
        FORGE_PROFILE: path.join(test, "host"),
        FORGE_DATA: path.join(test, "vault"),
        FORGE_HOST_PORT: "0",
        FORGE_WORKSPACE: path.join(test, "host-workspace"),
      },
    });
    page = await app.firstWindow();
    await page.getByRole("heading", { name: "Set up your vault" }).waitFor();
    await page.getByLabel("Full name").fill("Host Admin");
    await page.getByLabel("Email address").fill("host@example.test");
    await page.getByLabel("Password", { exact: true }).fill("Host-test-2026");
    await page
      .getByRole("button", { name: "Create workspace", exact: true })
      .click();
    await page
      .getByRole("button", { name: "Create your first project" })
      .waitFor();
    console.log(
      "PASS: packaged host starts SQLite/API and completes first-run setup",
    );
  } finally {
    if (app) await app.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
