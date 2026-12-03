import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import type { Server } from "node:http";
import { test } from "node:test";
import express from "express";
import { pool } from "@workspace/db";
import { createDeskAccess } from "../src/routes/access";
import type { AccessStore } from "../src/lib/access-store";
import { hashCredential } from "../src/lib/access-config";
import { initialCardPayload, validateTaskFields } from "../src/lib/agent-tasks";
import router from "../src/routes/stageleft";

test("agent task payloads have independent responses and validated workflow states", () => {
  assert.deepEqual(initialCardPayload("agent_task", {}), { response: "" });
  assert.deepEqual(initialCardPayload("agent_task", { response: "**Result**" }), { response: "**Result**" });
  assert.deepEqual(initialCardPayload("note", {}), {});
  for (const status of ["active", "ready_for_review", "done", "on_hold", "discarded"]) {
    assert.doesNotThrow(() => validateTaskFields("agent_task", status, {}));
  }
  assert.throws(() => validateTaskFields("agent_task", "snoozed", {}));
  assert.throws(() => validateTaskFields("note", "ready_for_review", {}));
  assert.throws(() => validateTaskFields("note", "on_hold", {}));
  assert.throws(() => validateTaskFields("agent_task", undefined, { response: 42 }));
  assert.throws(() => validateTaskFields("agent_task", undefined, { response: "x".repeat(200_001) }));
  assert.throws(() => validateTaskFields("agent_task", "done", { response: "Invented reply" }, true));
  assert.doesNotThrow(() => validateTaskFields("agent_task", "on_hold", {}, true));
});

