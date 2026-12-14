import csv
import gzip
import hashlib
import mimetypes
import datetime as dt
import io
import ipaddress
import json
import os
import secrets
import sqlite3
import tempfile
import threading
import time
import urllib.request
from collections import defaultdict
from functools import wraps

from flask import (Flask, Response, abort, jsonify, redirect, request, send_file,
                   send_from_directory, session, stream_with_context)
from werkzeug.security import check_password_hash, generate_password_hash

from . import ai, db, importer, totp
from .version import VERSION

STATIC = os.path.join(os.path.dirname(__file__), "static")
DEFAULT_LAN = "192.168.0.0/16, 10.0.0.0/8, 127.0.0.1/32"
FREQ_PER_MONTH = {"Weekly": 52 / 12, "Monthly": 1, "Quarterly": 1 / 3, "Annual": 1 / 12, "Yearly": 1 / 12}
FREQ_DAYS = {"Weekly": 7, "Monthly": 30.44, "Quarterly": 91.3, "Annual": 365.25, "Yearly": 365.25}

app = Flask(__name__, static_folder=None)


def _secret_key():
    os.makedirs(db.DATA_DIR, exist_ok=True)
    path = os.path.join(db.DATA_DIR, "secret.key")
    if not os.path.exists(path):
        with open(path, "w") as f:
            f.write(secrets.token_hex(32))
        os.chmod(path, 0o600)
    return open(path).read().strip()


app.config.update(
    SECRET_KEY=os.environ.get("SECRET_KEY") or _secret_key(),
    SESSION_COOKIE_HTTPONLY=True,
    SESSION_COOKIE_SAMESITE="Lax",
    SESSION_COOKIE_SECURE=os.environ.get("COOKIE_SECURE", "0") == "1",
    PERMANENT_SESSION_LIFETIME=dt.timedelta(days=30),
    MAX_CONTENT_LENGTH=50 * 1024 * 1024,
)
db.init()


# ---------------------------------------------------------------- auth helpers
def _nets(text):
    out = []
    for part in (text or "").replace(";", ",").split(","):
        part = part.strip()
        if part:
            try:
                out.append(ipaddress.ip_network(part, strict=False))
            except ValueError:
                pass
    return out


TRUSTED_PROXIES = _nets(os.environ.get("TRUSTED_PROXIES", ""))


def client_ip():
    """Real client IP. X-Forwarded-For is only honoured when the direct peer is a trusted proxy."""
    peer = request.remote_addr or ""
    try:
        ip = ipaddress.ip_address(peer)
    except ValueError:
        return peer
    if TRUSTED_PROXIES and any(ip in n for n in TRUSTED_PROXIES):
        hops = [h.strip() for h in request.headers.get("X-Forwarded-For", "").split(",") if h.strip()]
        for hop in reversed(hops):
            try:
                hip = ipaddress.ip_address(hop)
            except ValueError:
                break
            if not any(hip in n for n in TRUSTED_PROXIES):
                return str(hip)
    if ip.version == 6 and ip.ipv4_mapped:
        return str(ip.ipv4_mapped)
    return str(ip)


def is_local():
    try:
        ip = ipaddress.ip_address(client_ip())
    except ValueError:
        return False
    return any(ip in n for n in _nets(db.setting("lan_networks", DEFAULT_LAN)))


def password_set():
    return bool(db.setting("password_hash"))


def auth_state():
    if not password_set():
        return "open"
    if session.get("auth") and session.get("pw_ver") == db.setting("pw_ver", "0"):
        return "session"
    if db.setting("lan_bypass", "0") == "1" and is_local():
        return "lan"
    return None


def require_auth(fn):
    @wraps(fn)
    def wrapper(*a, **kw):
        if not auth_state():
            if request.path.startswith("/api/"):
                return jsonify(error="unauthorised"), 401
            return redirect("/login")
        if request.method not in ("GET", "HEAD") and request.headers.get("X-Requested-With") != "accounts":
            return jsonify(error="missing request header"), 400  # blocks cross-site form posts
        return fn(*a, **kw)
    return wrapper


_fails = defaultdict(list)


def _rate_limited(ip):
    now = time.time()
    _fails[ip] = [t for t in _fails[ip] if now - t < 600]
    return len(_fails[ip]) >= 8


def _check_current_password(data):
    if not password_set():
        return True
    return check_password_hash(db.setting("password_hash"), data.get("current_password") or "")


# ---------------------------------------------------------------- pages
# ---------------------------------------------------------------- static files (cached, compressed)
_static_cache = {}


def _static(name):
    """Read a static file once; keep raw + gzipped bytes and a content hash for cache-busting."""
    path = os.path.realpath(os.path.join(STATIC, name))
    if not path.startswith(os.path.realpath(STATIC) + os.sep) or not os.path.isfile(path):
        abort(404)
    mtime = os.path.getmtime(path)
    hit = _static_cache.get(path)
    if not hit or hit["mtime"] != mtime:
        raw = open(path, "rb").read()
        mime = mimetypes.guess_type(path)[0] or "application/octet-stream"
        if name.endswith(".html"):  # point at versioned assets so browsers can cache them for good
            text = raw.decode()
            for asset in ("app.css", "app.js", "charts.js", "bridge.js"):
                text = text.replace(f"/static/{asset}\"", f"/static/{asset}?v={_asset_hash(asset)}\"")
            raw = text.encode()
        hit = {"mtime": mtime, "raw": raw, "gz": gzip.compress(raw, 6), "mime": mime,
               "etag": hashlib.md5(raw).hexdigest()[:16]}
        _static_cache[path] = hit
    return hit


def _asset_hash(name):
    return _static(name)["etag"][:10]


def _send_static(name, immutable=False):
    f = _static(name)
    if request.headers.get("If-None-Match", "").strip('"') == f["etag"]:
        resp = app.response_class(status=304)
    else:
        use_gz = "gzip" in request.headers.get("Accept-Encoding", "").lower() and len(f["raw"]) > 1024
        resp = app.response_class(f["gz"] if use_gz else f["raw"], mimetype=f["mime"])
        if use_gz:
            resp.headers["Content-Encoding"] = "gzip"
        resp.headers["Vary"] = "Accept-Encoding"
    resp.headers["ETag"] = f'"{f["etag"]}"'
    resp.headers["Cache-Control"] = "public, max-age=31536000, immutable" if immutable else "no-cache"
    return resp


@app.after_request
def _compress(resp):
    """gzip JSON/CSV API responses - most of the wait on a phone over the internet is transfer time."""
    if (resp.direct_passthrough or resp.is_streamed or resp.status_code != 200
            or "Content-Encoding" in resp.headers
            or resp.mimetype not in ("application/json", "text/csv", "text/plain")
            or "gzip" not in request.headers.get("Accept-Encoding", "").lower()):
        return resp
    data = resp.get_data()
    if len(data) < 1024:
        return resp
    resp.set_data(gzip.compress(data, 5))
    resp.headers["Content-Encoding"] = "gzip"
    resp.headers["Vary"] = "Accept-Encoding"
    return resp


@app.get("/")
@require_auth
def index():
    return _send_static("index.html")


