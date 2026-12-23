import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Vault, safePath, hash } from "../server/vault.mjs";
import { Workspace } from "../desktop/workspace.mjs";
import { createServer } from "../server/index.mjs";
import { restore } from "../server/restore.mjs";
import { lfsObject } from "../server/git-store.mjs";

test("restore utility verifies objects and refuses to overwrite destinations", (t) => {
  const { v, root, p, f } = fixture(t),
    backup = path.join(root, "saved-backup");
  v.backup(backup);
  const dest = path.join(root, "restored");
  restore(backup, dest);
  const recovered = new Vault(dest);
  assert.equal(recovered.snapshot(p.id).files[0].hash, f.hash);
  recovered.close();
  assert.throws(() => restore(backup, dest), /new, nonexistent/);
  fs.writeFileSync(lfsObject(backup, f.hash), "corrupt");
  assert.throws(
    () => restore(backup, path.join(root, "bad-restore")),
    /corrupted/,
  );
});

test("Get Latest applies a newer saved version and folder collisions are rejected", async (t) => {
  const { v, a, p, f, root } = fixture(t),
    w = new Workspace(path.join(root, "workspace"), localApi(v, a));
  await w.sync(p.id, [f], a.id);
  v.checkout(a, f.id, "remote");
  const blob = v.put(Buffer.from("remote revision"));
  v.checkin(a, p.id, {
    files: [{ path: f.path, hash: blob.hash, baseHash: f.hash }],
    message: "Remote update",
    device: "remote",
  });
  await w.sync(p.id, v.snapshot(p.id).files, a.id);
  assert.equal(
    fs.readFileSync(w.target(p.id, f.path), "utf8"),
    "remote revision",
  );
  assert.equal(fs.statSync(w.target(p.id, f.path)).mode & 0o200, 0);
  assert.throws(() => v.folder(a, p.id, f.path + "/nested"), /file already/);
  v.folder(a, p.id, "Drawings");
  assert.throws(
    () =>
      v.checkin(a, p.id, {
        files: [{ path: "Drawings", hash: blob.hash }],
        message: "Bad file",
        device: "a",
      }),
    /conflicts/,
  );
});
function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "forge-test-"));
  const v = new Vault(path.join(root, "vault"));
  t.after(() => {
    v.close();
    fs.rmSync(root, { recursive: true, force: true });
  });
  const a = v.addUser({
      name: "Alex",
      email: "alex@example.test",
      password: "test-password-123",
      role: "admin",
    }),
    b = v.addUser({
      name: "Blair",
      email: "blair@example.test",
      password: "test-password-456",
    }),
    p = v.createProject(a, { name: "Test aircraft" });
  const blob = v.put(Buffer.from("test fixture, not a CAD file"));
  v.checkin(a, p.id, {
    files: [{ path: "Parts/wing.SLDPRT", hash: blob.hash }],
    message: "Initial test import",
    device: "a",
  });
  return { root, v, a, b, p, f: v.snapshot(p.id).files[0] };
}
test("required messages and grouped project history preserve initial import and parent order", (t) => {
  const { v, a, p, f } = fixture(t);
  v.checkout(a, f.id, "history-test");
  const update = {
    files: [
      {
        path: f.path,
        hash: v.put(Buffer.from("changed")).hash,
        baseHash: f.hash,
      },
    ],
    device: "history-test",
  };
  for (const message of [undefined, "", "   ", 42])
    assert.throws(
      () => v.checkin(a, p.id, { ...update, message }),
      /description/,
    );
  assert.equal(v.projectHistory(p.id).length, 1);
  assert.ok(v.snapshot(p.id).files[0].lockUser);
  v.checkin(a, p.id, { ...update, message: "Update part" });
  const history = v.projectHistory(p.id);
  assert.equal(history.length, 2);
  assert.equal(history[0].message, "Update part");
  assert.equal(history[0].parentId, history[1].id);
  assert.equal(history[1].parentId, null);
  assert.equal(history[1].initial, true);
  assert.equal(history[0].files[0].version, 2);
  assert.equal(history[1].files[0].hash, f.hash);
  const other = v.createProject(a, { name: "Other" });
  assert.deepEqual(v.projectHistory(other.id), []);
});

