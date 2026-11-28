"""'Ask' feature: build a compact text summary of the finances and stream an answer
from either a local Ollama server or any OpenAI-compatible API."""
import datetime as dt
import json
import urllib.error
import urllib.request

from . import db

SYSTEM_PROMPT = """You are a friendly, sharp personal-finance assistant inside the user's self-hosted "Accounts" app.
You are given a summary of their real data below. Answer using that data only - quote actual figures, months,
categories and payees. If the data doesn't contain what's needed, say what's missing instead of guessing.
Spending figures are positive amounts of money out. "Transfer" categories (e.g. Visa top-ups between accounts) are
already excluded from income and spending. Be concise: short paragraphs or bullet points, amounts in {currency}.
You are not a regulated financial adviser; for investment or tax decisions, give general information only."""


def config():
    return {
        "provider": db.setting("ai_provider", "ollama"),
        "base_url": db.setting("ai_base_url", "http://ollama:11434"),
        "model": db.setting("ai_model", ""),
        "has_key": bool(db.setting("ai_api_key")),
        "context": int(db.setting("ai_context", "16384")),
    }


def save_config(data):
    if data.get("provider") in ("ollama", "openai"):
        db.set_setting("ai_provider", data["provider"])
    if "base_url" in data:
        db.set_setting("ai_base_url", (data["base_url"] or "").strip().rstrip("/") or None)
    if "model" in data:
        db.set_setting("ai_model", (data["model"] or "").strip() or None)
    if data.get("api_key"):
        db.set_setting("ai_api_key", data["api_key"].strip())
    if data.get("clear_key"):
        db.set_setting("ai_api_key", None)
    if data.get("context"):
        db.set_setting("ai_context", max(2048, min(int(data["context"]), 131072)))


# ------------------------------------------------------------------ HTTP helpers
def _ssl_context():
    try:  # Android (and some slim images) have no system CA bundle Python can find
        import certifi
        import ssl
        return ssl.create_default_context(cafile=certifi.where())
    except Exception:  # noqa: BLE001
        return None


_SSL = _ssl_context()


def _request(url, payload=None, key=None, timeout=600):
    headers = {"Content-Type": "application/json"}
    if key:
        headers["Authorization"] = f"Bearer {key}"
    body = json.dumps(payload).encode() if payload is not None else None
    req = urllib.request.Request(url, data=body, headers=headers, method="POST" if body else "GET")
    return urllib.request.urlopen(req, timeout=timeout, context=_SSL if url.startswith("https") else None)


def _error_text(e):
    if isinstance(e, urllib.error.HTTPError):
        try:
            detail = e.read().decode()[:300]
        except Exception:  # noqa: BLE001
            detail = ""
        return f"The AI server answered {e.code}: {detail or e.reason}"
    if isinstance(e, urllib.error.URLError):
        return f"Couldn't reach the AI server ({e.reason}). Check the address in Settings."
    return f"AI request failed: {e}"


def list_models():
    c = config()
    key = db.setting("ai_api_key")
    if c["provider"] == "ollama":
        with _request(c["base_url"] + "/api/tags", timeout=15) as r:
            return sorted(m["name"] for m in json.load(r).get("models", []))
    with _request(c["base_url"] + "/models", key=key, timeout=15) as r:
        return sorted(m["id"] for m in json.load(r).get("data", []))


def pull_model(name):
    """Stream Ollama's download progress as short text lines."""
    c = config()
    try:
        with _request(c["base_url"] + "/api/pull", {"model": name, "name": name, "stream": True}, timeout=3600) as r:
            last = None
            for line in r:
                try:
                    ev = json.loads(line)
                except ValueError:
                    continue
                if ev.get("error"):
                    yield f"Error: {ev['error']}\n"
                    return
                status = ev.get("status", "")
                if ev.get("total"):
                    pct = int(ev.get("completed", 0) / ev["total"] * 100)
                    status = f"{status} {pct}%"
                if status != last:
                    yield status + "\n"
                    last = status
    except Exception as e:  # noqa: BLE001
        yield _error_text(e) + "\n"


