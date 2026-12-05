import assert from "node:assert/strict";
import { after, test } from "node:test";
import { randomBytes } from "node:crypto";
import express from "express";
import type { Server } from "node:http";
import { pool } from "@workspace/db";
import { createAccessRouter, createDeskAccess } from "../src/routes/access";
import { accessStore, type AccessStore, type StoredSession } from "../src/lib/access-store";
import {
  hashCredential, SESSION_COOKIE, SESSION_MS, type AccessConfig,
} from "../src/lib/access-config";

const origin = "https://stageleft.test";
const ownerToken = randomBytes(32).toString("base64url");
const initialConfig: AccessConfig = {
  tokenHash: hashCredential(ownerToken), generation: hashCredential("test-generation"),
  publicOrigin: origin, production: true,
};

function memoryStore() {
  const sessions = new Map<string, StoredSession>();
  const tokens = new Map<string, { id: string; scopes: string }>();
  let previewTokenHash: string | null = null;
  const store: AccessStore = {
    async getPreviewTokenHash() { return previewTokenHash; },
    async claimPreviewTokenHash(hash) {
      if (previewTokenHash) return false;
      previewTokenHash = hash;
      return true;
    },
    async findSession(id) { return sessions.get(id) ?? null; },
    async createSession(session) { sessions.set(session.idHash, session); },
    async deleteSession(id) { sessions.delete(id); },
    async pruneSessions() {
      for (const [id, session] of sessions) if (session.expiresAt.getTime() < Date.now()) sessions.delete(id);
    },
    async findApiToken(hash) { return tokens.get(hash) ?? null; },
    async touchApiToken() {},
  };
  return { store, sessions, tokens };
}

async function harness(run: (h: {
  request: (path: string, options?: RequestInit) => Promise<Response>;
  config: (c: AccessConfig | null) => void;
  testOrigin: { Origin: string };
}) => Promise<void>, store = memoryStore().store) {
  let config: AccessConfig | null = { ...initialConfig };
  const app = express();
  app.set("trust proxy", "loopback");
  app.use(express.json());
  app.use("/api", createAccessRouter(store, () => config));
  app.use("/api/stageleft", createDeskAccess(store, () => config), (_req, res) => res.json({ protected: true }));
  const server: Server = await new Promise((resolve) => {
    const listener = app.listen(0, "127.0.0.1", () => resolve(listener));
  });
  const address = server.address();
  assert(address && typeof address !== "string");
  const request = (route: string, options: RequestInit = {}) => {
    const headers = new Headers({
      Host: "stageleft.test", Origin: origin, "X-Forwarded-Proto": "https",
      "Content-Type": "application/json",
    });
    new Headers(options.headers).forEach((value, key) => headers.set(key, value));
    return fetch(`http://127.0.0.1:${address.port}${route}`, { ...options, headers });
  };
  try { await run({ request, config: (value) => { config = value; }, testOrigin: { Origin: `https://127.0.0.1:${address.port}` } }); }
  finally { await new Promise<void>((resolve) => server.close(() => resolve())); }
}

async function signIn(request: (path: string, options?: RequestInit) => Promise<Response>, token = ownerToken) {
  return request("/api/stageleft/login", { method: "POST", body: JSON.stringify({ password: token }) });
}
function cookie(response: Response) {
  const value = response.headers.get("set-cookie");
  assert(value);
  return value.split(";")[0]!;
}

test("unconfigured access fails closed and reports setup status", async () => {
  await harness(async ({ request, config }) => {
    config(null);
    assert.equal((await request("/api/stageleft/objects")).status, 503);
    assert.equal((await signIn(request)).status, 503);
    const status = await (await request("/api/stageleft/session")).json();
    assert.equal(status.configured, false);
    assert.equal(status.authenticated, false);
  });
});