@app.get("/static/<path:p>")
def static_files(p):
    return _send_static(p, immutable=bool(request.args.get("v")))


@app.get("/login")
def login_page():
    if auth_state():
        return redirect("/")
    return _send_static("login.html")


@app.post("/api/login")
def login():
    ip = client_ip()
    if _rate_limited(ip):
        return jsonify(error="Too many attempts. Try again in a few minutes."), 429
    data = request.get_json(silent=True) or {}
    ok = password_set() and check_password_hash(db.setting("password_hash"), data.get("password") or "")
    if ok and db.setting("totp_enabled") == "1":
        if not data.get("code"):
            return jsonify(need_code=True), 200
        counter = totp.verify(db.setting("totp_secret"), data.get("code"), int(db.setting("totp_last", "-1")))
        if counter is None:
            ok = False
        else:
            db.set_setting("totp_last", counter)
    if not ok:
        _fails[ip].append(time.time())
        return jsonify(error="Incorrect password or code."), 401
    _fails.pop(ip, None)
    session.clear()
    session["auth"] = True
    session["pw_ver"] = db.setting("pw_ver", "0")
    session.permanent = bool(data.get("remember"))
    return jsonify(ok=True)


@app.post("/api/logout")
def logout():
    session.clear()
    return jsonify(ok=True)


@app.get("/api/login-info")
def login_info():
    return jsonify(totp=db.setting("totp_enabled") == "1", password=password_set())


# ---------------------------------------------------------------- security settings
@app.get("/api/security")
@require_auth
def security_get():
    return jsonify(
        password_set=password_set(),
        totp_enabled=db.setting("totp_enabled") == "1",
        lan_bypass=db.setting("lan_bypass", "0") == "1",
        lan_networks=db.setting("lan_networks", DEFAULT_LAN),
        client_ip=client_ip(),
        client_is_local=is_local(),
        access=auth_state(),
        trusted_proxies=os.environ.get("TRUSTED_PROXIES", ""),
    )


@app.post("/api/security/password")
@require_auth
def security_password():
    data = request.get_json(silent=True) or {}
    if not _check_current_password(data):
        return jsonify(error="Current password is wrong."), 403
    new = data.get("new_password") or ""
    if not new:  # remove password entirely
        for k in ("password_hash", "totp_enabled", "totp_secret", "totp_last"):
            db.set_setting(k, None)
        db.set_setting("lan_bypass", "0")
        return jsonify(ok=True)
    if len(new) < 8:
        return jsonify(error="Use at least 8 characters."), 400
    db.set_setting("password_hash", generate_password_hash(new))
    db.set_setting("pw_ver", secrets.token_hex(4))  # signs out other sessions
    session["auth"] = True
    session["pw_ver"] = db.setting("pw_ver")
    return jsonify(ok=True)


@app.post("/api/security/totp/begin")
@require_auth
def totp_begin():
    data = request.get_json(silent=True) or {}
    if not password_set():
        return jsonify(error="Set a password first."), 400
    if not _check_current_password(data):
        return jsonify(error="Current password is wrong."), 403
    secret = totp.new_secret()
    session["totp_pending"] = secret
    u = totp.uri(secret, "owner", "Accounts")
    return jsonify(secret=secret, uri=u, qr_svg=totp.qr_svg(u))


@app.post("/api/security/totp/confirm")
@require_auth
def totp_confirm():
    data = request.get_json(silent=True) or {}
    secret = session.get("totp_pending")
    if not secret:
        return jsonify(error="Start setup again."), 400
    counter = totp.verify(secret, data.get("code"))
    if counter is None:
        return jsonify(error="That code didn't match. Check the time on your phone and try again."), 400
    db.set_setting("totp_secret", secret)
    db.set_setting("totp_enabled", "1")
    db.set_setting("totp_last", counter)
    session.pop("totp_pending", None)
    return jsonify(ok=True)


@app.post("/api/security/totp/disable")
@require_auth
def totp_disable():
    data = request.get_json(silent=True) or {}
    if not _check_current_password(data):
        return jsonify(error="Current password is wrong."), 403
    for k in ("totp_enabled", "totp_secret", "totp_last"):
        db.set_setting(k, None)
    return jsonify(ok=True)


@app.post("/api/security/lan")
@require_auth
def security_lan():
    data = request.get_json(silent=True) or {}
    if not _check_current_password(data):
        return jsonify(error="Current password is wrong."), 403
    networks = data.get("networks", DEFAULT_LAN)
    parsed = _nets(networks)
    if any(n.prefixlen == 0 for n in parsed):
        return jsonify(error="0.0.0.0/0 would let the whole internet in."), 400
    if not parsed:
        return jsonify(error="Enter at least one network, e.g. 192.168.1.0/24"), 400
    db.set_setting("lan_networks", ", ".join(str(n) for n in parsed))
    db.set_setting("lan_bypass", "1" if data.get("enabled") else "0")
    return jsonify(ok=True)


# ---------------------------------------------------------------- data helpers
def con():
    return db.get()


def balances():
    rows = con().execute("""
        SELECT a.*, COALESCE(SUM(e.amount), 0) AS computed, COUNT(e.id) AS n
        FROM accounts a LEFT JOIN entries e ON e.account_id = a.id
        GROUP BY a.id ORDER BY a.archived, a.sort, a.name""").fetchall()
    out = []
    for r in rows:
        d = dict(r)
        d["computed"] = round(d["computed"], 2)
        d["balance"] = round(d["manual_value"] if d["manual_value"] is not None else d["computed"], 2)
        out.append(d)
    return out


def totals(accts):
    debt = db.debt_types()
    assets = sum(a["balance"] for a in accts if a["type"].lower() not in debt)
    liab = sum(abs(a["balance"]) for a in accts if a["type"].lower() in debt)
    return {"assets": round(assets, 2), "liabilities": round(liab, 2), "net_worth": round(assets - liab, 2)}


def tx_nets(where="1=1", params=()):
    """Per-transaction net amounts for non-system, non-transfer categories."""
    return con().execute(f"""
        SELECT t.id, t.date, t.description, t.repeat, c.name AS category, c.id AS category_id,
               SUM(e.amount) AS net
        FROM transactions t JOIN entries e ON e.tx_id = t.id
        LEFT JOIN categories c ON c.id = t.category_id
        WHERE COALESCE(c.kind, 'normal') = 'normal' AND {where}
        GROUP BY t.id""", params).fetchall()


def _tx_rows(sql_where, params, limit=None, offset=0):
    q = f"""SELECT t.*, c.name AS category, c.kind AS category_kind
            FROM transactions t LEFT JOIN categories c ON c.id = t.category_id
            WHERE {sql_where} ORDER BY t.date DESC, t.id DESC"""
    if limit:
        q += f" LIMIT {int(limit)} OFFSET {int(offset)}"
    rows = [dict(r) for r in con().execute(q, params)]
    if rows:
        ids = [r["id"] for r in rows]
        ents = defaultdict(list)
        for e in con().execute(
                f"SELECT e.tx_id, e.account_id, e.amount, a.name AS account FROM entries e "
                f"JOIN accounts a ON a.id=e.account_id WHERE e.tx_id IN ({','.join('?' * len(ids))})", ids):
            ents[e["tx_id"]].append({"account_id": e["account_id"], "account": e["account"],
                                     "amount": round(e["amount"], 2)})
        for r in rows:
            r["entries"] = ents[r["id"]]
            r["net"] = round(sum(e["amount"] for e in r["entries"]), 2)
    return rows