test("shared branches copy main history and files, isolate locks and never advance main", (t) => {
  const { v, a, b, p, f, root } = fixture(t);
  v.folder(a, p.id, "Empty folder");
  v.checkout(a, f.id, "main-device");
  const head = v.projectHistory(p.id)[0].id;
  const branch = v.createBranch(b, p.id, "flight-test");
  const copy = v.snapshot(branch.id).files[0];
  assert.equal(branch.root_id, p.id);
  assert.equal(branch.branch, "flight-test");
  assert.equal(copy.hash, f.hash);
  assert.notEqual(copy.id, f.id);
  assert.equal(copy.lockUser, null);
  assert.deepEqual(v.snapshot(branch.id).folders, ["Empty folder"]);
  assert.equal(v.projectHistory(branch.id)[0].id, head);
  assert.throws(() => v.createBranch(a, branch.id, "nested"), /main/);
  assert.throws(() => v.createBranch(a, p.id, "FLIGHT-TEST"), /exists/);
  v.checkout(b, copy.id, "test-device");
  const content = v.put(Buffer.from("test branch change"));
  v.checkin(b, branch.id, {
    files: [{ path: copy.path, hash: content.hash, baseHash: copy.hash }],
    message: "Testing only",
    device: "test-device",
  });
  assert.equal(v.snapshot(p.id).files[0].hash, f.hash);
  assert.equal(v.snapshot(p.id).files[0].lockUser, a.id);
  assert.equal(v.git.run(p.id, ["rev-parse", "main"]), head);
  const branchHead = v.git.run(p.id, ["rev-parse", "flight-test"]);
  assert.notEqual(branchHead, head);
  assert.equal(v.git.run(p.id, ["rev-parse", "flight-test^"]), head);
  const backup = path.join(root, "branch-backup");
  v.backup(backup);
  const dest = path.join(root, "branch-restored");
  restore(backup, dest);
  const restored = new Vault(dest);
  assert.equal(restored.project(branch.id).branch, "flight-test");
  assert.equal(restored.git.run(p.id, ["rev-parse", "main"]), head);
  assert.equal(
    restored.git.run(p.id, ["rev-parse", "flight-test"]),
    branchHead,
  );
  restored.close();
});

test("accounts authenticate, expiry and disabled accounts revoke access", (t) => {
  const { v, a } = fixture(t);
  const login = v.login(a.email, "test-password-123");
  assert.equal(v.auth(login.token).id, a.id);
  assert.throws(() => v.login(a.email, "wrong"));
  v.run("UPDATE sessions SET expires=0");
  assert.equal(v.auth(login.token), undefined);
  const next = v.login(a.email, "test-password-123");
  v.run("UPDATE users SET active=0 WHERE id=?", a.id);
  assert.equal(v.auth(next.token), undefined);
});

test("Git commits contain canonical LFS pointers, real authors, complete trees and readable LFS content", (t) => {
  const { v, a, p, f } = fixture(t);
  const first = v.projectHistory(p.id)[0];
  assert.match(first.id, /^[a-f0-9]{40}$/);
  const pointer = v.git.run(p.id, ["show", first.id + ":" + f.path]);
  assert.match(pointer, new RegExp("oid sha256:" + f.hash));
  v.git.run(
    p.id,
    ["lfs", "pointer", "--check", "--strict", "--stdin"],
    pointer + "\n",
  );
  assert.equal(
    v.git.run(p.id, ["lfs", "smudge"], pointer + "\n"),
    fs.readFileSync(v.object(f.hash), "utf8").trim(),
  );
  assert.equal(
    v.git.run(p.id, ["show", "-s", "--format=%ae", first.id]),
    a.email,
  );
  const added = v.put(Buffer.from("new second part"));
  v.checkin(a, p.id, {
    files: [{ path: "Another part.SLDPRT", ...added }],
    message: "Add second part",
    device: "a",
  });
  const second = v.projectHistory(p.id)[0];
  assert.equal(v.git.run(p.id, ["rev-parse", second.id + "^"]), first.id);
  assert.match(
    v.git.run(p.id, ["ls-tree", "-r", "--name-only", second.id]),
    /Another part.SLDPRT/,
  );
  assert.equal(v.git.run(p.id, ["show", second.id + ":" + f.path]), pointer);
  v.git.run(p.id, ["fsck", "--full"]);
  for (const filename of [
    ".git/config",
    ".gitattributes",
    ".gitmodules",
    ".lfsconfig",
    "folder/.git",
  ])
    assert.throws(() => safePath(filename));
});

