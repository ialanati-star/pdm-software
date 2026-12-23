import { createServer } from "../server/index.mjs";
import { hash } from "../server/vault.mjs";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import assert from "node:assert/strict";
const root = fs.mkdtempSync(path.join(os.tmpdir(), "forge-stress-"));
const { server, vault } = createServer({ root });
const clients = Math.min(
  50,
  Math.max(2, Number(process.env.FORGE_STRESS_CLIENTS) || 12),
);
const rounds = Math.min(
  100,
  Math.max(1, Number(process.env.FORGE_STRESS_ROUNDS) || 10),
);
const timings = [],
  failures = [];
let requests = 0;
try {
  const admin = vault.addUser({
    name: "Stress admin",
    email: "stress-admin@example.test",
    password: "Disposable-stress-2026",
    role: "admin",
  });
  const p = vault.createProject(admin, { name: "Isolated stress project" });
  const blob = vault.put(Buffer.alloc(1024 * 1024, 73));
  vault.checkin(admin, p.id, {
    files: Array.from({ length: 100 }, (_, i) => ({
      path: "Parts/part-" + i + ".SLDPRT",
      hash: blob.hash,
    })),
    message: "Stress fixture import",
    device: "seed",
  });
  const users = Array.from({ length: clients }, (_, i) => {
    const u = vault.addUser({
      name: "Stress " + i,
      email: "stress-" + i + "@example.test",
      password: "Disposable-stress-2026",
    });
    return {
      ...u,
      token: "",
      device: "stress-" + i,
    };
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const base = "http://127.0.0.1:" + server.address().port + "/api";
  async function req(u, route, method = "GET", body, expected = 200) {
    const start = performance.now();
    const res = await fetch(base + route, {
      method,
      headers: {
        Authorization: "Bearer " + u.token,
        "Content-Type": "application/json",
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await res.json();
    timings.push(performance.now() - start);
    requests++;
    assert.equal(res.status, expected, route + ": " + JSON.stringify(data));
    return data;
  }
  await Promise.all(users.map(async u=>{const r=await fetch(base+"/login",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({email:u.email,password:"Disposable-stress-2026"})});assert.equal(r.status,200);u.token=(await r.json()).token;}));
  const start = performance.now();
  await Promise.all(
    users.map(async (u) => {
      for (let i = 0; i < rounds; i++) {
        await req(u, "/projects/" + p.id + "/snapshot");
        await req(u, "/projects/" + p.id + "/history");
        await req(u, "/projects/" + p.id + "/graph");
      }
    }),
  );
  const f = vault.snapshot(p.id).files[0];
  const races = await Promise.all(
    users.map(async (u) => {
      const res = await fetch(base + "/files/" + f.id + "/checkout", {
        method: "POST",
        headers: {
          Authorization: "Bearer " + u.token,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ device: u.device }),
      });
      await res.json();
      return { u, status: res.status };
    }),
  );
  assert.equal(
    races.filter((r) => r.status === 200).length,
    1,
    "Exactly one checkout winner",
  );
  const winner = races.find((r) => r.status === 200).u;
  await req(winner, "/files/" + f.id + "/unlock", "POST", {
    device: winner.device,
  });
  const snapshot = vault.snapshot(p.id);
  await Promise.all(
    users.map(async (u, i) => {
      const file = snapshot.files[i];
      await req(u, "/files/" + file.id + "/checkout", "POST", {
        device: u.device,
      });
      const bytes=Buffer.alloc(1024*1024,i+1);const upload=await fetch(base+"/objects",{method:"POST",headers:{Authorization:"Bearer "+u.token},body:bytes});assert.equal(upload.status,201);const uploaded=await upload.json();assert.equal(uploaded.hash,hash(bytes));u.finalHash=uploaded.hash;
      await req(u, "/projects/" + p.id + "/checkin", "POST", {
        requestId: (await import('node:crypto')).randomUUID(),
        files: [{ path: file.path, hash: uploaded.hash, baseHash: file.hash }],
        message: "Concurrent student " + i,
        device: u.device,
      });
    }),
  );
  await Promise.all(
    users.map(async (u) => {
      const res = await fetch(base + "/objects/" + u.finalHash, {
        headers: { Authorization: "Bearer " + u.token },
      });
      assert.equal(res.status, 200);
      assert.equal(hash(Buffer.from(await res.arrayBuffer())), u.finalHash);
    }),
  );
  assert.equal(vault.snapshot(p.id).files.length, 100);
  assert.equal(vault.all("SELECT * FROM locks").length, 0);
  assert.equal(vault.projectHistory(p.id).length, clients + 1);
  vault.git.run(p.id, ["fsck", "--full"]);
  timings.sort((a, b) => a - b);
  const report = {
    passed: true,
    clients,
    rounds,
    measuredJsonRequests: requests,
    elapsedSeconds: +((performance.now() - start) / 1000).toFixed(2),
    p50Ms: +timings[Math.floor(timings.length * 0.5)].toFixed(1),
    p95Ms: +timings[Math.floor(timings.length * 0.95)].toFixed(1),
    maxMs: +timings.at(-1).toFixed(1),
    checks: [
      "concurrent HTTP logins through one proxy address",
      "concurrent snapshots/history/combined graph",
      "unique 1 MB uploads per client",
      "single winner checkout race",
      "concurrent independent check-ins",
      "1 MB downloads hash verified per client",
      "no remaining locks",
      "Git fsck",
    ],
    limits:
      "Same-machine loopback; synthetic CAD; excludes native previews, real network interruption and multi-machine SOLIDWORKS.",
  };
  fs.writeFileSync(
    new URL("../STRESS-RESULTS.json", import.meta.url),
    JSON.stringify(report, null, 2) + "\n",
  );
  console.log(JSON.stringify(report, null, 2));
} finally {
  await new Promise((r) => server.close(r));
  vault.close();
}

