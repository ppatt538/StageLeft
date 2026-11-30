import assert from "node:assert/strict";
import { test } from "node:test";
import {
  boundedDailyHistory, boundedCardContext, CONTEXT_LIMITS, currentMessageFits,
  contextAllowsOperations, serializedBytes, snapshotStillMatches, type CardSnapshot,
} from "../src/lib/stageleft-context";

const current = (created_at: string, content = "Current request") => ({
  id: "current", role: "user", content, created_at,
});
const row = (id: string, content: string, created_at: string, role = "user") => ({ id, role, content, created_at });
const card = (id: string, title: string, notes = "Small note"): CardSnapshot => ({
  id, title, notes, type: "note", bucket: "today", status: "active",
  payload: "{}", updated_at: "2026-11-30T10:00:00.000Z",
});

test("local midnight resets context without mutating the stored history input", () => {
  const now = new Date("2026-12-01T05:01:00.000Z");
  const history = [
    row("yesterday", "Old day", "2026-12-01T04:59:00.000Z"),
    row("today", "New day", "2026-12-01T05:00:00.000Z"),
  ];
  const original = structuredClone(history);
  const result = boundedDailyHistory(history, current(now.toISOString()), now, "America/New_York");
  assert.deepEqual(result.map((m) => m.content), ["New day", "Current request"]);
  assert.deepEqual(history, original);
});

test("invalid or missing timezone deterministically falls back to UTC", () => {
  const now = new Date("2026-12-01T00:01:00.000Z");
  const history = [row("old", "Yesterday", "2026-11-30T23:59:00.000Z")];
  for (const zone of [undefined, "Not/A_Timezone"]) {
    assert.deepEqual(boundedDailyHistory(history, current(now.toISOString()), now, zone), [
      { role: "user", content: "Current request" },
    ]);
  }
});

test("a 25-hour daylight saving day retains messages from the same local date", () => {
  const now = new Date("2026-11-02T04:55:00.000Z");
  const history = [row("morning", "Same local day", "2026-11-01T04:05:00.000Z")];
  assert.equal(boundedDailyHistory(history, current(now.toISOString()), now, "America/New_York").length, 2);
});

test("context has no more than ten messages including the latest request exactly once", () => {
  const now = new Date("2026-11-30T12:00:00.000Z");
  const history = Array.from({ length: 20 }, (_, i) =>
    row(String(i), String(i), new Date(now.getTime() - (20 - i) * 1000).toISOString()));
  history.push(current(now.toISOString()));
  const result = boundedDailyHistory(history, current(now.toISOString()), now, "UTC");
  assert.equal(result.length, 10);
  assert.equal(result.at(-1)?.content, "Current request");
  assert.equal(result.filter((m) => m.content === "Current request").length, 1);
});

test("long prior replies are omitted, not truncated, and the newest request remains intact", () => {
  const now = new Date("2026-11-30T12:00:00.000Z");
  const latest = current(now.toISOString(), "A".repeat(10_000));
  const history = [
    row("large", "X".repeat(40_000), "2026-11-30T11:00:00.000Z", "assistant"),
  ];
  const result = boundedDailyHistory(history, latest, now, "UTC");
  assert.equal(result.at(-1)?.content, latest.content);
  assert(serializedBytes(result) <= CONTEXT_LIMITS.dialogueBytes);
  assert.equal(result.length, 1);
});

test("oversized current requests are explicitly rejected rather than shortened", () => {
  assert.equal(currentMessageFits("x".repeat(12_000)), false);
  assert.equal(currentMessageFits("😀".repeat(4000)), false);
  assert.equal(currentMessageFits('"'.repeat(7000)), false);
  const now = new Date();
  assert.throws(() => boundedDailyHistory([], current(now.toISOString(), "x".repeat(20_000)), now), /budget/);
});

test("future, invalid timestamps and orphaned assistant replies are not reused", () => {
  const now = new Date("2026-11-30T12:00:00.000Z");
  const result = boundedDailyHistory([
    row("future", "Future", "2026-12-01T12:00:00.000Z"),
    row("invalid", "Invalid", "bad date"),
    row("orphan", "Orphaned reply", "2026-11-30T11:59:00.000Z", "assistant"),
  ], current(now.toISOString()), now);
  assert.deepEqual(result, [{ role: "user", content: "Current request" }]);
});

test("oversized cards are marked incomplete and cannot be changed through AI", () => {
  const context = boundedCardContext([card("big", "Long note", "x".repeat(60_000))], "Long note");
  const rendered = JSON.parse(context.text);
  assert.equal(rendered.cards[0].editable, false);
  assert.deepEqual(rendered.cards[0].omittedFields, ["notes", "payload"]);
  assert.equal(context.complete.size, 0);
  for (const op of ["update", "delete", "move"]) {
    assert.equal(contextAllowsOperations([{ op, id: "big", notes: "replacement" }], context.complete), false);
    assert.equal(contextAllowsOperations([{ op, id: "unseen" }], context.complete), false);
  }
  assert.equal(contextAllowsOperations([{ op: "create" }], context.complete), true);
});

test("relevant cards come first, both serialized budgets and card counts are enforced", () => {
  const rows = Array.from({ length: 100 }, (_, i) => card(String(i), `Card ${i}`, "z".repeat(1500)));
  rows[90] = card("90", "Christmas gifts");
  const context = boundedCardContext(rows, "Update Christmas gifts", 150);
  assert(Buffer.byteLength(context.text, "utf8") <= CONTEXT_LIMITS.cardBytes);
  const rendered = JSON.parse(context.text);
  assert(rendered.cards.length <= CONTEXT_LIMITS.cards);
  assert.equal(rendered.cards[0].id, "90");
  assert.equal(rendered.omittedCards, 150 - rendered.cards.length);
  assert.equal(context.complete.get("90")?.notes, "Small note");
});

test("complete context retains all checklist items rather than pretending a shortened list is complete", () => {
  const checklist = { ...card("list", "Shopping"), type: "checklist",
    payload: JSON.stringify({ items: Array.from({ length: 25 }, (_, i) => ({ id: String(i), text: `Item ${i}`, done: false })) }) };
  const context = boundedCardContext([checklist], "Shopping");
  assert.equal(JSON.parse(context.text).cards[0].payload.items.length, 25);
  assert.equal(contextAllowsOperations([{ op: "update", id: "list" }], context.complete), true);
});

test("concurrent content, status, and payload edits invalidate the model snapshot", () => {
  const original = card("one", "Note");
  assert.equal(snapshotStillMatches(original, { ...original }), true);
  for (const changes of [{ notes: "Edited" }, { payload: '{"items":[]}' }, { status: "discarded" }, { updated_at: "new" }]) {
    assert.equal(snapshotStillMatches(original, { ...original, ...changes }), false);
  }
});
