import { Terminal } from 'lucide-react';
import { DaydeskObject } from '../../types';
import { CardHeader } from './CardHeader';
import { cn } from '@/lib/utils';
import { MarkdownContent } from '../MarkdownContent';
import { agentResponse, agentStatusMeta } from '../../lib/agent-task';

interface AgentTaskCardProps {
  card: DaydeskObject;
  onClick?: () => void;
  onUpdate: (card: DaydeskObject) => void;
  onCardAction?: (action: string) => void;
  className?: string;
  isMobileExpanded?: boolean;
}

export function AgentTaskCard({ card, onClick, onCardAction, className, isMobileExpanded }: AgentTaskCardProps) {
  const request = card.notes ?? '';
  const response = agentResponse(card);
  const status = agentStatusMeta(card.status);

  return (
    <div
      className={cn(
        'bg-card rounded-2xl shadow-sm border border-border overflow-hidden flex flex-col transition-all hover:shadow-md cursor-pointer',
        className,
      )}
      onClick={onClick}
      data-testid={`card-agent-task-${card.id}`}
    >
      {!isMobileExpanded && (
        <CardHeader
          title={card.title}
          icon={<Terminal className="w-3.5 h-3.5" />}
          label="Agent Tasks"
          bucket={card.bucket}
          onAction={(action) => onCardAction?.(action)}
        />
      )}

      <div className="px-4 pb-1">
        <span
          className={cn('inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] font-medium', status.chip)}
          data-testid={`status-agent-task-${card.id}`}
        >
          <span className={cn('h-1.5 w-1.5 rounded-full', status.dot)} />
          {status.label}
        </span>
      </div>

      <div className="px-4 pt-2 pb-3">
        <div className="text-[10px] font-semibold uppercase tracking-widest text-muted-foreground mb-1">Request</div>
        {request.trim() ? (
          <MarkdownContent compact={!isMobileExpanded} className="text-[13.5px]">{request}</MarkdownContent>
        ) : (
          <p className="text-[13px] text-muted-foreground/70 italic">No request written yet.</p>
        )}
      </div>

      <div className="mx-3 mb-3 rounded-xl border border-border/60 bg-muted/40 px-3 py-2.5" data-testid={`text-agent-response-${card.id}`}>
        <div className="text-[10px] font-semibold uppercase tracking-widest text-muted-foreground mb-1">Response</div>
        {response.trim() ? (
          <MarkdownContent compact={!isMobileExpanded} className="text-[13px]">{response}</MarkdownContent>
        ) : (
          <p className="text-[12.5px] text-muted-foreground">Waiting for your agent.</p>
        )}
      </div>
    </div>
  );
}