test("Git publication failure rolls back check-in and restart repairs a ref ahead of SQLite", (t) => {
  const { v, a, p, f } = fixture(t);
  const before = v.projectHistory(p.id)[0].id;
  v.checkout(a, f.id, "failure");
  const update = {
    files: [
      {
        path: f.path,
        hash: v.put(Buffer.from("not published")).hash,
        baseHash: f.hash,
      },
    ],
    message: "Attempt",
    device: "failure",
  };
  const original = v.git.setHead.bind(v.git);
  let once = true;
  v.git.setHead = (...args) => {
    original(...args);
    if (once) {
      once = false;
      throw Error("Simulated publication failure");
    }
  };
  assert.throws(() => v.checkin(a, p.id, update), /Simulated/);
  assert.equal(v.git.run(p.id, ["rev-parse", "main"]), before);
  assert.equal(v.projectHistory(p.id).length, 1);
  assert.equal(v.snapshot(p.id).files[0].hash, f.hash);
  assert.ok(v.snapshot(p.id).files[0].lockUser);
  v.git.setHead = original;
  const orphan = v.git.commit(
    p.id,
    before,
    [{ ...update.files[0], size: 13 }],
    a,
    "Interrupted",
    new Date().toISOString(),
  );
  v.git.setHead(p.id, orphan);
  v.reconcileGit();
  assert.equal(v.git.run(p.id, ["rev-parse", "main"]), before);
});
test("checkout is exclusive across accounts and workspaces", (t) => {
  const { v, a, b, f } = fixture(t);
  v.checkout(a, f.id, "laptop");
  assert.throws(() => v.checkout(b, f.id, "other"), /already/);
  assert.throws(() => v.unlock(a, f.id, "different"), /another/);
  assert.throws(() => v.unlock(b, f.id, "other", true), /another/);
  v.unlock(a, f.id, "laptop");
  assert.equal(v.checkout(b, f.id, "other").id, f.id);
});
test("unauthorized and stale check-ins fail without changing history", (t) => {
  const { v, a, b, p, f } = fixture(t);
  const blob = v.put(Buffer.from("new geometry"));
  const change = { path: f.path, hash: blob.hash, baseHash: f.hash };
  assert.throws(
    () =>
      v.checkin(b, p.id, {
        files: [change],
        message: "Unauthorized",
        device: "b",
      }),
    /own the checkout/,
  );
  v.checkout(a, f.id, "a");
  assert.throws(
    () =>
      v.checkin(a, p.id, {
        files: [{ ...change, baseHash: "stale" }],
        message: "Old baseline",
        device: "a",
      }),
    /changed on server/,
  );
  assert.equal(v.history(f.id).length, 1);
  assert.equal(v.snapshot(p.id).files[0].hash, f.hash);
});
test("batch check-in is atomic and releases locks only after success", (t) => {
  const { v, a, p, f } = fixture(t);
  v.checkout(a, f.id, "a");
  const blob = v.put(Buffer.from("new content")),
    change = { path: f.path, hash: blob.hash, baseHash: f.hash };
  assert.throws(
    () =>
      v.checkin(a, p.id, {
        files: [change, { path: "bad.SLDPRT", hash: "a".repeat(64) }],
        message: "Incomplete batch",
        device: "a",
      }),
    /incomplete/,
  );
  assert.equal(v.snapshot(p.id).files[0].hash, f.hash);
  assert.equal(v.snapshot(p.id).files[0].lockUser, a.id);
  v.checkin(a, p.id, {
    files: [change],
    message: "Complete batch",
    device: "a",
  });
  assert.equal(v.history(f.id).length, 2);
  assert.equal(v.snapshot(p.id).files[0].lockUser, null);
});
test("Windows traversal, reserved names and case collisions are rejected", (t) => {
  const { v, a, p } = fixture(t);
  for (const s of [
    "../x",
    "C:/x",
    "CON.txt",
    "file:stream",
    "Parts/../x",
    "Parts\\x",
    "trailing.",
    "/absolute",
    ".forge-workspace.json",
    "x//y",
  ])
    assert.throws(() => safePath(s));
  const b = v.put(Buffer.from("x"));
  assert.throws(
    () =>
      v.checkin(a, p.id, {
        files: [
          { path: "A.txt", hash: b.hash },
          { path: "a.TXT", hash: b.hash },
        ],
        message: "Collision",
        device: "a",
      }),
    /Duplicate/,
  );
  assert.equal(v.snapshot(p.id).files.length, 1);
});
test("backup restores accounts, history, locks and verified contents", (t) => {
  const { v, a, p, f, root } = fixture(t);
  v.checkout(a, f.id, "a");
  const backup = path.join(root, "backup");
  v.backup(backup);
  const restored = new Vault(backup);
  try {
    assert.equal(restored.projects()[0].id, p.id);
    assert.equal(restored.snapshot(p.id).files[0].lockUser, a.id);
    assert.equal(restored.history(f.id).length, 1);
    assert.equal(hash(fs.readFileSync(restored.object(f.hash))), f.hash);
    assert.equal(restored.login(a.email, "test-password-123").user.id, a.id);
  } finally {
    restored.close();
  }
});
function localApi(v, user) {
  return async (route, method, body, binary) => {
    if (route.startsWith("/objects/"))
      return fs.readFileSync(v.object(route.split("/").pop()));
    if (route === "/objects") return v.put(body);
    const file = route.match(/\/files\/(.+)\/(checkout|unlock)/);
    if (file)
      return file[2] === "checkout"
        ? v.checkout(user, file[1], body.device)
        : v.unlock(user, file[1], body.device);
    if (route.endsWith("/checkin"))
      return v.checkin(user, route.split("/")[2], body);
    throw Error(route);
  };
}
test("workspace sync protects edits and checkout/check-in changes read-only state", async (t) => {
  const { v, a, p, f, root } = fixture(t);
  const w = new Workspace(path.join(root, "workspace"), localApi(v, a));
  await w.sync(p.id, [f], a.id);
  const target = w.target(p.id, f.path);
  assert.equal(w.status(p.id, [f])[f.id], "Up to date");
  assert.equal(fs.statSync(target).mode & 0o200, 0);
  await w.checkout(p.id, f, a.id);
  assert.notEqual(fs.statSync(target).mode & 0o200, 0);
  fs.writeFileSync(target, "changed");
  assert.equal(w.status(p.id, [f])[f.id], "Modified");
  await assert.rejects(() => w.sync(p.id, [f], a.id), /Local edits protected/);
  await w.checkin(p.id, [f], "Changed wing");
  assert.equal(fs.statSync(target).mode & 0o200, 0);
  assert.equal(v.history(f.id).length, 2);
  assert.equal(fs.readFileSync(target, "utf8"), "changed");
});
test("download verifies content and never overwrites edits made during transfer", async (t) => {
  const { v, a, p, f, root } = fixture(t);
  const w = new Workspace(path.join(root, "workspace"), localApi(v, a));
  await w.sync(p.id, [f], a.id);
  const target = w.target(p.id, f.path),
    next = v.put(Buffer.from("server update"));
  w.api = async () => {
    fs.chmodSync(target, 0o666);
    fs.writeFileSync(target, "simultaneous edit");
    return Buffer.from("server update");
  };
  await assert.rejects(
    () => w.sync(p.id, [{ ...f, hash: next.hash }], a.id),
    /changed during download/,
  );
  assert.equal(fs.readFileSync(target, "utf8"), "simultaneous edit");
  const another = new Workspace(path.join(root, "second"), async () =>
    Buffer.from("corrupt"),
  );
  await assert.rejects(
    () => another.sync(p.id, [f], a.id),
    /verification failed/,
  );
  assert.equal(fs.existsSync(another.target(p.id, f.path)), false);
});
test("undo retains a recovery copy and restores the baseline", async (t) => {
  const { v, a, p, f, root } = fixture(t);
  const w = new Workspace(path.join(root, "workspace"), localApi(v, a));
  await w.checkout(p.id, f, a.id);
  fs.writeFileSync(w.target(p.id, f.path), "unsaved draft");
  await w.undo(p.id, f);
  assert.equal(hash(fs.readFileSync(w.target(p.id, f.path))), f.hash);
  const recovery = path.join(w.dir(p.id), ".forge-recovery");
  assert.equal(
    fs.readFileSync(path.join(recovery, fs.readdirSync(recovery)[0]), "utf8"),
    "unsaved draft",
  );
  assert.equal(v.snapshot(p.id).files[0].lockUser, null);
});
test("HTTP routes enforce authentication and admin permissions", async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "forge-http-"));
  const { server, vault } = createServer({ root });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    vault.close();
    fs.rmSync(root, { recursive: true, force: true });
  });
  const base = "http://127.0.0.1:" + server.address().port;
  const request = (route, body, token) =>
    fetch(base + "/api" + route, {
      method: body ? "POST" : "GET",
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: "Bearer " + token } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
  assert.equal((await request("/projects")).status, 401);
  assert.equal(
    (
      await request("/setup", {
        name: "Admin",
        email: "admin@example.test",
        password: "test-password-123",
      })
    ).status,
    201,
  );
  assert.equal(
    (
      await request("/setup", {
        name: "Intruder",
        email: "x@example.test",
        password: "test-password-123",
      })
    ).status,
    400,
  );
  const login = await (
    await request("/login", {
      email: "admin@example.test",
      password: "test-password-123",
    })
  ).json();
  await request(
    "/users",
    {
      name: "Member",
      email: "member@example.test",
      password: "test-password-123",
    },
    login.token,
  );
  const member = await (
    await request("/login", {
      email: "member@example.test",
      password: "test-password-123",
    })
  ).json();
  assert.equal((await request("/users", null, member.token)).status, 403);
  assert.equal((await request("/backup", {}, member.token)).status, 403);
  const created = await request(
    "/projects",
    { name: "Aircraft" },
    member.token,
  );
  assert.equal(created.status, 201);
  const project = await created.json();
  const deletion = await fetch(base + "/api/projects/" + project.id, {
    method: "DELETE",
    headers: {
      "Content-Type": "application/json",
      Authorization: "Bearer " + member.token,
    },
    body: JSON.stringify({ confirmation: project.name }),
  });
  assert.equal(deletion.status, 403);
  assert.equal(vault.project(project.id).name, "Aircraft");
});