def _filters():
    a = request.args
    where, params = ["1=1"], []
    if a.get("year"):
        where.append("substr(t.date,1,4)=?"); params.append(a["year"])
    if a.get("month"):
        where.append("substr(t.date,1,7)=?"); params.append(a["month"])
    if a.get("from"):
        where.append("t.date>=?"); params.append(a["from"])
    if a.get("to"):
        where.append("t.date<=?"); params.append(a["to"])
    if a.get("category_id"):
        where.append("t.category_id=?"); params.append(int(a["category_id"]))
    if a.get("account_id"):
        where.append("EXISTS(SELECT 1 FROM entries x WHERE x.tx_id=t.id AND x.account_id=?)")
        params.append(int(a["account_id"]))
    if a.get("repeat"):
        where.append("t.repeat != ''")
    if a.get("q"):
        like = f"%{a['q']}%"
        where.append("(t.description LIKE ? OR t.details LIKE ? OR c.name LIKE ?)")
        params += [like, like, like]
    return " AND ".join(where), params


# ---------------------------------------------------------------- API: core
@app.get("/api/bootstrap")
@require_auth
def bootstrap():
    accts = balances()
    cats = [dict(r) for r in con().execute("""
        SELECT c.*, COUNT(t.id) AS n, MAX(t.date) AS last_used FROM categories c
        LEFT JOIN transactions t ON t.category_id=c.id GROUP BY c.id ORDER BY c.name COLLATE NOCASE""")]
    years = [r[0] for r in con().execute("SELECT DISTINCT substr(date,1,4) FROM transactions ORDER BY 1 DESC")]
    descs, desc_cats = [], {}
    for r in con().execute("""SELECT t.description, c.name AS category FROM transactions t
            LEFT JOIN categories c ON c.id = t.category_id
            WHERE t.description != '' AND COALESCE(c.kind,'normal') != 'system' ORDER BY t.date DESC, t.id DESC LIMIT 5000"""):
        key = r["description"].strip().lower()
        if key not in desc_cats and len(descs) < 400:
            desc_cats[key] = r["category"]
            descs.append(r["description"].strip())
    fav = con().execute("""SELECT e.account_id FROM entries e JOIN transactions t ON t.id=e.tx_id
        JOIN accounts a ON a.id=e.account_id WHERE a.archived=0 AND t.date >= date('now','-120 days')
        GROUP BY e.account_id ORDER BY COUNT(*) DESC LIMIT 1""").fetchone()
    return jsonify(accounts=accts, totals=totals(accts), account_types=db.account_types(), version=VERSION, default_account_id=fav[0] if fav else None, categories=cats, years=years,
                   descriptions=descs, desc_categories=desc_cats, access=auth_state(), password_set=password_set(),
                   currency=os.environ.get("CURRENCY", "EUR"), locale=os.environ.get("LOCALE", "en-IE"))


@app.get("/api/transactions")
@require_auth
def list_transactions():
    where, params = _filters()
    limit = min(int(request.args.get("limit", 200)), 5000)
    offset = int(request.args.get("offset", 0))
    rows = _tx_rows(where, params, limit, offset)
    total = con().execute(f"SELECT COUNT(*) FROM transactions t LEFT JOIN categories c ON c.id=t.category_id "
                          f"WHERE {where}", params).fetchone()[0]
    s = con().execute(f"""SELECT COALESCE(SUM(e.amount),0) FROM entries e JOIN transactions t ON t.id=e.tx_id
        LEFT JOIN categories c ON c.id=t.category_id WHERE {where}""", params).fetchone()[0]
    return jsonify(rows=rows, total=total, sum=round(s, 2))


def _validate_tx(data):
    try:
        d = dt.date.fromisoformat(str(data.get("date", ""))[:10])
    except ValueError:
        abort(400, "Invalid date")
    entries = []
    for e in data.get("entries") or []:
        try:
            amt = round(float(e.get("amount")), 2)
            aid = int(e.get("account_id"))
        except (TypeError, ValueError):
            continue
        if amt == 0:
            continue
        if not con().execute("SELECT 1 FROM accounts WHERE id=?", (aid,)).fetchone():
            abort(400, "Unknown account")
        entries.append((aid, amt))
    if not entries:
        abort(400, "Enter at least one amount")
    repeat = (data.get("repeat") or "").strip().capitalize()
    if repeat and repeat not in FREQ_PER_MONTH:
        abort(400, "Repeat must be Weekly, Monthly, Quarterly or Annual")
    cat = db.category_id(con(), data.get("category") or "Uncategorised")
    return d.isoformat(), cat, (data.get("description") or "").strip(), (data.get("details") or "").strip(), repeat, entries


@app.errorhandler(400)
def bad_request(e):
    return jsonify(error=getattr(e, "description", "Bad request")), 400


def _split_parts(data, entries):
    """Split bill: [{category, amount}] parts of one payment from one account. None if not a split."""
    parts = data.get("splits") or []
    if len(parts) < 2:
        return None
    if len(entries) != 1:
        abort(400, "A split bill comes from one account")
    account = entries[0][0]
    out = []
    for p in parts:
        try:
            amt = round(float(p.get("amount")), 2)
        except (TypeError, ValueError):
            abort(400, "Each part needs an amount")
        if amt == 0:
            continue
        out.append((db.category_id(con(), p.get("category") or "Uncategorised"), account, amt))
    if len(out) < 2:
        return None
    total = round(sum(a for _, _, a in out), 2)
    if abs(total - round(entries[0][1], 2)) > 0.005:
        abort(400, f"The parts add up to {abs(total):.2f}, not {abs(entries[0][1]):.2f}")
    return out


def _insert_tx(c, date, cat, desc, det, rep, entries, group=None):
    cur = c.execute("INSERT INTO transactions(date, category_id, description, details, repeat, split_group) VALUES (?,?,?,?,?,?)",
                    (date, cat, desc, det, rep, group))
    c.executemany("INSERT INTO entries(tx_id, account_id, amount) VALUES (?,?,?)", [(cur.lastrowid, a, m) for a, m in entries])
    return cur.lastrowid


def _group_ids(c, tid):
    row = c.execute("SELECT split_group FROM transactions WHERE id=?", (tid,)).fetchone()
    if not row:
        abort(404)
    if not row["split_group"]:
        return [tid], None
    return [r[0] for r in c.execute("SELECT id FROM transactions WHERE split_group=? ORDER BY id", (row["split_group"],))], row["split_group"]


def _delete_ids(c, ids):
    q = ",".join("?" * len(ids))
    c.execute(f"DELETE FROM entries WHERE tx_id IN ({q})", ids)
    c.execute(f"DELETE FROM transactions WHERE id IN ({q})", ids)