test("preview first-run form accepts a fresh token, stores only its hash and signs in", async () => {
  const storeState = memoryStore();
  const previous = process.env.STAGELEFT_PREVIEW_SETUP;
  process.env.STAGELEFT_PREVIEW_SETUP = "true";
  try {
    await harness(async ({ request, config, testOrigin }) => {
      config(null);
      const sameOrigin = testOrigin;
      const token = randomBytes(32).toString("base64url");
      const response = await request("/api/stageleft/setup", {
        method: "POST", headers: sameOrigin, body: JSON.stringify({ password: token }),
      });
      assert.equal(response.status, 200, await response.clone().text());
      const body = await response.json();
      assert.equal(body.authenticated, true);
      assert(!JSON.stringify(body).includes(token));
      const status = await request("/api/stageleft/session", { headers: { ...sameOrigin, Cookie: cookie(response) } });
      assert.equal((await status.json()).authenticated, true);
      assert.equal((await request("/api/stageleft/setup", {
        method: "POST", headers: sameOrigin, body: JSON.stringify({ password: randomBytes(32).toString("base64url") }),
      })).status, 409);
      assert.equal((await request("/api/stageleft/objects", { headers: { ...sameOrigin, Cookie: cookie(response) } })).status, 200);
    }, storeState.store);
  } finally {
    if (previous === undefined) delete process.env.STAGELEFT_PREVIEW_SETUP;
    else process.env.STAGELEFT_PREVIEW_SETUP = previous;
  }
});

test("preview can generate an access token once without requiring entry, and never returns it again", async () => {
  const storeState = memoryStore();
  const previous = process.env.STAGELEFT_PREVIEW_SETUP;
  process.env.STAGELEFT_PREVIEW_SETUP = "true";
  try {
    await harness(async ({ request, config, testOrigin }) => {
      config(null);
      const sameOrigin = testOrigin;
      const response = await request("/api/stageleft/setup/generate", { method: "POST", headers: sameOrigin });
      assert.equal(response.status, 200);
      const body = await response.json();
      assert.equal(body.authenticated, true);
      assert.match(body.accessToken, /^[A-Za-z0-9_-]{43}$/);
      assert(!response.headers.get("set-cookie")?.includes(body.accessToken));
      assert.equal((await request("/api/stageleft/setup/generate", { method: "POST", headers: sameOrigin })).status, 409);
      const signIn = await request("/api/stageleft/login", {
        method: "POST", headers: sameOrigin, body: JSON.stringify({ password: body.accessToken }),
      });
      assert.equal(signIn.status, 200);
      assert.equal((await signIn.json()).accessToken, undefined);
    }, storeState.store);
  } finally {
    if (previous === undefined) delete process.env.STAGELEFT_PREVIEW_SETUP;
    else process.env.STAGELEFT_PREVIEW_SETUP = previous;
  }
});

test("all private route categories reject unauthenticated requests", async () => {
  await harness(async ({ request }) => {
    const paths = [
      ["GET", "/objects"], ["POST", "/objects"], ["PATCH", "/objects/test"], ["DELETE", "/objects/test"],
      ["POST", "/link-preview"],
      ["PUT", "/objects/reorder-today"], ["GET", "/messages"], ["POST", "/chat"], ["POST", "/upload"],
      ["GET", "/uploads/test.png"], ["POST", "/undo/test"], ["GET", "/tokens"], ["POST", "/tokens"], ["DELETE", "/tokens/test"],
    ];
    for (const [method, path] of paths) {
      const response = await request(`/api/stageleft${path}`, { method });
      assert.equal(response.status, 401, `${method} ${path}`);
    }
  });
});

