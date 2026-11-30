import assert from "node:assert/strict";
import { after, test } from "node:test";
import { randomUUID } from "node:crypto";
import express from "express";
import type { Server } from "node:http";
import { eq, inArray } from "drizzle-orm";
import { db, pool, daydeskObjects, daydeskMessages, daydeskUndoLog } from "@workspace/db";
import { getOpenAI } from "../src/lib/ai";
import stageleftRouter from "../src/routes/stageleft";

test("chat uses bounded daily context on both AI paths and prevents incomplete or stale card writes", async () => {
  const marker = `context-test-${randomUUID()}`;
  const oldMessageId = randomUUID();
  const cardId = randomUUID();
  const messagesToDelete = new Set([oldMessageId]);
  const cardsToDelete = new Set([cardId]);
  const requests: string[] = [];
  const client = getOpenAI();
  const originalClassify = client.chat.completions.create;
  const originalSearch = client.responses.create;
  let mode: "search" | "partial" | "stale" = "search";
  const capturedDialogue: { role: string; content: string }[][] = [];
  let providerCalls = 0;
  client.chat.completions.create = (async (params: { messages: { role: string; content: string }[] }) => {
    providerCalls++;
    capturedDialogue.push(params.messages.filter((m) => m.role !== "system"));
    if (mode === "stale") await db.update(daydeskObjects).set({ notes: "Concurrent edit must survive" }).where(eq(daydeskObjects.id, cardId));
    return { choices: [{ message: { content: JSON.stringify(mode === "search"
      ? { message: "Searching.", ops: [], webSearch: true }
      : { message: "Updated.", ops: [{ op: "update", id: cardId, notes: "Unsafe replacement" }], webSearch: false }) } }] };
  }) as typeof originalClassify;
  client.responses.create = (async (params: { input: { role: string; content: string }[] }) => {
    providerCalls++;
    capturedDialogue.push(params.input);
    return {
      output_text: "Verified fixture results",
      output: [{ type: "message", content: [{
        type: "output_text", text: "Verified fixture results",
        annotations: [{ type: "url_citation", title: "Fixture", url: "https://example.com/source" }],
      }] }],
    };
  }) as typeof originalSearch;
  const app = express();
  app.use(express.json());
  // Isolated test server; production authentication wiring is unchanged.
  app.use("/api", stageleftRouter);
  const server: Server = await new Promise((resolve) => {
    const listener = app.listen(0, "127.0.0.1", () => resolve(listener));
  });
  const address = server.address();
  assert(address && typeof address !== "string");
  async function send(message: string) {
    requests.push(message);
    const response = await fetch(`http://127.0.0.1:${address.port}/api/stageleft/chat`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ message, timeZone: "UTC" }),
    });
    const body = await response.json();
    if (body.message?.id) messagesToDelete.add(body.message.id);
    for (const object of body.objectsChanged ?? []) cardsToDelete.add(object.id);
    return { response, body };
  }
  try {
    await db.insert(daydeskMessages).values({
      id: oldMessageId, role: "user", content: `${marker}-old-day`,
      created_at: "2020-01-01T00:00:00.000Z",
    });
    await db.insert(daydeskObjects).values({
      id: cardId, type: "note", title: marker, bucket: "today", status: "active",
      payload: "{}", notes: "x".repeat(60_000), tags: "[]", source: "{}",
      search_text: marker, created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(), last_touched_at: new Date().toISOString(),
    });

    const searched = await send(`Search for ${marker}`);
    assert.equal(searched.response.status, 200);
    assert.equal(searched.body.objectsChanged.length, 1);
    assert.deepEqual(capturedDialogue[0], capturedDialogue[1]);
    assert(capturedDialogue.every((history) => history.length <= 10));
    assert(capturedDialogue.every((history) => !history.some((m) => m.content === `${marker}-old-day`)));
    assert.equal(capturedDialogue[0].at(-1)?.content, `Search for ${marker}`);
    const [oldMessage] = await db.select().from(daydeskMessages).where(eq(daydeskMessages.id, oldMessageId));
    assert(oldMessage, "Daily context reset must not delete old stored messages");

    mode = "partial";
    const blocked = await send(`Update ${marker} note`);
    assert.equal(blocked.response.status, 200);
    assert.deepEqual(blocked.body.objectsChanged, []);
    assert.match(blocked.body.message.content, /wasn't fully available/);
    const [bigCard] = await db.select().from(daydeskObjects).where(eq(daydeskObjects.id, cardId));
    assert.equal(bigCard.notes?.length, 60_000);

    await db.update(daydeskObjects).set({ notes: "Complete small note" }).where(eq(daydeskObjects.id, cardId));
    mode = "stale";
    const stale = await send(`Update ${marker} note again`);
    assert.equal(stale.response.status, 200);
    assert.deepEqual(stale.body.objectsChanged, []);
    assert.match(stale.body.message.content, /edited while I was responding/);
    const [changedCard] = await db.select().from(daydeskObjects).where(eq(daydeskObjects.id, cardId));
    assert.equal(changedCard.notes, "Concurrent edit must survive");

    const callsBeforeOversize = providerCalls;
    const oversized = await send(`${marker}${"z".repeat(15_000)}`);
    assert.equal(oversized.response.status, 413);
    assert.equal(providerCalls, callsBeforeOversize);
    assert.match(oversized.body.error, /Nothing was sent/);
  } finally {
    client.chat.completions.create = originalClassify;
    client.responses.create = originalSearch;
    await new Promise<void>((resolve) => server.close(() => resolve()));
    const users = await db.select({ id: daydeskMessages.id }).from(daydeskMessages)
      .where(inArray(daydeskMessages.content, requests));
    for (const row of users) messagesToDelete.add(row.id);
    await db.delete(daydeskUndoLog).where(inArray(daydeskUndoLog.object_id, [...cardsToDelete]));
    await db.delete(daydeskObjects).where(inArray(daydeskObjects.id, [...cardsToDelete]));
    await db.delete(daydeskMessages).where(inArray(daydeskMessages.id, [...messagesToDelete]));
  }
});

after(async () => { await pool.end(); });
