import { daydeskObjects } from "@workspace/db";
import { sql } from "drizzle-orm";

export const nextTodaySortOrder = sql<number>`COALESCE((
  SELECT MAX(today_objects.sort_order) + 1
  FROM daydesk_objects AS today_objects
  WHERE today_objects.bucket = 'today'
), 0)`;

export const lockTodayOrder = sql`SELECT pg_advisory_xact_lock(hashtext('stageleft_today_sort_order'))`;