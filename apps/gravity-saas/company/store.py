import sqlite3
from contextlib import contextmanager
from pathlib import Path
from time import time
from uuid import uuid4

SCHEMAS = (Path(__file__).with_name("001.sql"), Path(__file__).with_name("products") / "schema.sql")


def now():
    return int(time())


def new_id():
    return uuid4().hex


class Database:
    def __init__(self, target, *, local=False):
        self.target = target
        self.local = local

    @contextmanager
    def transaction(self):
        if self.local:
            connection = sqlite3.connect(self.target)
            connection.row_factory = sqlite3.Row
            connection.execute("PRAGMA foreign_keys = ON")
            connection.execute("BEGIN IMMEDIATE")
        else:
            import psycopg
            from psycopg.rows import dict_row

            connection = psycopg.connect(self.target, row_factory=dict_row, connect_timeout=5)
        try:
            with connection:
                if self.local:
                    yield connection.execute
                else:
                    yield lambda sql, params=(): connection.execute(sql.replace("?", "%s"), params)
        finally:
            connection.close()

    def migrate(self):
        with self.transaction() as query:
            if not self.local:
                query("SELECT pg_advisory_xact_lock(27001)")
            for schema in SCHEMAS:
                for statement in schema.read_text(encoding="utf-8").split(";"):
                    if statement.strip():
                        query(statement)

    def run_job(self):
        with self.transaction() as query:
            sql = """SELECT company, id FROM jobs WHERE completed IS NULL
                     ORDER BY created, id LIMIT 1"""
            if not self.local:
                sql += " FOR UPDATE SKIP LOCKED"
            job = query(sql).fetchone()
            if job is None:
                return False
            company = job["company"]
            count = query("SELECT COUNT(*) AS n FROM files WHERE company = ?", (company,)).fetchone()
            query(
                "UPDATE jobs SET completed = ?, file_count = ? WHERE company = ? AND id = ?",
                (now(), count["n"], company, job["id"]),
            )
            event(query, company, "File count finished")
            return True


def event(query, company, message):
    query(
        "INSERT INTO events(company,id,message,created) VALUES (?,?,?,?)",
        (company, new_id(), message, now()),
    )


def invite(query, company, email, role):
    return query(
        """INSERT INTO invitations(company,id,email,role,expires) VALUES (?,?,?,?,?)
           ON CONFLICT (company,email) DO UPDATE SET id=excluded.id, role=excluded.role,
           expires=excluded.expires WHERE invitations.accepted IS NULL""",
        (company, new_id(), email, role, now() + 7 * 86400),
    ).rowcount


def create_company(db, name, owner):
    company = new_id()
    with db.transaction() as query:
        query("INSERT INTO companies(id,name) VALUES (?,?)", (company, name))
        invite(query, company, owner, "owner")
    return company
