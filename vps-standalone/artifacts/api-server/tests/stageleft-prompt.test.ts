import assert from "node:assert/strict";
import { after, test } from "node:test";
import { randomBytes } from "node:crypto";
import express from "express";
import cookieParser from "cookie-parser";
import type { Server } from "node:http";
import { pool } from "@workspace/db";
import { accessStore } from "../src/lib/access-store";
import { hashCredential, SESSION_COOKIE } from "../src/lib/access-config";
import { DEFAULT_SYSTEM_PROMPT, getStageleftSystemPrompt, saveStageleftSystemPrompt } from "../src/lib/stageleft-prompt";
import { createDeskAccess } from "../src/routes/access";
import stageleftRouter from "../src/routes/stageleft";

const origin = "https://stageleft.test";
const config = {
  tokenHash: hashCredential(randomBytes(32).toString("hex")),
  generation: hashCredential("stageleft-prompt-test"),
  publicOrigin: origin,
  production: true,
};

test("settings API persists a custom prompt, returns it on read, and restores the exact default", async () => {
  const originalPrompt = await getStageleftSystemPrompt();
  const sid = randomBytes(32).toString("base64url");
  const sessionHash = hashCredential(sid);
  await accessStore.createSession({
    idHash: sessionHash,
    generation: config.generation,
    expiresAt: new Date(Date.now() + 60_000),
  });

  const app = express();
  app.set("trust proxy", "loopback");
  app.use(cookieParser());
  app.use(express.json());
  app.use("/api/stageleft", createDeskAccess(accessStore, () => config));
  app.use("/api", stageleftRouter);
  const server: Server = await new Promise((resolve) => {
    const listener = app.listen(0, "127.0.0.1", () => resolve(listener));
  });
  const address = server.address();
  assert(address && typeof address !== "string");
  const request = (method: string, body?: unknown) => fetch(`http://127.0.0.1:${address.port}/api/stageleft/settings`, {
    method,
    headers: {
      Host: "stageleft.test", Origin: origin, "X-Forwarded-Proto": "https",
      Cookie: `${SESSION_COOKIE}=${sid}`, "Content-Type": "application/json",
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });

  try {
    const initialResponse = await request("GET");
    assert.equal(initialResponse.status, 200);
    const initial = await initialResponse.json();
    assert.equal(initial.systemPrompt, originalPrompt);
    assert.equal(initial.defaultSystemPrompt, DEFAULT_SYSTEM_PROMPT);

    const custom = "You are a concise planning assistant. Use short bullet points.";
    const savedResponse = await request("PUT", { systemPrompt: custom });
    assert.equal(savedResponse.status, 200);
    const saved = await savedResponse.json();
    assert.equal(saved.systemPrompt, custom);
    assert.equal(saved.customized, true);

    const reloaded = await request("GET");
    assert.equal((await reloaded.json()).systemPrompt, custom);

    assert.equal((await request("PUT", { systemPrompt: "" })).status, 400);
    const resetResponse = await request("PUT", { systemPrompt: null });
    assert.equal(resetResponse.status, 200);
    const reset = await resetResponse.json();
    assert.equal(reset.systemPrompt, DEFAULT_SYSTEM_PROMPT);
    assert.equal(reset.customized, false);
  } finally {
    if (originalPrompt === DEFAULT_SYSTEM_PROMPT) await saveStageleftSystemPrompt(null);
    else await saveStageleftSystemPrompt(originalPrompt);
    await accessStore.deleteSession(sessionHash);
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

after(async () => { await pool.end(); });
