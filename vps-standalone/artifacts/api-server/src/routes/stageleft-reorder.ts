export function validateTodayReorderIds(
  value: unknown,
  currentIds: Iterable<string>,
): { ok: true; ids: string[] } | { ok: false; status: 400 | 409; error: string } {
  if (
    !Array.isArray(value)
    || value.some((id) => typeof id !== "string")
    || new Set(value).size !== value.length
  ) {
    return { ok: false, status: 400, error: "ids must be a unique array of strings" };
  }

  const ids = value as string[];
  const current = new Set(currentIds);
  if (ids.length !== current.size || ids.some((id) => !current.has(id))) {
    return { ok: false, status: 409, error: "Today cards changed; refresh and try again" };
  }

  return { ok: true, ids };
}

export function shouldAppendTodayOrder(fromBucket: string | null, toBucket: string): boolean {
  return toBucket === "today" && fromBucket !== "today";
}

export function shouldClearManualOrder(fromBucket: string, toBucket: string): boolean {
  return fromBucket === "today" && toBucket !== "today";
}