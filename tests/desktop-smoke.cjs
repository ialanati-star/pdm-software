const { _electron } = require("playwright");
const fs = require("node:fs"),
  path = require("node:path"),
  assert = require("node:assert/strict");
const root = path.resolve(__dirname, "..");
(async () => {
  const testRoot = fs.mkdtempSync(
    path.join(require("node:os").tmpdir(), "forge-ui-run-"),
  );
  const { createServer } = await import(
    require("node:url").pathToFileURL(path.join(root, "server/index.mjs"))
  );
  const { server, vault } = createServer({
    root: path.join(testRoot, "vault"),
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  let app;
  try {
    const launchOptions = {
      executablePath: path.join(
        root,
        process.env.FORGE_TEST_PACKAGED === "1"
          ? "release/win-unpacked/UAV Forge PDM.exe"
          : "node_modules/electron/dist/electron.exe",
      ),
      args: process.env.FORGE_TEST_PACKAGED === "1" ? [] : [root],
      env: {
        ...process.env,
        FORGE_PROFILE: path.join(testRoot, "profile"),
        FORGE_WORKSPACE: path.join(testRoot, "workspace"),
        FORGE_SERVER: "http://127.0.0.1:" + server.address().port,
      },
      timeout: 30000,
    };
    app = await _electron.launch(launchOptions);
    let page = await app.firstWindow();
    await page.waitForLoadState("domcontentloaded");
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.getByLabel("Full name", { exact: true }).fill("Alex Morgan");
    await page.getByLabel("Email address").fill("alex@example.test");
    await page
      .getByLabel("Password", { exact: true })
      .fill("Prototype-test-2026");
    await page.getByLabel("Stay signed in for 30 days").check();
    await page
      .getByRole("button", { name: "Create workspace", exact: true })
      .click();
    await page
      .getByRole("button", { name: "Create your first project" })
      .click();
    await page.getByLabel("Project name").fill("VTOL Airframe");
    await page
      .getByLabel("Description")
      .fill(
        "2026–27 aircraft development · Structures, propulsion & integration",
      );
    await page
      .getByRole("button", { name: "Create project", exact: true })
      .click();
    await page
      .getByRole("heading", { name: "VTOL Airframe", exact: true })
      .waitFor();
    if(process.env.FORGE_HEADER_SCREENSHOT){await page.locator('.workspace-switcher').screenshot({path:process.env.FORGE_HEADER_SCREENSHOT});}
    const admin = vault.one("SELECT * FROM users LIMIT 1"),
      p = vault.projects()[0];
    await page.getByRole("button", { name: "No files", exact: true }).waitFor();
    vault.folder(admin, p.id, "Empty folder");
    await page.getByRole("button", { name: "Refresh", exact: true }).click();
    await page.getByText("Content refreshed", { exact: true }).waitFor();
    await page.getByRole("button", { name: "Get folders", exact: true }).click();
    await page.getByRole("button", { name: "Up to date", exact: true }).waitFor();
    await page
      .getByRole("button", { name: "Check for updates", exact: true })
      .click();
    await page.getByText(/You’re up to date/).waitFor();
    const updateBytes = Buffer.from("TEST ONLY: not an executable"),
      updateHash = require("node:crypto")
        .createHash("sha256")
        .update(updateBytes)
        .digest("hex"),
      updateDir = path.join(testRoot, "vault", "updates");
    fs.mkdirSync(updateDir, { recursive: true });
    fs.writeFileSync(
      path.join(updateDir, "installer-" + updateHash + ".exe"),
      updateBytes,
    );
    fs.writeFileSync(
      path.join(updateDir, "latest.json"),
      JSON.stringify({
        version: "9.0.0",
        file: "installer-" + updateHash + ".exe",
        sha256: updateHash,
        size: updateBytes.length,
      }),
    );
    await app.evaluate(({ dialog }) => {
      dialog.showMessageBox = async (_win, options) => ({
        response: options.message === "Update ready" ? 1 : 0,
      });
    });
    await page
      .getByRole("button", { name: "Check for updates", exact: true })
      .click();
    await page
      .getByText(
        process.env.FORGE_TEST_PACKAGED === "1"
          ? "Update downloaded. Click Check for updates when ready to install."
          : "Update verified. Install updates from the packaged app.",
        { exact: true },
      )
      .waitFor();
    assert.deepEqual(
      fs.readFileSync(
        path.join(
          testRoot,
          "profile",
          "updates",
          "installer-" + updateHash + ".exe",
        ),
      ),
      updateBytes,
    );
    const savedBefore=fs.readFileSync(path.join(testRoot,"profile/session.bin"));
    await assert.rejects(page.evaluate(()=>window.forge.call("connect","invalid server")));
    await assert.rejects(page.evaluate(()=>window.forge.call("connect","http://127.0.0.1:1")));
    assert.deepEqual(fs.readFileSync(path.join(testRoot,"profile/session.bin")),savedBefore);
    assert.equal((await page.evaluate(()=>window.forge.call("api","/me"))).id,admin.id);
    const member = vault.addUser({
      name: "Jamie Chen",
      email: "jamie@example.test",
      password: "Prototype-test-2026",
    });
    const fixture = path.join(testRoot, "import-fixtures");
    fs.mkdirSync(path.join(fixture, "Airframe"), { recursive: true });
    fs.mkdirSync(path.join(fixture, "Propulsion"), { recursive: true });
    fs.mkdirSync(path.join(fixture, "Drawings"), { recursive: true });
    for (const name of [
      "Airframe/VTOL_Master.SLDASM",
      "Airframe/Wing_Rib_01.SLDPRT",
      "Airframe/Wing_Spar.SLDPRT",
      "Airframe/Fuselage_Frame.SLDPRT",
      "Airframe/Tail_Boom.SLDPRT",
      "Propulsion/Motor_Mount.SLDPRT",
      "Propulsion/Propeller_Adapter.SLDPRT",
      "Drawings/Wing_Rib_01.SLDDRW",
    ])
      fs.writeFileSync(
        path.join(fixture, name),
        "AUTOMATED UI TEST FIXTURE ONLY. Not a valid CAD document. " + name,
      );
    await app.evaluate(({ dialog }, folder) => {
      dialog.showOpenDialog = async () => ({
        canceled: false,
        filePaths: [folder],
      });
    }, fixture);
    await page
      .getByRole("button", { name: "Import project folder", exact: true })
      .click();
    await page
      .getByText("VTOL_Master.SLDASM", { exact: true })
      .waitFor()
      .catch(async (e) => {
        console.error(await page.locator('[role="status"]').allTextContents());
        throw e;
      });
    await page.getByRole("button", { name: "Get Latest (8)", exact: true }).click();
    const upToDate = page.getByRole("button", { name: "Up to date", exact: true });
    await upToDate.waitFor();
    assert.equal(await upToDate.isDisabled(), true);
    await page.getByText("VTOL_Master.SLDASM",{exact:true}).click();
    await page.getByRole("region",{name:"Assembly structure"}).waitFor();
    await page.getByRole("button",{name:"Details",exact:true}).click();
    await page.getByRole("button",{name:"Check out assembly…",exact:true}).click();
    await page.getByRole("heading",{name:"Check out assembly",exact:true}).waitFor();
    await page.getByRole("button",{name:"Select all CAD in this branch",exact:true}).click();
    await page.getByRole("button",{name:"Check out 8 files",exact:true}).click();
    await page.getByText("8 files checked out; 8 selected files reserved to you.",{exact:true}).waitFor();
    const assemblyLocks=vault.all("SELECT * FROM locks");assert.equal(assemblyLocks.length,8);
    for(const lock of assemblyLocks)vault.unlock(admin,lock.file_id,lock.device);
    await page.getByRole("button",{name:"Refresh",exact:true}).click();
    await page.getByText("Content refreshed",{exact:true}).waitFor();
    const motor = vault
      .snapshot(p.id)
      .files.find((f) => f.path.includes("Motor_Mount"));
    vault.checkout(member, motor.id, "jamie-device");
    await upToDate.waitFor();
    await page.getByText("Wing_Rib_01.SLDPRT", { exact: true }).click();
    await page
      .getByRole("button", { name: "Check out file", exact: true })
      .click();
    await page.getByText("Reserved for your work", { exact: true }).waitFor();
    let connection = await page.evaluate(() => window.forge.call("connection"));
    const projectFolder = path.join(
      connection.workspace,
      JSON.parse(
        fs.readFileSync(
          path.join(connection.workspace, ".forge-projects.json"),
          "utf8",
        ),
      )[p.id].relative,
    );
    const rib = path.join(projectFolder, "Airframe/Wing_Rib_01.SLDPRT");
    assert.notEqual(fs.statSync(rib).mode & 0o200, 0);
    fs.writeFileSync(rib, "TEST FIXTURE REVISION 2");
    await page.getByRole("button", { name: "Refresh", exact: true }).click();
    await page.getByRole("button", { name: "Local changes", exact: true }).waitFor();
    await page
      .getByRole("button", { name: "Check in changes", exact: true })
      .click();
    await page
      .getByLabel("What changed?")
      .fill("Adjusted spar clearance for the next fit check");
    await page
      .getByRole("button", { name: "Check in files", exact: true })
      .click();
    await page
      .getByText("Changes checked in. Files are read-only again.")
      .waitFor();
    assert.equal(fs.statSync(rib).mode & 0o200, 0);
    await page.getByText("Wing_Rib_01.SLDPRT", { exact: true }).click();
    await page.getByRole("button", { name: /History 2/ }).click();
    await page
      .getByText("Adjusted spar clearance for the next fit check", {
        exact: true,
      })
      .waitFor();
    await page.getByRole("button", { name: "Dismiss notification" }).click();
    await page.screenshot({
      path: path.join(testRoot, "prototype-preview.png"),
      fullPage: true,
    });
    await page.getByRole("button", { name: "Details", exact: true }).click();
    await page
      .getByRole("button", { name: "Check out file", exact: true })
      .click();
    await page.getByText("Reserved for your work", { exact: true }).waitFor();
    fs.writeFileSync(rib, "discard me");
    await page
      .getByRole("button", { name: "Undo checkout", exact: true })
      .click();
    await page
      .getByRole("button", { name: "Discard changes & release" })
      .click();
    await page
      .getByText("Checkout cancelled. Checked-in version restored.")
      .waitFor();
    assert.equal(fs.readFileSync(rib, "utf8"), "TEST FIXTURE REVISION 2");
    await page.getByRole("button", { name: "Team accounts" }).click();
    await page.getByLabel("Full name", { exact: true }).fill("Taylor Reed");
    await page.getByLabel("Email", { exact: true }).fill("taylor@example.test");
    await page
      .getByLabel("Password", { exact: true })
      .fill("Prototype-test-2026");
    await page
      .getByRole("button", { name: "Create account", exact: true })
      .click();
    await page.getByText("taylor@example.test", { exact: true }).waitFor();
    await page.getByRole("button", { name: "Close dialog" }).click();
    await page.getByRole("button", { name: "History", exact: true }).click();
    await page.getByRole("heading", { name: "Check-in history" }).waitFor();
    await page.getByText("Initial import", { exact: true }).waitFor();
    assert.equal(await page.locator(".commit-node").count(), 2);
    await page.locator(".commit-node").first().locator("summary").click();
    await page
      .locator(".commit-node")
      .first()
      .getByText("Airframe/Wing_Rib_01.SLDPRT", { exact: true })
      .waitFor();
    await page.screenshot({
      path: path.join(testRoot, "history-preview.png"),
      fullPage: true,
    });
    await page.getByTitle("Create shared test branch from main").click();
    await page.getByLabel("Branch name").fill("ui-test");
    await page
      .getByRole("button", { name: "Create test branch", exact: true })
      .click();
    await page
      .getByText("Shared test branch created from main.", { exact: true })
      .waitFor();
    const branch = vault.projects().find((x) => x.branch === "ui-test");
    assert.ok(branch);
    assert.equal(vault.snapshot(branch.id).files.length, 8);
    await page.getByRole("button", { name: "Get Latest (8)", exact: true }).click();
    await upToDate.waitFor();
    const branchFile = vault.snapshot(branch.id).files[0];
    vault.checkout(admin, branchFile.id, "graph-test");
    vault.checkin(admin, branch.id, {
      files: [
        {
          path: branchFile.path,
          hash: vault.put(Buffer.from("Independent branch revision")).hash,
          baseHash: branchFile.hash,
        },
      ],
      message: "Test branch graph change",
      device: "graph-test",
    });
    await page.getByRole("button", { name: "Refresh", exact: true }).click();
    await page.getByRole("button", { name: "Get Latest (1)", exact: true }).click();
    await upToDate.waitFor();
    await page.getByRole("button", { name: "History", exact: true }).click();
    await page.getByText("Test branch graph change", { exact: true }).waitFor();
    await page.getByText("ui-test starts here", { exact: true }).waitFor();
    assert.equal(await page.locator(".graph-row").count(), 3);
    await page.screenshot({
      path: path.join(testRoot, "combined-history.png"),
      fullPage: true,
    });
    await page.getByRole("button", { name: /[0-9]+ online/ }).click();
    await page.getByRole("heading", { name: "Team presence" }).waitFor();
    await page.getByText("● Online", { exact: true }).waitFor();
    await page.getByRole("button", { name: "Close dialog" }).click();
    await page
      .getByRole("button", { name: "Project files", exact: true })
      .click();
    await page
      .getByText(branchFile.path.split("/").pop(), { exact: true })
      .click();
    await page
      .getByRole("button", { name: "Delete file…", exact: true })
      .click();
    assert.equal(
      await page
        .getByRole("button", { name: "Delete file", exact: true })
        .isDisabled(),
      true,
    );
    await page.getByLabel("Deletion reason").fill("Remove test branch part");
    await page
      .getByLabel("Type the file path to confirm")
      .fill(branchFile.path);
    await page
      .getByRole("button", { name: "Delete file", exact: true })
      .click();
    await page
      .getByText(
        "File deleted from this branch. Saved history and existing local copies are retained.",
        { exact: true },
      )
      .waitFor();
    assert.equal(vault.snapshot(branch.id).files.length, 7);
    await page.getByLabel("Project actions").click();
    await page.getByRole("button",{name:"Recovery bin",exact:true}).click();
    await page.getByRole("button",{name:"Restore file",exact:true}).click();
    await page.getByText("No deleted files in this branch.",{exact:true}).waitFor();
    await page.getByLabel("Close dialog").click();
    assert.equal(vault.snapshot(branch.id).files.length,8);
    assert.equal(vault.snapshot(p.id).files.length, 8);
    await page.getByLabel("Branch", { exact: true }).selectOption(p.id);
    await page.getByText("VTOL_Master.SLDASM", { exact: true }).waitFor();
    await page
      .getByRole("button", { name: "Switch project", exact: true })
      .click();
    await page.getByRole("textbox", { name: "Find project" }).fill("VTOL");
    await page
      .getByRole("button", { name: "Show folders in VTOL Airframe" })
      .click();
    await page
      .locator(".project-popover")
      .getByRole("button", { name: "Airframe", exact: true })
      .click();
    await page.getByText("VTOL_Master.SLDASM", { exact: true }).waitFor();
    assert.equal(
      await page
        .locator(".file-name strong")
        .filter({ hasText: "Motor_Mount" })
        .count(),
      0,
    );
    await app.close();
    app = await _electron.launch(launchOptions);
    page = await app.firstWindow();
    await page.getByRole("button", { name: "Team accounts" }).waitFor();
    assert.ok(fs.existsSync(path.join(testRoot, "profile/session.bin")));
    assert.ok(
      !fs
        .readFileSync(path.join(testRoot, "profile/session.bin"))
        .includes(Buffer.from("Prototype-test-2026")),
    );
    await page
      .getByRole("button", { name: "Switch project", exact: true })
      .click();
    await page
      .locator(".project-popover")
      .getByRole("button", { name: "New project" })
      .click();
    await page.getByLabel("Project name").fill("Second project");
    await page
      .getByRole("button", { name: "Create project", exact: true })
      .click();
    await page.getByRole("button", { name: "New folder", exact: true }).click();
    await page.getByLabel("Folder name").fill("Design");
    await page
      .getByRole("button", { name: "Create folder", exact: true })
      .click();
    await page
      .locator(".folder-row-button")
      .filter({ hasText: "Design" })
      .waitFor();
    await page
      .getByRole("button", { name: "Switch project", exact: true })
      .click();
    await page.getByLabel("Project actions").click();
    await page
      .getByRole("button", { name: "Delete current project…", exact: true })
      .click();
    const deleteButton = page.getByRole("button", {
      name: "Delete project",
      exact: true,
    });
    assert.equal(await deleteButton.isDisabled(), true);
    await page
      .getByLabel("Type the project name to confirm")
      .fill("Second project");
    await deleteButton.click();
    await page
      .getByText("Project and its test branches deleted.", { exact: true })
      .waitFor();
    assert.ok(!vault.projects().some((p) => p.name === "Second project"));
    await page.getByTitle("Sign out").click();
    await page.getByRole("button", { name: "Sign in to vault" }).waitFor();
    assert.ok(!fs.existsSync(path.join(testRoot, "profile/session.bin")));
    await app.close();
    app = await _electron.launch(launchOptions);
    page = await app.firstWindow();
    await page.getByRole("button", { name: "Sign in to vault" }).waitFor();
    await page.getByLabel("Email address").fill("jamie@example.test");
    await page
      .getByLabel("Password", { exact: true })
      .fill("Prototype-test-2026");
    await page.getByRole("button", { name: "Sign in to vault" }).click();
    await page
      .getByRole("button", { name: "Switch project", exact: true })
      .click();
    assert.equal(
      await page
        .getByRole("button", { name: "Delete current project…", exact: true })
        .count(),
      0,
    );
    assert.equal(errors.length, 0, errors.join("\n"));
    console.log(
      "PASS: Electron setup, account login, project creation, native folder import, local sync, checkout, check-in, history, undo, account creation; no renderer errors.",
    );
    console.log("Fixture directory: " + testRoot);
  } finally {
    if (app) await app.close();
    await new Promise((r) => server.close(r));
    vault.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
