CREATE TABLE IF NOT EXISTS review_sets (
    company TEXT NOT NULL REFERENCES companies(id),
    ticket TEXT NOT NULL, title TEXT NOT NULL, source TEXT NOT NULL,
    generation INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (company, ticket)
);
CREATE TABLE IF NOT EXISTS review_versions (
    company TEXT NOT NULL, ticket TEXT NOT NULL, generation INTEGER NOT NULL,
    revision TEXT NOT NULL, created BIGINT NOT NULL,
    PRIMARY KEY (company, ticket, generation),
    FOREIGN KEY (company, ticket) REFERENCES review_sets(company, ticket)
);
CREATE TABLE IF NOT EXISTS review_assets (
    company TEXT NOT NULL, ticket TEXT NOT NULL, id TEXT NOT NULL,
    added INTEGER NOT NULL, removed INTEGER, position INTEGER NOT NULL,
    caption TEXT NOT NULL, device TEXT NOT NULL, kind TEXT NOT NULL,
    sample INTEGER NOT NULL, mime TEXT NOT NULL, digest TEXT NOT NULL,
    body BYTEA NOT NULL, thumb BYTEA,
    PRIMARY KEY (company, ticket, id),
    FOREIGN KEY (company, ticket, added) REFERENCES review_versions(company, ticket, generation)
);
CREATE TABLE IF NOT EXISTS review_uploads (
    company TEXT NOT NULL, ticket TEXT NOT NULL, id TEXT NOT NULL,
    subject TEXT NOT NULL, updated BIGINT NOT NULL, base INTEGER NOT NULL,
    size INTEGER NOT NULL, received INTEGER NOT NULL DEFAULT 0,
    digest TEXT NOT NULL, metadata TEXT NOT NULL,
    PRIMARY KEY (company, ticket, id),
    FOREIGN KEY (company, ticket) REFERENCES review_sets(company, ticket)
);
CREATE TABLE IF NOT EXISTS review_chunks (
    company TEXT NOT NULL, ticket TEXT NOT NULL, upload TEXT NOT NULL,
    start_at INTEGER NOT NULL, body BYTEA NOT NULL,
    PRIMARY KEY (company, ticket, upload, start_at),
    FOREIGN KEY (company, ticket, upload) REFERENCES review_uploads(company, ticket,id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS review_pins (
    company TEXT NOT NULL, ticket TEXT NOT NULL, asset TEXT NOT NULL, id TEXT NOT NULL,
    x REAL NOT NULL, y REAL NOT NULL, created BIGINT NOT NULL,
    PRIMARY KEY (company, ticket, asset, id),
    FOREIGN KEY (company, ticket, asset) REFERENCES review_assets(company,ticket,id)
);
CREATE TABLE IF NOT EXISTS review_comments (
    company TEXT NOT NULL, ticket TEXT NOT NULL, asset TEXT NOT NULL, pin TEXT NOT NULL,
    id TEXT NOT NULL, author TEXT NOT NULL, body TEXT NOT NULL, created BIGINT NOT NULL,
    PRIMARY KEY (company, ticket, asset, pin, id),
    FOREIGN KEY (company, ticket, asset, pin) REFERENCES review_pins(company,ticket,asset,id)
);
CREATE TABLE IF NOT EXISTS review_decisions (
    company TEXT NOT NULL, ticket TEXT NOT NULL, generation INTEGER NOT NULL,
    outcome TEXT NOT NULL, note TEXT NOT NULL, author TEXT NOT NULL,
    PRIMARY KEY (company, ticket, generation),
    FOREIGN KEY (company, ticket, generation) REFERENCES review_versions(company,ticket,generation)
);