test("scoped agent API supports task creation, independent edits, filtering, persistence and deletion", async () => {
  // An isolated schema in this test process prevents rollover, writes or cleanup
  // from touching any of the owner's existing cards or authentication records.
  const schema = `agent_tasks_test_${randomUUID().replaceAll("-", "")}`;
  const connection = await pool.connect();
  try {
    await connection.query(`CREATE SCHEMA "${schema}"`);
    await connection.query(`SET search_path TO "${schema}"`);
    await connection.query(readFileSync(new URL("../../../deploy/schema.sql", import.meta.url), "utf8"));
    pool.options.options = `${pool.options.options ?? ""} -c search_path=${schema}`.trim();
  } finally {
    connection.release(true);
  }
  const writer = randomBytes(32).toString("hex");
  const reader = randomBytes(32).toString("hex");
  const store: AccessStore = {
    async getPreviewTokenHash() { return null; },
    async claimPreviewTokenHash() { return false; },
    async findSession() { return null; },
    async createSession() {},
    async deleteSession() {},
    async pruneSessions() {},
    async findApiToken(hash) {
      if (hash === hashCredential(writer)) return { id: "fixture-writer", scopes: "read,write" };
      if (hash === hashCredential(reader)) return { id: "fixture-reader", scopes: "read" };
      return null;
    },
    async touchApiToken() {},
  };
  const app = express();
  app.set("trust proxy", "loopback");
  app.use(express.json({ limit: "1mb" }));
  app.use("/api/stageleft", createDeskAccess(store, () => ({
    tokenHash: hashCredential(randomBytes(32).toString("hex")),
    generation: "isolated-test", production: true, publicOrigin: "https://stageleft.test",
  })));
  app.use("/api", router);
  const server: Server = await new Promise((resolve) => {
    const listener = app.listen(0, "127.0.0.1", () => resolve(listener));
  });
  const address = server.address();
  assert(address && typeof address !== "string");
  const request = async (path: string, method = "GET", body?: unknown, token: string | null = writer) => {
    const response = await fetch(`http://127.0.0.1:${address.port}/api/stageleft${path}`, {
      method,
      headers: {
        "Content-Type": "application/json",
        "X-Forwarded-Proto": "https",
        Origin: "https://stageleft.test",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    return { status: response.status, body: await response.json() };
  };
  try {
    assert.equal((await request("/objects?type=agent_task", "GET", undefined, null)).status, 401);
    const createBody = { type: "agent_task", title: "Investigate backup health", notes: "Check request needle", bucket: "today" };
    assert.equal((await request("/objects", "POST", createBody, reader)).status, 403);
    const created = await request("/objects", "POST", createBody);
    assert.equal(created.status, 201);
    const id = created.body.id;
    assert.equal(created.body.type, "agent_task");
    assert.equal(created.body.status, "active");
    assert.equal(created.body.notes, createBody.notes);
    assert.equal(created.body.payload.response, "");

    const replied = await request(`/objects/${id}`, "PATCH", {
      payload: { response: "## Backup report\nResponse needle is searchable." }, status: "ready_for_review",
    });
    assert.equal(replied.status, 200);
    assert.equal(replied.body.notes, createBody.notes);
    assert.equal(replied.body.completed_at, null);
    assert.equal(replied.body.status, "ready_for_review");
    const edited = await request(`/objects/${id}`, "PATCH", { notes: "Please also inspect retention." });
    assert.equal(edited.body.payload.response, replied.body.payload.response);

    // Both writers send field-level patches; response and owner request survive
    // regardless of their transaction ordering.
    const results = await Promise.all([
      request(`/objects/${id}`, "PATCH", { notes: "Final owner request" }),
      request(`/objects/${id}`, "PATCH", { payload: { response: "Final agent response needle" } }),
    ]);
    assert(results.every((result) => result.status === 200));
    const persisted = await request(`/objects/${id}`, "GET", undefined, reader);
    assert.equal(persisted.body.notes, "Final owner request");
    assert.equal(persisted.body.payload.response, "Final agent response needle");

    const complete = await request(`/objects/${id}`, "PATCH", { status: "done" });
    assert.equal(complete.status, 200);
    assert(complete.body.completed_at);
    for (const status of ["on_hold", "active", "ready_for_review"]) {
      const changed = await request(`/objects/${id}`, "PATCH", { status });
      assert.equal(changed.status, 200);
      assert.equal(changed.body.status, status);
      assert.equal(changed.body.completed_at, null);
      assert.equal(changed.body.notes, "Final owner request");
      assert.equal(changed.body.payload.response, "Final agent response needle");
    }
    const filtered = await request("/objects?bucket=all&type=agent_task&status=ready_for_review", "GET", undefined, reader);
    assert.equal(filtered.status, 200);
    assert.deepEqual(filtered.body.map((card: { id: string }) => card.id), [id]);
    assert.equal((await request("/objects?type=agent_task&status=on_hold")).body.length, 0);
    assert.equal((await request("/objects?q=response%20needle")).body[0].id, id);
    assert.equal((await request("/objects?q=Final%20owner%20request")).body[0].id, id);
    assert.equal((await request("/objects?status=not-a-status")).status, 400);
    assert.equal((await request(`/objects/${id}`, "PATCH", { status: "snoozed" })).status, 400);
    assert.equal((await request(`/objects/${id}`, "PATCH", { payload: { response: 42 } })).status, 400);
    assert.equal((await request(`/objects/${id}`, "PATCH", { payload: { response: "x".repeat(200_001) } })).status, 400);
    assert.equal((await request(`/objects/${id}`, "PATCH", { payload: { response: "" } })).body.payload.response, "");
    assert.equal((await request(`/objects/${id}`)).body.notes, "Final owner request");
    const note = await request("/objects", "POST", { type: "note", title: "Ordinary note", notes: "Still supported" });
    assert.equal(note.status, 201);
    assert.equal((await request(`/objects/${note.body.id}`, "PATCH", { status: "on_hold" })).status, 400);
    assert.equal((await request(`/objects/${note.body.id}`, "PATCH", { status: "done" })).status, 200);
    assert.equal((await request(`/objects/${id}`, "DELETE")).status, 200);
    assert.equal((await request("/objects?type=agent_task")).body.length, 0);
    assert.equal((await request(`/objects/${id}`)).body.status, "discarded");
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await pool.query(`DROP SCHEMA "${schema}" CASCADE`);
    await pool.end();
  }
});