def stream_answer(messages):
    """Yield answer text chunks. messages = [{role, content}, ...] incl. system."""
    c = config()
    key = db.setting("ai_api_key")
    if not c["model"]:
        yield "No AI model chosen yet. Go to Settings → Ask (AI) and pick one."
        return
    try:
        if c["provider"] == "ollama":
            payload = {"model": c["model"], "messages": messages, "stream": True,
                       "options": {"num_ctx": c["context"], "temperature": 0.3}}
            with _request(c["base_url"] + "/api/chat", payload) as r:
                for line in r:
                    try:
                        ev = json.loads(line)
                    except ValueError:
                        continue
                    if ev.get("error"):
                        yield f"\n\n{ev['error']}"
                        return
                    chunk = (ev.get("message") or {}).get("content")
                    if chunk:
                        yield chunk
        else:
            payload = {"model": c["model"], "messages": messages, "stream": True}
            with _request(c["base_url"] + "/chat/completions", payload, key=key) as r:
                for raw in r:
                    line = raw.decode("utf-8", "ignore").strip()
                    if not line.startswith("data:"):
                        continue
                    data = line[5:].strip()
                    if data == "[DONE]":
                        return
                    try:
                        ev = json.loads(data)
                    except ValueError:
                        continue
                    for ch in ev.get("choices", []):
                        chunk = (ch.get("delta") or {}).get("content")
                        if chunk:
                            yield chunk
    except Exception as e:  # noqa: BLE001
        yield "\n\n" + _error_text(e)


# ------------------------------------------------------------------ data summary
def _months_back(n):
    d = dt.date.today().replace(day=1)
    out = []
    for _ in range(n):
        out.append(d.strftime("%Y-%m"))
        d = (d - dt.timedelta(days=1)).replace(day=1)
    return out[::-1]


