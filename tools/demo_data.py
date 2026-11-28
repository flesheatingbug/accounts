"""Fill an empty Accounts database with two years of made-up demo data (for screenshots and trying the app).

    DATA_DIR=/tmp/demo python3 tools/demo_data.py

Everything here is fictional - no real people, balances or transactions.
"""
import datetime as dt
import os
import random
import sys

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
os.environ.setdefault("ACCOUNTS_NO_PUSH", "1")

from app import db  # noqa: E402

random.seed(42)
con = db.get()
db.init(con)
if con.execute("SELECT COUNT(*) FROM transactions").fetchone()[0]:
    sys.exit("Database already has transactions - use an empty DATA_DIR")

ACCOUNTS = [("Current account", "Bank"), ("Savings", "Savings"), ("Revolut", "Bank"),
            ("Credit card", "Credit card"), ("Shares", "Investment")]
ids = {n: db.account_id(con, n, t) for n, t in ACCOUNTS}
con.execute("UPDATE accounts SET manual_value=4380.55 WHERE name='Shares'")
for name, budget in (("Groceries", 450), ("Eating out", 120), ("Fuel", 160)):
    con.execute("UPDATE categories SET budget=? WHERE id=?", (budget, db.category_id(con, name)))
db.category_id(con, "Transfer", "transfer")


def tx(date, cat, desc, amounts, repeat=""):
    cur = con.execute("INSERT INTO transactions(date, category_id, description, repeat) VALUES (?,?,?,?)",
                      (date.isoformat(), db.category_id(con, cat), desc, repeat))
    for acct, amt in amounts:
        con.execute("INSERT INTO entries(tx_id, account_id, amount) VALUES (?,?,?)", (cur.lastrowid, ids[acct], round(amt, 2)))


today = dt.date.today()
start = (today.replace(day=1) - dt.timedelta(days=700)).replace(day=1)
tx(start, "Opening Balance", "Opening balances", [("Current account", 2150), ("Savings", 6400), ("Revolut", 85)])
cur = "Current account"

d = start
while d <= today:
    m, day = d.month, d.day
    if d.weekday() == 3 and (d - start).days % 14 < 7:
        tx(d, "Wages", "Salary", [(cur, random.choice([1585.40, 1585.40, 1612.10]))])
    if day == 1:
        tx(d, "Mortgage", "Bank of Ireland", [(cur, -1180)], "Monthly")
        tx(d, "Savings", "Monthly savings", [(cur, -300), ("Savings", 300)], "Monthly")
    if day in (1, 15):
        tx(d, "Transfer", "Top up Revolut", [(cur, -200), ("Revolut", 200)])
    if day == 3:
        tx(d, "Phone", "Three Mobile", [(cur, -25)], "Monthly")
    if day == 6:
        tx(d, "Broadband", "Pure Telecom", [(cur, -45)], "Monthly")
    if day == 8:
        tx(d, "Subscriptions", "Netflix", [("Credit card", -14.99)], "Monthly")
        tx(d, "Subscriptions", "Spotify", [("Credit card", -11.99)], "Monthly")
    if day == 12:
        tx(d, "Gym", "FlyeFit", [(cur, -39)], "Monthly")
    if day == 15 and m % 2 == 0:
        tx(d, "Electricity", "Electric Ireland", [(cur, -random.uniform(140, 230) if m in (12, 2, 4) else -random.uniform(95, 150))], "")
    if day == 20:
        tx(d, "Health", "VHI", [(cur, -96.50)], "Monthly")
    if day == 25:
        bal = random.uniform(180, 420)
        tx(d, "Transfer", "Credit card payment", [(cur, -bal), ("Credit card", bal)])
    if day == 28 and m in (3, 9):
        tx(d, "Car Insurance", "AXA", [(cur, -random.choice([410, 435]))], "")
    if day == 2 and m == 6:
        tx(d, "Car (other)", "NCT and service", [(cur, -random.uniform(280, 420))])
    if day == 30 and m == 11:
        tx(d, "Interest", "Savings interest", [("Savings", 38.20)], "")
    # everyday spending
    if random.random() < 0.55:
        shop = random.choice(["Tesco", "Lidl", "Aldi", "Dunnes", "SuperValu"])
        tx(d, "Groceries", shop, [(random.choice([cur, "Revolut", "Credit card"]), -random.uniform(8, 95))])
    if random.random() < 0.18:
        tx(d, "Fuel", random.choice(["Circle K", "Applegreen"]), [(cur, -random.uniform(40, 75))])
    if random.random() < 0.16:
        tx(d, "Eating out", random.choice(["Supermac's", "Nando's", "Local café", "Takeaway", "Pizza place"]),
           [("Revolut", -random.uniform(9, 48))])
    if random.random() < 0.07:
        tx(d, "Shopping", random.choice(["Amazon", "Penneys", "Argos", "Woodie's", "IKEA"]),
           [("Credit card", -random.uniform(12, 140))])
    if random.random() < 0.04:
        tx(d, "Entertainment", random.choice(["Cinema", "Concert tickets", "Steam"]), [("Revolut", -random.uniform(12, 70))])
    if m == 12 and 5 <= day <= 22 and random.random() < 0.35:
        tx(d, "Presents", random.choice(["Smyths", "Eason", "Amazon", "Brown Thomas"]), [("Credit card", -random.uniform(20, 120))])
    if day == 18 and m == 7:
        tx(d, "Holidays", "Ryanair + hotel", [("Credit card", -random.uniform(900, 1300))])
    d += dt.timedelta(days=1)

con.commit()
n = con.execute("SELECT COUNT(*) FROM transactions").fetchone()[0]
print(f"Demo data created: {n} transactions")
