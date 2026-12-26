CREATE TABLE IF NOT EXISTS product_settings (
    company TEXT NOT NULL REFERENCES companies(id),
    id TEXT NOT NULL,
    revision INTEGER NOT NULL,
    settings TEXT NOT NULL,
    PRIMARY KEY (company, id)
);
