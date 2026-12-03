import { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { DaydeskObject } from '../types';
import { X, Archive, Pin, Trash2, Plus, GripVertical, Sun, Loader2, AlertCircle, Check } from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import { cn } from '@/lib/utils';
import { useToast } from '@/hooks/use-toast';
import { MarkdownNotesEditor } from './MarkdownNotesEditor';
import { createSerialSaver, type SaveStatus } from '../lib/serial-saver';
import { resolveNoteText } from '../lib/markdown-safety';
import { AgentTaskDetail, type BeforeLeaveRegistrar } from './AgentTaskDetail';

interface CardDetailProps {
  card: DaydeskObject | null;
  isOpen: boolean;
  onClose: () => void;
  onUpdateCard: (card: DaydeskObject) => Promise<unknown> | void;
  onPatchCard: (id: string, data: Record<string, unknown>) => Promise<unknown>;
  /** Optional guard registration; used by Agent Tasks so card switching can await a draft save. */
  registerBeforeLeave?: BeforeLeaveRegistrar;
}

function InlineText({
  value, onChange, onBlur, className, placeholder, multiline = false, strikethrough = false,
}: {
  value: string; onChange: (v: string) => void; onBlur: () => void;
  className?: string; placeholder?: string; multiline?: boolean; strikethrough?: boolean;
}) {
  const ref = useRef<HTMLTextAreaElement & HTMLInputElement>(null);

  const autoResize = () => {
    if (multiline && ref.current) {
      ref.current.style.height = 'auto';
      ref.current.style.height = `${ref.current.scrollHeight}px`;
    }
  };

  useEffect(() => { autoResize(); }, [value]); // eslint-disable-line react-hooks/exhaustive-deps

  const shared = {
    ref,
    value,
    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => { onChange(e.target.value); autoResize(); },
    onBlur,
    placeholder,
    className: cn(
      'w-full bg-transparent outline-none resize-none border-none p-0 focus:ring-0',
      'placeholder:text-muted-foreground/40 transition-colors',
      strikethrough && 'line-through text-muted-foreground',
      className,
    ),
  };

  if (multiline) return <textarea rows={1} {...shared} />;
  return <input type="text" {...shared} />;
}

function NotesField({ value, onChange, onBlur, primary = false }: {
  value: string; onChange: (v: string) => void; onBlur: () => void; primary?: boolean;
}) {
  return (
    <div className={primary ? '' : 'pt-2 border-t border-border/30'}>
      {!primary && (
        <div className="text-[10px] font-semibold uppercase tracking-widest text-muted-foreground mb-2">Notes</div>
      )}
      <MarkdownNotesEditor
        value={value} onChange={onChange} onBlur={onBlur}
        minHeightClass={primary ? 'min-h-[160px]' : 'min-h-[80px]'}
        placeholder={primary ? 'Write something...' : 'Add notes...'}
      />
    </div>
  );
}

function FieldRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="bg-muted/40 rounded-xl border border-border/40 px-4 py-3 space-y-1">
      <div className="text-[10px] font-semibold uppercase tracking-widest text-muted-foreground">{label}</div>
      {children}
    </div>
  );
}

function toLocalDateTimeInput(iso: string | undefined): string {
  if (!iso) return '';
  try {
    const d = new Date(iso);
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  } catch { return ''; }
}

export function CardDetail(props: CardDetailProps) {
  const { card, isOpen, onClose, onPatchCard, registerBeforeLeave } = props;
  if (card && card.type === 'agent_task') {
    return <AgentTaskDetail key={card.id} card={card} isOpen={isOpen} onClose={onClose} onPatchCard={onPatchCard} registerBeforeLeave={registerBeforeLeave} />;
  }
  return <StandardCardDetail {...props} />;
}