def build_context(con, currency):
    today = dt.date.today()
    lines = [f"Today is {today:%A %d %B %Y}. Currency: {currency}.", ""]

    # accounts
    debt = db.debt_types(con)
    accts = con.execute("""SELECT a.name, a.type, a.manual_value, COALESCE(SUM(e.amount),0) AS bal
        FROM accounts a LEFT JOIN entries e ON e.account_id=a.id WHERE a.archived=0 GROUP BY a.id ORDER BY a.sort""").fetchall()
    lines.append("## Accounts (current balance)")
    assets = owed = 0.0
    for a in accts:
        bal = a["manual_value"] if a["manual_value"] is not None else a["bal"]
        if a["type"].lower() in debt:
            owed += abs(bal)
            lines.append(f"- {a['name']} ({a['type']}, money owed): {abs(bal):.2f}")
        else:
            assets += bal
            lines.append(f"- {a['name']} ({a['type']}): {bal:.2f}")
    lines.append(f"Total assets {assets:.2f}; owed {owed:.2f}; net worth {assets - owed:.2f}")
    lines.append("")

    nets = con.execute("""SELECT t.date, t.description, t.details, t.repeat, c.name AS category, SUM(e.amount) AS net
        FROM transactions t JOIN entries e ON e.tx_id=t.id LEFT JOIN categories c ON c.id=t.category_id
        WHERE COALESCE(c.kind,'normal')='normal' GROUP BY t.id""").fetchall()

    # yearly
    years = {}
    for r in nets:
        y = years.setdefault(r["date"][:4], [0.0, 0.0])
        if r["net"] > 0:
            y[0] += r["net"]
        else:
            y[1] -= r["net"]
    lines.append("## Each year: income / spending / profit")
    for y in sorted(years):
        i, s = years[y]
        lines.append(f"- {y}{' (so far)' if y == str(today.year) else ''}: {i:.0f} / {s:.0f} / {i - s:+.0f}")
    lines.append("")

    # last 13 months by category
    months = _months_back(13)
    mset = set(months)
    per = {}
    inc = {m: 0.0 for m in months}
    spend = {m: 0.0 for m in months}
    for r in nets:
        m = r["date"][:7]
        if m not in mset:
            continue
        if r["net"] > 0:
            inc[m] += r["net"]
        else:
            spend[m] -= r["net"]
        per.setdefault(r["category"] or "Uncategorised", {}).setdefault(m, 0.0)
        per[r["category"] or "Uncategorised"][m] += r["net"]
    lines.append("## Last 13 months: income / spending")
    for m in months:
        lines.append(f"- {m}: {inc[m]:.0f} / {spend[m]:.0f}")
    lines.append("")
    lines.append("## Net amount by category per month (negative = spent), columns: " + ", ".join(months))
    ranked = sorted(per.items(), key=lambda kv: sum(kv[1].values()))
    for cat, vals in ranked:
        lines.append(f"- {cat}: " + ", ".join(f"{vals.get(m, 0):.0f}" for m in months))
    lines.append("")

    # budgets
    budgets = con.execute("SELECT name, budget FROM categories WHERE budget IS NOT NULL").fetchall()
    if budgets:
        lines.append("## Monthly budgets")
        lines += [f"- {b['name']}: {b['budget']:.0f}" for b in budgets]
        lines.append("")

    # recurring
    since = (today - dt.timedelta(days=100)).isoformat()
    rec = {}
    for r in nets:
        if r["repeat"] and r["date"] >= since:
            k = (r["category"], (r["description"] or "").strip(), r["repeat"])
            if k not in rec or r["date"] > rec[k][0]:
                rec[k] = (r["date"], r["net"])
    if rec:
        lines.append("## Recurring items seen in the last 100 days (category, payee, frequency, last amount, last date)")
        for (cat, desc, rep), (d, n) in sorted(rec.items(), key=lambda kv: kv[1][1]):
            lines.append(f"- {cat}, {desc or '-'}, {rep}, {n:.2f}, {d}")
        lines.append("")

    # top payees this year
    payees = {}
    for r in nets:
        if r["date"][:4] == str(today.year) and r["net"] < 0 and (r["description"] or "").strip():
            p = payees.setdefault(r["description"].strip(), [0.0, 0])
            p[0] -= r["net"]
            p[1] += 1
    if payees:
        lines.append(f"## Top payees in {today.year} (total, count)")
        for name, (tot, n) in sorted(payees.items(), key=lambda kv: -kv[1][0])[:20]:
            lines.append(f"- {name}: {tot:.2f} ({n}x)")
        lines.append("")

    # recent transactions
    recent = con.execute("""SELECT t.date, t.description, t.details, c.name AS category, SUM(e.amount) AS net,
        GROUP_CONCAT(a.name, '>') AS accts
        FROM transactions t JOIN entries e ON e.tx_id=t.id JOIN accounts a ON a.id=e.account_id
        LEFT JOIN categories c ON c.id=t.category_id
        WHERE t.date >= ? AND COALESCE(c.kind,'normal') != 'system'
        GROUP BY t.id ORDER BY t.date DESC, t.id DESC LIMIT 250""",
                         ((today - dt.timedelta(days=60)).isoformat(),)).fetchall()
    lines.append("## Transactions in the last 60 days (date | description | category | account | amount)")
    for r in recent:
        desc = (r["description"] or "-") + (f" ({r['details']})" if r["details"] else "")
        lines.append(f"{r['date']} | {desc} | {r['category']} | {r['accts']} | {r['net']:.2f}")
    return "\n".join(lines)


# ------------------------------------------------------------------ copy-paste export
EXPORT_INSTRUCTIONS = (
    "You are a personal-finance assistant. This JSON is an export of my own finances from my self-hosted "
    "'Accounts' app. Amounts are in {currency}; negative = money out, positive = money in. Transactions whose "
    "category is a transfer (e.g. Visa top-ups) just move money between my accounts and are excluded from "
    "income/spending totals. 'transactions' rows follow 'transaction_columns'. Use only this data, quote real "
    "figures, and tell me if something you need is missing. Start with a short overview of how I'm doing "
    "(income vs spending, trends, biggest categories, anything unusual, recurring bills), then answer my questions."
)


