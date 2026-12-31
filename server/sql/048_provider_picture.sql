-- The picture of the sign-in account (the OIDC `picture` claim), copied at sign-in (server/services/avatars.py).
-- picture_source: 'provider' follows the sign-in account, 'own' was uploaded here, 'none' was removed here. Only
-- 'provider' is ever replaced at a sign-in. Pictures from before this migration were all uploaded.
-- provider_picture_url: where the provider last said the picture is.
-- provider_picture_due: a copy is on its way, and counts as given up after this moment.
-- Down (manual; the runner never runs it):
--   BEGIN;
--   ALTER TABLE users DROP COLUMN IF EXISTS picture_source, DROP COLUMN IF EXISTS provider_picture_url,
--       DROP COLUMN IF EXISTS provider_picture_due;
--   DELETE FROM schema_migrations WHERE version = 48;
--   COMMIT;
ALTER TABLE users
    ADD COLUMN IF NOT EXISTS picture_source TEXT NOT NULL DEFAULT 'provider'
        CHECK (picture_source IN ('provider', 'own', 'none')),
    ADD COLUMN IF NOT EXISTS provider_picture_url TEXT,
    ADD COLUMN IF NOT EXISTS provider_picture_due TIMESTAMPTZ;
UPDATE users SET picture_source = 'own' WHERE id IN (SELECT user_id FROM user_avatars);
INSERT INTO schema_migrations(version) VALUES (48) ON CONFLICT DO NOTHING;
