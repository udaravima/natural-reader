-- Only an administrator can opt a verified line into per-caller project routing.
ALTER TABLE phone_lines ADD COLUMN IF NOT EXISTS caller_projects BOOLEAN NOT NULL DEFAULT FALSE
    CHECK (NOT caller_projects OR access = 'verified');
