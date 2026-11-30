import { useRef, useState } from 'react';
import {
  Bold, Heading2, ImagePlus, Italic, Link as LinkIcon, List,
  ListOrdered, Pencil, Eye, Table2,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { MarkdownContent } from './MarkdownContent';
import { safeImageUrl, safeLinkUrl } from '../lib/markdown-safety';

type Selection = { start: number; end: number };

interface MarkdownNotesEditorProps {
  value: string;
  onChange: (value: string) => void;
  onBlur: () => void;
  placeholder: string;
  minHeightClass: string;
  testIdPrefix?: string;
  ariaLabel?: string;
}

export function MarkdownNotesEditor({
  value, onChange, onBlur, placeholder, minHeightClass, testIdPrefix = 'notes', ariaLabel = 'Notes (Markdown)',
}: MarkdownNotesEditorProps) {
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const selectionRef = useRef<Selection>({ start: value.length, end: value.length });
  const [view, setView] = useState<'edit' | 'preview'>('preview');
  const [inputError, setInputError] = useState('');

  const clamp = () => ({
    start: Math.min(selectionRef.current.start, value.length),
    end: Math.min(selectionRef.current.end, value.length),
  });

  const apply = (nextValue: string, selStart: number, selEnd: number) => {
    onChange(nextValue);
    selectionRef.current = { start: selStart, end: selEnd };
    window.requestAnimationFrame(() => {
      const textarea = textareaRef.current;
      if (!textarea) return;
      textarea.focus();
      textarea.setSelectionRange(selStart, selEnd);
    });
  };

  const wrapSelection = (prefix: string, suffix: string, filler: string) => {
    const { start, end } = clamp();
    const selected = value.slice(start, end) || filler;
    const next = value.slice(0, start) + prefix + selected + suffix + value.slice(end);
    apply(next, start + prefix.length, start + prefix.length + selected.length);
  };

  const insertAtSelection = (insertion: string) => {
    const { start, end } = clamp();
    const next = value.slice(0, start) + insertion + value.slice(end);
    const cursor = start + insertion.length;
    apply(next, cursor, cursor);
  };

  const prefixLines = (prefix: string) => {
    const { start, end } = clamp();
    const lineStart = value.lastIndexOf('\n', Math.max(0, start - 1)) + 1;
    const nextBreak = value.indexOf('\n', end);
    const lineEnd = nextBreak === -1 ? value.length : nextBreak;
    const prefixed = value.slice(lineStart, lineEnd).split('\n').map((l) => `${prefix}${l}`).join('\n');
    const next = value.slice(0, lineStart) + prefixed + value.slice(lineEnd);
    const cursor = lineStart + prefixed.length;
    apply(next, cursor, cursor);
  };

  const insertLink = () => {
    const { start, end } = clamp();
    const selected = value.slice(start, end);
    const raw = window.prompt('Link URL', 'https://');
    if (!raw) return;
    const url = safeLinkUrl(raw);
    if (!url) { setInputError('Links must start with https://, http:// or mailto:.'); return; }
    setInputError('');
    insertAtSelection(`[${(selected || 'link text').replace(/[[\]]/g, '')}](${url})`);
  };

  const insertImage = () => {
    const { start, end } = clamp();
    const selected = value.slice(start, end);
    const raw = window.prompt('Image URL (externally hosted, https://)', 'https://');
    if (!raw) return;
    const url = safeImageUrl(raw);
    if (!url) { setInputError('Image links must be complete https:// URLs.'); return; }
    setInputError('');
    const alt = selected || window.prompt('Describe the image', 'Image') || 'Image';
    insertAtSelection(`![${alt.replace(/[[\]]/g, '')}](${url})`);
  };

  const switchView = (next: 'edit' | 'preview') => {
    if (next === view) return;
    if (next === 'preview') onBlur(); // textarea unmounts without a blur event
    setView(next);
  };

  const keepFocus = (e: React.MouseEvent) => e.preventDefault();
  const btn = 'inline-flex h-8 min-w-8 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';
  const tools: { label: string; icon: React.ReactNode; run: () => void; id: string }[] = [
    { id: 'heading', label: 'Heading', icon: <Heading2 className="h-4 w-4" />, run: () => prefixLines('## ') },
    { id: 'bold', label: 'Bold', icon: <Bold className="h-4 w-4" />, run: () => wrapSelection('**', '**', 'bold text') },
    { id: 'italic', label: 'Italic', icon: <Italic className="h-4 w-4" />, run: () => wrapSelection('*', '*', 'italic text') },
    { id: 'bullets', label: 'Bulleted list', icon: <List className="h-4 w-4" />, run: () => prefixLines('- ') },
    { id: 'numbers', label: 'Numbered list', icon: <ListOrdered className="h-4 w-4" />, run: () => prefixLines('1. ') },
    { id: 'link', label: 'Insert link', icon: <LinkIcon className="h-4 w-4" />, run: insertLink },
    { id: 'table', label: 'Insert table', icon: <Table2 className="h-4 w-4" />, run: () => insertAtSelection('\n\n| Column 1 | Column 2 |\n| --- | --- |\n| Cell 1 | Cell 2 |\n\n') },
    { id: 'image', label: 'Insert image link', icon: <ImagePlus className="h-4 w-4" />, run: insertImage },
  ];

  const trackSelection = (t: HTMLTextAreaElement) => {
    selectionRef.current = { start: t.selectionStart, end: t.selectionEnd };
  };

  return (
    <div className="overflow-hidden rounded-xl border border-border/70 bg-card/60">
      <div className="flex flex-wrap items-center justify-between gap-1 border-b border-border/60 bg-muted/30 px-2 py-1.5">
        <div className="flex flex-wrap items-center gap-0.5">
          {view === 'edit' && tools.map((t, i) => (
            <span key={t.id} className="contents">
              {i === 3 && <span className="mx-1 h-5 w-px bg-border" aria-hidden="true" />}
              <button type="button" className={btn} aria-label={t.label} title={t.label}
                onMouseDown={keepFocus} onClick={t.run} data-testid={`button-${testIdPrefix}-${t.id}`}>
                {t.icon}
              </button>
            </span>
          ))}
        </div>
        <div className="flex items-center rounded-lg bg-muted p-0.5">
          {(['edit', 'preview'] as const).map((v) => (
            <button key={v} type="button" aria-pressed={view === v} onMouseDown={keepFocus} onClick={() => switchView(v)}
              data-testid={`button-${testIdPrefix}-${v}`}
              className={cn('inline-flex h-7 items-center gap-1 rounded-md px-2 text-xs font-medium transition-colors',
                view === v ? 'bg-background text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground')}>
              {v === 'edit' ? <Pencil className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
              {v === 'edit' ? 'Edit' : 'Preview'}
            </button>
          ))}
        </div>
      </div>

      {view === 'edit' ? (
        <textarea
          ref={textareaRef}
          value={value}
          data-testid={`input-${testIdPrefix}`}
          aria-label={ariaLabel}
          onChange={(e) => { onChange(e.target.value); trackSelection(e.target); }}
          onSelect={(e) => trackSelection(e.currentTarget)}
          onKeyUp={(e) => trackSelection(e.currentTarget)}
          onBlur={onBlur}
          placeholder={placeholder}
          className={cn('block w-full resize-y bg-transparent p-3 text-sm leading-relaxed text-foreground outline-none placeholder:text-muted-foreground/45', minHeightClass)}
        />
      ) : (
        <div className={cn('max-h-[55vh] overflow-auto p-3', minHeightClass)} data-testid={`preview-${testIdPrefix}`}>
          {value.trim()
            ? <MarkdownContent>{value}</MarkdownContent>
            : <p className="text-sm text-muted-foreground/60">Nothing to preview yet.</p>}
        </div>
      )}
      {inputError && <p className="border-t border-destructive/20 px-3 py-2 text-xs text-destructive" role="alert">{inputError}</p>}
      <p className="border-t border-border/40 px-3 py-1.5 text-[11px] text-muted-foreground/70">Markdown supported. Images use external https links.</p>
    </div>
  );
}
