/**
 * Pure draft helpers for the Agent Tasks editor. A draft field is null when the
 * owner has not touched it, so server values (polled) show through.
 */
export interface AgentTaskDrafts {
  title: string | null;
  request: string | null;
}

export interface AgentTaskServerFields {
  title: string;
  notes: string | null | undefined;
}

export const EMPTY_DRAFTS: AgentTaskDrafts = { title: null, request: null };

export function displayFields(drafts: AgentTaskDrafts, server: AgentTaskServerFields) {
  return { title: drafts.title ?? server.title, request: drafts.request ?? (server.notes ?? '') };
}

export function dirtyFields(drafts: AgentTaskDrafts, server: AgentTaskServerFields) {
  const title = drafts.title !== null && drafts.title !== server.title;
  const request = drafts.request !== null && drafts.request !== (server.notes ?? '');
  return { title, request, any: title || request };
}

/** Field-level patch: only changed title/notes. Never includes payload/response. */
export function buildAgentTaskPatch(drafts: AgentTaskDrafts, server: AgentTaskServerFields): Record<string, unknown> {
  const d = dirtyFields(drafts, server);
  const data: Record<string, unknown> = {};
  if (d.title) data.title = (drafts.title ?? '').trim() || 'Untitled task';
  if (d.request) data.notes = drafts.request;
  return data;
}

/**
 * After a successful save of `sent`, clear each field only if the owner has not
 * edited it since (current === sent). Edits typed during the save survive.
 */
export function reconcileAfterSave(current: AgentTaskDrafts, sent: AgentTaskDrafts, patch: Record<string, unknown>): AgentTaskDrafts {
  return {
    title: 'title' in patch && current.title === sent.title ? null : current.title,
    request: 'notes' in patch && current.request === sent.request ? null : current.request,
  };
}
