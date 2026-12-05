import { useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Loader2, ImageIcon, X, Plus, Trash2 } from 'lucide-react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { useToast } from '@/hooks/use-toast';
import { cn } from '@/lib/utils';
import { createDeskObject, uploadDeskImage, errorMessage } from '../hooks/use-api';
import { MarkdownNotesEditor } from './MarkdownNotesEditor';
import type { ObjectBucket } from '../types';

type NewType = 'note' | 'checklist' | 'reminder' | 'event' | 'link' | 'media' | 'agent_task';
const TYPES: { value: NewType; label: string }[] = [
  { value: 'note', label: 'Note' },
  { value: 'checklist', label: 'Checklist' },
  { value: 'reminder', label: 'Reminder' },
  { value: 'event', label: 'Event' },
  { value: 'link', label: 'Link' },
  { value: 'media', label: 'Image' },
  { value: 'agent_task', label: 'Agent Tasks' },
];
const BUCKETS: { value: ObjectBucket; label: string }[] = [
  { value: 'today', label: 'Today' },
  { value: 'week', label: 'This Week' },
  { value: 'archive', label: 'Archive' },
];
const ALLOWED = ['image/jpeg', 'image/png', 'image/gif', 'image/webp'];
const MAX = 10 * 1024 * 1024;

interface Props {
  open: boolean;
  onClose: () => void;
  defaultBucket: ObjectBucket;
  onCreated: () => void;
}

const field = 'w-full h-10 px-3 rounded-xl bg-background border border-border text-sm focus:outline-none focus:ring-2 focus:ring-primary/20';
const label = 'text-xs font-medium text-muted-foreground mb-1.5 block';

function toIso(local: string): string | undefined {
  if (!local) return undefined;
  const d = new Date(local);
  return Number.isNaN(d.getTime()) ? undefined : d.toISOString();
}

