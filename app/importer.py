"""Import the yearly 'Accounts' Excel workbook.

Each yearly sheet has a header row starting with 'Date', followed by one column
per account, then Category / Description / More Details / Repeat. The first
uncategorised row of each sheet holds that year's opening balances. The first
sheet's openings become 'Opening Balance'; later sheets are reconciled against
the running balance with 'Balance Adjustment' entries so every year-end matches
the spreadsheet exactly.
"""
import datetime as dt
import re

import openpyxl

from . import db

META = {"category": "category", "description": "description", "more details": "details",
        "details": "details", "repeat": "repeat"}
STOP = "daily totals"
EPS = 0.005


def _year_of(name):
    m = re.search(r"(19|20)\d\d", name)
    return int(m.group(0)) if m else None


def _as_date(v):
    if isinstance(v, dt.datetime):
        return v.date()
    if isinstance(v, dt.date):
        return v
    if isinstance(v, str):
        for fmt in ("%Y-%m-%d", "%d/%m/%Y", "%d-%m-%Y"):
            try:
                return dt.datetime.strptime(v.strip(), fmt).date()
            except ValueError:
                pass
    return None


def _num(v):
    if isinstance(v, bool):
        return None
    if isinstance(v, (int, float)):
        return float(v)
    return None


def _txt(v):
    if v is None:
        return ""
    if isinstance(v, float) and v.is_integer():
        v = int(v)
    return str(v).strip()


def _parse_sheet(ws):
    header_row = None
    for r in range(1, 20):
        cells = [_txt(ws.cell(r, c).value).lower() for c in range(1, min(ws.max_column, 30) + 1)]
        if "category" in cells and cells.index("category") > 1:
            header_row = r
            break
    if header_row is None:
        return None
    accounts, meta = {}, {}
    for c in range(2, ws.max_column + 1):
        h = _txt(ws.cell(header_row, c).value)
        hl = h.lower()
        if not h:
            continue
        if hl.startswith(STOP):
            break
        if hl in META:
            meta[META[hl]] = c
        elif "category" not in meta:
            accounts[c] = h
    rows = []
    for r in range(header_row + 1, ws.max_row + 1):
        d = _as_date(ws.cell(r, 1).value)
        if not d:
            continue
        amounts = {}
        for c, name in accounts.items():
            n = _num(ws.cell(r, c).value)
            if n is not None and abs(n) > 1e-9:
                amounts[name] = round(n, 4)
        rec = {k: _txt(ws.cell(r, c).value) for k, c in meta.items()}
        rows.append({"date": d, "amounts": amounts, **{k: rec.get(k, "") for k in META.values()}})
    return {"header_row": header_row, "accounts": list(accounts.values()), "rows": rows}


def _manual_values(ws_values, ws_formulas, header_row):
    """Hard-coded numbers right of a label in the summary block above the header (e.g. 'Bitvavo 214.22')."""
    found = {}
    for r in range(1, header_row):
        for c in range(1, ws_values.max_column):
            label = ws_values.cell(r, c).value
            if not isinstance(label, str) or not label.strip():
                continue
            right_f = ws_formulas.cell(r, c + 1).value
            if _num(right_f) is not None:
                found[label.strip()] = _num(right_f)
    return found


