# Accounts

A self-hosted personal finance tracker that replaces the yearly **Accounts.xlsx** workbook with a modern web app.
Runs as a single Docker container with a SQLite database — no cloud, no external services, no CDN.

- **Overview** – total balance, every account, this month vs last, 12-month income vs spending, balance over time
- **Transactions** – fast add/edit (press <kbd>N</kbd>), expense / income / transfer / split across accounts, search & filters, CSV export
- **Monthly** – spending vs last month and same month last year, spending-through-the-month vs your usual pace, category bars with averages and optional budgets, biggest expenses
- **Analysis** – yearly profit/loss and savings rate, category breakdown with change vs last year, category × month heatmap, top payees, weekday spending, year-over-year
- **Recurring** – bills marked Weekly / Monthly / Quarterly / Annual, monthly and yearly cost, next due date, and ones that look finished
- **Accounts & types** – add your own account types (Credit card, Pension…) and mark which count as money owed, so net worth is right
- **Ask AI** – copy your data for ChatGPT/Claude/Gemini, or chat with a local/API model in the app
- **Security** – optional password, optional authenticator-app 2FA (TOTP), and optional “skip sign-in on my home network”
- Light & dark themes, works on phones

## Ask AI

**Copy for AI (free, no setup):** on the *Ask AI* page, pick a period and press **Copy for AI**.
That copies your data as JSON, with instructions included. Paste it into ChatGPT, Claude, Gemini or any chatbot and it replies with an overview, then you can ask follow-up questions.
*All years* gives a summary without individual transactions. If a paste is too long, use **Download .json** and attach the file instead.

**Built-in chat (optional):** ask questions inside the app. Set it up in **Settings → Ask AI**:
- **Ollama:** free, and runs on your own server. Uncomment the `ollama` service in `docker-compose.yml` and redeploy.
  Then choose *Ollama*, keep `http://ollama:11434`, type a model such as `llama3.2:3b` (small/CPU) or `qwen2.5:7b` (better, slower), and press **Download model**.
- **OpenAI-compatible API:** OpenAI, OpenRouter, Groq, Mistral and similar. Paste the base URL and key, press **Test** to list the models, then pick one.

The built-in chat sends a compact summary (balances, monthly and category totals, recurring bills, the last 60 days of transactions). *See exactly what gets sent* in Settings shows it.

## Website

The download page lives in `docs/`: `index.html`, a privacy policy, `changelog.json` and screenshots made from fictional demo data (`tools/demo_data.py`).
To host it, paste `docs/stack.yml` into Dockhand as a stack (set `GITHUB_TOKEN` while the repo is private) and point your reverse proxy at `accounts-website:80`.

## Install with Dockhand

1. In Dockhand, create a new stack from this Git repository (`https://github.com/flesheatingbug/accounts`, branch `main`).
   The repo is private, so add a GitHub personal access token with read access to the repo as the Git credential.
2. Dockhand uses `docker-compose.yml` from the repo root and builds the image.
3. Check the volume path and port in the compose file, then deploy.
4. Open `http://<server-ip>:5055`, go to **Settings → Import spreadsheet** and upload `Accounts.xlsx`.
5. Set a password (and 2FA if you like) in **Settings**.

Without Dockhand:

```bash
git clone https://github.com/flesheatingbug/accounts && cd accounts
docker compose up -d --build
```

The compose file maps the database to
`/srv/dev-disk-by-uuid-9903b55c-c775-4bdc-9caf-319cd27eb39a/appdata/accounts` and joins the external `myown` network.
Change those if your setup differs.

## Configuration

| Variable | Default | Purpose |
|---|---|---|
| `CURRENCY` | `EUR` | Currency code used for formatting |
| `LOCALE` | `en-IE` | Number/date formatting locale |
| `TRUSTED_PROXIES` | *(empty)* | IPs/CIDRs of a reverse proxy in front of the app. Only then is `X-Forwarded-For` trusted. |
| `COOKIE_SECURE` | `0` | Set `1` when served only over HTTPS |
| `TZ` | – | Container time zone |
| `DATA_DIR` | `/data` | Where the database, secret key and backups live |

