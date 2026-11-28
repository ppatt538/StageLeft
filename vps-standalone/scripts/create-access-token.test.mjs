import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, readFile, stat, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { createHash } from "node:crypto";
import { generateAccess } from "./create-access-token.mjs";

test("VPS setup writes private credentials, preserves configuration, and requires deliberate rotation", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "stageleft-access-test-"));
  const tokenFile = path.join(dir, "owner.token"), envFile = path.join(dir, "server.env");
  try {
    await writeFile(envFile, "PORT=4289\nOPENAI_MODEL=example-model\nSTAGELEFT_ACCESS_TOKEN_HASH=\nSESSION_SECRET=\n");
    const options = { tokenFile, envFile, origin: "https://stageleft.example.com" };
    await generateAccess(options);
    const token = (await readFile(tokenFile, "utf8")).trim();
    const config = await readFile(envFile, "utf8");
    assert.match(token, /^[A-Za-z0-9_-]{43}$/);
    assert(config.includes(createHash("sha256").update(token).digest("hex")));
    assert(!config.includes(token));
    assert(config.includes("PORT=4289"));
    assert(config.includes("OPENAI_MODEL=example-model"));
    assert.equal((await stat(tokenFile)).mode & 0o777, 0o600);
    assert.equal((await stat(envFile)).mode & 0o777, 0o600);
    await assert.rejects(generateAccess(options), /already exists/);
    await generateAccess({ ...options, rotate: true });
    assert.notEqual((await readFile(tokenFile, "utf8")).trim(), token);
    assert.notEqual(await readFile(envFile, "utf8"), config);
    await assert.rejects(generateAccess({ ...options, origin: "http://insecure.test" }), /HTTPS/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
