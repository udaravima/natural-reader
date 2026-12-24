-- Manual rollback deletes saved positions.
-- BEGIN;
-- DROP TABLE reading_positions;
-- DELETE FROM schema_migrations WHERE version = 47;
-- COMMIT;
CREATE TABLE IF NOT EXISTS reading_positions (
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    doc_id TEXT NOT NULL REFERENCES documents(doc_id) ON DELETE CASCADE,
    page INTEGER NOT NULL CHECK (page > 0),
    sentence_index INTEGER NOT NULL CHECK (sentence_index >= -1),
    revision BIGINT NOT NULL CHECK (revision > 0),
    PRIMARY KEY (user_id, doc_id)
);
INSERT INTO schema_migrations(version) VALUES (47) ON CONFLICT DO NOTHING;
