-- Folder uploads identify a placement by its relative path. Flat documents
-- keep the original one-current-placement-per-content constraint.
ALTER TABLE project_documents ADD COLUMN relative_path TEXT;
DROP INDEX project_documents_current_content;
CREATE UNIQUE INDEX project_documents_current_content ON project_documents(project_id,doc_id)
    WHERE is_current AND relative_path IS NULL;
CREATE UNIQUE INDEX project_documents_current_path ON project_documents(project_id,relative_path)
    WHERE is_current AND relative_path IS NOT NULL;
INSERT INTO schema_migrations(version) VALUES (44);
