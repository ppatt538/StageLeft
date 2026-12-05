import { useEffect, useRef, useState } from 'react';
import {
  Bold, Heading2, ImagePlus, IndentDecrease, IndentIncrease, Italic,
  Link as LinkIcon, List, ListOrdered, Redo2, Table2, Underline as UnderlineIcon, Undo2,
} from 'lucide-react';
import { EditorContent, useEditor } from '@tiptap/react';
import type { Editor } from '@tiptap/core';
import { cn } from '@/lib/utils';
import { errorMessage, uploadDeskImage } from '../hooks/use-api';
import { safeImageUrl, safeLinkUrl } from '../lib/markdown-safety';
import { richTextNoteExtensions } from '../lib/rich-text-note-extensions';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';

interface RichTextNotesEditorProps {
  value: string;
  onChange: (value: string) => void;
  onBlur: () => void;
  placeholder: string;
  minHeightClass: string;
  testIdPrefix?: string;
  ariaLabel?: string;
}

const ALLOWED_IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/gif', 'image/webp']);
const MAX_IMAGE_SIZE = 10 * 1024 * 1024;

export function RichTextNotesEditor({
  value, onChange, onBlur, placeholder, minHeightClass,
  testIdPrefix = 'notes', ariaLabel = 'Notes',
}: RichTextNotesEditorProps) {
  const editorRef = useRef<Editor | null>(null);
  const onChangeRef = useRef(onChange);
  const onBlurRef = useRef(onBlur);
  const lastEmittedRef = useRef(value);
  const uploadImageRef = useRef<(file: File) => Promise<void>>(async () => {});
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [inputError, setInputError] = useState('');
  const [uploading, setUploading] = useState(false);
  const [selectionVersion, setSelectionVersion] = useState(0);

  onChangeRef.current = onChange;
  onBlurRef.current = onBlur;

  const editor = useEditor({
    extensions: richTextNoteExtensions,
    content: value,
    contentType: 'markdown',
    immediatelyRender: false,
    onUpdate: ({ editor: current }) => {
      const markdown = current.getMarkdown();
      lastEmittedRef.current = markdown;
      onChangeRef.current(markdown);
      setSelectionVersion((version) => version + 1);
    },
    onSelectionUpdate: () => setSelectionVersion((version) => version + 1),
    onBlur: () => onBlurRef.current(),
    editorProps: {
      attributes: {
        'aria-label': ariaLabel,
        'data-testid': `input-${testIdPrefix}`,
        class: cn(
          'prose prose-sm max-w-none w-full bg-transparent p-3 text-sm text-foreground outline-none',
          'prose-headings:font-semibold prose-headings:tracking-tight prose-headings:text-foreground',
          'prose-strong:text-foreground prose-li:my-0.5 prose-a:text-primary prose-a:underline',
          'prose-table:block prose-table:max-w-full prose-table:overflow-x-auto prose-th:text-foreground',
          'prose-img:my-3 prose-img:max-h-[420px] prose-img:rounded-lg prose-img:object-contain',
          'prose-blockquote:border-l-2 prose-blockquote:border-primary/30 prose-blockquote:text-muted-foreground',
          minHeightClass,
        ),
      },
      handlePaste: (_view, event) => {
        const image = Array.from(event.clipboardData?.items ?? [])
          .find((item) => item.kind === 'file' && item.type.startsWith('image/'))
          ?.getAsFile();
        if (!image) return false;
        event.preventDefault();
        void uploadImageRef.current(image);
        return true;
      },
    },
  }, []);

  editorRef.current = editor;

  const uploadImage = async (file: File) => {
    setInputError('');
    if (!ALLOWED_IMAGE_TYPES.has(file.type)) {
      setInputError('Use a JPEG, PNG, GIF, or WebP image.');
      return;
    }
    if (file.size > MAX_IMAGE_SIZE) {
      setInputError('Images must be 10 MB or smaller.');
      return;
    }
    setUploading(true);
    try {
      const uploaded = await uploadDeskImage({ file });
      const src = safeImageUrl(uploaded.url);
      const current = editorRef.current;
      if (!src) throw new Error('The uploaded image URL was not recognized.');
      if (current && !current.isDestroyed) {
        current.chain().focus().setImage({ src, alt: file.name || 'Pasted image' }).run();
      }
    } catch (error) {
      setInputError(errorMessage(error, 'Image upload failed. Your note was not changed.'));
    } finally {
      setUploading(false);
    }
  };
  uploadImageRef.current = uploadImage;

  // The parent value mirrors onUpdate during typing. Only replace the document
  // when a different server value arrives, such as another editor's saved edit.
  useEffect(() => {
    if (!editor || value === lastEmittedRef.current) return;
    if (editor.getMarkdown() !== value) {
      editor.commands.setContent(value, { contentType: 'markdown', emitUpdate: false });
    }
    lastEmittedRef.current = value;
  }, [editor, value]);

  const keepEditorSelection = (event: React.MouseEvent) => event.preventDefault();
  const buttonClass = 'inline-flex h-8 min-w-8 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-40';
  const addLink = () => {
    if (!editor) return;
    const raw = window.prompt('Link URL', 'https://');
    if (!raw) return;
    const href = safeLinkUrl(raw);
    if (!href) { setInputError('Links must start with https://, http://, or mailto:.'); return; }
    setInputError('');
    editor.chain().focus().extendMarkRange('link').setLink({ href }).run();
  };
  const addImageFromUrl = () => {
    if (!editor) return;
    const raw = window.prompt('Image URL (https:// or an uploaded Stage Left image)', 'https://');
    if (!raw) return;
    const src = safeImageUrl(raw);
    if (!src) { setInputError('Use an HTTPS image URL or an image uploaded to this Stage Left desk.'); return; }
    setInputError('');
    editor.chain().focus().setImage({ src, alt: 'Note image' }).run();
  };
  const indent = () => {
    if (!editor) return;
    if (editor.isActive('bulletList') || editor.isActive('orderedList')) {
      editor.chain().focus().sinkListItem('listItem').run();
    } else {
      editor.chain().focus().toggleBlockquote().run();
    }
  };
  const outdent = () => {
    if (!editor) return;
    if (editor.isActive('bulletList') || editor.isActive('orderedList')) {
      editor.chain().focus().liftListItem('listItem').run();
    } else if (editor.isActive('blockquote')) {
      editor.chain().focus().toggleBlockquote().run();
    }
  };
  const toolbarButton = (
    id: string,
    label: string,
    icon: React.ReactNode,
    run: () => void,
    active = false,
    disabled = false,
  ) => (
    <button
      key={id}
      type="button"
      className={cn(buttonClass, active && 'bg-background text-foreground shadow-sm')}
      aria-label={label}
      aria-pressed={active}
      title={label}
      disabled={disabled || !editor}
      onMouseDown={keepEditorSelection}
      onClick={run}
      data-testid={`button-${testIdPrefix}-${id}`}
    >
      {icon}
    </button>
  );

  const inTable = !!editor?.isActive('table');

  // Reading these values makes the toolbar reflect the current cursor selection.
  void selectionVersion;

  return (
    <div className="overflow-hidden rounded-xl border border-border/70 bg-card/60" data-testid={`editor-${testIdPrefix}`}>
      <div className="flex flex-wrap items-center gap-0.5 border-b border-border/60 bg-muted/30 px-2 py-1.5" role="toolbar" aria-label={`${ariaLabel} formatting`}>
        {toolbarButton('bold', 'Bold', <Bold className="h-4 w-4" />, () => editor?.chain().focus().toggleBold().run(), !!editor?.isActive('bold'))}
        {toolbarButton('italic', 'Italic', <Italic className="h-4 w-4" />, () => editor?.chain().focus().toggleItalic().run(), !!editor?.isActive('italic'))}
        {toolbarButton('underline', 'Underline', <UnderlineIcon className="h-4 w-4" />, () => editor?.chain().focus().toggleUnderline().run(), !!editor?.isActive('underline'))}
        <span className="mx-1 h-5 w-px bg-border" aria-hidden="true" />
        {toolbarButton('heading', 'Heading', <Heading2 className="h-4 w-4" />, () => editor?.chain().focus().toggleHeading({ level: 2 }).run(), !!editor?.isActive('heading'))}
        {toolbarButton('bullets', 'Bulleted list', <List className="h-4 w-4" />, () => editor?.chain().focus().toggleBulletList().run(), !!editor?.isActive('bulletList'))}
        {toolbarButton('numbers', 'Numbered list', <ListOrdered className="h-4 w-4" />, () => editor?.chain().focus().toggleOrderedList().run(), !!editor?.isActive('orderedList'))}
        {toolbarButton('outdent', 'Decrease indent', <IndentDecrease className="h-4 w-4" />, outdent)}
        {toolbarButton('indent', 'Increase indent', <IndentIncrease className="h-4 w-4" />, indent)}
        <span className="mx-1 h-5 w-px bg-border" aria-hidden="true" />
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              className={cn(buttonClass, inTable && 'bg-background text-foreground shadow-sm')}
              aria-label="Table actions"
              title="Table actions"
              aria-pressed={inTable}
              disabled={!editor}
              onMouseDown={keepEditorSelection}
              data-testid={`button-${testIdPrefix}-table`}
            >
              <Table2 className="h-4 w-4" />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-52 rounded-xl">
            <DropdownMenuItem
              disabled={inTable}
              onSelect={() => editor?.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run()}
            >
              Insert 3 × 3 table
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem disabled={!inTable} onSelect={() => editor?.chain().focus().addRowAfter().run()}>
              Add row below
            </DropdownMenuItem>
            <DropdownMenuItem disabled={!inTable} onSelect={() => editor?.chain().focus().addColumnAfter().run()}>
              Add column right
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem disabled={!inTable} onSelect={() => editor?.chain().focus().deleteRow().run()}>
              Delete current row
            </DropdownMenuItem>
            <DropdownMenuItem disabled={!inTable} onSelect={() => editor?.chain().focus().deleteColumn().run()}>
              Delete current column
            </DropdownMenuItem>
            <DropdownMenuItem
              disabled={!inTable}
              className="text-destructive focus:text-destructive focus:bg-destructive/10"
              onSelect={() => editor?.chain().focus().deleteTable().run()}
            >
              Delete table
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        {toolbarButton('link', 'Insert link', <LinkIcon className="h-4 w-4" />, addLink)}
        {toolbarButton('image', 'Insert image', <ImagePlus className="h-4 w-4" />, () => fileInputRef.current?.click())}
        {toolbarButton('image-link', 'Insert image from URL', <span className="text-[10px] font-semibold">URL</span>, addImageFromUrl)}
        {toolbarButton('undo', 'Undo', <Undo2 className="h-4 w-4" />, () => editor?.chain().focus().undo().run(), false, !editor?.can().undo())}
        {toolbarButton('redo', 'Redo', <Redo2 className="h-4 w-4" />, () => editor?.chain().focus().redo().run(), false, !editor?.can().redo())}
        <input
          ref={fileInputRef}
          type="file"
          accept="image/jpeg,image/png,image/gif,image/webp"
          className="hidden"
          aria-label="Choose an image to insert"
          data-testid={`input-${testIdPrefix}-image`}
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = '';
            if (file) void uploadImage(file);
          }}
        />
      </div>
      <div className="relative" aria-busy={uploading}>
        {!value && (
          <span className="pointer-events-none absolute left-3 top-3 z-10 text-sm text-muted-foreground/45" data-testid={`placeholder-${testIdPrefix}`}>
            {placeholder}
          </span>
        )}
        <EditorContent editor={editor} />
        {uploading && (
          <p className="border-t border-border/40 px-3 py-1.5 text-xs text-muted-foreground" role="status" data-testid={`status-${testIdPrefix}-upload`}>
            Uploading image…
          </p>
        )}
      </div>
      {inputError && <p className="border-t border-destructive/20 px-3 py-2 text-xs text-destructive" role="alert" data-testid={`error-${testIdPrefix}`}>{inputError}</p>}
      <p className="border-t border-border/40 px-3 py-1.5 text-[11px] text-muted-foreground/70">
        Format text with the toolbar. Paste an image or use Insert image; uploads are saved to this Stage Left server.
      </p>
    </div>
  );
}
