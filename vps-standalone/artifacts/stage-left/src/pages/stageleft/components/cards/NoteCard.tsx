import React from 'react';
import { DaydeskObject } from '../../types';
import { CardHeader } from './CardHeader';
import { AlignLeft } from 'lucide-react';
import { cn } from '@/lib/utils';
import { MarkdownContent } from '../MarkdownContent';
import { resolveNoteText } from '../../lib/markdown-safety';

interface NoteCardProps {
  card: DaydeskObject;
  onClick?: () => void;
  onUpdate: (card: DaydeskObject) => void;
  onCardAction?: (action: string) => void;
  className?: string;
  isMobileExpanded?: boolean;
}

export function NoteCard({ card, onClick, onCardAction, className, isMobileExpanded }: NoteCardProps) {
  const markdown = resolveNoteText(card);

  return (
    <div
      className={cn(
        'bg-card rounded-2xl shadow-sm border border-border overflow-hidden flex flex-col transition-all hover:shadow-md cursor-pointer',
        className,
      )}
      onClick={onClick}
    >
      {!isMobileExpanded && (
        <CardHeader
          title={card.title}
          icon={<AlignLeft className="w-3.5 h-3.5" />}
          label="Note"
          bucket={card.bucket}
          onAction={(action) => onCardAction?.(action)}
        />
      )}

      <div className="p-4 pt-2 text-[14px] text-foreground/90 leading-relaxed">
        <MarkdownContent compact={!isMobileExpanded} className="text-[14px]">{markdown}</MarkdownContent>
      </div>
    </div>
  );
}
