-- Profile task modes, capabilities, and personalization opt-in.
-- * assistant_profiles.mode: which strategy leads document and web work ('librarian', 'guide', 'analyst', 'open').
--   Default 'librarian' keeps existing profiles byte-for-byte unchanged.
-- * assistant_profiles.web_mode: optional per-profile web override ('auto', 'ask', 'off'); NULL inherits deployment
--   chat_options.web_search, still clamped by the turn's PrivacyEnvelope.
-- * assistant_profiles.default_model: optional recommended model id for new chats using this profile.
-- * assistant_profiles.max_tool_rounds: optional tool-round cap (1..15); NULL uses the scope/mode default.
-- * assistant_profiles.personalize: whether this profile reads/updates per-user learning & preference memory.
-- * assistant_profiles.tool_policy: optional JSON object for per-agent tool filtering in multi-agent workflows.
-- * The Librarian (builtin) remains plain: mode 'librarian', no overrides, no personalization.
-- Down (manual; the runner never runs it):
--   BEGIN;
--   ALTER TABLE assistant_profiles DROP CONSTRAINT IF EXISTS assistant_profiles_builtin_plain;
--   ALTER TABLE assistant_profiles ADD CONSTRAINT assistant_profiles_builtin_plain CHECK (NOT builtin OR backstory = '');
--   ALTER TABLE assistant_profiles
--       DROP COLUMN IF EXISTS tool_policy,
--       DROP COLUMN IF EXISTS personalize,
--       DROP COLUMN IF EXISTS max_tool_rounds,
--       DROP COLUMN IF EXISTS default_model,
--       DROP COLUMN IF EXISTS web_mode,
--       DROP COLUMN IF EXISTS mode;
--   DELETE FROM schema_migrations WHERE version = 35;
--   COMMIT;

ALTER TABLE assistant_profiles
    ADD COLUMN IF NOT EXISTS mode TEXT NOT NULL DEFAULT 'librarian'
        CHECK (mode IN ('librarian', 'guide', 'analyst', 'open')),
    ADD COLUMN IF NOT EXISTS web_mode TEXT
        CHECK (web_mode IS NULL OR web_mode IN ('auto', 'ask', 'off')),
    ADD COLUMN IF NOT EXISTS default_model TEXT
        CHECK (default_model IS NULL OR char_length(default_model) BETWEEN 1 AND 300),
    ADD COLUMN IF NOT EXISTS max_tool_rounds INT
        CHECK (max_tool_rounds IS NULL OR max_tool_rounds BETWEEN 1 AND 15),
    ADD COLUMN IF NOT EXISTS personalize BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS tool_policy JSONB
        CHECK (tool_policy IS NULL OR jsonb_typeof(tool_policy) = 'object');

ALTER TABLE assistant_profiles DROP CONSTRAINT IF EXISTS assistant_profiles_builtin_plain;
ALTER TABLE assistant_profiles ADD CONSTRAINT assistant_profiles_builtin_plain CHECK (
    NOT builtin OR (
        backstory = ''
        AND mode = 'librarian'
        AND web_mode IS NULL
        AND default_model IS NULL
        AND max_tool_rounds IS NULL
        AND NOT personalize
        AND tool_policy IS NULL
    )
);

INSERT INTO schema_migrations(version) VALUES (35) ON CONFLICT DO NOTHING;
