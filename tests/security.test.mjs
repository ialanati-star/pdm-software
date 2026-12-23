import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import { createServer } from "../server/index.mjs";
import { safeUploadPath, Budget } from "../server/security.mjs";
async function host(t, options = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "forge-sec-"));
  const h = createServer({ root, publicMode: true, ...options });
  await new Promise((r) => h.server.listen(0, "127.0.0.1", r));
  t.after(async () => {
    h.server.closeAllConnections();
    await new Promise((r) => h.server.close(r));
    h.vault.close();
    fs.rmSync(root, { recursive: true, force: true });
  });
  const a = h.vault.addUser({
      name: "Security Admin",
      email: "a@example.test",
      password: "Security-Test-2026",
      role: "admin",
    }),
    m = h.vault.addUser({
      name: "Member",
      email: "m@example.test",
      password: "Security-Test-2026",
    });
  return {
    ...h,
    root,
    a,
    m,
    base: "http://127.0.0.1:" + h.server.address().port,
    admin: h.vault.login("a@example.test", "Security-Test-2026").token,
    member: h.vault.login("m@example.test", "Security-Test-2026").token,
  };
}
const headers = (token) => ({
  Authorization: "Bearer " + token,
  "Content-Type": "application/json",
});
test("public API rejects foreign origins, unauthenticated access and varied-account login floods", async (t) => {
  const h = await host(t, { loginLimit: 2 });
  for (const route of [
    "/api/projects",
    "/api/users",
    "/api/updates",
    "/api/objects/" + "a".repeat(64),
  ])
    assert.equal((await fetch(h.base + route)).status, 401);
  assert.equal(
    (
      await fetch(h.base + "/api/projects", {
        headers: { ...headers(h.admin), Origin: "https://attacker.test" },
      })
    ).status,
    403,
  );
  assert.equal(
    (
      await fetch(h.base + "/api/projects", {
        headers: { ...headers(h.admin), Origin: "null" },
      })
    ).status,
    403,
  );
  for (let i = 0; i < 3; i++) {
    const r = await fetch(h.base + "/api/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "different" + i + "@example.test",
        password: "Wrong-password",
      }),
    });
    assert.equal(r.status, i < 2 ? 400 : 429);
  }
  assert.equal(
    (await fetch(h.base + "/api/health")).headers.get("x-frame-options"),
    "DENY",
  );
});
test("account disable revokes existing sessions and is admin-only", async (t) => {
  const h = await host(t),
    url = h.base + "/api/users/" + h.m.id + "/access";
  const options = (token) => ({
    method: "POST",
    headers: headers(token),
    body: JSON.stringify({ active: false }),
  });
  assert.equal((await fetch(url, options(h.member))).status, 403);
  assert.equal((await fetch(url, options(h.admin))).status, 200);
  assert.equal(
    (await fetch(h.base + "/api/me", { headers: headers(h.member) })).status,
    401,
  );
  assert.equal(
    (await fetch(h.base + "/api/users/" + h.a.id + "/access", options(h.admin)))
      .status,
    400,
  );
});
test("public preview does not launch native parsing and executable checkin is rejected", async (t) => {
  const h = await host(t),
    p = h.vault.createProject(h.a, { name: "Security" }),
    blob = h.vault.put(Buffer.from("fixture only"));
  assert.throws(
    () =>
      h.vault.checkin(h.a, p.id, {
        files: [{ path: "Parts/payload.exe", hash: blob.hash }],
        message: "blocked",
        device: "test",
      }),
    /not allowed/,
  );
  assert.equal(h.vault.snapshot(p.id).files.length, 0);
  h.vault.checkin(h.a, p.id, {
    files: [{ path: "Parts/wing.SLDPRT", hash: blob.hash }],
    message: "fixture",
    device: "test",
  });
  const f = h.vault.snapshot(p.id).files[0];
  const response = await fetch(h.base + "/api/files/" + f.id + "/preview", {
      headers: headers(h.admin),
    }),
    data = await response.json();
  assert.equal(data.status, "failed");
  assert.match(data.error, /disabled on this host/);
  assert.equal(fs.readdirSync(path.join(h.root, "previews")).length, 0);
  for (const file of [
    "x.cmd",
    "x.PS1",
    "x.lnk",
    "x.url",
    "x.swp",
    "desktop.ini",
    "a/b.hta",
  ])
    assert.throws(() => safeUploadPath(file));
  safeUploadPath("CAD/wing.SLDASM");
  safeUploadPath("notes.txt");
});
test("upload reserve rejects disk exhaustion before creating a temp file", async (t) => {
  const h = await host(t, { diskFree: () => 0 });
  const r = await fetch(h.base + "/api/objects", {
    method: "POST",
    headers: headers(h.member),
    body: "data",
  });
  assert.equal(r.status, 507);
  assert.equal(
    fs.readdirSync(h.root).filter((x) => x.startsWith("upload-")).length,
    0,
  );
});
test("parallel upload limit rejects extra requests and cleans aborted uploads", async (t) => {
  const h = await host(t);
  const open = [];
  for (let i = 0; i < 2; i++) {
    const r = http.request(h.base + "/api/objects", {
      method: "POST",
      headers: { Authorization: "Bearer " + h.member },
    });
    r.on("error", () => {});
    r.write("partial");
    open.push(r);
  }
  t.after(() => open.forEach((r) => r.destroy()));
  for (
    let i = 0;
    i < 100 &&
    fs.readdirSync(h.root).filter((x) => x.startsWith("upload-")).length < 2;
    i++
  )
    await new Promise((r) => setTimeout(r, 10));
  assert.equal(
    (
      await fetch(h.base + "/api/objects", {
        method: "POST",
        headers: headers(h.member),
        body: "third",
      })
    ).status,
    429,
  );
  open.forEach((r) => r.destroy());
  for (
    let i = 0;
    i < 100 && fs.readdirSync(h.root).some((x) => x.startsWith("upload-"));
    i++
  )
    await new Promise((r) => setTimeout(r, 10));
  assert.equal(
    fs.readdirSync(h.root).filter((x) => x.startsWith("upload-")).length,
    0,
  );
});
test("budget expires predictably and rejects oversized charges", () => {
  const b = new Budget(10, 100);
  assert.equal(b.take(10, 100), true);
  assert.equal(b.take(1, 101), false);
  assert.equal(b.take(1, 200), true);
  assert.equal(b.take(10, 201), false);
});
