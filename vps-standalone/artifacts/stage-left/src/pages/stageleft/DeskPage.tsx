import { useState, useMemo, useCallback, useEffect, useRef } from 'react';
import { useTheme } from './hooks/use-theme';
import { useQueryClient } from '@tanstack/react-query';
import {
  useListObjects,
  getListObjectsQueryKey,
  useUpdateObject,
  useReorderTodayObjects,
} from './hooks/use-api';
import { TopBar } from './components/TopBar';
import { TabBar } from './components/TabBar';
import { ChatComposer } from './components/ChatComposer';
import { CardGrid } from './components/CardGrid';
import { CardList } from './components/CardList';
import { CardDetail } from './components/CardDetail';
import type { BeforeLeave } from './components/AgentTaskDetail';
import { ChatHistory } from './components/ChatHistory';
import { ApiTokens } from './components/ApiTokens';
import { AgendaPanel, countOverdueAgendaItems } from './components/AgendaPanel';
import { AgendaRibbon } from './components/AgendaRibbon';
import { ObjectBucket, DaydeskObject } from './types';
import { createKeyedQueue, diffUpdatePayload, toUpdatePayload } from './lib/card-update';
import { deskListParams, deskResultGroups } from './lib/desk-search';
import { Skeleton } from '@/components/ui/skeleton';
import { Sun, CalendarDays, Archive as ArchiveIcon, AlertTriangle, RotateCw } from 'lucide-react';
import { useToast } from '@/hooks/use-toast';
import type { DeskSession } from '@workspace/api-client-react';
import { NewCardDialog } from './components/NewCardDialog';
import { SettingsDialog } from './components/SettingsDialog';
import { errorMessage } from './hooks/use-api';
import { useBucketSwipe } from './hooks/use-bucket-swipe';

const EMPTY_STATES: Record<ObjectBucket, { icon: React.ReactNode; heading: string; sub: string }> = {
  today: {
    icon: <Sun className="w-10 h-10" strokeWidth={1.5} />,
    heading: 'Your day is a blank slate',
    sub: 'Tell StageLeft what to capture, or add a card by hand: a task, note, reminder, or link.',
  },
  week: {
    icon: <CalendarDays className="w-10 h-10" strokeWidth={1.5} />,
    heading: 'Nothing planned this week',
    sub: 'Add cards to your week to keep longer-horizon items in view.',
  },
  archive: {
    icon: <ArchiveIcon className="w-10 h-10" strokeWidth={1.5} />,
    heading: 'Archive is empty',
    sub: 'Older cards roll here automatically each day.',
  },
};

function BucketEmptyState({ bucket }: { bucket: ObjectBucket }) {
  const state = EMPTY_STATES[bucket];
  return (
    <div className="h-full flex flex-col items-center justify-center text-center mt-20 select-none">
      <div className="mb-4 text-muted-foreground/50">{state.icon}</div>
      <h3 className="font-semibold text-lg text-foreground mb-1.5">{state.heading}</h3>
      <p className="text-sm text-muted-foreground max-w-xs leading-relaxed">{state.sub}</p>
    </div>
  );
}

function ListError({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div className="h-full flex flex-col items-center justify-center text-center mt-20" data-testid="status-list-error">
      <div className="mb-4 text-destructive/70"><AlertTriangle className="w-10 h-10" strokeWidth={1.5} /></div>
      <h3 className="font-semibold text-lg text-foreground mb-1.5">Couldn't load your desk</h3>
      <p className="text-sm text-muted-foreground max-w-xs leading-relaxed mb-4">{message}</p>
      <button onClick={onRetry} data-testid="button-retry-list" className="inline-flex items-center gap-1.5 text-sm font-medium text-primary hover:underline">
        <RotateCw className="h-3.5 w-3.5" /> Try again
      </button>
    </div>
  );
}

