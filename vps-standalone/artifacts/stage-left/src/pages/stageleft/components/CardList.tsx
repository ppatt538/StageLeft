import React, { useState, useRef, useEffect, useCallback } from 'react';
import { DaydeskObject } from '../types';
import { ChecklistCard } from './cards/ChecklistCard';
import { NoteCard } from './cards/NoteCard';
import { ReminderCard } from './cards/ReminderCard';
import { LinkCard } from './cards/LinkCard';
import { MediaCard } from './cards/MediaCard';
import { AgentTaskCard } from './cards/AgentTaskCard';
import {
  motion, AnimatePresence,
  useMotionValue, useTransform,
  animate as motionAnimate,
} from 'framer-motion';
import {
  CheckSquare, AlignLeft, Clock, Link as LinkIcon,
  Image as ImageIcon, ChevronRight,
  CalendarDays, Pin, Trash2, Pencil, Sun, GripVertical, Terminal,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { agentStatusLabel, agentResponse } from '../lib/agent-task';
import { moveItem, moveItemWithinGroup, movedBeforeHold, REORDER_HOLD_MS } from './card-list-reorder';

export interface CardListProps {
  cards: DaydeskObject[];
  onUpdateCard: (card: DaydeskObject) => void;
  onMoveCard?: (id: string, updates: { bucket?: string; status?: string; priority?: number }) => void;
  onDeleteCard?: (id: string) => void;
  onOpenCard?: (card: DaydeskObject) => void;
  reorderEnabled?: boolean;
  onReorder?: (ids: string[]) => Promise<DaydeskObject[]>;
}

const TYPE_CONFIG: Record<string, { Icon: React.ComponentType<{ className?: string }>; bg: string; fg: string }> = {
  checklist: { Icon: CheckSquare, bg: 'bg-[#edf4ee]', fg: 'text-[#3d6e50]' },
  note:      { Icon: AlignLeft,   bg: 'bg-[#f3f2ef]', fg: 'text-[#5e5a55]' },
  reminder:  { Icon: Clock,       bg: 'bg-[#f5f1e8]', fg: 'text-[#7a6030]' },
  event:     { Icon: Clock,       bg: 'bg-[#f5f1e8]', fg: 'text-[#7a6030]' },
  link:      { Icon: LinkIcon,    bg: 'bg-[#edf1f7]', fg: 'text-[#3a5272]' },
  media:     { Icon: ImageIcon,   bg: 'bg-[#f1eef7]', fg: 'text-[#5c4878]' },
  poster:    { Icon: ImageIcon,   bg: 'bg-[#f1eef7]', fg: 'text-[#5c4878]' },
  agent_task: { Icon: Terminal,   bg: 'bg-[#e9f1f1]', fg: 'text-[#2f5f63]' },
};

function getMediaDisplayTitle(title: string, payload: Record<string, unknown>): string {
  const isRawFilename =
    /\.(jpe?g|png|gif|webp|heic|avif|bmp|tiff?)$/i.test(title) ||
    /^(IMG|DSC|DCIM|image|photo|screenshot|file)[\s_.-]/i.test(title) ||
    /^\d{8}[_-]?\d{6}/i.test(title);
  if (!isRawFilename && title?.trim()) return title;
  const extracted = payload.extractedTitle as string | undefined;
  if (extracted?.trim()) return extracted.trim();
  return payload.imageUrl ? 'Captured image' : 'Photo';
}

const LEFT_STRIP_W_3 = 184;
const LEFT_STRIP_W_4 = 244;
const RIGHT_STRIP_W  = 72;

function ActionBtn({ icon: Icon, label, colorClass, onClick }: {
  icon: React.ComponentType<{ className?: string }>; label: string; colorClass: string; onClick: () => void;
}) {
  return (
    <button
      className={cn('flex flex-col items-center justify-center gap-0.5 shrink-0', 'w-14 h-14 rounded-xl text-[10px] font-semibold tracking-wide', colorClass)}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => { e.stopPropagation(); onClick(); }}
    >
      <Icon className="w-[17px] h-[17px]" />
      {label}
    </button>
  );
}

