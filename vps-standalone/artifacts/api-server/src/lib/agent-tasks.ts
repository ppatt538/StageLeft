export const AGENT_TASK_STATES = ["active", "ready_for_review", "done", "on_hold"] as const;

export class InvalidAgentTaskError extends Error {}

/** Keep the task workflow separate from ordinary cards' status semantics. */
export function validateTaskFields(
  type: string,
  status: string | undefined,
  payload: Record<string, unknown>,
  assistant = false,
): void {
  if (type !== "agent_task") {
    if (status === "ready_for_review" || status === "on_hold") {
      throw new InvalidAgentTaskError("That status is only available for Agent Tasks.");
    }
    return;
  }
  if (status && status !== "discarded" && !(AGENT_TASK_STATES as readonly string[]).includes(status)) {
    throw new InvalidAgentTaskError("Agent Tasks use Active, Ready for Review, Complete, or On Hold.");
  }
  if (payload.response !== undefined &&
      (typeof payload.response !== "string" || payload.response.length > 200_000)) {
    throw new InvalidAgentTaskError("An agent response must be Markdown text of at most 200000 characters.");
  }
  if (assistant && payload.response !== undefined) {
    throw new InvalidAgentTaskError("The external VPS agent writes task responses through the card API, not Stage Left chat.");
  }
}

export function initialCardPayload(type: string, payload: Record<string, unknown>): Record<string, unknown> {
  validateTaskFields(type, undefined, payload);
  return type === "agent_task" ? { response: "", ...payload } : payload;
}
