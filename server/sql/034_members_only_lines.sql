-- Members-only phone lines (docs/superpowers/specs/2026-11-26-members-only-lines-design.md, 5.5, 5.7).
-- * phone_identities: a person's phone id (6 digits, kept as text) and PIN hash, with the failure counters that lock it.
-- * phone_line_managers: the people who run a line (the admin names them).
-- * phone_lines: an extension, who may call (access), who attached the project and when, and the line's own failure
--   counters for the sign-in pause. Existing lines keep their project and profile, get access 'anyone', no extension
--   and no managers, so the deployed line answers as before.
-- * phone_calls: who called (verified calls) and the project the call came in on; end reason 'refused'.
-- * phone_line_clips: the four keypad clips.
-- * chat_sessions.channel: 'phone' marks a call's chat (phase 1's call chats are marked too).
-- Down (manual; the runner never runs it). Every phone id, PIN and manager is lost; keypad clips are deleted, and
-- calls ended 'refused' are deleted so the old end-reason check can come back:
--   BEGIN;
--   ALTER TABLE chat_sessions DROP COLUMN IF EXISTS channel;
--   DELETE FROM phone_line_clips WHERE kind IN ('ask_id','ask_pin','not_matched','verified');
--   ALTER TABLE phone_line_clips DROP CONSTRAINT IF EXISTS phone_line_clips_kind_check;
--   ALTER TABLE phone_line_clips ADD CONSTRAINT phone_line_clips_kind_check
--       CHECK (kind IN ('greeting','busy','closed','goodbye','still','sorry','filler','checking'));
--   DELETE FROM phone_calls WHERE end_reason = 'refused';
--   ALTER TABLE phone_calls DROP CONSTRAINT IF EXISTS phone_calls_end_reason_check;
--   ALTER TABLE phone_calls ADD CONSTRAINT phone_calls_end_reason_check
--       CHECK (end_reason IN ('caller','limit','idle','budget','busy','closed','error','shutdown'));
--   DROP INDEX IF EXISTS phone_calls_caller_idx;
--   ALTER TABLE phone_calls DROP COLUMN IF EXISTS project_id, DROP COLUMN IF EXISTS caller_user_id;
--   ALTER TABLE phone_lines DROP COLUMN IF EXISTS verify_paused_until, DROP COLUMN IF EXISTS verify_failures_since,
--       DROP COLUMN IF EXISTS verify_failures, DROP COLUMN IF EXISTS attached_at, DROP COLUMN IF EXISTS attached_by,
--       DROP COLUMN IF EXISTS access, DROP COLUMN IF EXISTS extension;
--   DROP TABLE IF EXISTS phone_line_managers;
--   DROP TABLE IF EXISTS phone_identities;
--   DELETE FROM schema_migrations WHERE version = 34;
--   COMMIT;

CREATE TABLE IF NOT EXISTS phone_identities (
    user_id       UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    phone_id      TEXT NOT NULL UNIQUE CHECK (phone_id ~ '^[0-9]{6}$'),   -- text: a leading zero is part of the id
    pin_hash      TEXT,                          -- NULL until the person sets a PIN
    pin_set_at    TIMESTAMPTZ,
    failures      INT NOT NULL DEFAULT 0,        -- wrong PINs in the current window
    failures_since TIMESTAMPTZ,                  -- when that window began
    locked_until  TIMESTAMPTZ                    -- the id refuses PINs until then
);

CREATE TABLE IF NOT EXISTS phone_line_managers (
    line_id  UUID NOT NULL REFERENCES phone_lines(id) ON DELETE CASCADE,
    user_id  UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    added_by UUID REFERENCES users(id) ON DELETE SET NULL,
    added_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (line_id, user_id)
);

ALTER TABLE phone_lines
    ADD COLUMN IF NOT EXISTS extension TEXT UNIQUE CHECK (extension ~ '^[0-9]{1,15}$'),
    ADD COLUMN IF NOT EXISTS access TEXT NOT NULL DEFAULT 'anyone' CHECK (access IN ('anyone','verified')),
    ADD COLUMN IF NOT EXISTS attached_by UUID REFERENCES users(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS attached_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS verify_failures INT NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS verify_failures_since TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS verify_paused_until TIMESTAMPTZ;

-- A line that already has a project was attached by whoever created it, when it was created.
UPDATE phone_lines SET attached_by = created_by, attached_at = created_at
WHERE project_id IS NOT NULL AND attached_at IS NULL;

ALTER TABLE phone_calls
    ADD COLUMN IF NOT EXISTS caller_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS project_id UUID REFERENCES projects(id) ON DELETE SET NULL;
UPDATE phone_calls c SET project_id = l.project_id FROM phone_lines l WHERE l.id = c.line_id AND c.project_id IS NULL;
ALTER TABLE phone_calls DROP CONSTRAINT IF EXISTS phone_calls_end_reason_check;
ALTER TABLE phone_calls ADD CONSTRAINT phone_calls_end_reason_check
    CHECK (end_reason IN ('caller','limit','idle','budget','busy','closed','error','shutdown','refused'));
CREATE INDEX IF NOT EXISTS phone_calls_caller_idx ON phone_calls (caller_user_id) WHERE caller_user_id IS NOT NULL;

ALTER TABLE phone_line_clips DROP CONSTRAINT IF EXISTS phone_line_clips_kind_check;
ALTER TABLE phone_line_clips ADD CONSTRAINT phone_line_clips_kind_check
    CHECK (kind IN ('greeting','busy','closed','goodbye','still','sorry','filler','checking',
                    'ask_id','ask_pin','not_matched','verified'));

ALTER TABLE chat_sessions ADD COLUMN IF NOT EXISTS channel TEXT CHECK (channel IN ('phone'));
UPDATE chat_sessions SET channel = 'phone' WHERE id IN (SELECT session_id FROM phone_calls WHERE session_id IS NOT NULL);

INSERT INTO schema_migrations(version) VALUES (34) ON CONFLICT DO NOTHING;