interface SwipeableCardProps {
  card: DaydeskObject;
  isExpanded: boolean;
  onToggleExpand: () => void;
  openSwipeId: string | null;
  onSetOpenSwipe: (id: string | null) => void;
  onUpdateCard: (card: DaydeskObject) => void;
  onMoveCard?: (id: string, updates: { bucket?: string; status?: string; priority?: number }) => void;
  onDeleteCard?: (id: string) => void;
  onOpenCard?: (card: DaydeskObject) => void;
  reorderHandle?: React.ReactNode;
  isReordering?: boolean;
}

function SwipeableCard({
  card, isExpanded, onToggleExpand, openSwipeId, onSetOpenSwipe,
  onUpdateCard, onMoveCard, onDeleteCard, onOpenCard, reorderHandle, isReordering,
}: SwipeableCardProps) {
  const x = useMotionValue(0);
  const [stripDir, setStripDir] = useState<'left' | 'right' | null>(null);
  const hasDragged     = useRef(false);
  const longPressTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const longPressFired = useRef(false);
  const isThisOpen = openSwipeId === card.id;
  const showMoveToToday = card.bucket === 'week' || card.bucket === 'archive';
  const LEFT_STRIP_W    = showMoveToToday ? LEFT_STRIP_W_4 : LEFT_STRIP_W_3;
  const AUTO_DELETE_X   = -(LEFT_STRIP_W * 1.7);

  const leftOpacity  = useTransform(x, [-LEFT_STRIP_W, -30, 0], [1, 0.7, 0]);
  const rightOpacity = useTransform(x, [0, 30, RIGHT_STRIP_W], [0, 0.7, 1]);

  useEffect(() => {
    if (!isThisOpen && x.get() !== 0) {
      motionAnimate(x, 0, { type: 'spring', damping: 32, stiffness: 420 });
      setStripDir(null);
    }
  }, [openSwipeId]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    return () => { if (longPressTimer.current) clearTimeout(longPressTimer.current); };
  }, []);

  const snapBack = () => {
    motionAnimate(x, 0, { type: 'spring', damping: 32, stiffness: 420 });
    setStripDir(null);
    onSetOpenSwipe(null);
  };

  const handleMoveToWeek    = () => { snapBack(); if (onMoveCard) onMoveCard(card.id, { bucket: 'week'  }); else onUpdateCard({ ...card, bucket: 'week'  }); };
  const handleMoveToToday   = () => { snapBack(); if (onMoveCard) onMoveCard(card.id, { bucket: 'today' }); else onUpdateCard({ ...card, bucket: 'today' }); };
  const handlePin           = () => { snapBack(); const np = card.priority >= 1 ? 0 : 1; if (onMoveCard) onMoveCard(card.id, { priority: np }); else onUpdateCard({ ...card, priority: np }); };
  const handleDelete        = () => { snapBack(); setTimeout(() => { if (onDeleteCard) onDeleteCard(card.id); else onUpdateCard({ ...card, status: 'discarded' }); }, 110); };
  const handleEdit          = () => { snapBack(); onOpenCard?.(card); };

  const handleDragStart = () => { hasDragged.current = false; if (longPressTimer.current) { clearTimeout(longPressTimer.current); longPressTimer.current = null; } onSetOpenSwipe(card.id); };
  const handleDrag = (_: unknown, info: { offset: { x: number } }) => { if (Math.abs(info.offset.x) > 6) hasDragged.current = true; };
  const handleDragEnd = (_: unknown, info: { offset: { x: number }; velocity: { x: number } }) => {
    const { offset, velocity } = info;
    const goLeft  = offset.x < -36 || velocity.x < -400;
    const goRight = offset.x >  36 || velocity.x >  400;
    if (goLeft && !goRight) {
      if (offset.x < AUTO_DELETE_X) { handleDelete(); }
      else { motionAnimate(x, -LEFT_STRIP_W, { type: 'spring', damping: 30, stiffness: 360 }); setStripDir('left'); }
    } else if (goRight && !goLeft) {
      motionAnimate(x, RIGHT_STRIP_W, { type: 'spring', damping: 30, stiffness: 360 }); setStripDir('right');
    } else { snapBack(); }
  };

  const handlePointerDown = (e: React.PointerEvent) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (card.type === 'checklist') return;
    longPressFired.current = false;
    longPressTimer.current = setTimeout(() => { longPressFired.current = true; onOpenCard?.(card); }, 520);
  };
  const cancelLongPress = () => { if (longPressTimer.current) { clearTimeout(longPressTimer.current); longPressTimer.current = null; } };
  const handlePointerMove = (e: React.PointerEvent) => { if (e.movementX ** 2 + e.movementY ** 2 > 25) cancelLongPress(); };
  const handleRowClick = () => {
    if (hasDragged.current || longPressFired.current) return;
    if (x.get() !== 0) { snapBack(); return; }
    onToggleExpand();
  };

  const { Icon, bg, fg } = TYPE_CONFIG[card.type] ?? TYPE_CONFIG.note;
  const displayTitle = (card.type === 'media' || card.type === 'poster') ? getMediaDisplayTitle(card.title, card.payload) : card.title;

  let subtitle = '';
  if (card.type === 'checklist') {
    const items = (card.payload.items as { done: boolean }[]) || [];
    const open = items.filter((i) => !i.done).length;
    subtitle = open === 0 ? `${items.length} items · all done` : `${open} of ${items.length} remaining`;
  } else if (card.type === 'link') {
    try { subtitle = new URL(card.payload.url as string).hostname.replace(/^www\./, ''); } catch { subtitle = 'Link'; }
  } else if (card.type === 'reminder' && card.payload.when) {
    const d = new Date(card.payload.when as string);
    subtitle = d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  } else if (card.type === 'event' && card.payload.start) {
    const d = new Date(card.payload.start as string);
    subtitle = d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
  } else if (card.type === 'agent_task') {
    subtitle = `${agentStatusLabel(card.status)} · ${agentResponse(card).trim() ? 'Response in' : 'Awaiting response'}`;
  } else if (card.type === 'note') {
    const body = (card.payload.body as string) ?? '';
    const first = body.split('\n')[0].trim();
    if (first) subtitle = first.length > 60 ? first.slice(0, 60) + '…' : first;
  }

  return (
    <div className={cn(
      'relative overflow-hidden rounded-2xl shadow-[0_1px_3px_rgba(0,0,0,0.06)] border border-border/50 transition-[opacity,box-shadow]',
      isReordering && 'opacity-75 shadow-[0_8px_24px_rgba(0,0,0,0.16)]',
    )}>
      <motion.div style={{ opacity: leftOpacity }} className={cn('absolute inset-y-0 right-0 flex items-center gap-1.5 pr-2', stripDir !== 'left' && 'pointer-events-none')}>
        {showMoveToToday && <ActionBtn icon={Sun}       label="Today"  colorClass="bg-amber-500 text-white" onClick={handleMoveToToday} />}
        <ActionBtn icon={CalendarDays} label="Week"   colorClass="bg-blue-500 text-white"  onClick={handleMoveToWeek} />
        <ActionBtn icon={Pin}          label="Pin"    colorClass="bg-amber-400 text-white"  onClick={handlePin} />
        <ActionBtn icon={Trash2}       label="Delete" colorClass="bg-red-500 text-white"    onClick={handleDelete} />
      </motion.div>
      <motion.div style={{ opacity: rightOpacity }} className={cn('absolute inset-y-0 left-0 flex items-center pl-2', stripDir !== 'right' && 'pointer-events-none')}>
        <ActionBtn icon={Pencil} label="Edit" colorClass="bg-slate-500 text-white" onClick={handleEdit} />
      </motion.div>

      <motion.div
        style={{ x }}
        drag={isExpanded ? false : 'x'}
        dragConstraints={{ left: -LEFT_STRIP_W, right: RIGHT_STRIP_W }}
        dragElastic={{ left: 0.04, right: 0.04 }}
        dragDirectionLock
        onDragStart={handleDragStart}
        onDrag={handleDrag}
        onDragEnd={handleDragEnd}
        whileTap={{ scale: 0.994 }}
        className="bg-card will-change-transform"
      >
        {card.priority >= 1 && <div className="absolute left-0 inset-y-0 w-[3px] rounded-l-2xl bg-amber-400" />}
        <div
          className="flex items-center px-3.5 py-2.5 min-h-[52px] cursor-pointer active:bg-black/[0.04] transition-colors select-none"
          onClick={handleRowClick}
          onPointerDown={handlePointerDown}
          onPointerUp={cancelLongPress}
          onPointerLeave={cancelLongPress}
          onPointerMove={handlePointerMove}
        >
          <div className={cn('w-8 h-8 rounded-xl flex items-center justify-center flex-shrink-0 mr-3', bg)}>
            <Icon className={cn('h-[15px] w-[15px]', fg)} />
          </div>
          <div className="flex-1 min-w-0 pr-2">
            <h4 className="font-semibold text-[13.5px] leading-snug tracking-[-0.1px] truncate text-foreground">{displayTitle}</h4>
            {subtitle && <p className="text-[11.5px] font-medium text-muted-foreground/75 truncate mt-0.5">{subtitle}</p>}
          </div>
          {reorderHandle}
          <motion.div animate={{ rotate: isExpanded ? 90 : 0 }} transition={{ duration: 0.18, ease: 'easeOut' }} className="text-muted-foreground/35 flex-shrink-0">
            <ChevronRight className="h-4 w-4" />
          </motion.div>
        </div>

        <AnimatePresence>
          {isExpanded && (
            <motion.div
              initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }}
              transition={{ duration: 0.25, ease: 'easeInOut' }}
              className="border-t border-border/40"
            >
              <div className="p-1 pb-3">
                {(() => {
                  const props = { card, onUpdate: onUpdateCard, className: 'shadow-none border-none rounded-none', isMobileExpanded: true };
                  switch (card.type) {
                    case 'checklist': return <ChecklistCard {...props} />;
                    case 'note':      return <NoteCard {...props} />;
                    case 'reminder':
                    case 'event':     return <ReminderCard {...props} />;
                    case 'link':      return <LinkCard {...props} />;
                    case 'media':
                    case 'poster':    return <MediaCard {...props} />;
                    case 'agent_task': return <AgentTaskCard {...props} />;
                    default:          return <NoteCard {...props} />;
                  }
                })()}
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </motion.div>
    </div>
  );
}

