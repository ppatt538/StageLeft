// Checks the built release without access to this workspace's node_modules.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { randomBytes, createHash } from "node:crypto";
import { createRequire } from "node:module";
import { cp, mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
// Hidden release directories must work too (Express rejects hidden ancestors
// when sendFile receives an absolute filename without an explicit root).
const temp = await mkdtemp(path.join(os.tmpdir(), ".stageleft-release-test-"));
// Only the test harness uses workspace dependencies; the release runs isolated.
const { Client } = createRequire(path.join(root, "lib/db/package.json"))("pg");
const token = randomBytes(32).toString("base64url");
const origin = "https://stageleft.test";
const listener = createServer();
await new Promise((resolve) => listener.listen(0, "127.0.0.1", resolve));
const port = listener.address().port;
await new Promise((resolve) => listener.close(resolve));
let child, uploadedMedia, createdLinkId, output = "";
try {
  await cp(path.join(root, "generated-artifacts/stageleft-vps"), temp, { recursive: true });
  child = spawn(process.execPath, [path.join(temp, "server/index.mjs")], {
    cwd: temp,
    env: {
      ...process.env, NODE_ENV: "production", NODE_PATH: "",
      HOST: "127.0.0.1", PORT: String(port),
      STAGELEFT_PUBLIC_DIR: path.join(temp, "public"),
      STAGELEFT_UPLOAD_DIR: path.join(temp, "uploads"),
      STAGELEFT_ACCESS_TOKEN: "",
      STAGELEFT_ACCESS_TOKEN_HASH: createHash("sha256").update(token).digest("hex"),
      SESSION_SECRET: randomBytes(48).toString("base64url"),
      STAGELEFT_PUBLIC_ORIGIN: origin,
    }, stdio: ["ignore", "pipe", "pipe"],
  });
  child.stdout.on("data", (data) => { output = (output + data).slice(-4000); });
  child.stderr.on("data", (data) => { output = (output + data).slice(-4000); });
  const request = (route, options = {}) => fetch(`http://127.0.0.1:${port}${route}`, {
    ...options,
    headers: {
      Host: "stageleft.test", Origin: origin, "X-Forwarded-Proto": "https",
      ...(options.body instanceof FormData ? {} : { "Content-Type": "application/json" }),
      ...options.headers,
    },
  });
  let ready = false;
  for (let attempt = 0; attempt < 100; attempt++) {
    if (child.exitCode !== null) throw new Error("Release server exited before startup.");
    try {
      ready = (await request("/api/healthz")).status === 200;
      if (ready) break;
    } catch {}
    await delay(50);
  }
  assert(ready, "Release server did not become ready");
  for (const route of ["/", "/__smoke_spa_route"]) {
    const page = await request(route);
    assert.equal(page.status, 200, `Frontend route ${route} should return the SPA shell`);
    assert.match(await page.text(), /Stage/i);
  }
  assert.equal((await request("/api/stageleft/objects")).status, 401);
  assert.equal((await request("/api/stageleft/uploads/not-public.png")).status, 401);
  assert.equal((await request("/api/stageleft/link-preview", {
    method: "POST", body: JSON.stringify({ url: "http://127.0.0.1/private" }),
  })).status, 401);
  const login = await request("/api/stageleft/login", {
    method: "POST", body: JSON.stringify({ password: token }),
  });
  assert.equal(login.status, 200);
  const cookie = login.headers.get("set-cookie")?.split(";")[0];
  assert(cookie);
  try {
    const objects = await request("/api/stageleft/objects", { headers: { Cookie: cookie } });
    assert.equal(objects.status, 200);
    assert(Array.isArray(await objects.json()));
    const link = await request("/api/stageleft/objects", {
      method: "POST",
      headers: { Cookie: cookie },
      body: JSON.stringify({
        title: "Release smoke link",
        type: "link",
        notes: "Keep this note.",
        payload: { url: "https://example.org/page", summary: "Link summary" },
      }),
    });
    assert.equal(link.status, 201, "Link creation should succeed");
    const createdLink = await link.json();
    createdLinkId = createdLink.id;
    assert.equal(createdLink.title, "Release smoke link");
    assert.equal(createdLink.notes, "Keep this note.");
    assert.deepEqual(createdLink.payload, { url: "https://example.org/page", summary: "Link summary" });
    const updatedLink = await request(`/api/stageleft/objects/${createdLinkId}`, {
      method: "PATCH",
      headers: { Cookie: cookie },
      body: JSON.stringify({
        title: "Updated smoke link",
        notes: "**Updated** notes",
        payload: { url: "https://example.org/updated" },
      }),
    });
    assert.equal(updatedLink.status, 200);
    const reopenedLink = await request(`/api/stageleft/objects/${createdLinkId}`, { headers: { Cookie: cookie } });
    assert.equal(reopenedLink.status, 200);
    const persistedLink = await reopenedLink.json();
    assert.equal(persistedLink.title, "Updated smoke link");
    assert.equal(persistedLink.notes, "**Updated** notes");
    assert.deepEqual(persistedLink.payload, { url: "https://example.org/updated", summary: "Link summary" });
    const linkPreview = await request("/api/stageleft/link-preview", {
      method: "POST",
      headers: { Cookie: cookie },
      body: JSON.stringify({ url: "http://127.0.0.1/private" }),
    });
    assert.equal(linkPreview.status, 400, "Private link preview targets must be rejected");
    const image = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aGZkAAAAASUVORK5CYII=",
      "base64",
    );
    const form = new FormData();
    form.append("file", new Blob([image], { type: "image/png" }), "release-smoke.png");
    const upload = await request("/api/stageleft/upload", {
      method: "POST", headers: { Cookie: cookie }, body: form,
    });
    assert.equal(upload.status, 200, "Authenticated image upload should succeed");
    uploadedMedia = await upload.json();
    assert.match(uploadedMedia.id, /^[a-f0-9-]{36}$/);
    assert.match(uploadedMedia.url, /^\/api\/stageleft\/uploads\/[a-f0-9-]{36}\.png$/);
    assert.equal((await request(uploadedMedia.url)).status, 401, "Images must remain private");
    const fetched = await request(uploadedMedia.url, { headers: { Cookie: cookie } });
    assert.equal(fetched.status, 200, "Authenticated uploaded image fetch should succeed");
    assert.match(fetched.headers.get("content-type") ?? "", /^image\/png\b/);
    assert.equal(fetched.headers.get("cache-control"), "private, no-store");
    assert.deepEqual(Buffer.from(await fetched.arrayBuffer()), image, "Image bytes must round-trip unchanged");
    assert.equal((await request("/api/stageleft/uploads/00000000-0000-0000-0000-000000000000.png", {
      headers: { Cookie: cookie },
    })).status, 404, "Missing images should return 404");
  } finally {
    const logout = await request("/api/stageleft/logout", { method: "POST", headers: { Cookie: cookie } });
    assert.equal(logout.status, 204);
  }
  assert.equal((await request("/api/stageleft/objects", { headers: { Cookie: cookie } })).status, 401);
  assert.equal((await request(uploadedMedia.url, { headers: { Cookie: cookie } })).status, 401);
  process.stdout.write("VPS release passed: startup, login, link data round-trip, public-only link previews, image upload/fetch and logout.\n");
} catch (error) {
  process.stderr.write(`${error.message}\n${output}\n`);
  process.exitCode = 1;
} finally {
  if (child && child.exitCode === null) {
    child.kill("SIGTERM");
    await Promise.race([new Promise((resolve) => child.once("exit", resolve)), delay(2000)]);
    if (child.exitCode === null) child.kill("SIGKILL");
  }
  if ((uploadedMedia?.id && uploadedMedia?.url) || createdLinkId) {
    const client = new Client({ connectionString: process.env.DATABASE_URL });
    try {
      await client.connect();
      if (createdLinkId) {
        // Delete only the uniquely identified card created by this test.
        await client.query("DELETE FROM daydesk_objects WHERE id = $1", [createdLinkId]);
      }
      if (uploadedMedia?.id && uploadedMedia?.url) {
        // Delete only the media row created by this test, never existing user data.
        await client.query("DELETE FROM daydesk_media WHERE id = $1 AND url = $2", [
          uploadedMedia.id, uploadedMedia.url,
        ]);
      }
    } catch {
      process.stderr.write("Failed to clean up the smoke test's temporary records.\n");
      process.exitCode = 1;
    } finally {
      await client.end();
    }
  }
  await rm(temp, { recursive: true, force: true });
}