@app.post("/api/transactions")
@require_auth
def create_transaction():
    data = request.get_json(silent=True) or {}
    date, cat, desc, det, rep, entries = _validate_tx(data)
    c = con()
    parts = _split_parts(data, entries)
    if parts:
        group = secrets.token_hex(6)
        ids = [_insert_tx(c, date, pc, desc, det, rep, [(acct, amt)], group) for pc, acct, amt in parts]
        c.commit()
        return jsonify(ok=True, id=ids[0], ids=ids)
    tid = _insert_tx(c, date, cat, desc, det, rep, entries)
    c.commit()
    return jsonify(ok=True, id=tid)


@app.get("/api/transactions/<int:tid>")
@require_auth
def get_transaction(tid):
    rows = _tx_rows("t.id=?", (tid,))
    if not rows:
        abort(404)
    t = rows[0]
    if t.get("split_group"):
        parts = _tx_rows("t.split_group=?", (t["split_group"],))
        t["split"] = [{"id": p["id"], "category": p["category"], "amount": p["net"]} for p in sorted(parts, key=lambda p: p["id"])]
        t["split_total"] = round(sum(p["net"] for p in parts), 2)
    return jsonify(t)


@app.put("/api/transactions/<int:tid>")
@require_auth
def update_transaction(tid):
    data = request.get_json(silent=True) or {}
    date, cat, desc, det, rep, entries = _validate_tx(data)
    c = con()
    ids, group = _group_ids(c, tid)
    parts = _split_parts(data, entries)
    if parts:  # (re)write the whole bill as a group
        _delete_ids(c, ids)
        group = group or secrets.token_hex(6)
        new_ids = [_insert_tx(c, date, pc, desc, det, rep, [(acct, amt)], group) for pc, acct, amt in parts]
        c.commit()
        return jsonify(ok=True, id=new_ids[0], ids=new_ids)
    if group:  # was a split, now a single payment: keep this row, drop the other parts
        _delete_ids(c, [i for i in ids if i != tid])
    c.execute("UPDATE transactions SET date=?, category_id=?, description=?, details=?, repeat=?, split_group=NULL WHERE id=?",
              (date, cat, desc, det, rep, tid))
    c.execute("DELETE FROM entries WHERE tx_id=?", (tid,))
    c.executemany("INSERT INTO entries(tx_id, account_id, amount) VALUES (?,?,?)", [(tid, a, m) for a, m in entries])
    c.commit()
    return jsonify(ok=True, id=tid)


@app.delete("/api/transactions/<int:tid>")
@require_auth
def delete_transaction(tid):
    c = con()
    ids, _ = _group_ids(c, tid)  # deleting part of a split bill deletes the whole bill
    _delete_ids(c, ids)
    c.commit()
    return jsonify(ok=True, deleted=len(ids))


# ---------------------------------------------------------------- API: accounts & categories
@app.post("/api/accounts")
@require_auth
def create_account():
    d = request.get_json(silent=True) or {}
    name = (d.get("name") or "").strip()
    if not name:
        abort(400, "Name required")
    c = con()
    if c.execute("SELECT 1 FROM accounts WHERE name=? COLLATE NOCASE", (name,)).fetchone():
        abort(400, "An account with that name exists")
    aid = db.account_id(c, name, "Bank")
    _update_account(aid, d)
    return jsonify(ok=True, id=aid)


def _update_account(aid, d):
    c = con()
    if "name" in d and d["name"].strip():
        c.execute("UPDATE accounts SET name=? WHERE id=?", (d["name"].strip(), aid))
    if d.get("type"):
        match = next((t["name"] for t in db.account_types() if t["name"].lower() == d["type"].strip().lower()), None)
        if not match:
            abort(400, "Unknown account type")
        c.execute("UPDATE accounts SET type=? WHERE id=?", (match, aid))
    if "manual_value" in d:
        mv = d["manual_value"]
        mv = None if mv in (None, "") else float(mv)
        c.execute("UPDATE accounts SET manual_value=? WHERE id=?", (mv, aid))
    if "archived" in d:
        c.execute("UPDATE accounts SET archived=? WHERE id=?", (1 if d["archived"] else 0, aid))
    if "opening_balance" in d and d["opening_balance"] not in (None, "", 0, "0"):
        cat = db.category_id(c, "Opening Balance", "system")
        cur = c.execute("INSERT INTO transactions(date, category_id, description) VALUES (?,?,?)",
                        (dt.date.today().isoformat(), cat, "Opening balance"))
        c.execute("INSERT INTO entries(tx_id, account_id, amount) VALUES (?,?,?)",
                  (cur.lastrowid, aid, float(d["opening_balance"])))
    c.commit()


@app.put("/api/accounts/<int:aid>")
@require_auth
def update_account(aid):
    try:
        _update_account(aid, request.get_json(silent=True) or {})
    except sqlite3.IntegrityError:
        abort(400, "An account with that name exists")
    return jsonify(ok=True)


@app.put("/api/account-types")
@require_auth
def save_account_types():
    data = request.get_json(silent=True) or {}
    types, seen = [], set()
    for t in data.get("types") or []:
        name = (t.get("name") or "").strip()
        if not name or name.lower() in seen:
            continue
        seen.add(name.lower())
        types.append({"name": name[:40], "debt": bool(t.get("debt"))})
    if not types:
        abort(400, "Keep at least one type")
    c = con()
    # renames: [{"from": old, "to": new}] keep accounts attached
    for r in data.get("renames") or []:
        if r.get("from") and r.get("to"):
            c.execute("UPDATE accounts SET type=? WHERE type=?", (r["to"].strip(), r["from"]))
    used = [row[0] for row in c.execute("SELECT DISTINCT type FROM accounts")]
    missing = {u for u in used if u.lower() not in seen}
    if missing:
        abort(400, "Still used by an account: " + ", ".join(sorted(missing)) + ". Move those accounts to another type first.")
    db.set_setting("account_types", json.dumps(types), con=c)
    return jsonify(ok=True)


@app.delete("/api/accounts/<int:aid>")
@require_auth
def delete_account(aid):
    c = con()
    if c.execute("SELECT 1 FROM entries WHERE account_id=? LIMIT 1", (aid,)).fetchone():
        abort(400, "This account has transactions - archive it instead")
    c.execute("DELETE FROM accounts WHERE id=?", (aid,))
    c.commit()
    return jsonify(ok=True)


@app.post("/api/categories")
@require_auth
def create_category():
    d = request.get_json(silent=True) or {}
    cid = db.category_id(con(), d.get("name"), d.get("kind") if d.get("kind") in ("normal", "transfer") else None)
    con().commit()
    return jsonify(ok=True, id=cid)


@app.put("/api/categories/<int:cid>")
@require_auth
def update_category(cid):
    d = request.get_json(silent=True) or {}
    c = con()
    row = c.execute("SELECT * FROM categories WHERE id=?", (cid,)).fetchone()
    if not row:
        abort(404)
    name = (d.get("name") or "").strip()
    if name and name.lower() != row["name"].lower():
        other = c.execute("SELECT id FROM categories WHERE name=? COLLATE NOCASE", (name,)).fetchone()
        if other:  # merge into the existing category
            c.execute("UPDATE transactions SET category_id=? WHERE category_id=?", (other["id"], cid))
            c.execute("DELETE FROM categories WHERE id=?", (cid,))
            c.commit()
            return jsonify(ok=True, merged_into=other["id"])
    if name:
        c.execute("UPDATE categories SET name=? WHERE id=?", (name, cid))
    if row["kind"] != "system" and d.get("kind") in ("normal", "transfer"):
        c.execute("UPDATE categories SET kind=? WHERE id=?", (d["kind"], cid))
    if "budget" in d:
        b = d["budget"]
        c.execute("UPDATE categories SET budget=? WHERE id=?", (None if b in (None, "") else abs(float(b)), cid))
    c.commit()
    return jsonify(ok=True)


