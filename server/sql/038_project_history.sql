-- Limits are opt-in. Reaching one refuses a write and never deletes history.
CREATE TABLE IF NOT EXISTS project_history_policy (
    project_id uuid PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
    max_bytes bigint CHECK (max_bytes > 0),
    max_versions integer CHECK (max_versions > 0),
    review_required boolean NOT NULL DEFAULT false
);

CREATE TABLE IF NOT EXISTS project_snapshots (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    label text NOT NULL,
    taken_at timestamptz NOT NULL DEFAULT now(),
    manifest jsonb NOT NULL
);
CREATE INDEX IF NOT EXISTS project_snapshot_list ON project_snapshots(project_id, taken_at DESC);

-- A proposed file stays in the submitter's library. Removing that entry,
-- membership or target document withdraws the proposal.
CREATE TABLE IF NOT EXISTS project_reviews (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id uuid NOT NULL,
    document_id uuid NOT NULL,
    base_version integer NOT NULL,
    submitter uuid NOT NULL,
    doc_id text NOT NULL,
    file_name text NOT NULL,
    note text,
    submitted_at timestamptz NOT NULL DEFAULT now(),
    FOREIGN KEY (document_id, project_id) REFERENCES project_docs(id, project_id) ON DELETE CASCADE,
    FOREIGN KEY (project_id, submitter) REFERENCES project_members(project_id, user_id) ON DELETE CASCADE,
    FOREIGN KEY (submitter, doc_id) REFERENCES library_entries(user_id, doc_id) ON DELETE CASCADE,
    UNIQUE (document_id, submitter, doc_id)
);
CREATE INDEX IF NOT EXISTS project_review_list ON project_reviews(project_id);
INSERT INTO schema_migrations(version) VALUES (38) ON CONFLICT DO NOTHING;
