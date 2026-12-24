-- IDs survive account deletion. Never copy names, credentials or document content.
CREATE TABLE admin_activity (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    occurred_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    actor UUID NOT NULL,
    subject UUID,
    project UUID,
    action TEXT NOT NULL,
    changes JSONB NOT NULL
);
CREATE INDEX admin_activity_subject ON admin_activity(subject, id DESC);
INSERT INTO schema_migrations(version) VALUES (43);