@app.delete("/api/categories/<int:cid>")
@require_auth
def delete_category(cid):
    c = con()
    row = c.execute("SELECT kind FROM categories WHERE id=?", (cid,)).fetchone()
    if not row or row["kind"] == "system":
        abort(400, "Can't delete this category")
    unc = db.category_id(c, "Uncategorised")
    c.execute("UPDATE transactions SET category_id=? WHERE category_id=?", (unc, cid))
    c.execute("DELETE FROM categories WHERE id=?", (cid,))
    c.commit()
    return jsonify(ok=True)


# ---------------------------------------------------------------- API: analysis
def _month_list(year):
    return [f"{year}-{m:02d}" for m in range(1, 13)]


@app.get("/api/dashboard")
@require_auth
def dashboard():
    today = dt.date.today()
    this_m = today.strftime("%Y-%m")
    prev_m = (today.replace(day=1) - dt.timedelta(days=1)).strftime("%Y-%m")
    since = (today.replace(day=1) - dt.timedelta(days=365)).replace(day=1).isoformat()
    months = defaultdict(lambda: {"income": 0.0, "spending": 0.0})
    for r in tx_nets("t.date >= ?", (since,)):
        m = r["date"][:7]
        if r["net"] > 0:
            months[m]["income"] += r["net"]
        else:
            months[m]["spending"] += -r["net"]
    keys = []
    d = dt.date.fromisoformat(since)
    while d.strftime("%Y-%m") <= this_m:
        keys.append(d.strftime("%Y-%m"))
        d = (d.replace(day=28) + dt.timedelta(days=4)).replace(day=1)
    series = [{"month": k, "income": round(months[k]["income"], 2), "spending": round(months[k]["spending"], 2)}
              for k in keys[-12:]]
    accts = balances()
    ytd = [r["net"] for r in tx_nets("substr(t.date,1,4)=?", (str(today.year),))]
    return jsonify(
        totals=totals(accts), accounts=[a for a in accts if not a["archived"]], months=series,
        this_month=series[-1] if series else None,
        prev_month=next((s for s in series if s["month"] == prev_m), None),
        ytd={"income": round(sum(x for x in ytd if x > 0), 2), "spending": round(-sum(x for x in ytd if x < 0), 2)},
        networth=_networth_series(),
        recent=_tx_rows("1=1", (), 8),
        recurring=_recurring()["monthly_total"],
        upcoming=upcoming(14),
    )


def _networth_series():
    debt = sorted(db.debt_types()) or [""]
    rows = con().execute(f"""SELECT substr(t.date,1,7) AS m, SUM(e.amount) AS s FROM entries e
        JOIN transactions t ON t.id=e.tx_id JOIN accounts a ON a.id=e.account_id
        WHERE lower(a.type) NOT IN ({','.join('?' * len(debt))}) GROUP BY m ORDER BY m""", debt).fetchall()
    out, run = [], 0.0
    for r in rows:
        run += r["s"]
        out.append({"month": r["m"], "value": round(run, 2)})
    return out


@app.get("/api/analysis")
@require_auth
def analysis():
    years = [r[0] for r in con().execute("SELECT DISTINCT substr(date,1,4) FROM transactions ORDER BY 1")]
    year = request.args.get("year") or (years[-1] if years else str(dt.date.today().year))
    prev = str(int(year) - 1)
    budgets = {r["name"]: r["budget"] for r in con().execute("SELECT name, budget FROM categories")}

    months = {m: {"income": 0.0, "spending": 0.0} for m in _month_list(year)}
    cats = defaultdict(lambda: {"total": 0.0, "prev": 0.0, "count": 0, "months": defaultdict(float)})
    payees = defaultdict(lambda: {"total": 0.0, "count": 0})
    by_year = defaultdict(lambda: {"income": 0.0, "spending": 0.0})
    weekday = [0.0] * 7

    for r in tx_nets():
        y, m = r["date"][:4], r["date"][:7]
        if r["net"] > 0:
            by_year[y]["income"] += r["net"]
        else:
            by_year[y]["spending"] -= r["net"]
        if y == year:
            if r["net"] > 0:
                months[m]["income"] += r["net"]
            else:
                months[m]["spending"] -= r["net"]
                weekday[dt.date.fromisoformat(r["date"]).weekday()] -= r["net"]
                key = (r["description"] or "").strip()
                if key:
                    payees[key]["total"] -= r["net"]
                    payees[key]["count"] += 1
            c = cats[r["category"]]
            c["total"] += r["net"]
            c["count"] += 1
            c["months"][m] += r["net"]
        elif y == prev:
            cats[r["category"]]["prev"] += r["net"]

    today = dt.date.today()
    n_months = 12 if int(year) < today.year else max(today.month, 1)
    cat_list = []
    for name, c in cats.items():
        if c["count"] == 0:
            continue
        cat_list.append({
            "category": name, "total": round(c["total"], 2), "prev": round(c["prev"], 2),
            "count": c["count"], "avg_month": round(c["total"] / n_months, 2), "budget": budgets.get(name),
            "months": [round(c["months"].get(m, 0), 2) for m in _month_list(year)],
        })
    cat_list.sort(key=lambda x: x["total"])
    inc = sum(v["income"] for v in months.values())
    spend = sum(v["spending"] for v in months.values())
    return jsonify(
        year=year, years=years[::-1],
        summary={"income": round(inc, 2), "spending": round(spend, 2), "net": round(inc - spend, 2),
                 "savings_rate": round((inc - spend) / inc * 100, 1) if inc else None,
                 "avg_spend_month": round(spend / n_months, 2), "months_counted": n_months,
                 "prev": {k: round(v, 2) for k, v in by_year.get(prev, {"income": 0, "spending": 0}).items()}},
        months=[{"month": m, "income": round(v["income"], 2), "spending": round(v["spending"], 2)}
                for m, v in months.items()],
        categories=cat_list,
        payees=sorted([{"name": k, **{kk: round(vv, 2) for kk, vv in v.items()}} for k, v in payees.items()],
                      key=lambda x: -x["total"])[:15],
        years_summary=[{"year": y, "income": round(v["income"], 2), "spending": round(v["spending"], 2),
                        "net": round(v["income"] - v["spending"], 2)} for y, v in sorted(by_year.items())],
        weekday=[round(x, 2) for x in weekday],
        networth=_networth_series(),
    )