export function DeskPage({ session, onSignOut }: { session: DeskSession; onSignOut: () => Promise<void> }) {
  const { toast } = useToast();
  const toastRef = useRef(toast);
  toastRef.current = toast;
  const [newCardOpen, setNewCardOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const { theme, setTheme, toggle: toggleTheme } = useTheme();
  const [activeTab, setActiveTab] = useState<ObjectBucket>('today');
  const [selectedCardId, setSelectedCardId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyRefresh, setHistoryRefresh] = useState(0);
  const [apiTokensOpen, setApiTokensOpen] = useState(false);
  const [agendaOpen, setAgendaOpen] = useState<boolean>(() => {
    try { return localStorage.getItem('stageleft:agenda-open') === 'true'; } catch { return false; }
  });
  const queryClient = useQueryClient();

  useEffect(() => {
    try { localStorage.setItem('stageleft:agenda-open', String(agendaOpen)); } catch { /* ignore */ }
  }, [agendaOpen]);

  const { data: allObjects = [], isError: allError } = useListObjects(
    { bucket: 'all' },
    { query: { queryKey: [...getListObjectsQueryKey({ bucket: 'all' })] } },
  );

  const searchTerm = searchQuery.trim();
  const isSearching = searchTerm.length > 0;
  const listParams = deskListParams(activeTab, searchQuery);
  const { data: tabObjects = [], isLoading, isError: tabError, error: tabErrorObj, refetch: refetchTab, isFetching } = useListObjects(listParams, {
    query: { queryKey: [...getListObjectsQueryKey(listParams)] },
  });

  const updateObject = useUpdateObject();
  const updateRef = useRef(updateObject.mutateAsync);
  updateRef.current = updateObject.mutateAsync;
  const enqueueRef = useRef(createKeyedQueue());
  const reorderToday = useReorderTodayObjects();

  const invalidateAll = useCallback(() => {
    queryClient.invalidateQueries({ queryKey: getListObjectsQueryKey({ bucket: 'all' }) });
    queryClient.invalidateQueries({ queryKey: getListObjectsQueryKey(listParams) });
  }, [queryClient, listParams]); // eslint-disable-line react-hooks/exhaustive-deps

  const counts = useMemo(() => {
    const c: Record<ObjectBucket, number> = { today: 0, week: 0, archive: 0 };
    (allObjects as DaydeskObject[]).forEach((card) => {
      if (card.status !== 'discarded' && card.bucket in c) {
        c[card.bucket as ObjectBucket]++;
      }
    });
    return c;
  }, [allObjects]);

  const overdueCount = useMemo(
    () => countOverdueAgendaItems(allObjects as DaydeskObject[]),
    [allObjects],
  );

  // All full-card writes go through one per-card queue so they never race.
  const sendCardUpdate = useCallback(
    (id: string, data: Record<string, unknown>, silent = false) =>
      enqueueRef.current(id, () => updateRef.current({ id, data })).then(
        (res) => { invalidateAll(); return res; },
        (err) => {
          if (!silent) toastRef.current({ description: errorMessage(err, 'Could not save that change. Try again.'), variant: 'destructive', duration: 4000 });
          invalidateAll();
          throw err;
        },
      ),
    [invalidateAll],
  );

  const handleUpdateCard = useCallback(
    (updatedCard: DaydeskObject) => {
      const base = (allObjects as DaydeskObject[]).find((c) => c.id === updatedCard.id);
      const data = diffUpdatePayload(base, updatedCard);
      if (Object.keys(data).length === 0) return;
      sendCardUpdate(updatedCard.id, data).catch(() => undefined);
    },
    [allObjects, sendCardUpdate],
  );

  const handleSearchResult = useCallback(() => {
    setHistoryRefresh((n) => n + 1);
    setHistoryOpen(true);
  }, []);

  // CardDetail awaits this so it can serialise writes and surface failures.
  const handleDetailUpdate = useCallback(
    (card: DaydeskObject) => sendCardUpdate(card.id, toUpdatePayload(card), true),
    [sendCardUpdate],
  );

  // Agent Task detail sends only dirty fields, never full snapshots.
  const handleDetailPatch = useCallback(
    (id: string, data: Record<string, unknown>) => sendCardUpdate(id, data, true),
    [sendCardUpdate],
  );

  // An open Agent Tasks panel registers a guard that saves drafts; a failed
  // save blocks switching so its editor never unmounts with unsaved work.
  const beforeLeaveRef = useRef<BeforeLeave | null>(null);
  const registerBeforeLeave = useCallback((fn: BeforeLeave | null, previous?: BeforeLeave) => {
    if (fn) beforeLeaveRef.current = fn;
    else if (!previous || beforeLeaveRef.current === previous) beforeLeaveRef.current = null;
  }, []);
  const selectedIdRef = useRef(selectedCardId);
  selectedIdRef.current = selectedCardId;
  const selectCard = useCallback(async (id: string | null): Promise<boolean> => {
    if (id === selectedIdRef.current) return true;
    const guard = beforeLeaveRef.current;
    if (guard && selectedIdRef.current !== null && !(await guard())) {
      toastRef.current({ description: 'Save or discard your Agent Tasks edits before switching cards.', variant: 'destructive', duration: 4000 });
      return false;
    }
    setSelectedCardId(id);
    return true;
  }, []);

  const handleTabChange = useCallback((tab: ObjectBucket) => {
    setActiveTab(tab);
    setSearchQuery('');
  }, []);

  const bucketSwipe = useBucketSwipe(activeTab, handleTabChange,
    !selectedCardId && !newCardOpen && !settingsOpen && !historyOpen && !apiTokensOpen);

  const handleOpenCardFromHistory = useCallback((id: string) => {
    void selectCard(id).then((ok) => { if (ok) setHistoryOpen(false); });
  }, [selectCard]);

  const filteredCards = tabObjects as DaydeskObject[];
  const resultGroups = deskResultGroups(filteredCards, activeTab, isSearching);
  const allObjectsTyped = allObjects as DaydeskObject[];
  const selectedCard =
    filteredCards.find((c) => c.id === selectedCardId) ??
    allObjectsTyped.find((c) => c.id === selectedCardId) ??
    null;

  return (
    <div className="min-h-[100dvh] bg-background text-foreground flex flex-col font-sans">
      <TopBar
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
        onHistoryOpen={() => setHistoryOpen(true)}
        onApiTokensOpen={() => setApiTokensOpen(true)}
        onAgendaOpen={() => setAgendaOpen((o) => !o)}
        overdueCount={overdueCount}
        onThemeToggle={toggleTheme}
        currentTheme={theme}
        onNewCard={() => setNewCardOpen(true)}
        onSettingsOpen={() => setSettingsOpen(true)}
      />

      <main
        {...bucketSwipe}
        data-testid="bucket-swipe-background"
        className={`flex-1 flex flex-col w-full max-w-[1400px] mx-auto pb-32 transition-all duration-300${agendaOpen ? ' md:pr-[300px]' : ''}`}
      >
        <TabBar activeTab={activeTab} onTabChange={handleTabChange} counts={counts} />

        <AgendaRibbon
          allObjects={allObjectsTyped}
          onSelect={(card) => { void selectCard(card.id); }}
        />

        <div className="flex-1 px-4 md:px-6 py-4">
          {isSearching && (
            <p className="mb-4 text-sm text-muted-foreground" role="status" data-testid="search-scope">
              {isLoading || isFetching ? 'Searching' : 'Search results'} across Today, Week, and Archive
            </p>
          )}
          {allError && !tabError && (
            <div className="mb-4 rounded-xl border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive" data-testid="status-counts-error">
              Counts and agenda may be out of date. The server didn't answer.
            </div>
          )}
          {isLoading ? (
            <div className="columns-1 md:columns-2 lg:columns-3 xl:columns-4 gap-4">
              {[1, 2, 3, 4].map((i) => (
                <Skeleton key={i} className="h-40 w-full rounded-2xl break-inside-avoid mb-4" />
              ))}
            </div>
          ) : tabError && filteredCards.length === 0 ? (
            <ListError
              message={isFetching ? 'Retrying...' : errorMessage(tabErrorObj, 'The server did not answer. Your cards are safe.')}
              onRetry={() => { void refetchTab(); }}
            />
          ) : filteredCards.length === 0 ? (
            isSearching ? (
              <div className="mt-20 text-center" data-testid="search-empty">
                <h3 className="font-semibold text-lg mb-1.5">No matching cards</h3>
                <p className="text-sm text-muted-foreground">No results for “{searchTerm}” in Today, Week, or Archive.</p>
                <button onClick={() => setSearchQuery('')} className="mt-4 text-sm font-medium text-primary hover:underline">Clear search</button>
              </div>
            ) : <BucketEmptyState bucket={activeTab} />
          ) : (
            <>
              {resultGroups.map(({ bucket, cards }) => (
                <section key={bucket} className={isSearching ? 'mb-6' : undefined} aria-label={isSearching ? `${bucket === 'today' ? 'Today' : bucket === 'week' ? 'Week' : 'Archive'} search results` : undefined}>
                  {isSearching && (
                    <h2 className="mb-3 text-sm font-semibold">
                      {bucket === 'today' ? 'Today' : bucket === 'week' ? 'Week' : 'Archive'} · {cards.length}
                    </h2>
                  )}
              <div className="hidden md:block">
                <CardGrid
                  cards={cards}
                  onCardClick={(id) => { void selectCard(id); }}
                  onUpdateCard={handleUpdateCard}
                  onCardAction={(cardId, action) => {
                    if (action === 'edit') {
                      void selectCard(cardId);
                    } else if (action === 'move-today') {
                      void sendCardUpdate(cardId, { bucket: 'today' }).catch(() => undefined);
                    } else if (action === 'archive') {
                      void sendCardUpdate(cardId, { bucket: 'archive' }).catch(() => undefined);
                    } else if (action === 'pin') {
                      const card = filteredCards.find((c) => c.id === cardId);
                      if (card) {
                        void sendCardUpdate(cardId, { priority: card.priority >= 1 ? 0 : 1 }).catch(() => undefined);
                      }
                    } else if (action === 'delete') {
                      void sendCardUpdate(cardId, { status: 'discarded' }).catch(() => undefined);
                    }
                  }}
                />
              </div>
              <div className="block md:hidden">
                <CardList
                  cards={cards}
                   reorderEnabled={activeTab === 'today' && !isSearching}
                   onReorder={async (ids) => (await reorderToday.mutateAsync(ids)) as unknown as DaydeskObject[]}
                  onUpdateCard={handleUpdateCard}
                  onMoveCard={(id, updates) => {
                    void sendCardUpdate(
                      id, {
                          ...(updates.bucket && { bucket: updates.bucket as 'today' | 'week' | 'archive' }),
                          ...(updates.status && { status: updates.status as 'active' | 'ready_for_review' | 'done' | 'on_hold' | 'snoozed' | 'discarded' }),
                          ...(updates.priority !== undefined && { priority: updates.priority }),
                      },
                    ).catch(() => undefined);
                  }}
                  onDeleteCard={(id) => {
                    void sendCardUpdate(id, { status: 'discarded' }).catch(() => undefined);
                  }}
                  onOpenCard={(card) => { void selectCard(card.id); }}
                />
              </div>
                </section>
              ))}
            </>
          )}
        </div>
      </main>

      <ChatComposer
        onCardCreated={invalidateAll}
        onSearchResult={handleSearchResult}
        aiConfigured={session.aiConfigured}
        onNewCard={() => setNewCardOpen(true)}
      />

      <NewCardDialog
        open={newCardOpen}
        onClose={() => setNewCardOpen(false)}
        defaultBucket={activeTab}
        onCreated={invalidateAll}
      />

      <SettingsDialog
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        session={session}
        theme={theme}
        onThemeChange={setTheme}
        onApiTokensOpen={() => setApiTokensOpen(true)}
        onSignOut={onSignOut}
      />

      <CardDetail
        card={selectedCard}
        isOpen={!!selectedCard}
        onClose={() => setSelectedCardId(null)}
        onUpdateCard={handleDetailUpdate}
        onPatchCard={handleDetailPatch}
        registerBeforeLeave={registerBeforeLeave}
      />

      <ChatHistory
        isOpen={historyOpen}
        onClose={() => setHistoryOpen(false)}
        allObjects={allObjectsTyped}
        onOpenCard={handleOpenCardFromHistory}
        refreshKey={historyRefresh}
      />

      <ApiTokens
        open={apiTokensOpen}
        onClose={() => setApiTokensOpen(false)}
      />

      <AgendaPanel
        isOpen={agendaOpen}
        onClose={() => setAgendaOpen(false)}
        allObjects={allObjectsTyped}
        onSelect={(card) => { void selectCard(card.id); }}
      />
    </div>
  );
}