test("browser remembered sessions use HttpOnly cookies, enforce write header and revoke on logout", async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "forge-cookie-"));
  const { server, vault } = createServer({ root });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  t.after(async () => {
    await new Promise((r) => server.close(r));
    vault.close();
    fs.rmSync(root, { recursive: true, force: true });
  });
  vault.addUser({
    name: "Admin",
    email: "admin@example.test",
    password: "test-password-123",
    role: "admin",
  });
  const base = "http://127.0.0.1:" + server.address().port + "/api";
  const res = await fetch(base + "/login", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Forge-Client": "browser",
    },
    body: JSON.stringify({
      email: "admin@example.test",
      password: "test-password-123",
      remember: "on",
    }),
  });
  const set = res.headers.get("set-cookie");
  assert.match(set, /HttpOnly/);
  assert.match(set, /SameSite=Strict/);
  assert.match(set, /Max-Age=2592000/);
  assert.equal((await res.json()).token, undefined);
  const cookie = set.split(";")[0];
  const headers = { Cookie: cookie };
  assert.equal((await fetch(base + "/me", { headers })).status, 200);
  const users = await (await fetch(base + "/users", { headers })).json();
  assert.equal(users.length, 1);
  assert.equal(users[0].password, undefined);
  assert.equal(
    (await fetch(base + "/logout", { method: "POST", headers })).status,
    403,
  );
  const logout = await fetch(base + "/logout", {
    method: "POST",
    headers: { ...headers, "X-Forge-Client": "browser" },
  });
  assert.equal(logout.status, 200);
  assert.match(logout.headers.get("set-cookie"), /Max-Age=0/);
  assert.equal((await fetch(base + "/me", { headers })).status, 401);
});

