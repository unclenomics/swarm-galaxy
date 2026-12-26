CREATE TABLE IF NOT EXISTS companies (
    id TEXT PRIMARY KEY, name TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS members (
    company TEXT NOT NULL REFERENCES companies(id),
    subject TEXT NOT NULL,
    email TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('owner','operator','viewer')),
    PRIMARY KEY (company, subject), UNIQUE (company, email)
);
CREATE TABLE IF NOT EXISTS invitations (
    company TEXT NOT NULL REFERENCES companies(id),
    id TEXT NOT NULL,
    email TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('owner','operator','viewer')),
    expires BIGINT NOT NULL,
    accepted BIGINT,
    PRIMARY KEY (company, id), UNIQUE (company, email)
);
CREATE TABLE IF NOT EXISTS sessions (
    digest TEXT PRIMARY KEY, subject TEXT NOT NULL, email TEXT NOT NULL, expires BIGINT NOT NULL
);
CREATE TABLE IF NOT EXISTS files (
    company TEXT NOT NULL REFERENCES companies(id),
    id TEXT NOT NULL, name TEXT NOT NULL, data BYTEA NOT NULL,
    PRIMARY KEY (company, id)
);
CREATE TABLE IF NOT EXISTS events (
    company TEXT NOT NULL REFERENCES companies(id),
    id TEXT NOT NULL, message TEXT NOT NULL, created BIGINT NOT NULL,
    PRIMARY KEY (company, id)
);
CREATE TABLE IF NOT EXISTS jobs (
    company TEXT NOT NULL REFERENCES companies(id),
    id TEXT NOT NULL, requested_by TEXT NOT NULL, created BIGINT NOT NULL,
    file_count INTEGER, completed BIGINT,
    PRIMARY KEY (company, id),
    FOREIGN KEY (company, requested_by) REFERENCES members(company, subject)
);
CREATE INDEX IF NOT EXISTS invitations_inbox ON invitations(email, expires);
CREATE INDEX IF NOT EXISTS members_subject ON members(subject);
CREATE INDEX IF NOT EXISTS sessions_expiration ON sessions(expires);
CREATE INDEX IF NOT EXISTS jobs_pending ON jobs(created) WHERE completed IS NULL;
