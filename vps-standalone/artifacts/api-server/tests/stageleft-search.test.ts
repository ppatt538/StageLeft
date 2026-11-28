import assert from "node:assert/strict";
import { test } from "node:test";
import {
  appendSearchResultsToNotes,
  enforceReplyIntent,
  isExplicitWebSearchRequest,
  isExplicitSearchCardUpdate,
  makeSearchNoteOperation,
  resolveStageleftReply,
  type SearchNoteOperation,
} from "../src/lib/stageleft-search";

const sourcedResults = {
  output_text: "Five gift ideas, including a throw blanket and an e-reader.",
  output: [{
    type: "message",
    content: [{
      type: "output_text",
      text: "Five gift ideas, including a throw blanket and an e-reader.",
      annotations: [{
        type: "url_citation",
        title: "Holiday gift guide",
        url: "https://example.com/gifts",
      }],
    }],
  }],
};

test("a successful live search automatically becomes a sourced note card", async () => {
  const reply = await resolveStageleftReply(
    "Search for the 5 best Christmas gifts",
    async () => ({
      message: "Would you like me to save these results?",
      ops: [],
      webSearch: false,
    }),
    async () => sourcedResults,
    () => assert.fail("unexpected search failure"),
  );

  assert.equal(reply.webSearch, true);
  assert.equal(reply.message, "I saved the sourced search results to a new note card.");
  assert.equal(reply.ops.length, 1);
  const operation = reply.ops[0] as SearchNoteOperation;
  assert.equal(operation.op, "create");
  assert.equal(operation.type, "note");
  assert.equal(operation.bucket, "today");
  assert.equal(operation.title, "Web search: Search for the 5 best Christmas gifts");
  assert.match(operation.notes, /Five gift ideas/);
  assert.match(operation.notes, /https:\/\/example\.com\/gifts/);
});

test("search results without verifiable citations do not create a card", async () => {
  const reply = await resolveStageleftReply(
    "Search for current gift ideas",
    async () => ({ message: "Searching.", ops: [], webSearch: true }),
    async () => ({ output_text: "Some uncited claims.", output: [] }),
    () => {},
  );

  assert.equal(reply.message, "I couldn't verify reliable results with source links just now. No cards were changed. Try a more specific place or date.");
  assert.deepEqual(reply.ops, []);
});

test("failed web searches do not create a card", async () => {
  const reply = await resolveStageleftReply(
    "Search for current gift ideas",
    async () => ({ message: "Searching.", ops: [], webSearch: true }),
    async () => { throw new Error("provider unavailable"); },
    (phase) => assert.equal(phase, "search"),
  );

  assert.match(reply.message, /No cards were changed/);
  assert.deepEqual(reply.ops, []);
});

test("a search explicitly directed to an existing card preserves only its update", async () => {
  const request = "Search for Christmas gifts and add the results to my Gift Ideas note";
  assert.equal(isExplicitSearchCardUpdate(request), true);

  const classified = enforceReplyIntent(request, {
    message: "Searching.",
    ops: [
      { op: "update", id: "gift-card" },
      { op: "delete", id: "other-card" },
    ],
    webSearch: false,
  });
  assert.equal(classified.webSearch, true);
  assert.deepEqual(classified.ops, [{ op: "update", id: "gift-card" }]);

  const reply = await resolveStageleftReply(
    request,
    async () => ({
      message: "Searching.",
      ops: [{ op: "update", id: "gift-card" }],
      webSearch: false,
    }),
    async () => sourcedResults,
    () => assert.fail("unexpected search failure"),
  );
  assert.deepEqual(reply.ops, [{ op: "update", id: "gift-card", notes: "" }]);
  assert.match(reply.searchResults ?? "", /https:\/\/example\.com\/gifts/);
});

test("a request to look up a personal note is not treated as a web search", () => {
  assert.equal(isExplicitWebSearchRequest("Look up my note about Christmas gifts"), false);
});

test("search results append to existing card notes without replacing them", () => {
  assert.equal(
    appendSearchResultsToNotes("Existing gift ideas", "New sourced results"),
    "Existing gift ideas\n\n---\n\nNew sourced results",
  );
  assert.equal(appendSearchResultsToNotes(null, "New sourced results"), "New sourced results");
});

test("search note titles and notes are bounded before database validation", () => {
  const operation = makeSearchNoteOperation("  Search   for gifts?  ", "x".repeat(200_100));
  assert.equal(operation.title, "Web search: Search for gifts");
  assert.equal(operation.notes.length, 200_000);
  assert.deepEqual(operation.payload, {});
});