test("login issues an opaque seven-day secure HttpOnly cookie and stores only its hash", async () => {
  const { store, sessions } = memoryStore();
  await harness(async ({ request }) => {
    const response = await signIn(request);
    assert.equal(response.status, 200);
    const header = response.headers.get("set-cookie")!;
    assert.match(header, /HttpOnly/i);
    assert.match(header, /Secure/i);
    assert.match(header, /SameSite=Strict/i);
    assert.match(header, /Path=\//i);
    assert.match(header, new RegExp(`Max-Age=${SESSION_MS / 1000}`));
    assert(!header.includes(ownerToken));
    const sidCookie = cookie(response);
    assert(sidCookie.startsWith(`${SESSION_COOKIE}=`));
    const sid = sidCookie.slice(sidCookie.indexOf("=") + 1);
    assert.equal(sessions.has(sid), false);
    assert.equal(sessions.has(hashCredential(sid)), true);
    const payload = await response.json();
    assert.equal(payload.authenticated, true);
    assert(!JSON.stringify(payload).includes(ownerToken));
    assert.equal((await request("/api/stageleft/objects", { headers: { Cookie: sidCookie } })).status, 200);
  }, store);
});

test("invalid credentials and cross-origin or non-HTTPS requests are rejected", async () => {
  await harness(async ({ request }) => {
    assert.equal((await signIn(request, "wrong-token")).status, 401);
    for (const headers of [
      { Origin: "https://attacker.test" }, { Origin: "null" }, { Origin: "" },
      { "X-Forwarded-Proto": "http" }, { "Sec-Fetch-Site": "cross-site" },
    ]) {
      const res = await request("/api/stageleft/login", {
        method: "POST", headers, body: JSON.stringify({ password: ownerToken }),
      });
      assert.equal(res.status, 403);
    }
    const sidCookie = cookie(await signIn(request));
    const badWrite = await request("/api/stageleft/objects", {
      method: "POST", headers: { Cookie: sidCookie, Origin: "https://attacker.test" },
    });
    assert.equal(badWrite.status, 403);
  });
});

test("expiry and token rotation invalidate old cookies; rotating token requires the new token", async () => {
  const { store, sessions } = memoryStore();
  await harness(async ({ request, config }) => {
    const first = cookie(await signIn(request));
    for (const session of sessions.values()) session.expiresAt = new Date(Date.now() - 1);
    assert.equal((await request("/api/stageleft/objects", { headers: { Cookie: first } })).status, 401);
    const second = cookie(await signIn(request));
    const nextToken = randomBytes(32).toString("base64url");
    config({ ...initialConfig, tokenHash: hashCredential(nextToken), generation: hashCredential("rotated") });
    assert.equal((await request("/api/stageleft/objects", { headers: { Cookie: second } })).status, 401);
    assert.equal((await signIn(request)).status, 401);
    assert.equal((await signIn(request, nextToken)).status, 200);
  }, store);
});

test("devices have separate sessions and logout revokes the server session", async () => {
  await harness(async ({ request }) => {
    const first = cookie(await signIn(request));
    const second = cookie(await signIn(request));
    assert.notEqual(first, second);
    assert.equal((await request("/api/stageleft/logout", { method: "POST", headers: { Cookie: first } })).status, 204);
    assert.equal((await request("/api/stageleft/objects", { headers: { Cookie: first } })).status, 401);
    assert.equal((await request("/api/stageleft/objects", { headers: { Cookie: second } })).status, 200);
  });
});

test("scoped agent tokens cannot manage credentials, including differently cased paths", async () => {
  const { store, tokens } = memoryStore();
  const read = randomBytes(32).toString("hex"), write = randomBytes(32).toString("hex");
  tokens.set(hashCredential(read), { id: "read", scopes: "read" });
  tokens.set(hashCredential(write), { id: "write", scopes: "read,write" });
  await harness(async ({ request }) => {
    const readHeaders = { Authorization: `Bearer ${read}` };
    const writeHeaders = { Authorization: `Bearer ${write}` };
    assert.equal((await request("/api/stageleft/objects", { headers: readHeaders })).status, 200);
    assert.equal((await request("/api/stageleft/chat", { method: "POST", headers: readHeaders })).status, 403);
    assert.equal((await request("/api/stageleft/chat", { method: "POST", headers: writeHeaders })).status, 200);
    for (const path of ["/tokens", "/Tokens", "/TOKENS/id"]) {
      assert.equal((await request(`/api/stageleft${path}`, { method: "POST", headers: writeHeaders })).status, 403);
    }
    assert.equal((await request("/api/stageleft/objects", { headers: { Authorization: `Bearer ${ownerToken}` } })).status, 401);
    tokens.delete(hashCredential(write));
    assert.equal((await request("/api/stageleft/objects", { headers: writeHeaders })).status, 401);
  }, store);
});

test("failed sign-in attempts are rate limited", async () => {
  await harness(async ({ request }) => {
    for (let i = 0; i < 10; i++) assert.equal((await signIn(request, "wrong")).status, 401);
    const blocked = await signIn(request, "wrong");
    assert.equal(blocked.status, 429);
    assert(blocked.headers.has("retry-after"));
  });
});

test("real PostgreSQL adapter persists and revokes a browser session without touching desk data", async () => {
  await harness(async ({ request }) => {
    const signedIn = await signIn(request);
    assert.equal(signedIn.status, 200);
    const browserCookie = cookie(signedIn);
    try {
      assert.equal((await request("/api/stageleft/objects", { headers: { Cookie: browserCookie } })).status, 200);
      const session = await request("/api/stageleft/session", { headers: { Cookie: browserCookie } });
      assert.equal((await session.json()).authenticated, true);
    } finally {
      assert.equal((await request("/api/stageleft/logout", { method: "POST", headers: { Cookie: browserCookie } })).status, 204);
    }
    assert.equal((await request("/api/stageleft/objects", { headers: { Cookie: browserCookie } })).status, 401);
  }, accessStore);
});

after(async () => { await pool.end(); });
