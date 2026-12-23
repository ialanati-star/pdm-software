import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Vault } from "../server/vault.mjs";
import { Reviews } from "../server/reviews.mjs";
test("branch review freezes snapshot, enforces assignees, feedback and notifications without merging", (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "forge-review-")),
    v = new Vault(root),
    r = new Reviews(v);
  t.after(() => {
    v.close();
    fs.rmSync(root, { recursive: true, force: true });
  });
  const user = (n) =>
      v.addUser({
        name: n,
        email: n + "@test.local",
        password: "Review-test-2026",
      }),
    a = user("author"),
    b = user("reviewer"),
    c = user("outsider"),
    main = v.createProject(a, { name: "Plane" }),
    blob = v.put(Buffer.from("revision one"));
  v.checkin(a, main.id, {
    files: [{ path: "Plane.SLDASM", hash: blob.hash }],
    message: "Initial",
    device: "seed",
  });
  const branch = v.createBranch(a, main.id, "review-test");
  const payload = {
    projectId: branch.id,
    expectedRevision: branch.revision,
    title: "Review mount",
    description: "Check clearances",
    reviewerIds: [b.id],
  };
  assert.throws(
    () => r.create(a, { ...payload, projectId: main.id }),
    /test branch/,
  );
  assert.throws(
    () => r.create(a, { ...payload, reviewerIds: [a.id] }),
    /other reviewers/,
  );
  const request = r.create(a, payload);
  assert.equal(r.list(b)[0].unread, true);
  r.seen(b, request.id);
  assert.equal(r.list(b)[0].unread, false);
  assert.throws(() => r.detail(c, request.id), /not assigned/);
  assert.throws(
    () => r.respond(a, request.id, { decision: "approved", message: "" }),
    /own review/,
  );
  assert.throws(
    () =>
      r.respond(b, request.id, { decision: "changes_requested", message: "" }),
    /feedback/,
  );
  const f = v.snapshot(branch.id).files[0];
  v.checkout(a, f.id, "work");
  v.checkin(a, branch.id, {
    files: [{ path: f.path, baseHash: f.hash, hash: v.put(Buffer.from("revision two")).hash }],
    message: "Updated",
    device: "work",
  });
  assert.equal(r.detail(b, request.id).files[0].hash, blob.hash);
  assert.equal(r.detail(b, request.id).commit_id, request.commit_id);
  r.respond(b, request.id, {
    decision: "changes_requested",
    message: "Increase clearance",
  });
  assert.equal(r.list(a)[0].unread, true);
  assert.equal(r.detail(a, request.id).status, "changes_requested");
  assert.throws(
    () => r.respond(b, request.id, { decision: "approved", message: "" }),
    /already recorded/,
  );
  assert.equal(v.snapshot(main.id).files[0].hash, blob.hash);
  const newer = r.create(a, {
    ...payload,
    expectedRevision: v.project(branch.id).revision,
    reviewerIds: [b.id, c.id],
  });
  r.respond(b, newer.id, { decision: "approved", message: "Looks good" });
  assert.equal(r.detail(a, newer.id).status, "pending");
  r.respond(c, newer.id, { decision: "approved", message: "" });
  assert.equal(r.detail(a, newer.id).status, "approved");
  assert.equal(v.snapshot(main.id).files[0].hash, blob.hash);
});

