import json
import os
import sqlite3
import threading

DATA_DIR = os.environ.get("DATA_DIR", "/data")
DB_PATH = os.path.join(DATA_DIR, "accounts.db")

SCHEMA = """
CREATE TABLE IF NOT EXISTS accounts (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL UNIQUE COLLATE NOCASE,
    type TEXT NOT NULL DEFAULT 'Bank',          -- one of the account types in settings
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
DEFAULT_ACCOUNT_TYPES = [
    {"name": "Bank", "debt": False}, {"name": "Savings", "debt": False}, {"name": "Investment", "debt": False},
    {"name": "Crypto", "debt": False}, {"name": "Pension", "debt": False}, {"name": "Cash", "debt": False},
    {"name": "Credit card", "debt": True}, {"name": "Loan", "debt": True},
]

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
    # split bills: parts of one payment share a split_group id
    if "split_group" not in [r[1] for r in con.execute("PRAGMA table_info(transactions)")]:
        con.execute("ALTER TABLE transactions ADD COLUMN split_group TEXT")
    con.execute("CREATE INDEX IF NOT EXISTS ix_tx_split ON transactions(split_group)")
    # migrate the original fixed lowercase types
    con.execute("UPDATE accounts SET type='Bank' WHERE type='bank'")
    con.execute("UPDATE accounts SET type='Investment' WHERE type='investment'")
    con.execute("UPDATE accounts SET type='Loan' WHERE type='liability'")
    if setting("account_types", con=con) is None:
        set_setting("account_types", json.dumps(DEFAULT_ACCOUNT_TYPES), con=con)
    # make sure every type in use is listed
    types = account_types(con)
    names = {t["name"].lower() for t in types}
    for (t,) in con.execute("SELECT DISTINCT type FROM accounts"):
        if t and t.lower() not in names:
            types.append({"name": t, "debt": False})
            names.add(t.lower())
    set_setting("account_types", json.dumps(types), con=con)
    con.commit()


def account_types(con=None):
    try:
        return json.loads(setting("account_types", con=con) or "[]")
    except ValueError:
        return list(DEFAULT_ACCOUNT_TYPES)


def debt_types(con=None):
    return {t["name"].lower() for t in account_types(con) if t.get("debt")}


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


def account_id(con, name, type_="Bank"):
    name = name.strip()
    row = con.execute("SELECT id FROM accounts WHERE name=? COLLATE NOCASE", (name,)).fetchone()
    if row:
        return row["id"]
    n = con.execute("SELECT COALESCE(MAX(sort),0)+1 FROM accounts").fetchone()[0]
    cur = con.execute("INSERT INTO accounts(name, type, sort) VALUES (?, ?, ?)", (name, type_, n))
    return cur.lastrowid