@app.get("/api/monthly")
@require_auth
def monthly():
    month = request.args.get("month") or dt.date.today().strftime("%Y-%m")
    try:
        first = dt.date.fromisoformat(month + "-01")
    except ValueError:
        abort(400, "month must be YYYY-MM")
    prev_m = (first - dt.timedelta(days=1)).strftime("%Y-%m")
    ly_m = f"{first.year - 1}-{first.month:02d}"
    six_ago = (first - dt.timedelta(days=183)).replace(day=1).isoformat()
    budgets = {r["name"]: r["budget"] for r in con().execute("SELECT name, budget FROM categories")}

    cur = tx_nets("substr(t.date,1,7)=?", (month,))
    hist = tx_nets("t.date>=? AND t.date<?", (six_ago, first.isoformat()))

    def split(rows):
        inc = sum(r["net"] for r in rows if r["net"] > 0)
        sp = -sum(r["net"] for r in rows if r["net"] < 0)
        return {"income": round(inc, 2), "spending": round(sp, 2), "net": round(inc - sp, 2)}

    cats = defaultdict(float)
    for r in cur:
        cats[r["category"]] += r["net"]
    hist_cats = defaultdict(float)
    hist_months = sorted({r["date"][:7] for r in hist})
    for r in hist:
        hist_cats[r["category"]] += r["net"]
    nh = max(len(hist_months), 1)
    cat_rows = [{"category": k, "total": round(v, 2), "avg": round(hist_cats.get(k, 0) / nh, 2),
                 "budget": budgets.get(k)} for k, v in cats.items()]
    for k, v in budgets.items():
        if v and k not in cats:
            cat_rows.append({"category": k, "total": 0, "avg": round(hist_cats.get(k, 0) / nh, 2), "budget": v})
    cat_rows.sort(key=lambda x: x["total"])

    # cumulative daily spending: this month vs average of previous months
    days = ((first.replace(day=28) + dt.timedelta(days=4)).replace(day=1) - first).days
    daily = [0.0] * days
    for r in cur:
        if r["net"] < 0:
            daily[int(r["date"][8:10]) - 1] -= r["net"]
    avg_daily = [0.0] * 31
    for r in hist:
        if r["net"] < 0:
            avg_daily[int(r["date"][8:10]) - 1] -= r["net"] / nh
    cum, acc = [], 0.0
    for v in daily:
        acc += v
        cum.append(round(acc, 2))
    cum_avg, acc = [], 0.0
    for v in avg_daily[:days]:
        acc += v
        cum_avg.append(round(acc, 2))
    today = dt.date.today()
    if month == today.strftime("%Y-%m"):
        cum = cum[:today.day]

    return jsonify(
        month=month, summary=split(cur), prev=split(tx_nets("substr(t.date,1,7)=?", (prev_m,))),
        last_year=split(tx_nets("substr(t.date,1,7)=?", (ly_m,))), prev_month=prev_m,
        categories=cat_rows, cumulative=cum, cumulative_avg=cum_avg, history_months=len(hist_months),
        biggest=sorted([dict(r) for r in cur if r["net"] < 0], key=lambda r: r["net"])[:8],
        transactions=_tx_rows("substr(t.date,1,7)=?", (month,)),
    )


MONTHS_PER = {"Monthly": 1, "Quarterly": 3, "Annual": 12, "Yearly": 12}


def add_period(d, freq, n=1):
    """Next due date: calendar months for monthly/quarterly/annual (31 Jan -> 28 Feb), days otherwise."""
    m = MONTHS_PER.get(freq)
    if not m:
        return d + dt.timedelta(days=round(FREQ_DAYS.get(freq, 30.44) * n))
    y, mo = divmod(d.month - 1 + m * n, 12)
    y += d.year
    mo += 1
    last = (dt.date(y + (mo == 12), mo % 12 + 1, 1) - dt.timedelta(days=1)).day
    return dt.date(y, mo, min(d.day, last))


def _rec_key(category, description, repeat):
    return f"{category}|{(description or '').strip().lower()}|{repeat.capitalize()}"


def _skips():
    try:
        return set(json.loads(db.setting("recurring_skips", "[]")))
    except Exception:
        return set()


def _recurring():
    skips = _skips()
    since = (dt.date.today() - dt.timedelta(days=400)).isoformat()
    groups = {}
    for r in tx_nets("t.repeat != '' AND t.date >= ?", (since,)):
        key = (r["category"], (r["description"] or "").strip().lower(), r["repeat"])
        g = groups.get(key)
        if not g or r["date"] > g["last_date"]:
            groups[key] = {"category": r["category"], "description": (r["description"] or "").strip(),
                           "repeat": r["repeat"], "last_date": r["date"], "amount": round(r["net"], 2), "last_id": r["id"],
                           "count": (g["count"] if g else 0) + 1}
        else:
            g["count"] += 1
    items = []
    today = dt.date.today()
    for g in groups.values():
        freq = g["repeat"].capitalize()
        known = freq in FREQ_PER_MONTH
        per_month = FREQ_PER_MONTH.get(freq, 0)
        last = dt.date.fromisoformat(g["last_date"])
        nxt = add_period(last, freq)
        g["key"] = _rec_key(g["category"], g["description"], freq)
        g["skipped"] = 0
        while f"{g['key']}|{nxt.isoformat()}" in skips and g["skipped"] < 60:
            nxt = add_period(nxt, freq)
            g["skipped"] += 1
        stale = not known or (today - last).days > FREQ_DAYS.get(freq, 30.44) * 2.5 + FREQ_DAYS.get(freq, 30.44) * g["skipped"]
        items.append({**g, "monthly": round(g["amount"] * per_month, 2), "next_due": nxt.isoformat(),
                      "stale": stale})
    items.sort(key=lambda x: x["monthly"])
    active = [i for i in items if not i["stale"]]
    return {
        "items": items,
        "monthly_total": round(sum(i["monthly"] for i in active if i["monthly"] < 0), 2),
        "monthly_income": round(sum(i["monthly"] for i in active if i["monthly"] > 0), 2),
    }


# ---------------------------------------------------------------- reminders & notifications
REMINDER_DEFAULTS = {"notify_bills_days": "3", "notify_budget": "1", "notify_summary": "1",
                     "ntfy_url": "", "ntfy_token": ""}


def reminder_settings():
    return {k: db.setting(k, v) for k, v in REMINDER_DEFAULTS.items()}


def _when(days):
    if days < 0:
        return f"{-days} day{'s' if days != -1 else ''} overdue"
    return {0: "today", 1: "tomorrow"}.get(days, f"in {days} days")


def upcoming(days_ahead=14, overdue_days=7):
    today = dt.date.today()
    out = []
    for i in _recurring()["items"]:
        if i["stale"] or abs(i["amount"]) < 0.005:
            continue
        due = dt.date.fromisoformat(i["next_due"])
        delta = (due - today).days
        if -overdue_days <= delta <= days_ahead:
            out.append({**i, "days": delta, "when": _when(delta)})
    out.sort(key=lambda x: (x["next_due"], x["amount"]))
    return out


def money_text(v):
    cur = os.environ.get("CURRENCY", "EUR")
    sym = {"EUR": "€", "GBP": "£", "USD": "$"}.get(cur, cur + " ")
    return f"{'-' if v < 0 else ''}{sym}{abs(v):,.2f}"


