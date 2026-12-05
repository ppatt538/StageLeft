import Image from '@tiptap/extension-image';
import { TableKit } from '@tiptap/extension-table';
import { Markdown } from '@tiptap/markdown';
import StarterKit from '@tiptap/starter-kit';
import { safeImageUrl } from './markdown-safety';

const SafeImage = Image.extend({
  parseMarkdown(token, helpers) {
    const src = safeImageUrl(typeof token.href === 'string' ? token.href : '');
    if (!src) return helpers.createTextNode(token.text ?? '');
    return helpers.createNode('image', {
      src,
      alt: token.text ?? '',
      title: typeof token.title === 'string' ? token.title : null,
    });
  },
  renderMarkdown(node) {
    const alt = String(node.attrs?.alt ?? '').replace(/([\\\]])/g, '\\$1');
    const src = safeImageUrl(node.attrs?.src);
    return src ? `![${alt}](${src})` : alt;
  },
});

/** The note editor and Markdown compatibility layer must share this extension list. */
export const richTextNoteExtensions = [
  Markdown,
  StarterKit,
  TableKit,
  SafeImage.configure({ inline: true, allowBase64: false }),
];
