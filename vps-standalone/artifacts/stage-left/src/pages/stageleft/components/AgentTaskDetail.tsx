import { useEffect, useRef, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { X, Archive, Pin, Trash2, Sun, Loader2, AlertCircle, Check, Save, Terminal } from 'lucide-react';
import { cn } from '@/lib/utils';
import { DaydeskObject } from '../types';
import { MarkdownNotesEditor } from './MarkdownNotesEditor';
import { MarkdownContent } from './MarkdownContent';
import { errorMessage } from '../hooks/use-api';
import { buildAgentTaskPatch, dirtyFields, displayFields, EMPTY_DRAFTS, reconcileAfterSave, type AgentTaskDrafts, type AgentTaskServerFields } from '../lib/agent-task-draft';
import { AGENT_TASK_STATUSES, agentResponse, type AgentTaskStatus } from '../lib/agent-task';

interface AgentTaskDetailProps {
  card: DaydeskObject;
  isOpen: boolean;
  onClose: () => void;
  onPatchCard: (id: string, data: Record<string, unknown>) => Promise<unknown>;
  registerBeforeLeave?: BeforeLeaveRegistrar;
}

export type BeforeLeave = () => Promise<boolean>;
/** Register (fn) or unregister (null, previous fn) a before-leave guard. */
export type BeforeLeaveRegistrar = (fn: BeforeLeave | null, previous?: BeforeLeave) => void;

type Phase = 'idle' | 'saving' | 'saved' | 'error';

/**
 * Agent Task editor. Local state only holds owner drafts (null = untouched), so
 * polled card props (Response, status, title) always show through. Writes send
 * only the changed fields and never payload.response.
 */
export function AgentTaskDetail({ card, isOpen, onClose, onPatchCard, registerBeforeLeave }: AgentTaskDetailProps) {
  const [drafts, setDraftsState] = useState<AgentTaskDrafts>(EMPTY_DRAFTS);
  const [savePhase, setSavePhase] = useState<Phase>('idle');
  const [saveError, setSaveError] = useState<string | null>(null);
  const [pendingStatus, setPendingStatus] = useState<AgentTaskStatus | null>(null);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [actionBusy, setActionBusy] = useState(false);

  const mountedRef = useRef(true);
  useEffect(() => { mountedRef.current = true; return () => { mountedRef.current = false; }; }, []);
  const draftsRef = useRef<AgentTaskDrafts>(EMPTY_DRAFTS);
  const setDrafts = (next: AgentTaskDrafts) => {
    draftsRef.current = next;
    if (mountedRef.current) setDraftsState(next);
  };
  const server: AgentTaskServerFields = { title: card.title, notes: card.notes };
  const serverRef = useRef(server);
  serverRef.current = server;
  const savePromiseRef = useRef<Promise<boolean> | null>(null);
  const patchRef = useRef(onPatchCard);
  patchRef.current = onPatchCard;

  const response = agentResponse(card);

  // Response flash when the agent writes while the panel is open.
  const [responseFresh, setResponseFresh] = useState(false);
  const lastResponse = useRef(response);
  useEffect(() => {
    if (lastResponse.current === response) return;
    lastResponse.current = response;
    setResponseFresh(true);
    const t = window.setTimeout(() => setResponseFresh(false), 2400);
    return () => window.clearTimeout(t);
  }, [response]);

  const shown = displayFields(drafts, server);
  const titleValue = shown.title;
  const requestValue = shown.request;
  const dirtyState = dirtyFields(drafts, server);
  const requestDirty = dirtyState.request;
  const dirty = dirtyState.any;
  const shownStatus = (pendingStatus ?? card.status) as string;

  // Warn before a browser unload loses unsaved title/Request edits.
  useEffect(() => {
    if (!dirty) return;
    const handler = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [dirty]);

  /** False only on a failed request; edits typed during the save are retried by saveDrafts. */
  const runSave = async (): Promise<boolean> => {
    const sent = draftsRef.current;
    const data = buildAgentTaskPatch(sent, serverRef.current);
    if (Object.keys(data).length === 0) return true;
    if (mountedRef.current) { setSavePhase('saving'); setSaveError(null); }
    try {
      await patchRef.current(card.id, data);
      const next = reconcileAfterSave(draftsRef.current, sent, data);
      setDrafts(next);
      if (mountedRef.current) setSavePhase('saved');
      return true;
    } catch (err) {
      if (mountedRef.current) {
        setSavePhase('error');
        setSaveError(errorMessage(err, 'Request was not saved. Your text is still here.'));
      }
      return false;
    }
  };

  /** Saves dirty title/request; waits for any in-flight save. True when nothing remains unsaved. */
  const saveDrafts = async (): Promise<boolean> => {
    for (let i = 0; i < 4; i++) {
      if (savePromiseRef.current) { await savePromiseRef.current; continue; }
      const p = runSave();
      savePromiseRef.current = p;
      let ok: boolean;
      try { ok = await p; } finally { savePromiseRef.current = null; }
      if (!ok) return false;
      if (!dirtyFields(draftsRef.current, serverRef.current).any) return true;
    }
    return !dirtyFields(draftsRef.current, serverRef.current).any;
  };

  const saveDraftsRef = useRef(saveDrafts);
  saveDraftsRef.current = saveDrafts;

  // Let DeskPage ask this panel to persist drafts before switching cards.
  const registerRef = useRef(registerBeforeLeave);
  registerRef.current = registerBeforeLeave;
  useEffect(() => {
    const fn = () => saveDraftsRef.current();
    registerRef.current?.(fn);
    return () => registerRef.current?.(null, fn);
  }, []);

  const statusInFlight = pendingStatus !== null;
  const changeStatus = async (next: AgentTaskStatus) => {
    if (statusInFlight || next === card.status) return;
    setPendingStatus(next);
    setStatusError(null);
    try {
      await patchRef.current(card.id, { status: next });
    } catch (err) {
      if (mountedRef.current) setStatusError(errorMessage(err, 'Status was not changed. Try again.'));
    } finally {
      if (mountedRef.current) setPendingStatus(null);
    }
  };

  const tryClose = async () => {
    if (actionBusy) return;
    if (!dirty) { onClose(); return; }
    setActionBusy(true);
    try { if (await saveDrafts()) onClose(); } finally { if (mountedRef.current) setActionBusy(false); }
  };

  const discardAndClose = () => {
    if (!confirm('Discard your unsaved changes to this task?')) return;
    setDrafts(EMPTY_DRAFTS);
    onClose();
  };

  /** Toolbar actions persist drafts first so nothing is lost, then patch only the action field. */
  const runAction = async (data: Record<string, unknown>, close: boolean) => {
    if (actionBusy) return;
    setActionBusy(true);
    try {
      if (dirty && !(await saveDrafts())) return;
      await patchRef.current(card.id, data);
      if (close) onClose();
    } catch (err) {
      if (mountedRef.current) {
        setSavePhase('error');
        setSaveError(errorMessage(err, 'That change was not saved. Try again.'));
      }
    } finally {
      if (mountedRef.current) setActionBusy(false);
    }
  };

  const handleDelete = () => {
    const msg = dirty ? 'Delete this task? Unsaved edits will be lost.' : 'Delete this task?';
    if (!confirm(msg)) return;
    setActionBusy(true);
    patchRef.current(card.id, { status: 'discarded' })
      .then(() => { setDrafts(EMPTY_DRAFTS); onClose(); })
      .catch((err) => { if (mountedRef.current) { setSavePhase('error'); setSaveError(errorMessage(err, 'Could not delete. Try again.')); } })
      .finally(() => { if (mountedRef.current) setActionBusy(false); });
  };

  const pinned = card.priority >= 1;

  return (
    <AnimatePresence>
      {isOpen && (
        <>
          <motion.div
            key="agent-detail-backdrop"
            initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
            className="fixed inset-0 bg-black/20 backdrop-blur-[2px] z-50 hidden md:block"
            onClick={() => { void tryClose(); }}
          />
          <motion.div
            key="agent-detail-panel"
            initial={{ x: '100%', opacity: 0 }} animate={{ x: 0, opacity: 1 }} exit={{ x: '100%', opacity: 0 }}
            transition={{ type: 'spring', damping: 28, stiffness: 220 }}
            className="fixed top-0 right-0 bottom-0 w-full md:w-[520px] bg-background border-l border-border shadow-2xl z-50 flex flex-col"
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-label="Agent Tasks"
            data-testid="panel-agent-task"
          >
            <div className="flex items-center justify-between px-5 py-3 border-b border-border/50 flex-shrink-0">
              <div className="flex gap-1">
                {card.bucket !== 'today' && (
                  <button onClick={() => { void runAction({ bucket: 'today' }, true); }} disabled={actionBusy} title="Move to Today" aria-label="Move to Today" data-testid="button-agent-move-today"
                    className="p-2 rounded-lg text-amber-500 hover:bg-amber-50 hover:text-amber-600 transition-colors disabled:opacity-50">
                    <Sun className="w-4 h-4" />
                  </button>
                )}
                <button onClick={() => { void runAction({ bucket: 'archive' }, true); }} disabled={actionBusy} title="Archive" aria-label="Archive" data-testid="button-agent-archive"
                  className="p-2 rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground transition-colors disabled:opacity-50">
                  <Archive className="w-4 h-4" />
                </button>
                <button onClick={() => { void runAction({ priority: pinned ? 0 : 1 }, false); }} disabled={actionBusy}
                  title={pinned ? 'Unpin' : 'Pin to top'} aria-label={pinned ? 'Unpin' : 'Pin to top'} aria-pressed={pinned} data-testid="button-agent-pin"
                  className={cn('p-2 rounded-lg transition-colors disabled:opacity-50',
                    pinned ? 'text-amber-500 bg-amber-50 hover:bg-amber-100' : 'text-muted-foreground hover:bg-muted hover:text-foreground')}>
                  <Pin className="w-4 h-4" />
                </button>
                <button onClick={handleDelete} disabled={actionBusy} title="Delete" aria-label="Delete" data-testid="button-agent-delete"
                  className="p-2 rounded-lg text-red-400 hover:text-red-600 hover:bg-red-50 transition-colors disabled:opacity-50">
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
              <div className="flex items-center gap-1">
                <SavePhaseIndicator phase={savePhase} dirty={dirty} />
                <button onClick={() => { void tryClose(); }} disabled={actionBusy} data-testid="button-close-card" aria-label="Close card"
                  className="p-2 rounded-full hover:bg-muted transition-colors text-muted-foreground disabled:opacity-50">
                  {actionBusy ? <Loader2 className="w-5 h-5 animate-spin" /> : <X className="w-5 h-5" />}
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-6">
              <div className="flex flex-col gap-6">
                <div>
                  <div className="flex items-center gap-1.5 text-[10px] font-semibold text-muted-foreground uppercase tracking-widest mb-2">
                    <Terminal className="w-3 h-3" /> Agent Tasks
                  </div>
                  <input
                    value={titleValue}
                    onChange={(e) => setDrafts({ ...draftsRef.current, title: e.target.value })}
                    maxLength={500}
                    aria-label="Task title"
                    placeholder="Untitled task"
                    data-testid="input-agent-title"
                    className="w-full bg-transparent outline-none border-none p-0 text-2xl font-semibold leading-tight placeholder:text-muted-foreground/40"
                  />
                </div>

                <fieldset>
                  <legend className="text-[10px] font-semibold uppercase tracking-widest text-muted-foreground mb-2">Status</legend>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5" role="radiogroup" aria-label="Task status">
                    {AGENT_TASK_STATUSES.map((s) => {
                      const selected = shownStatus === s.value;
                      const pending = pendingStatus === s.value;
                      return (
                        <button
                          key={s.value}
                          type="button"
                          role="radio"
                          aria-checked={selected}
                          disabled={statusInFlight}
                          aria-busy={pending}
                          onClick={() => { void changeStatus(s.value); }}
                          data-testid={`button-agent-status-${s.value}`}
                          className={cn(
                            'flex items-center justify-center gap-1.5 rounded-xl border px-2 py-2 text-xs font-medium transition-colors disabled:cursor-wait',
                            statusInFlight && !pending && 'opacity-50',
                            selected ? s.chip + ' ring-1 ring-inset ring-current/20' : 'border-border text-muted-foreground hover:text-foreground hover:bg-muted',
                          )}
                        >
                          {pending ? <Loader2 className="h-3 w-3 animate-spin" /> : <span className={cn('h-1.5 w-1.5 rounded-full', s.dot)} />}
                          {s.label}
                        </button>
                      );
                    })}
                  </div>
                  {statusInFlight && (
                    <p className="mt-2 text-xs text-muted-foreground" role="status" data-testid="text-agent-status-pending">Saving status...</p>
                  )}
                  {statusError && (
                    <p className="mt-2 flex items-center gap-1 text-xs text-destructive" role="alert" data-testid="text-agent-status-error">
                      <AlertCircle className="h-3.5 w-3.5" /> {statusError}
                    </p>
                  )}
                </fieldset>

                <section aria-labelledby="agent-request-label">
                  <div className="flex items-center justify-between mb-2">
                    <h3 id="agent-request-label" className="text-[10px] font-semibold uppercase tracking-widest text-muted-foreground">Request</h3>
                    {requestDirty && <span className="text-[11px] text-amber-600" data-testid="text-agent-request-unsaved">Unsaved</span>}
                  </div>
                  <MarkdownNotesEditor
                    value={requestValue}
                    onChange={(v) => setDrafts({ ...draftsRef.current, request: v })}
                    onBlur={() => undefined}
                    minHeightClass="min-h-[140px]"
                    placeholder="What should your agent do?"
                    testIdPrefix="agent-request"
                    ariaLabel="Request (Markdown)"
                  />
                  {savePhase === 'error' && saveError && (
                    <p className="mt-2 flex items-center gap-1 text-xs text-destructive" role="alert" data-testid="text-agent-save-error">
                      <AlertCircle className="h-3.5 w-3.5" /> {saveError}
                    </p>
                  )}
                  <div className="mt-3 flex items-center justify-end gap-2">
                    {dirty && (
                      <button type="button" onClick={discardAndClose} data-testid="button-agent-discard"
                        className="h-9 px-3 rounded-full text-xs font-medium text-muted-foreground hover:text-foreground hover:bg-muted">
                        Discard changes
                      </button>
                    )}
                    <button type="button" onClick={() => { void saveDrafts(); }} disabled={!dirty || savePhase === 'saving' || actionBusy} data-testid="button-agent-save"
                      className="h-9 px-4 rounded-full text-xs font-medium bg-primary text-primary-foreground disabled:opacity-40 inline-flex items-center gap-1.5">
                      {savePhase === 'saving' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
                      {savePhase === 'error' ? 'Retry save' : 'Save request'}
                    </button>
                  </div>
                </section>

                <section aria-labelledby="agent-response-label" aria-live="polite"
                  className={cn('rounded-2xl border bg-muted/40 px-4 py-3.5 transition-colors duration-700',
                    responseFresh ? 'border-primary/50' : 'border-border/60')}
                  data-testid="section-agent-response">
                  <div className="flex items-center justify-between mb-2">
                    <h3 id="agent-response-label" className="text-[10px] font-semibold uppercase tracking-widest text-muted-foreground">Response</h3>
                    <span className="text-[10px] text-muted-foreground/70">{responseFresh ? 'Just updated' : 'Written by your agent · read only'}</span>
                  </div>
                  {response.trim() ? (
                    <div data-testid="text-agent-response"><MarkdownContent className="text-[14px]">{response}</MarkdownContent></div>
                  ) : (
                    <div className="py-4 text-center" data-testid="text-agent-response-empty">
                      <p className="text-sm text-foreground/80">Waiting for your agent.</p>
                      <p className="mt-1 text-xs text-muted-foreground">Nothing is sent automatically. Your external agent reads this Request and writes its Response here.</p>
                    </div>
                  )}
                </section>

                <div className="pt-4 border-t border-border/30 text-xs text-muted-foreground/50 flex flex-col gap-1">
                  <span>Created {new Date(card.created_at).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}</span>
                  <span>Updated {new Date(card.updated_at).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</span>
                </div>
              </div>
            </div>
          </motion.div>
        </>
      )}
    </AnimatePresence>
  );
}

function SavePhaseIndicator({ phase, dirty }: { phase: Phase; dirty: boolean }) {
  if (phase === 'saving') return <span className="flex items-center gap-1 text-xs text-muted-foreground" data-testid="status-card-save"><Loader2 className="w-3.5 h-3.5 animate-spin" />Saving</span>;
  if (phase === 'error') return <span className="flex items-center gap-1 text-xs text-destructive" data-testid="status-card-save"><AlertCircle className="w-3.5 h-3.5" />Not saved</span>;
  if (dirty) return <span className="text-xs text-amber-600" data-testid="status-card-save">Unsaved</span>;
  if (phase === 'saved') return <span className="flex items-center gap-1 text-xs text-muted-foreground/70" data-testid="status-card-save"><Check className="w-3.5 h-3.5" />Saved</span>;
  return null;
}
