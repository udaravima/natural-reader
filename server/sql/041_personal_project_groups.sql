CREATE TABLE personal_project_groups (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    description TEXT,
    position BIGSERIAL NOT NULL,
    UNIQUE (id, user_id)
);
CREATE UNIQUE INDEX personal_group_name ON personal_project_groups(user_id, lower(name));
CREATE TABLE personal_project_filing (
    user_id UUID NOT NULL,
    project_id UUID NOT NULL,
    group_id UUID NOT NULL,
    PRIMARY KEY (project_id, user_id),
    FOREIGN KEY (project_id, user_id) REFERENCES project_members(project_id, user_id) ON DELETE CASCADE,
    FOREIGN KEY (group_id, user_id) REFERENCES personal_project_groups(id, user_id) ON DELETE CASCADE
);
CREATE INDEX personal_filing_group ON personal_project_filing(group_id);
INSERT INTO schema_migrations(version) VALUES (41);
