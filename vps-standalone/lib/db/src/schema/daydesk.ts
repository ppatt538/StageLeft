import { pgTable, text, integer, index, timestamp } from "drizzle-orm/pg-core";

export const daydeskObjects = pgTable(
  "daydesk_objects",
  {
    id:              text("id").primaryKey(),
    type:            text("type").notNull(),
    title:           text("title").notNull(),
    bucket:          text("bucket").notNull().default("today"),
    status:          text("status").notNull().default("active"),
    priority:        integer("priority").notNull().default(0),
    sort_order:      integer("sort_order"),
    tags:            text("tags").notNull().default("[]"),
    layout:          text("layout"),
    payload:         text("payload").notNull().default("{}"),
    source:          text("source").notNull().default('{"kind":"seed"}'),
    search_text:     text("search_text").notNull().default(""),
    ai:              text("ai"),
    links:           text("links").notNull().default("[]"),
    notes:           text("notes"),
    snooze_until:    text("snooze_until"),
    created_at:      text("created_at").notNull(),
    updated_at:      text("updated_at").notNull(),
    last_touched_at: text("last_touched_at").notNull(),
    completed_at:    text("completed_at"),
  },
  (t) => [
    index("idx_daydesk_objects_bucket").on(t.bucket),
    index("idx_daydesk_objects_status").on(t.status),
    index("idx_daydesk_objects_updated_at").on(t.updated_at),
  ],
);

export const daydeskMessages = pgTable("daydesk_messages", {
  id:         text("id").primaryKey(),
  role:       text("role").notNull(),
  content:    text("content").notNull(),
  created_at: text("created_at").notNull(),
  meta:       text("meta"),
});

export const daydeskSessions = pgTable("daydesk_sessions", {
  idHash: text("id_hash").primaryKey(),
  generation: text("generation").notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
}, (t) => [index("idx_daydesk_sessions_expires_at").on(t.expiresAt)]);

/** Development preview's one-time owner credential verifier, never plaintext. */
export const daydeskAccessConfig = pgTable("daydesk_access_config", {
  id: text("id").primaryKey(),
  tokenHash: text("token_hash").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const daydeskSettings = pgTable("daydesk_settings", {
  id: text("id").primaryKey(),
  systemPrompt: text("system_prompt").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const daydeskMedia = pgTable("daydesk_media", {
  id:         text("id").primaryKey(),
  filename:   text("filename").notNull(),
  mime:       text("mime").notNull(),
  url:        text("url").notNull(),
  created_at: text("created_at").notNull(),
});

export const daydeskRolloverState = pgTable("daydesk_rollover_state", {
  id:        integer("id").primaryKey(),
  last_date: text("last_date").notNull(),
});

export const daydeskApiTokens = pgTable("daydesk_api_tokens", {
  id:           text("id").primaryKey(),
  name:         text("name").notNull(),
  token_hash:   text("token_hash").notNull().unique(),
  scopes:       text("scopes").notNull().default("read"),
  created_at:   text("created_at").notNull(),
  last_used_at: text("last_used_at"),
});

export const daydeskUndoLog = pgTable(
  "daydesk_undo_log",
  {
    id:         text("id").primaryKey(),
    message_id: text("message_id").notNull(),
    object_id:  text("object_id").notNull(),
    action:     text("action").notNull(),
    before_row: text("before_row"),
    created_at: text("created_at").notNull(),
  },
  (t) => [
    index("idx_daydesk_undo_log_message_id").on(t.message_id),
  ],
);
