-- Privacy-safe adaptive user profiling & learning memory across conversations.
-- * users.memory_enabled: user-controlled master switch for cross-conversation personalization (default TRUE).
-- * chat_sessions.user_context_snapshot / user_context_at: session-pinned snapshot of `<user_context>` so the
--   leading system message stays byte-identical across turns of an active chat (preserving KV prefix caches).
-- * user_memories: slot-capped bullets (`<= 1,200` chars / ~300 tokens per scope) separated into 'global'
--   (communication & explanation preferences, background) and 'project' or 'profile' (topics covered, goals,
--   misconceptions).
-- Down (manual; the runner never runs it):
--   BEGIN;
--   DROP TABLE IF EXISTS user_memories;
--   ALTER TABLE chat_sessions DROP COLUMN IF EXISTS user_context_at, DROP COLUMN IF EXISTS user_context_snapshot;
--   ALTER TABLE users DROP COLUMN IF EXISTS memory_enabled;
--   DELETE FROM schema_migrations WHERE version = 37;
--   COMMIT;

ALTER TABLE users
    ADD COLUMN IF NOT EXISTS memory_enabled BOOLEAN NOT NULL DEFAULT TRUE;

ALTER TABLE chat_sessions
    ADD COLUMN IF NOT EXISTS user_context_snapshot TEXT,
    ADD COLUMN IF NOT EXISTS user_context_at TIMESTAMPTZ;

CREATE TABLE IF NOT EXISTS user_memories (
    user_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    scope_kind  TEXT NOT NULL CHECK (scope_kind IN ('global', 'project', 'profile')),
    scope_id    TEXT NOT NULL DEFAULT '',
    notes       JSONB NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(notes) = 'array'),
    rendered    TEXT NOT NULL DEFAULT '' CHECK (char_length(rendered) <= 1200),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, scope_kind, scope_id)
);

INSERT INTO schema_migrations(version) VALUES (37) ON CONFLICT DO NOTHING;