export function CardList({
  cards, onUpdateCard, onMoveCard, onDeleteCard, onOpenCard, reorderEnabled = false, onReorder,
}: CardListProps) {
  const [expandedId,  setExpandedId]  = useState<string | null>(null);
  const [openSwipeId, setOpenSwipeId] = useState<string | null>(null);
  const [displayCards, setDisplayCards] = useState(cards);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [isSavingOrder, setIsSavingOrder] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);
  const holdTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingHandle = useRef<HTMLButtonElement | null>(null);
  const pendingPointerId = useRef<number | null>(null);
  const pointerStart = useRef({ x: 0, y: 0 });
  const committedCards = useRef(cards);

  useEffect(() => {
    committedCards.current = cards;
    if (!draggingId && !isSavingOrder) setDisplayCards(cards);
  }, [cards, draggingId, isSavingOrder]);

  const clearHold = useCallback(() => {
    if (holdTimer.current) clearTimeout(holdTimer.current);
    holdTimer.current = null;
    const handle = pendingHandle.current;
    const pointerId = pendingPointerId.current;
    if (handle && pointerId !== null && handle.hasPointerCapture(pointerId)) {
      handle.releasePointerCapture(pointerId);
    }
    pendingHandle.current = null;
    pendingPointerId.current = null;
  }, []);

  useEffect(() => clearHold, [clearHold]);

  const moveCard = useCallback((id: string, toIndex: number) => {
    setDisplayCards((current) => {
      const fromIndex = current.findIndex((card) => card.id === id);
      if (fromIndex < 0 || fromIndex === toIndex) return current;
      return moveItemWithinGroup(current, fromIndex, toIndex, (card) => card.priority);
    });
  }, []);

  const saveOrder = useCallback(async (ordered: DaydeskObject[]) => {
    if (!onReorder) return;
    setIsSavingOrder(true);
    try {
      const canonical = await onReorder(ordered.map((card) => card.id));
      committedCards.current = canonical;
      setDisplayCards(canonical);
    } catch {
      setDisplayCards(committedCards.current);
    } finally {
      setIsSavingOrder(false);
    }
  }, [onReorder]);

  const finishPointerReorder = useCallback(() => {
    clearHold();
    if (!draggingId) return;
    setDraggingId(null);
    void saveOrder(displayCards);
  }, [clearHold, displayCards, draggingId, saveOrder]);

  const canReorder = reorderEnabled && displayCards.length >= 2 && !!onReorder && !isSavingOrder;

  return (
    <div
      ref={listRef}
      className="flex flex-col space-y-2 pb-8"
      onClick={() => { if (openSwipeId) setOpenSwipeId(null); }}
      onPointerMove={(event) => {
        if (!draggingId) return;
        const rows = Array.from(listRef.current?.querySelectorAll<HTMLElement>('[data-reorder-row]') ?? []);
        const target = rows.findIndex((row) => event.clientY < row.getBoundingClientRect().top + row.offsetHeight / 2);
        moveCard(draggingId, target < 0 ? rows.length - 1 : target);
      }}
      onPointerUp={finishPointerReorder}
      onPointerCancel={finishPointerReorder}
    >
      {displayCards.map((card, index) => (
        <div key={card.id} data-reorder-row data-bucket-swipe-ignore>
        <SwipeableCard
          card={card}
          isExpanded={expandedId === card.id}
          onToggleExpand={() => setExpandedId(expandedId === card.id ? null : card.id)}
          openSwipeId={openSwipeId}
          onSetOpenSwipe={setOpenSwipeId}
          onUpdateCard={onUpdateCard}
          onMoveCard={onMoveCard}
          onDeleteCard={onDeleteCard}
          onOpenCard={onOpenCard}
          isReordering={draggingId === card.id}
          reorderHandle={reorderEnabled ? (
            <button
              type="button"
              disabled={!canReorder}
              aria-label={`Reorder ${card.title}, position ${index + 1} of ${displayCards.length}`}
              className="flex h-9 w-8 flex-shrink-0 touch-none items-center justify-center text-muted-foreground/35 outline-none transition-colors hover:text-muted-foreground/60 focus-visible:text-foreground disabled:cursor-default disabled:opacity-25"
              onClick={(event) => event.stopPropagation()}
              onPointerDown={(event) => {
                event.stopPropagation();
                if (!canReorder || (event.pointerType === 'mouse' && event.button !== 0)) return;
                const handle = event.currentTarget;
                const pointerId = event.pointerId;
                pointerStart.current = { x: event.clientX, y: event.clientY };
                clearHold();
                pendingHandle.current = handle;
                pendingPointerId.current = pointerId;
                handle.setPointerCapture(pointerId);
                holdTimer.current = setTimeout(() => {
                  setOpenSwipeId(null);
                  setExpandedId(null);
                  setDraggingId(card.id);
                  holdTimer.current = null;
                }, REORDER_HOLD_MS);
              }}
              onPointerMove={(event) => {
                if (draggingId) return;
                event.stopPropagation();
                if (movedBeforeHold(pointerStart.current, { x: event.clientX, y: event.clientY })) clearHold();
              }}
              onPointerUp={(event) => {
                event.stopPropagation();
                if (draggingId) finishPointerReorder();
                else clearHold();
              }}
              onPointerCancel={(event) => {
                event.stopPropagation();
                finishPointerReorder();
              }}
              onKeyDown={(event) => {
                if (!canReorder || (event.key !== 'ArrowUp' && event.key !== 'ArrowDown')) return;
                event.preventDefault();
                event.stopPropagation();
                const nextIndex = index + (event.key === 'ArrowUp' ? -1 : 1);
                if (nextIndex < 0 || nextIndex >= displayCards.length) return;
                if (displayCards[nextIndex].priority !== card.priority) return;
                const next = moveItem(displayCards, index, nextIndex);
                setDisplayCards(next);
                void saveOrder(next);
              }}
            >
              <GripVertical className="h-[17px] w-[17px]" aria-hidden="true" />
            </button>
          ) : undefined}
        />
        </div>
      ))}
    </div>
  );
}
