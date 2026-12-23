import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID, createHash } from "node:crypto";
import { workspaceRoot, within } from "../desktop/workspace-layout.mjs";
import { Workspace } from "../desktop/workspace.mjs";
import { createServer } from "../server/index.mjs";
test("readable workspace migrates edits and identity and keeps branch folders separate", (t) => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "forge-layout-"));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const url = "https://example.test",
    id = randomUUID(),
    pid = randomUUID(),
    bid = randomUUID(),
    legacy = path.join(
      base,
      createHash("sha256").update(url).digest("hex").slice(0, 12),
    );
  fs.mkdirSync(path.join(legacy, pid, "main", "Wing", "Parts"), {
    recursive: true,
  });
  fs.writeFileSync(path.join(legacy, ".forge-device"), "existing-device");
  fs.writeFileSync(
    path.join(legacy, pid, "main", "Wing", "Parts", "A.SLDPRT"),
    "unsaved-local-edit",
  );
  const health = { workspaceId: id, workspaceName: "UAV Forge" },
    root = workspaceRoot(base, url, health),
    w = new Workspace(root, () => {});
  w.configureProjects([
    { id: pid, name: "Plane", branch: "main", root_id: pid },
    { id: bid, name: "Plane", branch: "Test wing", root_id: pid },
  ]);
  assert.equal(w.device, "existing-device");
  assert.equal(w.dir(pid), path.join(base, "UAV Forge", "Plane", "main"));
  assert.equal(
    fs.readFileSync(w.target(pid, "Wing/Parts/A.SLDPRT"), "utf8"),
    "unsaved-local-edit",
  );
  assert.equal(w.dir(bid), path.join(root, "Plane", "Test wing"));
  assert.equal(workspaceRoot(base, "https://new-host.test", health), root);
  assert.throws(() => within(base, "../escape"));
  const reload = new Workspace(root, () => {});
  reload.configureProjects([
    { id: pid, name: "Renamed", branch: "main", root_id: pid },
  ]);
  assert.equal(reload.dir(pid), w.dir(pid));
});
test("public host prevents remote first-admin setup and protects project access", async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "forge-public-"));
  const h = createServer({ root, publicMode: true });
  await new Promise((r) => h.server.listen(0, "127.0.0.1", r));
  t.after(async () => {
    await new Promise((r) => h.server.close(r));
    h.vault.close();
    fs.rmSync(root, { recursive: true, force: true });
  });
  const base = "http://127.0.0.1:" + h.server.address().port;
  assert.equal(
    (
      await fetch(base + "/api/setup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      })
    ).status,
    403,
  );
  assert.equal((await fetch(base + "/api/projects")).status, 401);
  const response = await fetch(base + "/api/setup", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Forge-Setup": h.setupToken,
    },
    body: JSON.stringify({
      name: "Admin",
      email: "admin@example.test",
      password: "Strong-test-pass-2026",
    }),
  });
  assert.equal(response.status, 201);
  assert.equal(
    (await (await fetch(base + "/api/health")).json()).workspaceId,
    fs.readFileSync(path.join(root, "workspace-id"), "utf8"),
  );
});

test("workspace index skips unchanged writes, retries Windows locks and preserves old data on failure", async (t) => {
  const { saveMap } = await import("../desktop/workspace-layout.mjs");
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "forge-index-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const file = path.join(root, ".forge-projects.json");
  saveMap(file, { old: true });
  let attempts = 0;
  const locked = {
    ...fs,
    renameSync: (a, b) => {
      attempts++;
      if (attempts < 3) throw Object.assign(Error("locked"), { code: "EPERM" });
      fs.renameSync(a, b);
    },
  };
  assert.equal(
    saveMap(file, { old: true }, locked, () => {}),
    false,
  );
  assert.equal(attempts, 0);
  saveMap(file, { new: true }, locked, () => {});
  assert.equal(attempts, 3);
  assert.deepEqual(JSON.parse(fs.readFileSync(file)), { new: true });
  const permanent = {
    ...fs,
    renameSync: () => {
      throw Object.assign(Error("locked"), { code: "EPERM" });
    },
  };
  assert.throws(
    () => saveMap(file, { lost: true }, permanent, () => {}),
    /previous index were preserved/,
  );
  assert.deepEqual(JSON.parse(fs.readFileSync(file)), { new: true });
  assert.deepEqual(fs.readdirSync(root), [".forge-projects.json"]);
});
