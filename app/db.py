import os
import sqlite3
import threading

DATA_DIR = os.environ.get("DATA_DIR", "/data")
DB_PATH = os.path.join(DATA_DIR, "accounts.db")

SCHEMA = """
CREATE TABLE IF NOT EXISTS accounts (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL UNIQUE COLLATE NOCASE,
    type TEXT NOT NULL DEFAULT 'bank',          -- bank | investment | liability
    manual_value REAL,                           -- overrides computed balance (stocks, crypto, loans)
    archived INTEGER NOT NULL DEFAULT 0,
    sort INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS categories (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL UNIQUE COLLATE NOCASE,
    kind TEXT NOT NULL DEFAULT 'normal',         -- normal | transfer | system
    budget REAL                                  -- optional monthly budget (positive number)
);
CREATE TABLE IF NOT EXISTS transactions (
    id INTEGER PRIMARY KEY,
    date TEXT NOT NULL,
    category_id INTEGER REFERENCES categories(id),
    description TEXT NOT NULL DEFAULT '',
    details TEXT NOT NULL DEFAULT '',
    repeat TEXT NOT NULL DEFAULT '',             -- '' | Weekly | Monthly | Quarterly | Annual
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS entries (
    id INTEGER PRIMARY KEY,
    tx_id INTEGER NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
    account_id INTEGER NOT NULL REFERENCES accounts(id),
    amount REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT
);
CREATE INDEX IF NOT EXISTS ix_tx_date ON transactions(date);
CREATE INDEX IF NOT EXISTS ix_entries_tx ON entries(tx_id);
CREATE INDEX IF NOT EXISTS ix_entries_acct ON entries(account_id);
"""

SYSTEM_CATEGORIES = [("Opening Balance", "system"), ("Balance Adjustment", "system")]
DEFAULT_TRANSFERS = ["Visa", "Transfer"]

_local = threading.local()


def connect(path=None):
    path = path or DB_PATH
    os.makedirs(os.path.dirname(path), exist_ok=True)
    con = sqlite3.connect(path, timeout=15)
    con.row_factory = sqlite3.Row
    con.execute("PRAGMA foreign_keys = ON")
    con.execute("PRAGMA journal_mode = WAL")
    return con


def get():
    con = getattr(_local, "con", None)
    if con is None:
        con = connect()
        _local.con = con
    return con


def init(con=None):
    con = con or get()
    con.executescript(SCHEMA)
    for name, kind in SYSTEM_CATEGORIES:
        con.execute("INSERT OR IGNORE INTO categories(name, kind) VALUES (?, ?)", (name, kind))
    con.commit()


def setting(key, default=None, con=None):
    con = con or get()
    row = con.execute("SELECT value FROM settings WHERE key=?", (key,)).fetchone()
    return row["value"] if row else default


def set_setting(key, value, con=None):
    con = con or get()
    if value is None:
        con.execute("DELETE FROM settings WHERE key=?", (key,))
    else:
        con.execute("INSERT INTO settings(key, value) VALUES(?, ?) "
                    "ON CONFLICT(key) DO UPDATE SET value=excluded.value", (key, str(value)))
    con.commit()


def category_id(con, name, kind=None):
    name = (name or "").strip() or "Uncategorised"
    row = con.execute("SELECT id, name FROM categories WHERE name=? COLLATE NOCASE", (name,)).fetchone()
    if row:
        # prefer a properly capitalised spelling over an all-lowercase one
        if row["name"].islower() and not name.islower():
            con.execute("UPDATE categories SET name=? WHERE id=?", (name, row["id"]))
        return row["id"]
    if kind is None:
        kind = "transfer" if name.lower() in [t.lower() for t in DEFAULT_TRANSFERS] else "normal"
    cur = con.execute("INSERT INTO categories(name, kind) VALUES (?, ?)", (name, kind))
    return cur.lastrowid


def account_id(con, name, type_="bank"):
    name = name.strip()
    row = con.execute("SELECT id FROM accounts WHERE name=? COLLATE NOCASE", (name,)).fetchone()
    if row:
        return row["id"]
    n = con.execute("SELECT COALESCE(MAX(sort),0)+1 FROM accounts").fetchone()[0]
    cur = con.execute("INSERT INTO accounts(name, type, sort) VALUES (?, ?, ?)", (name, type_, n))
    return cur.lastrowid
