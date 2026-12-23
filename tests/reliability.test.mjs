import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { Vault } from "../server/vault.mjs";
import { Workspace } from "../desktop/workspace.mjs";
import { createServer } from "../server/index.mjs";
import { restore } from "../server/restore.mjs";
function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "forge-regression-")),
    v = new Vault(path.join(root, "vault"));
  t.after(() => {
    v.close();
    fs.rmSync(root, { recursive: true, force: true });
  });
  const a = v.addUser({
      name: "Admin",
      email: "admin@example.test",
      password: "Regression-test-2026",
      role: "admin",
    }),
    p = v.createProject(a, { name: "Regression" }),
    blob = v.put(Buffer.from("original"));
  v.checkin(a, p.id, {
    files: [{ path: "Parts/Wing.SLDPRT", hash: blob.hash }],
    message: "Initial",
    device: "seed",
  });
  return { root, v, a, p, f: v.snapshot(p.id).files[0] };
}
function api(v, a) {
  return async (route, method, body) => {
    if (route.startsWith("/objects/"))
      return fs.readFileSync(v.object(route.split("/").at(-1)));
    if (route === "/objects") return v.put(body);
    if (route.endsWith("/checkin"))
      return v.checkin(a, route.split("/")[2], body);
    if (route.endsWith("/checkout"))
      return v.checkout(a, route.split("/")[2], body.device);
    if (route.endsWith("/unlock"))
      return v.unlock(a, route.split("/")[2], body.device);
    throw Error(route);
  };
}
test("case-only update is rejected without damaging Git or backup restoration", (t) => {
  const { v, a, p, f, root } = fixture(t);
  v.checkout(a, f.id, "a");
  const b = v.put(Buffer.from("changed"));
  assert.throws(
    () =>
      v.checkin(a, p.id, {
        files: [{ path: f.path.toLowerCase(), hash: b.hash, baseHash: f.hash }],
        message: "Wrong casing",
        device: "a",
      }),
    /capitalization/,
  );
  assert.equal(v.snapshot(p.id).files[0].hash, f.hash);
  assert.equal(v.projectHistory(p.id).length, 1);
  assert.equal(
    v.git.run(p.id, ["ls-tree", "-r", "--name-only", "refs/heads/main"]),
    ".gitattributes\nParts/Wing.SLDPRT",
  );
  const backup = path.join(root, "backup");
  v.backup(backup);
  restore(backup, path.join(root, "restored"));
});
test("check-in receipts deduplicate retries across restart and reject changed payloads or users", (t) => {
  const { v, a, p, f } = fixture(t);
  v.checkout(a, f.id, "a");
  const payload = {
    requestId: randomUUID(),
    files: [{ path: f.path, hash: f.hash, baseHash: f.hash }],
    device: "a",
    message: "Once",
  };
  v.checkin(a, p.id, payload);
  assert.equal(v.checkin(a, p.id, payload).replayed, true);
  assert.equal(v.projectHistory(p.id).length, 2);
  assert.throws(
    () => v.checkin(a, p.id, { ...payload, message: "Different" }),
    /does not match/,
  );
  const other = v.addUser({
    name: "Other",
    email: "other@example.test",
    password: "Regression-test-2026",
  });
  assert.throws(() => v.checkin(other, p.id, payload), /does not match/);
  const reopened = new Vault(v.root);
  try {
    assert.equal(reopened.checkin(a, p.id, payload).replayed, true);
    assert.equal(reopened.projectHistory(p.id).length, 2);
  } finally {
    reopened.close();
  }
  v.deleteProject(a, p.id, p.name);
  assert.equal(v.all("SELECT * FROM checkin_requests").length, 0);
});
test("lost check-in response recovers once and preserves edits made during upload", async (t) => {
  const { v, a, p, f, root } = fixture(t);
  const direct = api(v, a);
  let lose = true;
  let w;
  const wrapped = async (route, ...args) => {
    const r = await direct(route, ...args);
    if (lose && route.endsWith("/checkin")) {
      lose = false;
      fs.writeFileSync(w.target(p.id, f.path), "newer local edit");
      throw Error("Response dropped");
    }
    return r;
  };
  w = new Workspace(path.join(root, "workspace"), wrapped);
  await w.checkout(p.id, f, a.id);
  fs.writeFileSync(w.target(p.id, f.path), "submitted edit");
  const r = await w.checkin(p.id, [f], "Change");
  assert.equal(r.recovered, true);
  assert.equal(v.projectHistory(p.id).length, 2);
  assert.equal(
    fs.readFileSync(v.object(v.snapshot(p.id).files[0].hash), "utf8"),
    "submitted edit",
  );
  assert.equal(
    fs.readFileSync(w.target(p.id, f.path), "utf8"),
    "newer local edit",
  );
  assert.equal(w.status(p.id, v.snapshot(p.id).files)[f.id], "Modified");
  assert.ok(!fs.existsSync(w.pendingPath(p.id)));
});
test("pending check-in survives restart and reconciliation does not duplicate a commit", async (t) => {
  const { v, a, p, f, root } = fixture(t);
  const direct = api(v, a);
  let committed = false;
  const broken = async (route, ...args) => {
    if (route.endsWith("/checkin")) {
      if (!committed) {
        committed = true;
        await direct(route, ...args);
      }
      throw Error("Network unavailable");
    }
    return direct(route, ...args);
  };
  const dir = path.join(root, "workspace");
  const w = new Workspace(dir, broken);
  await w.checkout(p.id, f, a.id);
  fs.writeFileSync(w.target(p.id, f.path), "submitted edit");
  await assert.rejects(
    () => w.checkin(p.id, [f], "Change"),
    /confirmation pending/,
  );
  assert.ok(fs.existsSync(w.pendingPath(p.id)));
  const restarted = new Workspace(dir, direct);
  assert.equal((await restarted.recoverCheckin(p.id)).recovered, true);
  assert.equal(v.projectHistory(p.id).length, 2);
  assert.equal(
    restarted.status(p.id, v.snapshot(p.id).files)[f.id],
    "Up to date",
  );
  assert.equal(fs.statSync(restarted.target(p.id, f.path)).mode & 0o200, 0);
});
test("HTTP login allows successful group sign-ins but throttles failures per account", async (t) => {
  const root = fs.mkdtempSync(
    path.join(os.tmpdir(), "forge-login-regression-"),
  );
  const { server, vault } = createServer({ root });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  t.after(async () => {
    await new Promise((r) => server.close(r));
    vault.close();
    fs.rmSync(root, { recursive: true, force: true });
  });
  for (const name of ["first", "second"])
    vault.addUser({
      name,
      email: name + "@example.test",
      password: "Regression-test-2026",
    });
  const login = (email, password) =>
    fetch("http://127.0.0.1:" + server.address().port + "/api/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password }),
    });
  for (let i = 0; i < 25; i++) {
    const r = await login("first@example.test", "Regression-test-2026");
    assert.equal(r.status, 200);
    await r.text();
  }
  for (let i = 0; i < 20; i++) {
    const r = await login("first@example.test", "incorrect");
    assert.equal(r.status, 400);
    await r.text();
  }
  const denied = await login("FIRST@example.test", "incorrect");
  assert.equal(denied.status, 429);
  assert.ok(denied.headers.get("retry-after"));
  await denied.text();
  const allowed = await login("second@example.test", "Regression-test-2026");
  assert.equal(allowed.status, 200);
  await allowed.text();
});
test('file deletion retains history, isolates branches and survives backup restore',t=>{
 const {v,a,p,f,root}=fixture(t);const member=v.addUser({name:'Member',email:'member@example.test',password:'Regression-test-2026'});const branch=v.createBranch(a,p.id,'before-delete');
 assert.throws(()=>v.deleteFile(member,f.id,f.path,'Reason'),/Administrator/);assert.throws(()=>v.deleteFile(a,f.id,'wrong','Reason'),/exact/);v.checkout(a,f.id,'a');assert.throws(()=>v.deleteFile(a,f.id,f.path,'Reason'),/checkout/);v.unlock(a,f.id,'a');
 const old=v.projectHistory(p.id)[0].id;v.deleteFile(a,f.id,f.path,'Remove obsolete part');assert.equal(v.snapshot(p.id).files.length,0);assert.equal(v.snapshot(branch.id).files.length,1);assert.equal(v.history(f.id).length,2);assert.equal(v.projectHistory(p.id)[0].files[0].deleted,true);
 assert.ok(!v.git.run(p.id,['ls-tree','-r','--name-only','refs/heads/main']).includes(f.path));assert.ok(v.git.run(p.id,['ls-tree','-r','--name-only',old]).includes(f.path));assert.throws(()=>v.checkout(a,f.id,'a'),/deleted/);
 const later=v.createBranch(a,p.id,'after-delete');assert.equal(v.snapshot(later.id).files.length,0);assert.equal(v.projectHistory(later.id)[0].files[0].deleted,true);
 const backup=path.join(root,'delete-backup');v.backup(backup);restore(backup,path.join(root,'restored-deletion'));const reopened=new Vault(path.join(root,'restored-deletion'));try{assert.equal(reopened.snapshot(p.id).files.length,0);assert.equal(reopened.snapshot(branch.id).files.length,1);}finally{reopened.close();}
 const [entry]=v.recoveryBin(a,p.id);assert.equal(entry.path,f.path);assert.throws(()=>v.restoreFile(member,p.id,f.id,entry.batch),/Administrator/);v.restoreFile(a,p.id,f.id,entry.batch);assert.equal(v.snapshot(p.id).files[0].hash,f.hash);assert.equal(v.snapshot(p.id).files[0].version,3);assert.equal(v.snapshot(later.id).files.length,0);assert.equal(v.projectHistory(p.id)[1].files[0].deleted,true);assert.throws(()=>v.restoreFile(a,p.id,f.id,entry.batch),/no longer/);const recoveredBackup=path.join(root,'recovered-backup');v.backup(recoveredBackup);restore(recoveredBackup,path.join(root,'verified-recovery'));
 v.deleteProject(a,p.id,p.name);assert.equal(v.all('SELECT * FROM deleted_files').length,0);
});
test('presence expires and logout only clears the current session; members cannot delete files',async t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'forge-presence-'));const {server,vault}=createServer({root});await new Promise(r=>server.listen(0,'127.0.0.1',r));t.after(async()=>{await new Promise(r=>server.close(r));vault.close();fs.rmSync(root,{recursive:true,force:true});});
 const member=vault.addUser({name:'Member',email:'member@example.test',password:'Regression-test-2026'}),t1=vault.login(member.email,'Regression-test-2026').token,t2=vault.login(member.email,'Regression-test-2026').token;
 const req=(token,method='POST',route='/presence')=>fetch('http://127.0.0.1:'+server.address().port+'/api'+route,{method,headers:{Authorization:'Bearer '+token}});
 assert.equal((await req(t1,'DELETE','/files/'+randomUUID())).status,403);
 assert.equal((await (await req(t1)).json())[0].online,true);await req(t2);await req(t1,'POST','/logout');assert.equal((await (await req(t2,'GET')).json())[0].online,true);
 const real=Date.now;try{Date.now=()=>real()+91000;assert.equal((await (await req(t2,'GET')).json())[0].online,false);}finally{Date.now=real;}
 assert.equal((await (await req(t2)).json())[0].online,true);await req(t2,'POST','/logout');assert.equal((await req(t2,'GET')).status,401);
});
