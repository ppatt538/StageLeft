import { lazy, Suspense } from 'react';

interface MarkdownNotesEditorProps {
  value: string;
  onChange: (value: string) => void;
  onBlur: () => void;
  placeholder: string;
  minHeightClass: string;
  testIdPrefix?: string;
  ariaLabel?: string;
}

const RichTextNotesEditor = lazy(() =>
  import('./RichTextNotesEditor').then((module) => ({ default: module.RichTextNotesEditor })),
);

export function MarkdownNotesEditor(props: MarkdownNotesEditorProps) {
  return (
    <Suspense fallback={
      <div className="min-h-16 rounded-xl border border-border/70 bg-card/60 p-3 text-sm text-muted-foreground" role="status">
        Loading editor…
      </div>
    }>
      <RichTextNotesEditor {...props} />
    </Suspense>
  );
}