def build_notifications():
    """Things worth a phone notification right now. Each has a stable key so it's only sent once."""
    cfg = reminder_settings()
    today = dt.date.today()
    items = []
    days = int(cfg["notify_bills_days"] or 0)
    if days > 0:
        for u in upcoming(days, overdue_days=0):
            if u["amount"] > 0:
                continue
            label = u["description"] or u["category"]
            kind = "bill"
            items.append({
                "key": f"{kind}:{u['category']}:{label}:{u['next_due']}",
                "title": f"{label} {'expected' if kind == 'income' else 'due'} {u['when']}",
                "body": f"{money_text(abs(u['amount']))} · {u['category']} · {u['repeat']}",
                "hash": "#/recurring",
            })
    if cfg["notify_budget"] == "1":
        month = today.strftime("%Y-%m")
        spent = defaultdict(float)
        for r in tx_nets("substr(t.date,1,7)=?", (month,)):
            spent[r["category"]] -= r["net"]
        for c in con().execute("SELECT name, budget FROM categories WHERE budget > 0"):
            s_ = spent.get(c["name"], 0)
            for level in (100, 80):
                if s_ >= c["budget"] * level / 100:
                    items.append({
                        "key": f"budget:{c['name']}:{month}:{level}",
                        "title": f"{c['name']}: {'over' if level == 100 else '80% of'} budget",
                        "body": f"{money_text(s_)} of {money_text(c['budget'])} spent this month",
                        "hash": "#/monthly",
                    })
                    break
    if cfg["notify_summary"] == "1" and today.day <= 7:
        prev = (today.replace(day=1) - dt.timedelta(days=1))
        pm = prev.strftime("%Y-%m")
        rows = tx_nets("substr(t.date,1,7)=?", (pm,))
        if rows:
            inc = sum(r["net"] for r in rows if r["net"] > 0)
            sp = -sum(r["net"] for r in rows if r["net"] < 0)
            items.append({
                "key": f"summary:{pm}",
                "title": f"{prev:%B}: {'saved' if inc >= sp else 'overspent by'} {money_text(abs(inc - sp))}",
                "body": f"Spent {money_text(sp)} · income {money_text(inc)}",
                "hash": f"#/monthly/{pm}",
            })
    return items


@app.get("/api/upcoming")
@require_auth
def api_upcoming():
    items = upcoming(int(request.args.get("days", 14)))
    return jsonify(items=items, total_out=round(sum(i["amount"] for i in items if i["amount"] < 0 and i["days"] >= 0), 2),
                   total_in=round(sum(i["amount"] for i in items if i["amount"] > 0 and i["days"] >= 0), 2))


@app.get("/api/notifications")
@require_auth
def api_notifications():
    return jsonify(items=build_notifications())


@app.get("/api/reminders")
@require_auth
def reminders_get():
    cfg = reminder_settings()
    cfg["ntfy_token"] = "set" if cfg["ntfy_token"] else ""
    return jsonify(cfg)


@app.post("/api/reminders")
@require_auth
def reminders_save():
    d = request.get_json(silent=True) or {}
    for k in ("notify_bills_days", "notify_budget", "notify_summary", "ntfy_url"):
        if k in d:
            db.set_setting(k, str(d[k]).strip())
    if d.get("ntfy_token"):
        db.set_setting("ntfy_token", d["ntfy_token"].strip())
    if d.get("clear_ntfy_token"):
        db.set_setting("ntfy_token", None)
    return jsonify(ok=True)


def _ntfy_send(title, body, url=None, token=None, click=None):
    url = url or db.setting("ntfy_url")
    if not url:
        raise ValueError("No ntfy topic URL set")
    headers = {"Title": title, "Tags": "moneybag", "Priority": "default"}
    token = token or db.setting("ntfy_token")
    if token:
        headers["Authorization"] = f"Bearer {token}"
    if click:
        headers["Click"] = click
    try:  # HTTP headers are latin-1; ntfy accepts RFC 2047 encoded titles for anything else
        title.encode("latin-1")
    except UnicodeEncodeError:
        headers["Title"] = "=?UTF-8?B?" + __import__("base64").b64encode(title.encode()).decode() + "?="
    req = urllib.request.Request(url, data=body.encode(), headers=headers, method="POST")
    from .ai import _SSL
    with urllib.request.urlopen(req, timeout=20, context=_SSL if url.startswith("https") else None) as r:
        return r.status


@app.post("/api/reminders/test")
@require_auth
def reminders_test():
    d = request.get_json(silent=True) or {}
    try:
        _ntfy_send("Accounts test", "Notifications are working 🎉", d.get("ntfy_url") or None, d.get("ntfy_token") or None)
    except Exception as e:  # noqa: BLE001
        return jsonify(error=f"Couldn't send: {e}"), 400
    return jsonify(ok=True)


def _push_loop():
    """Server only: send due notifications to ntfy (8:00-21:00, each once)."""
    time.sleep(30)
    while True:
        try:
            now = dt.datetime.now()
            with app.app_context():
                if db.setting("ntfy_url") and 8 <= now.hour < 21:
                    sent = json.loads(db.setting("ntfy_sent", "[]"))
                    for n in build_notifications():
                        if n["key"] in sent:
                            continue
                        _ntfy_send(n["title"], n["body"])
                        sent.append(n["key"])
                    db.set_setting("ntfy_sent", json.dumps(sent[-300:]))
        except Exception as e:  # noqa: BLE001
            app.logger.warning("ntfy push failed: %s", e)
        time.sleep(1800)


if os.environ.get("ACCOUNTS_EMBEDDED") != "1" and os.environ.get("ACCOUNTS_NO_PUSH") != "1":
    threading.Thread(target=_push_loop, daemon=True, name="ntfy-push").start()


@app.get("/api/recurring")
@require_auth
def recurring():
    return jsonify(_recurring())


@app.post("/api/recurring/pay")
@require_auth
def recurring_pay():
    """Record an upcoming charge as paid: copies the last occurrence with a new date (and optionally amount/account)."""
    data = request.get_json(silent=True) or {}
    c = con()
    src = c.execute("SELECT * FROM transactions WHERE id=?", (int(data.get("last_id") or 0),)).fetchone()
    if not src:
        abort(404)
    try:
        date = dt.date.fromisoformat(str(data.get("date") or dt.date.today().isoformat())).isoformat()
    except ValueError:
        return jsonify(error="That date doesn't look right"), 400
    ents = [dict(e) for e in c.execute("SELECT account_id, amount FROM entries WHERE tx_id=? ORDER BY id", (src["id"],))]
    old = sum(e["amount"] for e in ents)
    if data.get("amount") not in (None, ""):
        try:
            new = abs(float(str(data["amount"]).replace(",", ".")))
        except ValueError:
            return jsonify(error="That amount doesn't look right"), 400
        if new <= 0:
            return jsonify(error="Enter an amount above zero"), 400
        new = new if old > 0 else -new
    else:
        new = old
    if len(ents) == 1:
        acct = int(data.get("account_id") or ents[0]["account_id"])
        if not c.execute("SELECT 1 FROM accounts WHERE id=?", (acct,)).fetchone():
            return jsonify(error="Unknown account"), 400
        entries = [(acct, round(new, 2))]
    else:  # multi-account: scale every leg so the net matches
        ratio = new / old if abs(old) > 0.005 else 1
        entries = [(e["account_id"], round(e["amount"] * ratio, 2)) for e in ents]
    tid = _insert_tx(c, date, src["category_id"], src["description"], src["details"], src["repeat"], entries)
    c.commit()
    return jsonify(ok=True, id=tid)


