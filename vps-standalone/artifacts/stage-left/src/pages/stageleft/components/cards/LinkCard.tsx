import React, { useState } from 'react';
import { DaydeskObject } from '../../types';
import { CardHeader } from './CardHeader';
import { Link as LinkIcon, ExternalLink } from 'lucide-react';
import { cn } from '@/lib/utils';
import { MarkdownContent } from '../MarkdownContent';
import { safeImageUrl, safeLinkUrl } from '../../lib/markdown-safety';
import { useLinkPreview } from '../../hooks/use-api';

interface LinkCardProps {
  card: DaydeskObject;
  onClick?: () => void;
  onUpdate: (card: DaydeskObject) => void;
  onCardAction?: (action: string) => void;
  className?: string;
  isMobileExpanded?: boolean;
}

export function LinkCard({ card, onClick, onCardAction, className, isMobileExpanded }: LinkCardProps) {
  const url = typeof card.payload.url === 'string' ? card.payload.url : undefined;
  const safeUrl = safeLinkUrl(url);
  const summary = typeof card.payload.summary === 'string' ? card.payload.summary : '';
  const notes = typeof card.notes === 'string' ? card.notes : '';
  const previewUrl = safeUrl && /^https?:\/\//i.test(safeUrl) ? safeUrl : undefined;
  const { data: preview } = useLinkPreview(previewUrl);
  const thumbnailUrl = safeImageUrl(preview?.imageUrl);
  const [failedThumbnail, setFailedThumbnail] = useState<string>();

  let hostname = 'Invalid link';
  try { hostname = safeUrl ? new URL(safeUrl).hostname : 'Invalid link'; } catch { /* keep the safe fallback */ }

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
          icon={<LinkIcon className="w-3.5 h-3.5" />}
          label="Link"
          bucket={card.bucket}
          onAction={(action) => onCardAction?.(action)}
        />
      )}

      <div className={cn('p-4 flex flex-col gap-3', isMobileExpanded ? 'pt-2' : 'pt-2')}>
        {safeUrl ? (
          <a
            href={safeUrl}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={`Open ${card.title} at ${hostname}`}
            className="group flex min-h-16 items-center gap-3 rounded-xl border border-border/70 bg-muted/40 px-3 py-2 text-sm text-primary transition-colors hover:bg-muted"
            onClick={(e) => e.stopPropagation()}
            data-testid={`link-preview-${card.id}`}
          >
            {thumbnailUrl && thumbnailUrl !== failedThumbnail ? (
              <img
                src={thumbnailUrl}
                alt=""
                loading="lazy"
                decoding="async"
                referrerPolicy="no-referrer"
                onError={() => setFailedThumbnail(thumbnailUrl)}
                className="h-12 w-16 flex-shrink-0 rounded-md object-cover"
                data-testid={`link-thumbnail-${card.id}`}
              />
            ) : (
              <div className="flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-lg bg-primary/10">
                <ExternalLink className="h-5 w-5" />
              </div>
            )}
            <div className="min-w-0 flex-1">
              <span className="block truncate font-semibold">{card.title || hostname}</span>
              <span className="block truncate text-xs text-muted-foreground">{hostname}</span>
            </div>
            <ExternalLink className="h-4 w-4 flex-shrink-0 text-muted-foreground transition-colors group-hover:text-primary" />
          </a>
        ) : (
          <p className="rounded-lg bg-muted/40 px-3 py-2 text-xs text-muted-foreground" role="status">
            This link is missing or invalid. Open Edit to add a valid URL.
          </p>
        )}

        {summary && (
          <p className="text-[14px] text-muted-foreground leading-snug">
            {summary}
          </p>
        )}
        {notes && <MarkdownContent compact={!isMobileExpanded} className="text-[13px]">{notes}</MarkdownContent>}
      </div>
    </div>
  );
}
