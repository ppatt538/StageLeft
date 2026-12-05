// Checks the built release without access to this workspace's node_modules.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { randomBytes, createHash } from "node:crypto";
import { cp, mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const temp = await mkdtemp(path.join(os.tmpdir(), "stageleft-release-test-"));
const token = randomBytes(32).toString("base64url");
const origin = "https://stageleft.test";
const listener = createServer();
await new Promise((resolve) => listener.listen(0, "127.0.0.1", resolve));
const port = listener.address().port;
await new Promise((resolve) => listener.close(resolve));
let child, output = "";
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
      "Content-Type": "application/json", ...options.headers,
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
  } finally {
    const logout = await request("/api/stageleft/logout", { method: "POST", headers: { Cookie: cookie } });
    assert.equal(logout.status, 204);
  }
  assert.equal((await request("/api/stageleft/objects", { headers: { Cookie: cookie } })).status, 401);
  process.stdout.write("VPS release passed: standalone Node startup, frontend, login, private-route guards, database read and logout.\n");
} catch (error) {
  process.stderr.write(`${error.message}\n${output}\n`);
  process.exitCode = 1;
} finally {
  if (child && child.exitCode === null) {
    child.kill("SIGTERM");
    await Promise.race([new Promise((resolve) => child.once("exit", resolve)), delay(2000)]);
    if (child.exitCode === null) child.kill("SIGKILL");
  }
  await rm(temp, { recursive: true, force: true });
}