@app.post("/api/recurring/skip")
@require_auth
def recurring_skip():
    """Skip one due date (e.g. a bill that didn't come this month); the next one moves on a period."""
    data = request.get_json(silent=True) or {}
    key, due = str(data.get("key") or ""), str(data.get("due") or "")
    if not key or not due:
        return jsonify(error="Missing item"), 400
    skips = _skips()
    cutoff = (dt.date.today() - dt.timedelta(days=800)).isoformat()
    skips = {k for k in skips if k.rsplit("|", 1)[-1] >= cutoff}
    item = f"{key}|{due}"
    if data.get("undo"):
        skips.discard(item)
    else:
        skips.add(item)
    db.set_setting("recurring_skips", json.dumps(sorted(skips)))
    con().commit()
    return jsonify(ok=True)


# ---------------------------------------------------------------- import / export
@app.post("/api/import")
@require_auth
def import_xlsx():
    f = request.files.get("file")
    if not f or not f.filename.lower().endswith((".xlsx", ".xlsm")):
        abort(400, "Upload an .xlsx file")
    _backup_file("pre-import")
    with tempfile.NamedTemporaryFile(suffix=".xlsx", delete=False) as tmp:
        f.save(tmp.name)
        path = tmp.name
    try:
        stats = importer.import_workbook(path, con(), replace=True)
    except Exception as e:  # noqa: BLE001
        con().rollback()
        abort(400, f"Import failed: {e}")
    finally:
        os.unlink(path)
    return jsonify(ok=True, **stats)


def _backup_file(tag):
    folder = os.path.join(db.DATA_DIR, "backups")
    os.makedirs(folder, exist_ok=True)
    path = os.path.join(folder, f"accounts-{tag}-{dt.datetime.now():%Y%m%d-%H%M%S}.db")
    dst = sqlite3.connect(path)
    con().backup(dst)
    dst.close()
    return path


# settings that belong to this installation, not to the data - kept when restoring a backup
LOCAL_SETTING_PREFIXES = ("password_hash", "pw_ver", "totp_", "lan_", "ai_")


@app.post("/api/restore")
@require_auth
def restore_db():
    f = request.files.get("file")
    if not f:
        abort(400, "Choose a .db backup file")
    with tempfile.NamedTemporaryFile(suffix=".db", delete=False) as tmp:
        f.save(tmp.name)
        path = tmp.name
    try:
        src = sqlite3.connect(path)
        try:
            tables = {r[0] for r in src.execute("SELECT name FROM sqlite_master WHERE type='table'")}
        except sqlite3.DatabaseError:
            abort(400, "That isn't an Accounts database backup")
        if not {"accounts", "transactions", "entries", "categories"} <= tables:
            abort(400, "That isn't an Accounts database backup")
        c = con()
        keep = [tuple(r) for r in c.execute("SELECT key, value FROM settings")
                if r[0].startswith(LOCAL_SETTING_PREFIXES)]
        _backup_file("pre-restore")
        src.backup(c)
        src.close()
        c.execute("DELETE FROM settings WHERE " + " OR ".join("key LIKE ?" for _ in LOCAL_SETTING_PREFIXES),
                  [p + "%" for p in LOCAL_SETTING_PREFIXES])
        c.executemany("INSERT OR REPLACE INTO settings(key, value) VALUES (?, ?)", keep)
        c.commit()
        db.init(c)
        n = c.execute("SELECT COUNT(*) FROM transactions").fetchone()[0]
    finally:
        os.unlink(path)
    return jsonify(ok=True, transactions=n)


@app.get("/api/export.csv")
@require_auth
def export_csv():
    buf = io.StringIO()
    w = csv.writer(buf)
    w.writerow(["id", "date", "category", "description", "details", "repeat", "account", "amount"])
    for r in con().execute("""SELECT t.id, t.date, c.name, t.description, t.details, t.repeat, a.name, e.amount
        FROM transactions t JOIN entries e ON e.tx_id=t.id JOIN accounts a ON a.id=e.account_id
        LEFT JOIN categories c ON c.id=t.category_id ORDER BY t.date, t.id"""):
        w.writerow(list(r))
    return send_file(io.BytesIO(buf.getvalue().encode()), mimetype="text/csv", as_attachment=True,
                     download_name=f"accounts-{dt.date.today()}.csv")


@app.get("/api/backup")
@require_auth
def backup():
    path = _backup_file("manual")
    return send_file(path, as_attachment=True, download_name=os.path.basename(path))


# ---------------------------------------------------------------- Ask (AI)
@app.get("/api/ai/config")
@require_auth
def ai_config_get():
    return jsonify(ai.config())


@app.post("/api/ai/config")
@require_auth
def ai_config_save():
    ai.save_config(request.get_json(silent=True) or {})
    return jsonify(ai.config())


@app.get("/api/ai/models")
@require_auth
def ai_models():
    try:
        return jsonify(models=ai.list_models())
    except Exception as e:  # noqa: BLE001
        return jsonify(error=ai._error_text(e)), 502


@app.post("/api/ai/pull")
@require_auth
def ai_pull():
    name = ((request.get_json(silent=True) or {}).get("model") or "").strip()
    if not name:
        abort(400, "Enter a model name")
    return Response(stream_with_context(ai.pull_model(name)), mimetype="text/plain",
                    headers={"X-Accel-Buffering": "no", "Cache-Control": "no-cache"})


@app.get("/api/ai/export")
@require_auth
def ai_export():
    data = ai.export_json(con(), os.environ.get("CURRENCY", "EUR"), request.args.get("months", 12),
                          request.args.get("transactions", "1") != "0")
    return Response(json.dumps(data, ensure_ascii=False, separators=(",", ":")), mimetype="application/json")


@app.get("/api/ai/context")
@require_auth
def ai_context():
    return Response(ai.build_context(con(), os.environ.get("CURRENCY", "EUR")), mimetype="text/plain")


@app.post("/api/ask")
@require_auth
def ask():
    data = request.get_json(silent=True) or {}
    question = (data.get("question") or "").strip()
    if not question:
        abort(400, "Ask a question")
    currency = os.environ.get("CURRENCY", "EUR")
    context = ai.build_context(con(), currency)
    messages = [{"role": "system", "content": ai.SYSTEM_PROMPT.format(currency=currency) + "\n\n# The user's data\n" + context}]
    for h in (data.get("history") or [])[-8:]:
        if h.get("role") in ("user", "assistant") and h.get("content"):
            messages.append({"role": h["role"], "content": str(h["content"])[:4000]})
    messages.append({"role": "user", "content": question[:2000]})
    return Response(stream_with_context(ai.stream_answer(messages)), mimetype="text/plain",
                    headers={"X-Accel-Buffering": "no", "Cache-Control": "no-cache"})


@app.get("/healthz")
def healthz():
    return "ok"


@app.get("/api/version")
def version():
    return jsonify(version=VERSION)