## Security notes

- **Until a password is set, the app is open** to anyone who can reach it (a banner reminds you). Set one before exposing it anywhere.
- **Local-network bypass** compares the visitor’s IP with the trusted networks list (default `192.168.0.0/16, 10.0.0.0/8, 127.0.0.1/32`).
  Settings shows the IP the server sees for your device so you can confirm it works.
  - If you publish the port directly (as in the compose file), Docker passes the real LAN IP through.
  - If you put it behind a reverse proxy (Nginx Proxy Manager, Caddy, Traefik…), set `TRUSTED_PROXIES` to the proxy’s address.
    Otherwise every visitor, including from the internet, appears as the proxy. The proxy’s Docker IP is usually `172.x`, which isn’t in the default trusted list, so it fails safe and asks for a password.
- Changing the password, 2FA or trusted networks needs the current password, even on the local network.
- Login is rate-limited (8 failed attempts per 10 minutes per IP). Changing the password signs out other sessions.
- 2FA codes can’t be reused.

## How the spreadsheet import works

- Every yearly sheet (`PTSB2018` … `2026`) is read. The header row is found by its `Category` column. Account columns come before it and `Description / More Details / Repeat` after.
- The first sheet’s opening row becomes **Opening Balance**. Each later year’s opening row is checked against the running balance and any difference is booked as a **Balance Adjustment**, so every year-end matches the spreadsheet.
  Accounts that disappear from later sheets are zeroed and archived.
- Rows with an obviously mistyped year (e.g. `0260`, `5221`) are moved into the sheet’s own year.
- Hard-coded values next to a label in the summary block (e.g. *Bitvavo 214.22*, *Trade Republic Stocks 965.70*) become **value overrides** for investment accounts. Update them from **Accounts**.
- Categories such as **Visa** (card top-ups that move money between accounts) are treated as transfers and left out of income/spending.
  You can change any category’s kind, rename it, or merge it into another by renaming it to an existing name.
- Importing **replaces** all data. A backup of the previous database is saved to `/data/backups` first.

Your spreadsheet is never stored in the repo. `.gitignore` excludes `*.xlsx` and `*.db`.

## Backups

**Settings → Download database backup** gives you a consistent copy of the SQLite file. Or back up the mapped `/data` folder.

## Development

```bash
pip install -r requirements.txt
DATA_DIR=./data flask --app app.main run --debug --port 5055
```

## Android app

`android/` builds a full Android app with two modes, chosen on first launch:

- **On this phone:** works with no server or internet. The app embeds the same Python backend as the Docker image (using [Chaquopy](https://chaquo.com/chaquopy/)), and the database lives on the phone. Import your spreadsheet or restore a backup from Settings.
- **Connect to my server:** opens your self-hosted server (e.g. `https://accounts.example.com` or `http://192.168.1.50:5055`). Sign-in is remembered, so with "Keep me signed in" you enter password + OTP once a month.

Both modes have the same screens. Imports, CSV/backup downloads (saved to Downloads) and links to other sites (opened in your browser) all work.
Switch modes from **Settings** in the app.

**Moving data between phone and server:** in one, use **Settings → Download database backup**. In the other, use **Settings → Restore a backup**.
Each device keeps its own password, 2FA and AI settings.

**Getting the APK:** GitHub builds it automatically whenever `android/` or `app/` changes (Actions → *Android app* → latest run → *accounts-android* artifact).
Download the zip on your PC, unzip it, copy the `.apk` to your phone and open it (allow "install unknown apps" for your file manager).
Or open the `android/` folder in Android Studio and press Run.

The APK is signed with the release key in `android/app/accounts.keystore.enc`, which is encrypted.
The build decrypts it with the `ACCOUNTS_KEYSTORE_PASS` repository secret. Releases refuse to build without it, so every update keeps the same signature and installs over the previous version.
Local builds without the secret are signed with the debug key.