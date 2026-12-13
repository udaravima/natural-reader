-- An empty assignment list must never grant general chat by accident.
ALTER TABLE phone_lines ADD COLUMN IF NOT EXISTS general_chat BOOLEAN NOT NULL DEFAULT FALSE
    CHECK (NOT general_chat OR (project_id IS NULL AND NOT caller_projects AND access = 'verified'));

CREATE TABLE IF NOT EXISTS phone_line_projects (
    line_id UUID NOT NULL REFERENCES phone_lines(id) ON DELETE CASCADE,
    project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    assigned_by UUID REFERENCES users(id) ON DELETE SET NULL,
    assigned_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (line_id, project_id)
);
CREATE INDEX IF NOT EXISTS phone_line_projects_by_project ON phone_line_projects(project_id);

-- Keep an existing verified line's original project selectable along with additional assignments.
CREATE OR REPLACE VIEW phone_project_routes AS
    SELECT line_id, project_id FROM phone_line_projects
    UNION ALL
    SELECT id, project_id FROM phone_lines WHERE caller_projects AND project_id IS NOT NULL;
