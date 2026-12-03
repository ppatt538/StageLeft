export type ObjectType = 'checklist' | 'note' | 'reminder' | 'event' | 'link' | 'media' | 'poster' | 'agent_task';
export type ObjectBucket = 'today' | 'week' | 'archive';
export type ObjectStatus = 'active' | 'ready_for_review' | 'done' | 'on_hold' | 'snoozed' | 'discarded';

export interface ObjectLayout { x: number; y: number; w: number; h: number; z: number; }
export interface ObjectSource { kind: 'chat' | 'image' | 'url' | 'voice' | 'seed'; messageId?: string | null; rawText?: string | null; mediaIds?: string[]; }
export interface ObjectAi { confidence?: number | null; rationale?: string | null; needsReview?: boolean | null; }

export interface DaydeskObject {
  id: string;
  type: ObjectType;
  title: string;
  bucket: ObjectBucket;
  status: ObjectStatus;
  priority: number;
  sort_order?: number | null;
  tags: string[];
  layout?: ObjectLayout | null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  payload: Record<string, any>;
  source: ObjectSource;
  search_text: string;
  ai?: ObjectAi | null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  links: Record<string, any>[];
  notes?: string | null;
  snooze_until?: string | null;
  created_at: string;
  updated_at: string;
  last_touched_at: string;
  completed_at?: string | null;
}
