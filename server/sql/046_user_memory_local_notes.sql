-- Per-note local marks for user memory, and the locality a chat's memory snapshot was built for.
-- Down (manual; the runner never runs it):
--   BEGIN;
--   ALTER TABLE user_memories DROP COLUMN IF EXISTS local_notes;
--   ALTER TABLE chat_sessions DROP COLUMN IF EXISTS user_context_local;
--   DELETE FROM schema_migrations WHERE version = 46;
--   COMMIT;
ALTER TABLE user_memories
    ADD COLUMN IF NOT EXISTS local_notes JSONB NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(local_notes) = 'array');
UPDATE user_memories SET local_notes = notes || archived_notes WHERE local_only AND local_notes = '[]'::jsonb;
ALTER TABLE chat_sessions ADD COLUMN IF NOT EXISTS user_context_local BOOLEAN;
INSERT INTO schema_migrations(version) VALUES (46) ON CONFLICT DO NOTHING;
