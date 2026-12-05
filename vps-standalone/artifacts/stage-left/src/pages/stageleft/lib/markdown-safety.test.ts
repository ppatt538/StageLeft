import assert from 'node:assert/strict';
import test from 'node:test';
import { MarkdownManager } from '@tiptap/markdown';
import { safeImageUrl } from './markdown-safety';
import { richTextNoteExtensions } from './rich-text-note-extensions';
import { markdownSanitizeSchema } from './markdown-sanitize-schema';

test('image URLs allow HTTPS and server-issued upload paths only', () => {
  assert.equal(safeImageUrl('https://images.example/photo.png'), 'https://images.example/photo.png');
  assert.equal(
    safeImageUrl('/api/stageleft/uploads/00000000-0000-0000-0000-000000000000.png'),
    '/api/stageleft/uploads/00000000-0000-0000-0000-000000000000.png',
  );
  assert.equal(safeImageUrl('http://images.example/photo.png'), undefined);
  assert.equal(safeImageUrl('data:image/png;base64,AAAA'), undefined);
  assert.equal(safeImageUrl('/uploads/photo.png'), undefined);
  assert.equal(safeImageUrl('/api/stageleft/uploads/../../private.png'), undefined);
});

test('rendering allows underline markup without enabling unsafe HTML tags', () => {
  assert.ok(markdownSanitizeSchema.tagNames?.includes('u'));
  assert.ok(!markdownSanitizeSchema.tagNames?.includes('script'));
});

test('the rich-text Markdown format round-trips formatting and uploaded images', () => {
  const markdown = [
    '**Bold** and *italic* with <u>underline</u>.',
    '',
    '- First item',
    '- Second item',
    '',
    '![pasted image](/api/stageleft/uploads/00000000-0000-0000-0000-000000000000.png)',
  ].join('\n');
  const manager = new MarkdownManager({ extensions: richTextNoteExtensions });
  const doc = manager.parse(markdown);
  const output = manager.serialize(doc);
  assert.match(output, /\*\*Bold\*\*/);
  assert.match(output, /<u>underline<\/u>/);
  assert.match(output, /- First item\n- Second item/);
  assert.match(output, /!\[pasted image\]\(\/api\/stageleft\/uploads\//);
  const unsafeImage = manager.serialize(manager.parse('![unsafe](data:image/png;base64,AAAA)'));
  assert.equal(unsafeImage, 'unsafe');
});

test('Markdown tables remain editable and round-trip through the rich-text format', () => {
  const markdown = [
    '| Feature | Status |',
    '| :--- | ---: |',
    '| **Notes** | Ready |',
    '| Images | Pending |',
  ].join('\n');
  const manager = new MarkdownManager({ extensions: richTextNoteExtensions });
  const parsed = manager.parse(markdown);
  assert.equal(parsed.content?.[0]?.type, 'table');
  assert.equal(parsed.content?.[0]?.content?.[0]?.type, 'tableRow');
  const output = manager.serialize(parsed);
  assert.match(output, /\| Feature\s+\| Status\s+\|/);
  assert.match(output, /\|\s*:-{3,}\s*\|\s*-{3,}:\s*\|/);
  assert.match(output, /\| \*\*Notes\*\*\s+\| Ready\s+\|/);
  assert.match(output, /\| Images\s+\| Pending\s+\|/);
});