def export_json(con, currency, months=12, with_transactions=True):
    today = dt.date.today()
    months = max(1, min(int(months or 12), 600))
    y, m = today.year, today.month - (months - 1)
    while m < 1:
        m += 12
        y -= 1
    start = dt.date(max(y, 1900), m, 1)
    start_s = start.isoformat()
    debt = db.debt_types(con)

    accounts, assets, owed = [], 0.0, 0.0
    for a in con.execute("""SELECT a.name, a.type, a.manual_value, COALESCE(SUM(e.amount),0) AS bal
            FROM accounts a LEFT JOIN entries e ON e.account_id=a.id WHERE a.archived=0 GROUP BY a.id ORDER BY a.sort"""):
        bal = a["manual_value"] if a["manual_value"] is not None else a["bal"]
        is_debt = a["type"].lower() in debt
        if is_debt:
            owed += abs(bal)
        else:
            assets += bal
        accounts.append({"name": a["name"], "type": a["type"], "balance": round(-abs(bal) if is_debt else bal, 2),
                         **({"value_set_manually": True} if a["manual_value"] is not None else {})})

    nets = con.execute("""SELECT t.date, t.description, t.repeat, c.name AS category, SUM(e.amount) AS net
        FROM transactions t JOIN entries e ON e.tx_id=t.id LEFT JOIN categories c ON c.id=t.category_id
        WHERE COALESCE(c.kind,'normal')='normal' GROUP BY t.id""").fetchall()

    years, monthly, cats = {}, {}, {}
    for r in nets:
        y = years.setdefault(r["date"][:4], {"income": 0.0, "spending": 0.0})
        y["income" if r["net"] > 0 else "spending"] += abs(r["net"])
        if r["date"] >= start_s:
            m = monthly.setdefault(r["date"][:7], {"income": 0.0, "spending": 0.0})
            m["income" if r["net"] > 0 else "spending"] += abs(r["net"])
            cm = cats.setdefault(r["category"] or "Uncategorised", {})
            cm[r["date"][:7]] = cm.get(r["date"][:7], 0.0) + r["net"]

    rnd = lambda d: {k: round(v, 2) for k, v in d.items()}  # noqa: E731
    rows = con.execute("""SELECT t.date, t.description, t.details, c.name AS category, c.kind, t.repeat,
            GROUP_CONCAT(a.name || ' ' || printf('%.2f', e.amount), '; ') AS split, SUM(e.amount) AS net
        FROM transactions t JOIN entries e ON e.tx_id=t.id JOIN accounts a ON a.id=e.account_id
        LEFT JOIN categories c ON c.id=t.category_id
        WHERE t.date >= ? AND COALESCE(c.kind,'normal') != 'system'
        GROUP BY t.id ORDER BY t.date, t.id""", (start_s,)).fetchall()

    return {
        "instructions": EXPORT_INSTRUCTIONS.format(currency=currency),
        "generated": today.isoformat(),
        "currency": currency,
        "period": {"from": start_s, "to": today.isoformat(), "months": months},
        "totals": {"assets": round(assets, 2), "owed": round(owed, 2), "net_worth": round(assets - owed, 2)},
        "accounts": accounts,
        "yearly": [{"year": y, **rnd(v), "profit": round(v["income"] - v["spending"], 2)} for y, v in sorted(years.items())],
        "monthly": [{"month": m, **rnd(v), "net": round(v["income"] - v["spending"], 2)} for m, v in sorted(monthly.items())],
        "category_net_by_month": {c: rnd(dict(sorted(v.items()))) for c, v in
                                  sorted(cats.items(), key=lambda kv: sum(kv[1].values()))},
        "budgets": {b["name"]: b["budget"] for b in con.execute("SELECT name, budget FROM categories WHERE budget IS NOT NULL")},
        **({"transaction_columns": ["date", "description", "details", "category", "repeat", "net", "accounts"]}
           if with_transactions else {"note": "Summary only - individual transactions left out to keep this short."}),
        "transactions": [] if not with_transactions else [[r["date"], r["description"] or "", r["details"] or "",
                          (r["category"] or "") + (" (transfer)" if r["kind"] == "transfer" else ""),
                          r["repeat"] or "", round(r["net"], 2), r["split"]] for r in rows],
    }