export function StandardCardDetail({ card, isOpen, onClose, onUpdateCard }: CardDetailProps) {
  const [draft, setDraftState] = useState<DaydeskObject | null>(null);
  const [saveStatus, setSaveStatus] = useState<SaveStatus>('idle');
  const [notesSession, setNotesSession] = useState(0);
  // draftRef is the synchronous source of truth: patch-then-save in one handler
  // must see the patched value, not the stale render closure.
  const draftRef = useRef<DaydeskObject | null>(null);
  const dirtyRef = useRef(false);
  const onUpdateRef = useRef(onUpdateCard);
  onUpdateRef.current = onUpdateCard;
  const { toast } = useToast();
  const toastRef = useRef(toast);
  toastRef.current = toast;

  const commit = useCallback((next: DaydeskObject | null) => {
    draftRef.current = next;
    setDraftState(next);
  }, []);

  const saver = useMemo(() => createSerialSaver<DaydeskObject>({
    getSnapshot: () => {
      if (!dirtyRef.current || !draftRef.current) return null;
      dirtyRef.current = false;
      return draftRef.current;
    },
    send: async (snapshot) => {
      try {
        await onUpdateRef.current(snapshot);
      } catch (err) {
        dirtyRef.current = true; // keep the edit so Retry / next blur resends it
        throw err;
      }
    },
    onStatus: (status) => setSaveStatus(status),
  }), []);

  /** Resolves true once the latest draft is persisted, false on failure (edit kept for Retry). */
  const save = useCallback((): Promise<boolean> => saver.save().then(
    () => true,
    () => {
      toastRef.current({ description: 'Changes were not saved. Check your connection and retry.', variant: 'destructive', duration: 5000 });
      return false;
    },
  ), [saver]);

  /** Saves until nothing is dirty (covers typing that lands mid-save). */
  const saveUntilClean = useCallback(async (): Promise<boolean> => {
    for (let i = 0; i < 5; i++) {
      if (!(await save())) return false;
      if (!dirtyRef.current && !saver.busy) return true;
    }
    return !dirtyRef.current;
  }, [save, saver]);

  // Re-initialise on card change and on every reopen, so the panel shows the
  // persisted card rather than a leftover local draft.
  useEffect(() => {
    if (!card || !isOpen) return;
    if (draftRef.current && draftRef.current.id !== card.id && dirtyRef.current) {
      // Flush edits for the card we are leaving before swapping drafts.
      const leaving = draftRef.current; // DeskPage queues per card id, so this cannot race
      dirtyRef.current = false;
      Promise.resolve(onUpdateRef.current(leaving)).catch(() => {
        toastRef.current({ description: `Changes to "${leaving.title || 'Untitled'}" were not saved.`, variant: 'destructive', duration: 5000 });
      });
    }
    commit(JSON.parse(JSON.stringify(card)));
    dirtyRef.current = false;
    setSaveStatus('idle');
    // Reset only the editor's view/selection, not the controlled draft. A new
    // session also handles reopening before the exit animation has finished.
    setNotesSession((session) => session + 1);
  }, [card?.id, isOpen]); // eslint-disable-line react-hooks/exhaustive-deps

  const patch = useCallback((updates: Partial<DaydeskObject>) => {
    const prev = draftRef.current;
    if (!prev) return;
    dirtyRef.current = true;
    commit({ ...prev, ...updates });
  }, [commit]);

  const patchPayload = useCallback((payloadUpdates: Record<string, unknown>) => {
    const prev = draftRef.current;
    if (!prev) return;
    dirtyRef.current = true;
    commit({ ...prev, payload: { ...prev.payload, ...payloadUpdates } });
  }, [commit]);

  const [closing, setClosing] = useState(false);
  // Close only after the latest draft is persisted; on failure stay open with Retry.
  const saveAndClose = async () => {
    if (closing) return;
    setClosing(true);
    try {
      if (await saveUntilClean()) onClose();
    } finally {
      setClosing(false);
    }
  };

  if (!draft) return null;

  type CheckItem = { id: string; text: string; done: boolean };
  const items: CheckItem[] = (draft.payload.items as CheckItem[]) || [];

  const currentItems = (): CheckItem[] => ((draftRef.current?.payload.items as CheckItem[]) || []);

  const updateItem = (id: string, changes: Partial<CheckItem>) => {
    patchPayload({ items: currentItems().map((it) => (it.id === id ? { ...it, ...changes } : it)) });
  };

  const addItem = () => {
    const newId = `i${Date.now()}`;
    patchPayload({ items: [...currentItems(), { id: newId, text: '', done: false }] });
    setTimeout(() => { document.getElementById(`item-${newId}`)?.focus(); }, 50);
  };

  const removeItem = (id: string) => {
    patchPayload({ items: currentItems().filter((it) => it.id !== id) });
  };

  const notesValue = resolveNoteText(draft);

  const onNotesChange = (v: string) => patch({ notes: v });

  // Toolbar actions merge into the latest draft so unsaved notes ride along.
  const handleMoveToToday = () => { patch({ bucket: 'today' }); saveAndClose(); };
  const handleArchive = () => { patch({ bucket: 'archive' }); saveAndClose(); };
  const handlePin = () => { patch({ priority: draft.priority >= 1 ? 0 : 1 }); saveAndClose(); };
  const setDateField = (key: string, raw: string) => {
    if (!raw) { patchPayload({ [key]: null }); return; }
    const d = new Date(raw);
    if (!Number.isNaN(d.getTime())) patchPayload({ [key]: d.toISOString() });
  };
  const handleDelete = () => {
    if (confirm('Delete this card?')) {
      // Deletion uses the same serial saver and per-card queue as edits. A
      // delayed active-card snapshot must never land after the discard.
      patch({ status: 'discarded' });
      void saveAndClose();
    }
  };

  return (
    <AnimatePresence>
      {isOpen && (
        <>
          <motion.div
            key="card-detail-backdrop"
            initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
            className="fixed inset-0 bg-black/20 backdrop-blur-[2px] z-50 hidden md:block"
            onClick={saveAndClose}
          />
          <motion.div
            initial={{ x: '100%', opacity: 0 }} animate={{ x: 0, opacity: 1 }} exit={{ x: '100%', opacity: 0 }}
            transition={{ type: 'spring', damping: 28, stiffness: 220 }}
            className="fixed top-0 right-0 bottom-0 w-full md:w-[460px] bg-background border-l border-border shadow-2xl z-50 flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Toolbar */}
            <div className="flex items-center justify-between px-5 py-3 border-b border-border/50 flex-shrink-0">
              <div className="flex gap-1">
                {draft.bucket !== 'today' && (
                  <button onClick={handleMoveToToday} title="Move to Today" className="p-2 rounded-lg text-amber-500 hover:bg-amber-50 hover:text-amber-600 transition-colors">
                    <Sun className="w-4 h-4" />
                  </button>
                )}
                <button onClick={handleArchive} title="Archive" className="p-2 rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground transition-colors">
                  <Archive className="w-4 h-4" />
                </button>
                <button
                  onClick={handlePin}
                  title={draft.priority >= 1 ? 'Unpin' : 'Pin to top'}
                  className={cn('p-2 rounded-lg transition-colors',
                    draft.priority >= 1 ? 'text-amber-500 bg-amber-50 hover:bg-amber-100' : 'text-muted-foreground hover:bg-muted hover:text-foreground'
                  )}
                >
                  <Pin className="w-4 h-4" />
                </button>
                <button onClick={handleDelete} title="Delete" className="p-2 rounded-lg text-red-400 hover:text-red-600 hover:bg-red-50 transition-colors">
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
              <div className="flex items-center gap-1">
                <SaveIndicator status={saveStatus} onRetry={() => { void save(); }} />
              <button onClick={saveAndClose} disabled={closing} data-testid="button-close-card" aria-label="Close card" className="p-2 rounded-full hover:bg-muted transition-colors text-muted-foreground">
                <X className="w-5 h-5" />
              </button>
              </div>
            </div>

            {/* Content */}
            <div className="flex-1 overflow-y-auto p-6">
              <div className="flex flex-col gap-6">
                <div>
                  <div className="text-[10px] font-semibold text-muted-foreground uppercase tracking-widest mb-2">{draft.type}</div>
                  <InlineText value={draft.title} onChange={(v) => patch({ title: v })} onBlur={save}
                    className="text-2xl font-semibold leading-tight" placeholder="Untitled card" />
                </div>

                {draft.type === 'note' && (
                  <NotesField key={`${draft.id}:${notesSession}`} value={notesValue} onChange={onNotesChange} onBlur={save} primary />
                )}

                {draft.type === 'checklist' && (
                  <div className="flex flex-col gap-1">
                    {items.map((item) => (
                      <div key={item.id} className="flex items-start gap-2 group py-1">
                        <GripVertical className="w-4 h-4 text-muted-foreground/30 mt-0.5 flex-shrink-0 opacity-0 group-hover:opacity-100 cursor-grab transition-opacity" />
                        <input
                          type="checkbox" checked={item.done}
                          onChange={() => { updateItem(item.id, { done: !item.done }); void save(); }}
                          className="mt-1 flex-shrink-0 w-4 h-4 rounded border-border/80 text-primary cursor-pointer"
                        />
                        <InlineText
                          value={item.text} onChange={(v) => updateItem(item.id, { text: v })} onBlur={save}
                          className={cn('flex-1 text-sm leading-relaxed pt-0.5', item.done && 'line-through text-muted-foreground')}
                          placeholder="Item text"
                        />
                        <button onClick={() => { removeItem(item.id); void save(); }}
                          className="opacity-0 group-hover:opacity-100 p-1 text-muted-foreground/50 hover:text-red-400 transition-all flex-shrink-0">
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                    <button onClick={addItem} className="flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground mt-1 py-1 transition-colors">
                      <Plus className="w-4 h-4" />Add item
                    </button>
                  </div>
                )}

                {draft.type === 'reminder' && (
                  <div className="space-y-3">
                    <FieldRow label="When">
                      <input type="datetime-local" value={toLocalDateTimeInput(draft.payload.when as string | undefined)}
                        onChange={(e) => setDateField('when', e.target.value)}
                        onBlur={save}
                        className="w-full bg-transparent text-sm outline-none border-none p-0 text-foreground" />
                    </FieldRow>
                    <FieldRow label="Where">
                      <InlineText value={(draft.payload.location as string) ?? ''} onChange={(v) => patchPayload({ location: v })} onBlur={save}
                        className="text-sm" placeholder="Location (optional)" />
                    </FieldRow>
                  </div>
                )}

                {draft.type === 'event' && (
                  <div className="space-y-3">
                    <FieldRow label="Start">
                      <input type="datetime-local" value={toLocalDateTimeInput(draft.payload.start as string | undefined)}
                        onChange={(e) => setDateField('start', e.target.value)}
                        onBlur={save} className="w-full bg-transparent text-sm outline-none border-none p-0" />
                    </FieldRow>
                    <FieldRow label="End">
                      <input type="datetime-local" value={toLocalDateTimeInput(draft.payload.end as string | undefined)}
                        onChange={(e) => setDateField('end', e.target.value)}
                        onBlur={save} className="w-full bg-transparent text-sm outline-none border-none p-0" />
                    </FieldRow>
                    <FieldRow label="Where">
                      <InlineText value={(draft.payload.location as string) ?? ''} onChange={(v) => patchPayload({ location: v })} onBlur={save}
                        className="text-sm" placeholder="Location (optional)" />
                    </FieldRow>
                  </div>
                )}

                {draft.type === 'link' && (
                  <div className="space-y-3">
                    <FieldRow label="URL">
                      <InlineText value={(draft.payload.url as string) ?? ''} onChange={(v) => patchPayload({ url: v })} onBlur={save}
                        className="text-sm text-primary font-medium break-all" placeholder="https://..." />
                    </FieldRow>
                    <FieldRow label="Summary">
                      <InlineText value={(draft.payload.summary as string) ?? ''} onChange={(v) => patchPayload({ summary: v })} onBlur={save}
                        multiline className="text-sm text-foreground/80" placeholder="What's this link about?" />
                    </FieldRow>
                  </div>
                )}

                {draft.type === 'media' && (
                  <div className="space-y-3">
                    <div className="w-full aspect-video bg-muted rounded-xl border border-border overflow-hidden">
                      {draft.payload.imageUrl ? (
                        <img src={draft.payload.imageUrl as string} className="w-full h-full object-cover" alt={draft.title} />
                      ) : (
                        <div className="w-full h-full bg-gradient-to-br from-indigo-50 to-rose-50 flex items-center justify-center text-muted-foreground text-sm">No image</div>
                      )}
                    </div>
                    <FieldRow label="Caption">
                      <InlineText value={(draft.payload.ocrText as string) ?? ''} onChange={(v) => patchPayload({ ocrText: v })} onBlur={save}
                        multiline className="text-sm italic text-foreground/80" placeholder="Caption or extracted text..." />
                    </FieldRow>
                  </div>
                )}

                {draft.type !== 'note' && (
                  <NotesField key={`${draft.id}:${notesSession}`} value={notesValue} onChange={onNotesChange} onBlur={save} />
                )}

                {Array.isArray(draft.tags) && draft.tags.length > 0 && (
                  <div className="pt-4 border-t border-border/40">
                    <div className="flex gap-2 flex-wrap">
                      {(draft.tags as string[]).map((tag) => (
                        <span key={tag} className="px-2.5 py-1 bg-muted rounded-md text-xs font-medium text-muted-foreground">#{tag}</span>
                      ))}
                    </div>
                  </div>
                )}

                <div className="pt-4 border-t border-border/30">
                  <div className="text-xs text-muted-foreground/50 flex flex-col gap-1">
                    <span>Created {new Date(draft.created_at).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}</span>
                    <span>Updated {new Date(draft.updated_at).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}</span>
                  </div>
                </div>
              </div>
            </div>
          </motion.div>
        </>
      )}
    </AnimatePresence>
  );
}

function SaveIndicator({ status, onRetry }: { status: SaveStatus; onRetry: () => void }) {
  if (status === 'saving') {
    return <span className="flex items-center gap-1 text-xs text-muted-foreground" data-testid="status-card-save"><Loader2 className="w-3.5 h-3.5 animate-spin" />Saving</span>;
  }
  if (status === 'saved') {
    return <span className="flex items-center gap-1 text-xs text-muted-foreground/70" data-testid="status-card-save"><Check className="w-3.5 h-3.5" />Saved</span>;
  }
  if (status === 'error') {
    return (
      <button onClick={onRetry} data-testid="button-retry-save"
        className="flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-destructive hover:bg-destructive/10 transition-colors">
        <AlertCircle className="w-3.5 h-3.5" />Not saved. Retry
      </button>
    );
  }
  return null;
}
