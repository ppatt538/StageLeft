import assert from "node:assert/strict";
import test from "node:test";
import { CreateDeskObjectBody, UpdateDeskObjectBody } from "@workspace/api-zod";
import { extractPreviewImageUrl, fetchLinkPreviewImage, InvalidPreviewUrlError } from "../src/lib/link-preview";

test("create and update validators preserve arbitrary link payload fields and notes", () => {
  const payload = {
    url: "https://example.org/gifts",
    summary: "Ideas for the holidays",
    previewImageUrl: "https://images.example.org/preview.jpg",
  };
  const created = CreateDeskObjectBody.parse({
    title: "Christmas gifts",
    type: "link",
    notes: "Remember to compare prices.",
    payload,
  });
  assert.deepEqual(created.payload, payload);
  assert.equal(created.title, "Christmas gifts");
  assert.equal(created.notes, "Remember to compare prices.");

  const update = UpdateDeskObjectBody.parse({ payload });
  assert.deepEqual(update.payload, payload);
});

test("Open Graph image extraction supports relative and HTML-escaped URLs", () => {
  const html = '<meta property="og:image" content="/images/preview?a=1&amp;b=2">';
  assert.equal(
    extractPreviewImageUrl(html, "https://example.org/page"),
    "https://example.org/images/preview?a=1&b=2",
  );
});

test("Open Graph extraction ignores insecure and script URLs", () => {
  assert.equal(
    extractPreviewImageUrl('<meta property="og:image" content="http://images.example.org/preview.jpg">', "https://example.org"),
    null,
  );
  assert.equal(
    extractPreviewImageUrl('<meta property="og:image" content="javascript:alert(1)">', "https://example.org"),
    null,
  );
});

test("link preview fetch rejects non-public and non-web URLs before connecting", async () => {
  for (const url of [
    "http://127.0.0.1/private",
    "https://[::1]/private",
    "http://localhost/admin",
    "ftp://example.org/file",
    "https://user:pass@example.org/",
  ]) {
    await assert.rejects(fetchLinkPreviewImage(url), InvalidPreviewUrlError);
  }
});