test("folder imports retain empty folders and roll back folder collisions", (t) => {
  const { v, a, p } = fixture(t);
  const obj = v.put(Buffer.from("nested")).hash;
  v.checkin(a, p.id, {
    files: [{ path: "Original/Sub folder/part.sldprt", hash: obj }],
    folders: ["Original/Sub folder", "Original/Empty folder"],
    message: "Import folder",
    device: "import",
  });
  assert.ok(v.snapshot(p.id).folders.includes("Original/Empty folder"));
  assert.throws(
    () =>
      v.checkin(a, p.id, {
        files: [{ path: "rollback.txt", hash: obj }],
        folders: ["rollback.txt/invalid"],
        message: "Import",
        device: "import",
      }),
    /file already occupies/,
  );
  assert.ok(!v.snapshot(p.id).files.some((f) => f.path === "rollback.txt"));
});

test("admin deletion removes main and branches, rejects locks and preserves unrelated content", (t) => {
  const { v, a, b, p, f, root } = fixture(t);
  const branch = v.createBranch(a, p.id, "delete-test");
  const other = v.createProject(a, { name: "Keep me" });
  v.checkin(a, other.id, {
    files: [{ path: f.path, hash: f.hash }],
    message: "Shared bytes",
    device: "a",
  });
  assert.throws(() => v.deleteProject(b, p.id, p.name), /Administrator/);
  assert.throws(() => v.deleteProject(a, p.id, "wrong"), /exact project name/);
  assert.throws(
    () => v.deleteProject(a, branch.id, branch.name),
    /Switch to main/,
  );
  const bf = v.snapshot(branch.id).files[0];
  v.checkout(b, bf.id, "b");
  assert.throws(
    () => v.deleteProject(a, p.id, p.name),
    /Release all checkouts/,
  );
  assert.equal(v.snapshot(p.id).files.length, 1);
  v.unlock(b, bf.id, "b");
  v.deleteProject(a, p.id, p.name);
  assert.throws(() => v.snapshot(p.id), /not found/);
  assert.throws(() => v.snapshot(branch.id), /not found/);
  assert.equal(v.projects().length, 1);
  assert.equal(v.snapshot(other.id).files[0].hash, f.hash);
  assert.ok(fs.existsSync(v.object(f.hash)));
  assert.equal(v.one("SELECT count(*) n FROM project_branches").n, 0);
  assert.equal(
    v.one("SELECT count(*) n FROM activity WHERE action='deleted project'").n,
    1,
  );
  const reopened = new Vault(v.root);
  assert.equal(reopened.projects().length, 1);
  reopened.close();
});

