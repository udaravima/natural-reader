-- Two-tier tool-exchange history (Task 20): preserves recent tool calls & bounded results across turns for
-- KV prefix-cache reuse and follow-up accuracy, with ~20-token cold digests for older turns.
-- Down (manual; the runner never runs it):
--   BEGIN;
--   ALTER TABLE chat_messages DROP COLUMN IF EXISTS tool_exchanges;
--   DELETE FROM schema_migrations WHERE version = 36;
--   COMMIT;

ALTER TABLE chat_messages ADD COLUMN IF NOT EXISTS tool_exchanges JSONB;

INSERT INTO schema_migrations(version) VALUES (36) ON CONFLICT DO NOTHING;
