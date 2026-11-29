"""One transaction interface for PostgreSQL deployment and the offline SQLite rehearsal."""
import sqlite3
import threading
from contextlib import contextmanager
from pathlib import Path


class PostgresConnection:
    """Keep the existing parameterized queries portable across both DB-API drivers."""

    def __init__(self, url):
        import psycopg
        from psycopg.rows import dict_row
        self.raw = psycopg.connect(url, autocommit=True, row_factory=dict_row)

    def execute(self, sql, params=()):
        return self.raw.execute(sql.replace("?", "%s"), params if params else None)

    def executemany(self, sql, rows):
        with self.raw.cursor() as cur:
            cur.executemany(sql.replace("?", "%s"), rows)

    def close(self):
        self.raw.close()


class Database:
    def __init__(self, path, schema=None):
        if schema is None:
            from .db import SCHEMA
            schema = SCHEMA
        self.path = path
        self._lock = threading.RLock()
        self.postgres = path.startswith(("postgresql://", "postgres://"))
        schema += Path(__file__).with_name("coordination").joinpath("schema.sql").read_text()
        schema += Path(__file__).with_name("coordination").joinpath("intelligence.sql").read_text()
        schema += Path(__file__).with_name("services.sql").read_text()
        if self.postgres:
            self.conn = PostgresConnection(path)
            with self.tx() as c:
                c.execute(schema)
        else:
            self.conn = sqlite3.connect(path, check_same_thread=False, isolation_level=None, timeout=20)
            self.conn.row_factory = sqlite3.Row
            self.conn.execute("PRAGMA foreign_keys=ON")
            self.conn.execute("PRAGMA journal_mode=WAL")
            self.conn.executescript(schema)

    @contextmanager
    def tx(self):
        with self._lock:
            self.conn.execute("BEGIN" if self.postgres else "BEGIN IMMEDIATE")
            try:
                if self.postgres:
                    # A single pilot writer across API/worker processes. Reads use MVCC.
                    self.conn.execute("SELECT pg_advisory_xact_lock(2468002)")
                yield self.conn
                self.conn.execute("COMMIT")
            except BaseException:
                self.conn.execute("ROLLBACK")
                raise

    def one(self, sql, *args):
        with self._lock:
            return self.conn.execute(sql, args).fetchone()

    def all(self, sql, *args):
        with self._lock:
            return self.conn.execute(sql, args).fetchall()

    def close(self):
        with self._lock:
            self.conn.close()
