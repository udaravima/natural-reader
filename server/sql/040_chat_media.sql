-- Generated files follow the lifetime and ownership of the assistant reply.
CREATE TABLE chat_media (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    message_id TEXT NOT NULL REFERENCES chat_messages(id) ON DELETE CASCADE,
    profile TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('image', 'audio', 'video')),
    provider TEXT NOT NULL,
    recipe TEXT NOT NULL,
    prompt TEXT NOT NULL,
    state TEXT NOT NULL DEFAULT 'offered'
        CHECK (state IN ('offered','queued','running','ready','failed','cancelled')),
    queued_at TIMESTAMPTZ,
    started_at TIMESTAMPTZ,
    lease UUID,
    heartbeat TIMESTAMPTZ,
    progress INT,
    error TEXT,
    mime TEXT,
    data BYTEA
);
CREATE INDEX chat_media_message ON chat_media(message_id);
CREATE INDEX chat_media_pending ON chat_media(queued_at) WHERE state IN ('queued','running');
CREATE TABLE chat_media_usage (
    user_id UUID REFERENCES users(id) ON DELETE CASCADE,
    day DATE NOT NULL,
    requests INT NOT NULL,
    PRIMARY KEY(user_id, day)
);
INSERT INTO schema_migrations(version) VALUES (40);
