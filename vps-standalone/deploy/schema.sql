-- For a NEW, dedicated external PostgreSQL database on your VPS only.
-- Apply explicitly with psql before starting Stage Left.
BEGIN;
CREATE TABLE IF NOT EXISTS daydesk_objects (
  id text PRIMARY KEY,
  type text NOT NULL,
  title text NOT NULL,
  bucket text NOT NULL DEFAULT 'today',
  status text NOT NULL DEFAULT 'active',
  priority integer NOT NULL DEFAULT 0,
  sort_order integer,
  tags text NOT NULL DEFAULT '[]',
  layout text,
  payload text NOT NULL DEFAULT '{}',
  source text NOT NULL DEFAULT '{"kind":"seed"}',
  search_text text NOT NULL DEFAULT '',
  ai text,
  links text NOT NULL DEFAULT '[]',
  notes text,
  snooze_until text,
  created_at text NOT NULL,
  updated_at text NOT NULL,
  last_touched_at text NOT NULL,
  completed_at text
);
CREATE INDEX IF NOT EXISTS idx_daydesk_objects_bucket ON daydesk_objects(bucket);
CREATE INDEX IF NOT EXISTS idx_daydesk_objects_status ON daydesk_objects(status);
CREATE INDEX IF NOT EXISTS idx_daydesk_objects_updated_at ON daydesk_objects(updated_at);
CREATE TABLE IF NOT EXISTS daydesk_messages (
  id text PRIMARY KEY, role text NOT NULL, content text NOT NULL,
  created_at text NOT NULL, meta text
);
CREATE TABLE IF NOT EXISTS daydesk_media (
  id text PRIMARY KEY, filename text NOT NULL, mime text NOT NULL,
  url text NOT NULL, created_at text NOT NULL
);
CREATE TABLE IF NOT EXISTS daydesk_rollover_state (
  id integer PRIMARY KEY, last_date text NOT NULL
);
CREATE TABLE IF NOT EXISTS daydesk_api_tokens (
  id text PRIMARY KEY, name text NOT NULL, token_hash text NOT NULL UNIQUE,
  scopes text NOT NULL DEFAULT 'read', created_at text NOT NULL, last_used_at text
);
CREATE TABLE IF NOT EXISTS daydesk_undo_log (
  id text PRIMARY KEY, message_id text NOT NULL, object_id text NOT NULL,
  action text NOT NULL, before_row text, created_at text NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_daydesk_undo_log_message_id ON daydesk_undo_log(message_id);
CREATE TABLE IF NOT EXISTS daydesk_sessions (
  id_hash text PRIMARY KEY, generation text NOT NULL,
  expires_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_daydesk_sessions_expires_at ON daydesk_sessions(expires_at);
CREATE TABLE IF NOT EXISTS daydesk_settings (
  id text PRIMARY KEY, system_prompt text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
COMMIT;
