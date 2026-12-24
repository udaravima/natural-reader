-- User memory pinning, inactive archive shelf, local-only privacy tracking, and
-- higher rendered-length safety ceiling for .env-configurable limits.
-- Down (manual; the runner never runs it):
--   BEGIN;
--   ALTER TABLE user_memories
--       DROP COLUMN IF EXISTS local_only,
--       DROP COLUMN IF EXISTS archived_notes,
--       DROP COLUMN IF EXISTS pinned_notes;
--   ALTER TABLE user_memories DROP CONSTRAINT IF EXISTS user_memories_rendered_check;
--   ALTER TABLE user_memories ADD CONSTRAINT user_memories_rendered_check CHECK (char_length(rendered) <= 1200);
--   DELETE FROM schema_migrations WHERE version = 45;
--   COMMIT;

ALTER TABLE user_memories
    ADD COLUMN IF NOT EXISTS pinned_notes   JSONB NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(pinned_notes) = 'array'),
    ADD COLUMN IF NOT EXISTS archived_notes JSONB NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(archived_notes) = 'array'),
    ADD COLUMN IF NOT EXISTS local_only     BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE user_memories
    DROP CONSTRAINT IF EXISTS user_memories_rendered_check;

ALTER TABLE user_memories
    ADD CONSTRAINT user_memories_rendered_check CHECK (char_length(rendered) <= 16000);

INSERT INTO schema_migrations(version) VALUES (45) ON CONFLICT DO NOTHING;