def import_workbook(path, con=None, replace=True):
    con = con or db.get()
    db.init(con)
    wb_v = openpyxl.load_workbook(path, data_only=True, read_only=False)
    wb_f = openpyxl.load_workbook(path, data_only=False, read_only=False)

    sheets = []
    for ws in wb_v.worksheets:
        if ws.title.lower().startswith("categor"):
            continue
        parsed = _parse_sheet(ws)
        if parsed and parsed["rows"]:
            parsed["title"] = ws.title
            parsed["year"] = _year_of(ws.title) or parsed["rows"][0]["date"].year
            sheets.append(parsed)
    if not sheets:
        raise ValueError("No yearly transaction sheets found (expected a header row starting with 'Date').")
    sheets.sort(key=lambda s: s["year"])

    if replace:
        con.execute("DELETE FROM entries")
        con.execute("DELETE FROM transactions")
        con.execute("DELETE FROM accounts")
        con.execute("DELETE FROM categories WHERE kind != 'system'")

    opening_cat = db.category_id(con, "Opening Balance", "system")
    adjust_cat = db.category_id(con, "Balance Adjustment", "system")
    running = {}
    stats = {"sheets": [], "transactions": 0}

    def add_tx(date, cat_id, amounts, description="", details="", repeat=""):
        cur = con.execute(
            "INSERT INTO transactions(date, category_id, description, details, repeat) VALUES (?,?,?,?,?)",
            (date.isoformat(), cat_id, description, details, repeat.capitalize() if repeat else ""))
        for name, amt in amounts.items():
            con.execute("INSERT INTO entries(tx_id, account_id, amount) VALUES (?,?,?)",
                        (cur.lastrowid, db.account_id(con, name), amt))
            running[name] = running.get(name, 0.0) + amt
        stats["transactions"] += 1

    for i, sh in enumerate(sheets):
        rows = sh["rows"]
        # opening row = first row without a category, within the first few rows
        open_idx = next((k for k, r in enumerate(rows[:3]) if not r["category"]), None)
        start_date = rows[open_idx]["date"] if open_idx is not None else rows[0]["date"]

        # accounts that disappeared from this year's sheet are closed: zero and archive
        gone = {a: -bal for a, bal in running.items()
                if a not in sh["accounts"] and abs(bal) > EPS}
        con.execute("UPDATE accounts SET archived=1")  # sheet accounts are re-activated below
        if gone:
            add_tx(start_date, adjust_cat, gone, f"Accounts closed before {sh['year']}")

        if open_idx is not None:
            opening = rows[open_idx]["amounts"]
            if i == 0:
                add_tx(start_date, opening_cat, opening, rows[open_idx]["description"] or "Opening balances")
            else:
                diffs = {}
                for name in sh["accounts"]:
                    declared = opening.get(name, 0.0)
                    d = round(declared - running.get(name, 0.0), 4)
                    if abs(d) > EPS and (name in opening or abs(running.get(name, 0.0)) > EPS):
                        diffs[name] = d
                if diffs:
                    add_tx(start_date, adjust_cat, diffs, f"Reconcile to {sh['title']} opening balances")
        for name in sh["accounts"]:
            db.account_id(con, name)
            con.execute("UPDATE accounts SET archived=0 WHERE name=? COLLATE NOCASE", (name,))

        for k, r in enumerate(rows):
            if k == open_idx or not r["amounts"]:
                continue
            d = r["date"]
            if d.year != sh["year"] and not (d.year == sh["year"] - 1 and d.month == 12):
                # obvious typo in the year (e.g. 0260, 5221) - keep it inside the sheet's year
                try:
                    r["date"] = d.replace(year=sh["year"])
                except ValueError:
                    r["date"] = d.replace(year=sh["year"], day=28)
                stats["dates_fixed"] = stats.get("dates_fixed", 0) + 1
            add_tx(r["date"], db.category_id(con, r["category"] or "Uncategorised"), r["amounts"],
                   r["description"], r["details"], r["repeat"])
        stats["sheets"].append({"title": sh["title"], "rows": len(rows)})

    # manual values (stocks / crypto / loans) from the latest sheet's summary block
    latest = sheets[-1]
    mv = _manual_values(wb_v[latest["title"]], wb_f[latest["title"]], latest["header_row"])
    for label, value in mv.items():
        low = label.lower()
        row = con.execute("SELECT id FROM accounts WHERE name=? COLLATE NOCASE", (label,)).fetchone()
        if row:
            con.execute("UPDATE accounts SET manual_value=?, type='Investment' WHERE id=?", (value, row["id"]))
        elif any(w in low for w in ("stock", "crypto", "shares", "fund")):
            aid = db.account_id(con, label, "Investment")
            con.execute("UPDATE accounts SET manual_value=?, type='Investment' WHERE id=?", (value, aid))
    for name in ("Degiro", "Bitvavo", "LiteBit"):
        con.execute("UPDATE accounts SET type='Investment' WHERE name=? COLLATE NOCASE AND type='Bank'", (name,))
    con.commit()
    stats["accounts"] = con.execute("SELECT COUNT(*) FROM accounts").fetchone()[0]
    stats["categories"] = con.execute("SELECT COUNT(*) FROM categories").fetchone()[0]
    return stats
