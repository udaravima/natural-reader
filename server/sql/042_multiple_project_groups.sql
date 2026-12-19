ALTER TABLE personal_project_filing DROP CONSTRAINT personal_project_filing_pkey,
    ADD PRIMARY KEY (project_id, user_id, group_id);
INSERT INTO schema_migrations(version) VALUES (42);