test("combined graph deduplicates shared ancestry and preserves divergent branch edges", (t) => {
  const { v, a, p, f } = fixture(t);
  const initial = v.projectHistory(p.id)[0].id;
  const b = v.createBranch(a, p.id, "experiment");
  const bf = v.snapshot(b.id).files[0];
  v.checkout(a, bf.id, "b");
  v.checkin(a, b.id, {
    files: [{ path: bf.path, hash: bf.hash, baseHash: bf.hash }],
    message: "Branch edit",
    device: "b",
  });
  v.checkout(a, f.id, "a");
  v.checkin(a, p.id, {
    files: [{ path: f.path, hash: f.hash, baseHash: f.hash }],
    message: "Main edit",
    device: "a",
  });
  const graph = v.combinedHistory(b.id);
  assert.equal(graph.commits.length, 3);
  assert.equal(new Set(graph.commits.map((c) => c.id)).size, 3);
  assert.equal(graph.branches.length, 2);
  assert.equal(graph.branches[1].base, initial);
  for (const c of graph.commits.filter((c) => c.parentId))
    assert.equal(c.parentId, initial);
  assert.equal(graph.commits.at(-1).id, initial);
  assert.equal(graph.commits.find((c) => c.message === "Main edit").lane, 0);
  assert.equal(graph.commits.find((c) => c.message === "Branch edit").lane, 1);
});
