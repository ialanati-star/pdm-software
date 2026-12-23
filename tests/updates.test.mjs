import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import { createHash } from "node:crypto";
import {
  newerVersion,
  releaseInfo,
  downloadInstaller,
} from "../desktop/updates.mjs";
test("updater verifies bytes, rejects tampering and redirects, and compares versions", async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "forge-update-"));
  const data = Buffer.from("test installer bytes"),
    sha256 = createHash("sha256").update(data).digest("hex"),
    release = {
      version: "0.2.0",
      file: `installer-${sha256}.exe`,
      sha256,
      size: data.length,
    };
  let mode = "ok";
  const server = http.createServer((req, res) => {
    assert.equal(req.headers.authorization, "Bearer test");
    if (mode === "redirect") {
      res.writeHead(302, { Location: "https://example.test" });
      res.end();
    } else res.end(mode === "corrupt" ? Buffer.alloc(data.length) : data);
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  t.after(async () => {
    await new Promise((r) => server.close(r));
    fs.rmSync(root, { recursive: true, force: true });
  });
  const options = {
    base: "http://127.0.0.1:" + server.address().port,
    token: "test",
    release,
    destination: root,
  };
  assert.equal(newerVersion("0.2.0", "0.1.0"), true);
  assert.equal(newerVersion("0.2.0", "0.2.0"), false);
  assert.equal(newerVersion("0.1.0", "0.2.0"), false);
  assert.equal(newerVersion("bad", "0.2.0"), false);
  const file = await downloadInstaller(options);
  assert.deepEqual(fs.readFileSync(file), data);
  mode = "corrupt";
  await assert.rejects(downloadInstaller(options), /integrity/);
  assert.equal(fs.existsSync(file + ".partial"), false);
  assert.deepEqual(fs.readFileSync(file), data);
  mode = "redirect";
  await assert.rejects(downloadInstaller(options));
  fs.writeFileSync(path.join(root, "latest.json"), JSON.stringify(release));
  assert.equal(releaseInfo(root).version, "0.2.0");
  fs.writeFileSync(
    path.join(root, "latest.json"),
    JSON.stringify({ ...release, file: "../bad.exe" }),
  );
  assert.throws(() => releaseInfo(root), /Invalid/);
});
