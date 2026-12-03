export type AgentTaskStatus = 'active' | 'ready_for_review' | 'done' | 'on_hold';

export const AGENT_TASK_STATUSES: { value: AgentTaskStatus; label: string; dot: string; chip: string }[] = [
  { value: 'active', label: 'Active', dot: 'bg-sky-500', chip: 'text-sky-700 bg-sky-500/10 border-sky-500/25 dark:text-sky-300' },
  { value: 'ready_for_review', label: 'Ready for Review', dot: 'bg-amber-500', chip: 'text-amber-700 bg-amber-500/10 border-amber-500/30 dark:text-amber-300' },
  { value: 'done', label: 'Complete', dot: 'bg-emerald-500', chip: 'text-emerald-700 bg-emerald-500/10 border-emerald-500/25 dark:text-emerald-300' },
  { value: 'on_hold', label: 'On Hold', dot: 'bg-stone-400', chip: 'text-muted-foreground bg-muted border-border' },
];

export function agentStatusMeta(status: string) {
  return AGENT_TASK_STATUSES.find((s) => s.value === status) ?? AGENT_TASK_STATUSES[0];
}

export function agentStatusLabel(status: string): string {
  return agentStatusMeta(status).label;
}

export function agentResponse(card: { payload?: Record<string, unknown> }): string {
  const r = card.payload?.response;
  return typeof r === 'string' ? r : '';
}
