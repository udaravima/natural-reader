-- Existing projects continue to refuse writes when a version limit is reached.
ALTER TABLE project_history_policy ADD COLUMN IF NOT EXISTS prune_versions boolean NOT NULL DEFAULT false;
ALTER TABLE project_history_policy ADD CONSTRAINT retention_needs_history
    CHECK (NOT prune_versions OR (max_versions IS NOT NULL AND max_versions >= 2));
INSERT INTO schema_migrations(version) VALUES (39) ON CONFLICT DO NOTHING;