export function NewCardDialog({ open, onClose, defaultBucket, onCreated }: Props) {
  const [type, setType] = useState<NewType>('note');
  const [bucket, setBucket] = useState<ObjectBucket>(defaultBucket);
  const [title, setTitle] = useState('');
  const [notes, setNotes] = useState('');
  const [items, setItems] = useState<string[]>(['']);
  const [when, setWhen] = useState('');
  const [end, setEnd] = useState('');
  const [location, setLocation] = useState('');
  const [url, setUrl] = useState('');
  const [summary, setSummary] = useState('');
  const [media, setMedia] = useState<{ id: string; url: string; filename: string } | null>(null);
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const queryClient = useQueryClient();
  const { toast } = useToast();

  useEffect(() => {
    if (open) {
      setType('note'); setBucket(defaultBucket === 'archive' ? 'today' : defaultBucket);
      setTitle(''); setNotes(''); setItems(['']); setWhen(''); setEnd(''); setLocation('');
      setUrl(''); setSummary(''); setMedia(null); setError(null);
    }
  }, [open, defaultBucket]);

  const handleFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!ALLOWED.includes(file.type)) { setError('Use a JPEG, PNG, GIF or WebP image.'); return; }
    if (file.size > MAX) { setError('Images must be 10 MB or smaller.'); return; }
    setError(null);
    setUploading(true);
    try {
      const res = await uploadDeskImage({ file });
      setMedia({ id: res.id, url: res.url, filename: res.filename });
      if (!title.trim()) setTitle(res.filename.replace(/\.[^.]+$/, ''));
    } catch (err) {
      setError(errorMessage(err, 'Upload failed. Try again.'));
    } finally { setUploading(false); }
  };

  const validate = (): string | null => {
    if (!title.trim()) return 'Give the card a title.';
    if ((type === 'reminder' || type === 'event') && !when) return type === 'event' ? 'Pick a start time.' : 'Pick when to be reminded.';
    if (type === 'link') {
      try {
        const parsed = new URL(url.trim());
        if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password) {
          return 'Enter a public web URL starting with http:// or https://';
        }
      } catch { return 'Enter a full URL, including https://'; }
    }
    if (type === 'media' && !media) return 'Upload an image first.';
    if (type === 'agent_task' && !notes.trim()) return 'Write the request for your agent.';
    return null;
  };

  const buildPayload = (): Record<string, unknown> => {
    switch (type) {
      case 'checklist':
        return { items: items.map((t) => t.trim()).filter(Boolean).map((text, i) => ({ id: `item-${Date.now()}-${i}`, text, done: false })) };
      case 'reminder':
        return { when: toIso(when) };
      case 'event':
        return { start: toIso(when), ...(end && { end: toIso(end) }), ...(location.trim() && { location: location.trim() }) };
      case 'link':
        return { url: url.trim(), ...(summary.trim() && { summary: summary.trim() }) };
      case 'media':
        return { imageUrl: media?.url ?? null, mediaId: media?.id, filename: media?.filename };
      default:
        return {};
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const v = validate();
    if (v) { setError(v); return; }
    setSaving(true);
    setError(null);
    try {
      await createDeskObject({
        title: title.trim(),
        type,
        bucket,
        notes: notes.trim() ? notes : null,
        payload: buildPayload(),
      });
      await queryClient.invalidateQueries({ queryKey: ['stageleft-objects'] });
      onCreated();
      toast({ description: 'Card added.', duration: 2500 });
      onClose();
    } catch (err) {
      setError(errorMessage(err, 'Could not create the card. Try again.'));
    } finally { setSaving(false); }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="sm:max-w-lg rounded-2xl max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="tracking-tight">New card</DialogTitle>
          <DialogDescription>Capture something by hand. No AI needed.</DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="flex flex-col gap-4">
          <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Card type">
            {TYPES.map((t) => (
              <button
                key={t.value}
                type="button"
                role="radio"
                aria-checked={type === t.value}
                onClick={() => { setType(t.value); setError(null); }}
                data-testid={`button-type-${t.value}`}
                className={cn(
                  'px-3 py-1.5 rounded-full text-xs font-medium border transition-colors',
                  type === t.value ? 'bg-primary text-primary-foreground border-primary' : 'border-border text-muted-foreground hover:text-foreground hover:bg-muted',
                )}
              >{t.label}</button>
            ))}
          </div>

          <div>
            <label className={label} htmlFor="nc-title">Title</label>
            <input id="nc-title" autoFocus value={title} onChange={(e) => setTitle(e.target.value)} maxLength={500} className={field} data-testid="input-new-title" />
          </div>

          {type === 'checklist' && (
            <div>
              <span className={label}>Items</span>
              <div className="flex flex-col gap-2">
                {items.map((it, i) => (
                  <div key={i} className="flex gap-2">
                    <input
                      value={it}
                      onChange={(e) => setItems((p) => p.map((x, j) => (j === i ? e.target.value : x)))}
                      onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); setItems((p) => [...p, '']); } }}
                      placeholder={`Item ${i + 1}`}
                      className={field}
                      data-testid={`input-item-${i}`}
                    />
                    {items.length > 1 && (
                      <button type="button" onClick={() => setItems((p) => p.filter((_, j) => j !== i))} className="p-2 text-muted-foreground hover:text-destructive" aria-label="Remove item">
                        <Trash2 className="h-4 w-4" />
                      </button>
                    )}
                  </div>
                ))}
                <button type="button" onClick={() => setItems((p) => [...p, ''])} className="self-start inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline" data-testid="button-add-item">
                  <Plus className="h-3.5 w-3.5" /> Add item
                </button>
              </div>
            </div>
          )}

          {(type === 'reminder' || type === 'event') && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className={label} htmlFor="nc-when">{type === 'event' ? 'Starts' : 'Remind me at'}</label>
                <input id="nc-when" type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} className={field} data-testid="input-when" />
              </div>
              {type === 'event' && (
                <div>
                  <label className={label} htmlFor="nc-end">Ends (optional)</label>
                  <input id="nc-end" type="datetime-local" value={end} onChange={(e) => setEnd(e.target.value)} className={field} data-testid="input-end" />
                </div>
              )}
              {type === 'event' && (
                <div className="sm:col-span-2">
                  <label className={label} htmlFor="nc-loc">Location (optional)</label>
                  <input id="nc-loc" value={location} onChange={(e) => setLocation(e.target.value)} className={field} data-testid="input-location" />
                </div>
              )}
            </div>
          )}

          {type === 'link' && (
            <>
              <div>
                <label className={label} htmlFor="nc-url">URL</label>
                <input id="nc-url" type="url" placeholder="https://" value={url} onChange={(e) => setUrl(e.target.value)} className={field} data-testid="input-url" />
              </div>
              <div>
                <label className={label} htmlFor="nc-sum">Summary (optional)</label>
                <input id="nc-sum" value={summary} onChange={(e) => setSummary(e.target.value)} className={field} data-testid="input-summary" />
              </div>
            </>
          )}

          {type === 'media' && (
            <div>
              <span className={label}>Image</span>
              <input ref={fileRef} type="file" accept={ALLOWED.join(',')} className="hidden" onChange={handleFile} data-testid="input-file" />
              {media ? (
                <div className="relative rounded-xl overflow-hidden border border-border bg-muted">
                  <img src={media.url} alt={media.filename} className="w-full max-h-56 object-cover" />
                  <button type="button" onClick={() => setMedia(null)} className="absolute top-2 right-2 w-7 h-7 rounded-full bg-foreground text-background flex items-center justify-center" aria-label="Remove image">
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => fileRef.current?.click()}
                  disabled={uploading}
                  data-testid="button-upload-image"
                  className="w-full h-28 rounded-xl border border-dashed border-border flex flex-col items-center justify-center gap-1.5 text-sm text-muted-foreground hover:text-foreground hover:bg-muted/50 transition-colors"
                >
                  {uploading ? <Loader2 className="h-5 w-5 animate-spin" /> : <ImageIcon className="h-5 w-5" />}
                  {uploading ? 'Uploading...' : 'Choose an image'}
                  <span className="text-[11px] text-muted-foreground/70">JPEG, PNG, GIF or WebP, up to 10 MB</span>
                </button>
              )}
            </div>
          )}

          {type === 'agent_task' ? (
            <div className="flex flex-col gap-2">
              <div>
                <label className={label}>Request</label>
                <MarkdownNotesEditor
                  value={notes}
                  onChange={setNotes}
                  onBlur={() => undefined}
                  minHeightClass="min-h-[140px]"
                  placeholder="What should your agent do? Context, constraints, what done looks like."
                  testIdPrefix="request"
                  ariaLabel="Agent task request"
                />
              </div>
              <div className="rounded-xl border border-dashed border-border bg-muted/40 px-3 py-2.5" data-testid="text-new-response-placeholder">
                <span className="text-[10px] font-semibold uppercase tracking-widest text-muted-foreground">Response</span>
                <p className="text-xs text-muted-foreground mt-1">Waiting for your agent. It writes here when it picks the task up. Nothing is sent automatically.</p>
              </div>
            </div>
          ) : (
            <div>
              <label className={label}>Notes (optional)</label>
              <MarkdownNotesEditor
                value={notes}
                onChange={setNotes}
                onBlur={() => undefined}
                minHeightClass="min-h-[100px]"
                placeholder="Add notes..."
                testIdPrefix="new-note"
                ariaLabel="New note"
              />
            </div>
          )}

          <div>
            <span className={label}>Place on</span>
            <div className="flex gap-1.5">
              {BUCKETS.map((b) => (
                <button
                  key={b.value}
                  type="button"
                  onClick={() => setBucket(b.value)}
                  data-testid={`button-bucket-${b.value}`}
                  className={cn('px-3 py-1.5 rounded-full text-xs font-medium border transition-colors',
                    bucket === b.value ? 'bg-foreground text-background border-foreground' : 'border-border text-muted-foreground hover:text-foreground')}
                >{b.label}</button>
              ))}
            </div>
          </div>

          {error && (
            <div className="rounded-xl border border-destructive/30 bg-destructive/10 px-3 py-2.5 text-sm text-destructive" data-testid="text-new-card-error">{error}</div>
          )}

          <div className="flex justify-end gap-2 pt-1">
            <button type="button" onClick={onClose} className="h-10 px-4 rounded-full text-sm font-medium text-muted-foreground hover:text-foreground hover:bg-muted">Cancel</button>
            <button type="submit" disabled={saving || uploading} data-testid="button-create-card" className="h-10 px-5 rounded-full text-sm font-medium bg-primary text-primary-foreground disabled:opacity-50 inline-flex items-center gap-2">
              {saving && <Loader2 className="h-4 w-4 animate-spin" />} Add card
            </button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
