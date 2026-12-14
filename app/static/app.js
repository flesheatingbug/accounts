/* Accounts – single-page frontend (no build step, no external dependencies). */
const S = { boot: null, txFilter: { q: '', year: '', month: '', category_id: '', account_id: '' }, txOffset: 0 };
const $ = (sel, root = document) => root.querySelector(sel);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const CAT_COLORS = ['#338ced', '#e76624', '#00a888', '#d28e05', '#e24d8b', '#0aac23', '#9887ef', '#eb6263'];

let money, money0, compact;
function setupFormat(cur, loc) {
  money = new Intl.NumberFormat(loc, { style: 'currency', currency: cur });
  money0 = new Intl.NumberFormat(loc, { style: 'currency', currency: cur, maximumFractionDigits: 0 });
  compact = new Intl.NumberFormat(loc, { style: 'currency', currency: cur, notation: 'compact', maximumFractionDigits: 1 });
}
const fm = v => money.format(v || 0);
const fm0 = v => money0.format(v || 0);
const fc = v => Math.abs(v) >= 10000 ? compact.format(v) : money0.format(v);
const monthName = m => { const [y, mm] = m.split('-'); return `${MONTHS[+mm - 1]} ${y}`; };
const shortMonth = m => MONTHS[+m.split('-')[1] - 1];
const fdate = d => { const [y, m, dd] = d.split('-'); return `${+dd} ${MONTHS[+m - 1]} ${y}`; };
const today = () => new Date().toISOString().slice(0, 10);
const thisMonth = () => today().slice(0, 7);
function addMonths(m, n) { let [y, mm] = m.split('-').map(Number); mm += n; while (mm < 1) { mm += 12; y--; } while (mm > 12) { mm -= 12; y++; } return `${y}-${String(mm).padStart(2, '0')}`; }
function catColor(name) { let h = 0; for (const c of String(name)) h = (h * 31 + c.charCodeAt(0)) >>> 0; return CAT_COLORS[h % CAT_COLORS.length]; }
function pct(a, b) { if (!b) return null; return (a - b) / Math.abs(b) * 100; }
function delta(cur, prev, goodWhenDown, label = 'vs last month') {
  const p = pct(cur, prev); if (p == null) return `<span class="muted">No data ${label.replace('vs ', 'for ')}</span>`;
  const up = p > 0, good = goodWhenDown ? !up : up;
  return `<span class="${good ? 'up' : 'down'}">${up ? '▲' : '▼'} ${Math.abs(p).toFixed(0)}%</span> <span class="muted">${label}</span>`;
}

let busy = 0;
function setBusy(d) {
  busy = Math.max(0, busy + d);
  const bar = document.getElementById('busy');
  if (bar) bar.classList.toggle('on', busy > 0);
}
async function api(path, opts = {}) {
  const o = { headers: { 'X-Requested-With': 'accounts' }, ...opts };
  if (o.json !== undefined) { o.body = JSON.stringify(o.json); o.headers['Content-Type'] = 'application/json'; delete o.json; }
  setBusy(1);
  let r;
  try { r = await fetch(path, o); } finally { setBusy(-1); }
  if (r.status === 401) { location.href = '/login'; throw new Error('unauthorised'); }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || `Request failed (${r.status})`);
  return j;
}
function toast(msg, err) {
  const t = $('#toast'); t.textContent = msg; t.className = 'toast show' + (err ? ' err' : '');
  clearTimeout(t._h); t._h = setTimeout(() => t.className = 'toast', 2600);
}
async function loadBoot() {
  S.boot = await api('/api/bootstrap');
  setupFormat(S.boot.currency, S.boot.locale);
  $('#dlCategories').innerHTML = S.boot.categories.filter(c => c.kind !== 'system').map(c => `<option value="${esc(c.name)}">`).join('');
  $('#dlDescriptions').innerHTML = S.boot.descriptions.map(d => `<option value="${esc(d)}">`).join('');
  const a = S.boot.access;
  const acc = $('#access'); if (acc) acc.innerHTML = a === 'open' ? '<span class="dot warn"></span>No password set'
    : a === 'lan' ? '<span class="dot"></span>Trusted local network' : '<span class="dot"></span>Signed in';
}

/* ---------------------------------------------------------------- icons & nav */
const I = {
  overview: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M3 12l9-8 9 8"/><path d="M5 10v10h14V10"/></svg>',
  transactions: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 6h16M4 12h16M4 18h10"/></svg>',
  monthly: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/></svg>',
  analysis: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/></svg>',
  recurring: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 12a8 8 0 0 1 14-5.3L20 9M20 4v5h-5M20 12a8 8 0 0 1-14 5.3L4 15M4 20v-5h5"/></svg>',
  accounts: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="2" y="6" width="20" height="13" rx="2"/><path d="M2 10h20M6 15h4"/></svg>',
  ask: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l1.8 4.7L18.5 9.5l-4.7 1.8L12 16l-1.8-4.7L5.5 9.5l4.7-1.8z"/><path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z"/></svg>',
  more: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="5" cy="12" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="19" cy="12" r="1.6"/></svg>',
  settings: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1A1.7 1.7 0 0 0 4.6 9a1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/></svg>',
};
const NAV = [['overview', 'Overview'], ['transactions', 'Transactions'], ['monthly', 'Monthly'], ['analysis', 'Analysis'],
  ['recurring', 'Recurring'], ['ask', 'Ask AI'], ['accounts', 'Accounts'], ['settings', 'Settings']];
function renderNav(active) {
  const html = NAV.map(([k, n]) => `<a href="#/${k}" class="${k === active ? 'active' : ''}">${I[k]}<span>${n}</span></a>`).join('');
  $('#nav').innerHTML = html;
  $('#mnav').innerHTML = NAV.filter(([k]) => ['overview', 'transactions', 'monthly', 'analysis'].includes(k)).map(([k, n]) =>
    `<a href="#/${k}" class="${k === active ? 'active' : ''}">${I[k]}<span>${n}</span></a>`).join('') +
    `<a href="#" class="${['recurring', 'ask', 'accounts', 'settings'].includes(active) ? 'active' : ''}" onclick="event.preventDefault();openMore()">${I.more}<span>More</span></a>`;
}

function openMore() {
  const items = [['accounts', 'Accounts & categories', 'Add banks, cards, categories and budgets'], ['recurring', 'Recurring', 'Bills, subscriptions and what’s due next'],
    ['ask', 'Ask AI', 'Get ChatGPT or Claude to analyse your spending'], ['settings', 'Settings', 'Security, reminders, import, backups, updates']];
  formModal('More', items.map(([k, n, d]) => `<a class="list-row" href="#/${k}" onclick="closeForm()" style="color:inherit">${I[k]}
    <div class="desc" style="min-width:0">${n}<span class="d2">${d}</span></div><span class="chev">›</span></a>`).join(''), '<button class="btn" onclick="closeForm()">Close</button>');
}

/* ---------------------------------------------------------------- router */
const VIEWS = {};
async function route() {
  const [name, arg] = (location.hash.replace(/^#\/?/, '') || 'overview').split('/');
  const v = VIEWS[name] ? name : 'overview';
  renderNav(v);
  const main = $('#view');
  main.classList.add('loading');
  try { await VIEWS[v](arg); main.classList.remove('loading'); if (S.lastView !== location.hash) { window.scrollTo(0, 0); S.lastView = location.hash; } } catch (e) { main.classList.remove('loading'); if (e.message !== 'unauthorised') $('#view').innerHTML = `<div class="card empty">${esc(e.message)}</div>`; }
}
window.addEventListener('hashchange', route);
window.addEventListener('resize', () => { clearTimeout(window._rz); window._rz = setTimeout(() => S.redraw && S.redraw(), 150); });

function verNum(v) { return String(v || '0').replace(/^v/, '').split(/[.-]/).slice(0, 3).map(n => parseInt(n, 10) || 0).reduce((a, n) => a * 1000 + n, 0); }
function serverOutdated() {
  if (!window.AccountsApp || window.AccountsLocal || !AccountsApp.backendVersion) return false;
  try { return verNum(S.boot.version) < verNum(AccountsApp.backendVersion()); } catch (e) { return false; }
}
function banner() {
  if (serverOutdated()) return `<div class="banner"><span><b>Your server is older than this app</b> (server ${esc(S.boot.version || 'before 2.2.1')}). Redeploy the stack in Dockhand with a rebuild to get the latest pages.</span></div>`;
  if (S.boot.password_set || window.AccountsLocal) return '';
  return `<div class="banner"><span><b>No password set.</b> Anyone who can reach this page can see your finances.</span><a class="btn" href="#/settings/security">Secure it</a></div>`;
}
function emptyState() {
  return `<div class="card empty"><h2 style="margin-bottom:8px">No transactions yet</h2>
    <p>Import your Accounts spreadsheet, or start adding transactions.</p>
    <div class="row" style="justify-content:center;margin-top:12px"><a class="btn primary" href="#/settings/data">Import .xlsx</a><button class="btn" onclick="openTx()">Add transaction</button></div></div>`;
}

/* ---------------------------------------------------------------- overview */
VIEWS.overview = async function () {
  const d = await api('/api/dashboard');
  const t = d.totals, tm = d.this_month || { income: 0, spending: 0 }, pm = d.prev_month || { income: 0, spending: 0 };
  $('#view').innerHTML = `${banner()}
  <div class="page-head"><div><h1>Overview</h1><div class="sub">${new Date().toLocaleDateString(S.boot.locale, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}</div></div>
    <button class="btn primary hide-sm" onclick="openTx()">+ Add transaction</button></div>
  ${S.boot.years.length ? '' : emptyState()}
  <div class="grid g-5">
    <div class="card stat hero"><div class="label">Total balance</div><div class="value">${fm(t.assets)}</div>
      <div class="delta">${t.liabilities ? `Net worth <b>${fm(t.net_worth)}</b> after ${fm(t.liabilities)} owed` : 'Across all active accounts'}</div></div>
    <div class="card stat"><div class="label">Spent this month</div><div class="value">${fm(tm.spending)}</div><div class="delta">${delta(tm.spending, pm.spending, true)}</div></div>
    <div class="card stat"><div class="label">Income this month</div><div class="value">${fm(tm.income)}</div><div class="delta">${delta(tm.income, pm.income, false)}</div></div>
    <div class="card stat"><div class="label">Net this month</div><div class="value ${tm.income - tm.spending >= 0 ? 'pos' : 'down'}">${fm(tm.income - tm.spending)}</div>
      <div class="delta muted">Last month ${fm0(pm.income - pm.spending)}</div></div>
    <div class="card stat"><div class="label">Net this year</div><div class="value ${d.ytd.income - d.ytd.spending >= 0 ? 'pos' : ''}">${fm(d.ytd.income - d.ytd.spending)}</div>
      <div class="delta muted">${fm0(d.ytd.income)} in · ${fm0(d.ytd.spending)} out</div></div>
  </div>
  <div class="card mt"><div class="card-head"><h2>Accounts</h2><a class="small" href="#/accounts">Manage</a></div>
    <div class="acct-list">${d.accounts.map(a => `<a class="acct" href="#/transactions" onclick="S.txFilter={q:'',year:'',month:'',category_id:'',account_id:'${a.id}'}">
      <div class="n"><span>${esc(a.name)}</span>${a.type.toLowerCase() !== 'bank' ? `<span class="tag">${esc(a.type)}</span>` : ''}</div>
      <div class="b ${isDebt(a.type) ? 'down' : ''}">${fm(isDebt(a.type) ? -Math.abs(a.balance) : a.balance)}</div></a>`).join('')}</div></div>
  <div class="grid g-21 mt">
    <div class="card"><div class="card-head"><h2>Income vs spending</h2><div class="legend"><span><i style="background:var(--series-1)"></i>Income</span><span><i style="background:var(--series-2)"></i>Spending</span></div></div>
      <div class="chart" id="chMonths"></div></div>
    <div class="card"><div class="card-head"><h2>Recent</h2><a class="small" href="#/transactions">All</a></div>
      ${d.recent.map(txLine).join('') || '<div class="empty">Nothing yet</div>'}</div>
  </div>
  <div class="grid g-21 mt">
    <div class="card"><div class="card-head"><h2>Balance over time</h2><span class="hint">Sum of account balances at each month end</span></div><div class="chart" id="chNw"></div></div>
    <div class="card"><div class="card-head"><h2>Coming up</h2><a class="small" href="#/recurring">${fm0(-d.recurring)}/mo in bills</a></div>
      ${d.upcoming.length ? d.upcoming.map(u => `<button type="button" class="due-row" onclick="payDue(${dueRef(u)})" title="Mark as paid or skip">
        <div class="desc" style="min-width:0">${esc(u.description || u.category)}<span class="d2 ${u.days < 0 ? 'down' : ''}">${fdate(u.next_due)} · ${esc(u.when)}</span></div>
        <div class="amount ${u.amount > 0 ? 'in' : ''}">${u.amount > 0 ? '+' : ''}${fm(u.amount)}</div><span class="due-pay">${u.amount > 0 ? 'Received?' : 'Paid?'}</span></button>`).join('')
        : '<div class="muted small">Nothing due in the next 2 weeks. Mark transactions as repeating (Monthly, Weekly…) to see upcoming bills here.</div>'}</div>
  </div>`;
  S.redraw = () => {
    barChart($('#chMonths'), { labels: d.months.map(m => shortMonth(m.month)), titles: d.months.map(m => monthName(m.month)),
      series: [{ name: 'Income', values: d.months.map(m => m.income), color: '--series-1' }, { name: 'Spending', values: d.months.map(m => m.spending), color: '--series-2' }],
      fmt: fm, fmtAxis: fc, height: 300, extra: i => [{ name: 'Net', value: fm(d.months[i].income - d.months[i].spending) }],
      onClick: i => location.hash = '#/monthly/' + d.months[i].month });
    const nw = d.networth.slice(-60);
    lineChart($('#chNw'), { labels: nw.map(p => shortMonth(p.month) + ' ' + p.month.slice(2, 4)), titles: nw.map(p => monthName(p.month)),
      series: [{ name: 'Balance', values: nw.map(p => p.value), color: '--series-1' }], fmt: fm, fmtAxis: fc, area: true, tight: true });
  };
  S.redraw();
};
function amt(t) {
  if (t.entries && t.entries.length > 1 && Math.abs(t.net) < 0.005) return `<span class="muted">${fm(Math.abs(t.entries[0].amount))} moved</span>`;
  return (t.net > 0 ? '+' : '') + fm(t.net);
}
const isDebt = type => (S.boot.account_types || []).some(t => t.debt && t.name.toLowerCase() === String(type).toLowerCase());
function txLine(t) {
  return `<div class="row" style="justify-content:space-between;padding:8px 0;border-bottom:1px solid var(--border);cursor:pointer;flex-wrap:nowrap" onclick="openTx(${t.id})">
    <div class="desc" style="min-width:0;overflow:hidden">${esc(t.description || t.category || '—')}<span class="d2">${fdate(t.date)} · ${esc(t.category || '')}</span></div>
    <div class="amount ${t.net > 0 ? 'in' : ''}">${amt(t)}</div></div>`;
}

/* ---------------------------------------------------------------- transactions */
VIEWS.transactions = async function () {
  const f = S.txFilter;
  const months = f.year ? MONTHS.map((m, i) => `<option value="${f.year}-${String(i + 1).padStart(2, '0')}" ${f.month === `${f.year}-${String(i + 1).padStart(2, '0')}` ? 'selected' : ''}>${m}</option>`).join('') : '';
  $('#view').innerHTML = `${banner()}
  <div class="page-head"><div><h1>Transactions</h1><div class="sub" id="txCount"></div></div>
    <div class="row"><a class="btn" href="/api/export.csv">Export CSV</a><button class="btn primary" onclick="openTx()">+ Add</button></div></div>
  <div class="card">
    <div class="row" style="margin-bottom:14px">
      <input class="input" id="fQ" placeholder="Search description, details, category…" value="${esc(f.q)}" style="flex:1 1 200px">
      <select class="input" id="fYear"><option value="">All years</option>${S.boot.years.map(y => `<option ${y === f.year ? 'selected' : ''}>${y}</option>`).join('')}</select>
      <select class="input" id="fMonth" ${f.year ? '' : 'disabled'}><option value="">All months</option>${months}</select>
      <select class="input" id="fCat"><option value="">All categories</option>${S.boot.categories.map(c => `<option value="${c.id}" ${String(c.id) === String(f.category_id) ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select>
      <select class="input" id="fAcct"><option value="">All accounts</option>${S.boot.accounts.map(a => `<option value="${a.id}" ${String(a.id) === String(f.account_id) ? 'selected' : ''}>${esc(a.name)}${a.archived ? ' (closed)' : ''}</option>`).join('')}</select>
    </div>
    <div class="scroll"><table class="table"><thead><tr><th>Date</th><th>Description</th><th class="hide-sm">Category</th><th class="hide-sm">Account</th><th class="r">Amount</th></tr></thead><tbody id="txBodyRows"></tbody></table></div>
    <div class="row" style="justify-content:center;margin-top:14px"><button class="btn" id="more" style="display:none">Load more</button></div>
  </div>`;
  const reload = () => { S.txOffset = 0; loadTx(false); };
  $('#fQ').addEventListener('input', () => { f.q = $('#fQ').value; clearTimeout(S._q); S._q = setTimeout(reload, 250); });
  $('#fYear').addEventListener('change', () => { f.year = $('#fYear').value; f.month = ''; VIEWS.transactions(); });
  $('#fMonth').addEventListener('change', () => { f.month = $('#fMonth').value; reload(); });
  $('#fCat').addEventListener('change', () => { f.category_id = $('#fCat').value; reload(); });
  $('#fAcct').addEventListener('change', () => { f.account_id = $('#fAcct').value; reload(); });
  $('#more').addEventListener('click', () => { S.txOffset += 200; loadTx(true); });
  S.redraw = null;
  reload();
};
async function loadTx(append) {
  const p = new URLSearchParams(Object.entries(S.txFilter).filter(([, v]) => v));
  p.set('limit', 200); p.set('offset', S.txOffset);
  const d = await api('/api/transactions?' + p);
  const html = d.rows.map(t => `<tr class="click" onclick="openTx(${t.id})">
    <td style="white-space:nowrap">${fdate(t.date)}</td>
    <td class="desc">${esc(t.description || t.category || '—')}${t.split_group ? '<span class="rep" title="Part of a split bill">⑂ split</span>' : ''}${t.repeat ? `<span class="rep">↻ ${esc(t.repeat)}</span>` : ''}${t.details ? `<span class="d2">${esc(t.details)}</span>` : ''}</td>
    <td class="hide-sm"><span class="chip"><i style="background:${catColor(t.category)}"></i>${esc(t.category || 'Uncategorised')}</span></td>
    <td class="hide-sm muted">${t.entries.map(e => esc(e.account)).join(' → ')}</td>
    <td class="amount ${t.net > 0 ? 'in' : ''}">${amt(t)}</td></tr>`).join('');
  const tb = $('#txBodyRows'); if (!tb) return;
  tb.innerHTML = (append ? tb.innerHTML : '') + (html || (append ? '' : '<tr><td colspan="5" class="empty">No transactions match.</td></tr>'));
  $('#txCount').textContent = `${d.total.toLocaleString()} transactions · net ${fm(d.sum)}`;
  $('#more').style.display = S.txOffset + 200 < d.total ? '' : 'none';
}

/* ---------------------------------------------------------------- monthly */
VIEWS.monthly = async function (arg) {
  const month = /^\d{4}-\d{2}$/.test(arg || '') ? arg : thisMonth();
  const d = await api('/api/monthly?month=' + month);
  const s = d.summary;
  const spendCats = d.categories.filter(c => c.total < 0 || c.budget);
  const maxSpend = Math.max(1, ...spendCats.map(c => Math.max(-c.total, -c.avg, c.budget || 0)));
  const incomeCats = d.categories.filter(c => c.total > 0).sort((a, b) => b.total - a.total);
  $('#view').innerHTML = `${banner()}
  <div class="page-head"><div class="row">
      <a class="btn icon" href="#/monthly/${addMonths(month, -1)}" aria-label="Previous month">‹</a>
      <h1 style="min-width:150px;text-align:center">${monthName(month)}</h1>
      <a class="btn icon" href="#/monthly/${addMonths(month, 1)}" aria-label="Next month">›</a>
      ${month !== thisMonth() ? `<a class="btn ghost small" href="#/monthly">This month</a>` : ''}
    </div><input class="input" type="month" value="${month}" onchange="location.hash='#/monthly/'+this.value"></div>
  <div class="grid g-4">
    <div class="card stat"><div class="label">Spent</div><div class="value">${fm(s.spending)}</div><div class="delta">${delta(s.spending, d.prev.spending, true)}</div></div>
    <div class="card stat"><div class="label">Income</div><div class="value">${fm(s.income)}</div><div class="delta">${delta(s.income, d.prev.income, false)}</div></div>
    <div class="card stat"><div class="label">Left over</div><div class="value ${s.net >= 0 ? 'pos' : 'down'}">${fm(s.net)}</div><div class="delta muted">${s.income ? `${(s.net / s.income * 100).toFixed(0)}% of income saved` : '&nbsp;'}</div></div>
    <div class="card stat"><div class="label">Same month last year</div><div class="value">${fm(d.last_year.spending)}</div><div class="delta">${delta(s.spending, d.last_year.spending, true, 'this year vs last')}</div></div>
  </div>
  <div class="grid g-2 mt">
    <div class="card"><div class="card-head"><h2>Spending through the month</h2>
      <div class="legend"><span><i class="line" style="background:var(--series-2)"></i>${shortMonth(month)}</span><span><i class="dash"></i>${d.history_months}-month average</span></div></div>
      <div class="chart" id="chCum"></div></div>
    <div class="card"><div class="card-head"><h2>Biggest expenses</h2></div>
      ${d.biggest.map(t => `<div class="row" style="justify-content:space-between;padding:7px 0;border-bottom:1px solid var(--border);flex-wrap:nowrap;cursor:pointer" onclick="openTx(${t.id})">
        <div class="desc">${esc(t.description || t.category)}<span class="d2">${fdate(t.date)} · ${esc(t.category)}</span></div><div class="amount">${fm(t.net)}</div></div>`).join('') || '<div class="empty">No spending</div>'}</div>
  </div>
  <div class="card mt"><div class="card-head"><h2>Spending by category</h2><div class="legend"><span><i style="background:var(--series-2)"></i>This month</span><span><i style="width:2px;height:12px;background:var(--text-secondary)"></i>Usual (avg)</span><span><i style="background:var(--neg)"></i>Over budget</span></div></div>
    ${spendCats.map(c => {
      const sp = -Math.min(c.total, 0), over = c.budget && sp > c.budget;
      return `<div class="cbar"><div class="nm">${esc(c.category)}</div>
        <div class="track"><div class="fill ${over ? 'over' : ''}" style="width:${sp / maxSpend * 100}%"></div>
          ${c.avg < 0 ? `<div class="marker" style="left:calc(${-c.avg / maxSpend * 100}% - 1px)" title="Average ${fm(-c.avg)}"></div>` : ''}</div>
        <div class="v amount">${fm(sp)}<span class="s">${c.budget ? `of ${fm0(c.budget)} budget` : c.avg < 0 ? `avg ${fm0(-c.avg)}` : 'new this month'}</span></div></div>`;
    }).join('') || '<div class="empty">No spending this month</div>'}
  </div>
  ${incomeCats.length ? `<div class="card mt"><div class="card-head"><h2>Income</h2></div>${incomeCats.map(c => `<div class="row" style="justify-content:space-between;padding:6px 0"><span>${esc(c.category)}</span><span class="amount in">+${fm(c.total)}</span></div>`).join('')}</div>` : ''}
  <div class="card mt"><div class="card-head"><h2>All transactions</h2><span class="hint">${d.transactions.length}</span></div>
    <div class="scroll"><table class="table"><tbody>${d.transactions.map(t => `<tr class="click" onclick="openTx(${t.id})"><td style="white-space:nowrap">${fdate(t.date)}</td>
      <td class="desc">${esc(t.description || t.category || '—')}<span class="d2">${t.description ? esc(t.category || '') : ''}${t.details ? ' · ' + esc(t.details) : ''}</span></td>
      <td class="hide-sm muted">${t.entries.map(e => esc(e.account)).join(' → ')}</td><td class="amount ${t.net > 0 ? 'in' : ''}">${amt(t)}</td></tr>`).join('') || '<tr><td class="empty">Nothing recorded</td></tr>'}</tbody></table></div></div>`;
  S.redraw = () => {
    const days = d.cumulative_avg.length;
    lineChart($('#chCum'), { labels: Array.from({ length: days }, (_, i) => String(i + 1)), titles: Array.from({ length: days }, (_, i) => `${i + 1} ${shortMonth(month)}`),
      series: [{ name: shortMonth(month), values: Array.from({ length: days }, (_, i) => d.cumulative[i] ?? null), color: '--series-2' },
        { name: 'Average', values: d.cumulative_avg, color: '--text-secondary', dash: true }], fmt: fm, fmtAxis: fc });
  };
  S.redraw();
};

/* ---------------------------------------------------------------- analysis */
VIEWS.analysis = async function (arg) {
  const d = await api('/api/analysis' + (arg ? '?year=' + arg : ''));
  const s = d.summary;
  const spendCats = d.categories.filter(c => c.total < 0);
  const maxC = Math.max(1, ...spendCats.map(c => -c.total));
  const heatMax = Math.max(1, ...spendCats.flatMap(c => c.months.map(v => -v)));
  const heatColor = v => { if (v >= 0) return 'transparent'; const a = Math.min(1, -v / heatMax); return `color-mix(in srgb, var(--series-1) ${Math.round(8 + a * 70)}%, transparent)`; };
  const wd = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  $('#view').innerHTML = `${banner()}
  <div class="page-head"><div><h1>Analysis</h1><div class="sub">${s.months_counted < 12 ? `${s.months_counted} months so far in ${d.year}` : `Full year ${d.year}`}</div></div>
    <select class="input" onchange="location.hash='#/analysis/'+this.value">${d.years.map(y => `<option ${y === d.year ? 'selected' : ''}>${y}</option>`).join('')}</select></div>
  <div class="grid g-4">
    <div class="card stat"><div class="label">Income</div><div class="value">${fm0(s.income)}</div><div class="delta">${delta(s.income, s.prev.income, false, 'vs last year')}</div></div>
    <div class="card stat"><div class="label">Spending</div><div class="value">${fm0(s.spending)}</div><div class="delta">${delta(s.spending, s.prev.spending, true, 'vs last year')}</div></div>
    <div class="card stat"><div class="label">Profit / loss</div><div class="value ${s.net >= 0 ? 'pos' : 'down'}">${fm0(s.net)}</div><div class="delta muted">${s.savings_rate != null ? `Savings rate ${s.savings_rate}%` : ''}</div></div>
    <div class="card stat"><div class="label">Average monthly spend</div><div class="value">${fm0(s.avg_spend_month)}</div><div class="delta muted">over ${s.months_counted} months</div></div>
  </div>
  <div class="card mt"><div class="card-head"><h2>Month by month</h2><div class="legend"><span><i style="background:var(--series-1)"></i>Income</span><span><i style="background:var(--series-2)"></i>Spending</span></div></div><div class="chart" id="chM"></div></div>
  <div class="grid g-2 mt">
    <div class="card"><div class="card-head"><h2>Where the money went</h2><span class="hint">vs ${+d.year - 1}</span></div>
      ${spendCats.map(c => { const p = pct(-c.total, -c.prev); return `<div class="cbar"><a class="nm" style="color:inherit" href="#/transactions" onclick="S.txFilter={q:'',year:'${d.year}',month:'',category_id:'${(S.boot.categories.find(x => x.name === c.category) || {}).id || ''}',account_id:''}">${esc(c.category)}</a>
        <div class="track"><div class="fill" style="width:${-c.total / maxC * 100}%"></div></div>
        <div class="v amount">${fm0(-c.total)}<span class="s">${fm0(-c.avg_month)}/mo${c.prev < 0 && p != null ? ` · <span class="${p > 0 ? 'down' : 'up'}">${p > 0 ? '▲' : '▼'}${Math.abs(p).toFixed(0)}%</span>` : ''}</span></div></div>`; }).join('') || '<div class="empty">No spending</div>'}</div>
    <div>
      <div class="card"><div class="card-head"><h2>Top payees</h2></div>
        <div class="scroll"><table class="table"><tbody>${d.payees.map(p => `<tr><td class="desc">${esc(p.name)}<span class="d2">${p.count} payment${p.count === 1 ? '' : 's'}</span></td><td class="amount">${fm(p.total)}</td></tr>`).join('') || '<tr><td class="empty">Add descriptions to see payees</td></tr>'}</tbody></table></div></div>
      <div class="card mt"><div class="card-head"><h2>Spending by weekday</h2></div><div class="chart" id="chW"></div></div>
    </div>
  </div>
  <div class="card mt"><div class="card-head"><h2>Category × month</h2><span class="hint">Darker = more spent</span></div>
    <div class="scroll"><table class="table heat"><thead><tr><th>Category</th>${MONTHS.map(m => `<th>${m}</th>`).join('')}<th>Total</th></tr></thead>
    <tbody>${spendCats.map(c => `<tr><td>${esc(c.category)}</td>${c.months.map(v => `<td style="background:${heatColor(v)}">${v < 0 ? Math.round(-v).toLocaleString() : ''}</td>`).join('')}<td><b>${Math.round(-c.total).toLocaleString()}</b></td></tr>`).join('')}</tbody></table></div></div>
  <div class="grid g-2 mt">
    <div class="card"><div class="card-head"><h2>Year over year</h2><div class="legend"><span><i style="background:var(--series-1)"></i>Income</span><span><i style="background:var(--series-2)"></i>Spending</span></div></div><div class="chart" id="chY"></div></div>
    <div class="card"><div class="card-head"><h2>Profit / loss by year</h2></div><div class="scroll"><table class="table"><tbody>${d.years_summary.slice().reverse().map(y => `<tr><td><a href="#/analysis/${y.year}">${y.year}</a></td><td class="amount muted">${fm0(y.income)} in</td><td class="amount muted hide-sm">${fm0(y.spending)} out</td><td class="amount ${y.net >= 0 ? 'in' : 'down'}">${y.net >= 0 ? '+' : ''}${fm0(y.net)}</td></tr>`).join('')}</tbody></table></div></div>
  </div>`;
  S.redraw = () => {
    barChart($('#chM'), { labels: d.months.map(m => shortMonth(m.month)), titles: d.months.map(m => monthName(m.month)), height: 260,
      series: [{ name: 'Income', values: d.months.map(m => m.income), color: '--series-1' }, { name: 'Spending', values: d.months.map(m => m.spending), color: '--series-2' }],
      fmt: fm, fmtAxis: fc, extra: i => [{ name: 'Net', value: fm(d.months[i].income - d.months[i].spending) }], onClick: i => location.hash = '#/monthly/' + d.months[i].month });
    barChart($('#chW'), { labels: wd, series: [{ name: 'Spending', values: d.weekday, color: '--series-2' }], fmt: fm, fmtAxis: fc, height: 180 });
    barChart($('#chY'), { labels: d.years_summary.map(y => y.year), series: [{ name: 'Income', values: d.years_summary.map(y => y.income), color: '--series-1' },
      { name: 'Spending', values: d.years_summary.map(y => y.spending), color: '--series-2' }], fmt: fm0, fmtAxis: fc,
      extra: i => [{ name: 'Profit', value: fm0(d.years_summary[i].net) }], onClick: i => location.hash = '#/analysis/' + d.years_summary[i].year });
  };
  S.redraw();
};

/* ---------------------------------------------------------------- recurring */
VIEWS.recurring = async function () {
  const d = await api('/api/recurring');
  const active = d.items.filter(i => !i.stale), stale = d.items.filter(i => i.stale);
  const row = i => `<tr><td class="desc">${esc(i.description || i.category)}<span class="d2">${esc(i.category)}</span></td><td><span class="chip">${esc(i.repeat)}</span></td>
    <td class="amount ${i.amount > 0 ? 'in' : ''}">${fm(i.amount)}</td><td class="amount muted hide-sm">${i.monthly ? fm(i.monthly) + '/mo' : '—'}</td>
    <td class="hide-sm">${fdate(i.last_date)}</td><td>${i.stale ? '<span class="muted">Ended?</span>' : fdate(i.next_due)}</td>
    <td class="r"><button class="btn small" onclick="payDue(${dueRef(i)})">${i.amount > 0 ? 'Mark received' : 'Mark paid'}</button></td></tr>`;
  S.redraw = null;
  $('#view').innerHTML = `${banner()}
  <div class="page-head"><div><h1>Recurring</h1><div class="sub">Transactions marked Weekly, Monthly, Quarterly or Annual in the last 13 months</div></div></div>
  <div class="grid g-3">
    <div class="card stat"><div class="label">Bills per month</div><div class="value">${fm(-d.monthly_total)}</div></div>
    <div class="card stat"><div class="label">Bills per year</div><div class="value">${fm0(-d.monthly_total * 12)}</div></div>
    <div class="card stat"><div class="label">Regular income per month</div><div class="value">${fm(d.monthly_income)}</div></div>
  </div>
  <div class="card mt"><div class="scroll"><table class="table"><thead><tr><th>Item</th><th>Repeats</th><th class="r">Last amount</th><th class="r hide-sm">Monthly</th><th class="hide-sm">Last paid</th><th>Next due</th><th></th></tr></thead>
    <tbody>${active.map(row).join('') || '<tr><td colspan="7" class="empty">Mark transactions as repeating to track them here.</td></tr>'}</tbody></table></div></div>
  ${stale.length ? `<div class="card mt"><div class="card-head"><h2>Not seen recently</h2><span class="hint">Probably finished or cancelled – not counted above</span></div><div class="scroll"><table class="table"><tbody>${stale.map(row).join('')}</tbody></table></div></div>` : ''}`;
};


/* mark an upcoming charge as paid / skip it */
S.dues = [];
function dueRef(u) { S.dues.push(u); return S.dues.length - 1; }
async function payDue(ref) {
  const u = typeof ref === 'number' ? S.dues[ref] : ref;
  let src = null;
  try { src = await api('/api/transactions/' + u.last_id); } catch (e) { }
  const income = u.amount > 0, single = !src || src.entries.length === 1;
  const acct = src && single ? src.entries[0].account_id : null;
  const date = u.next_due <= today() ? u.next_due : today();
  S.due = u;
  formModal(`${income ? 'Received' : 'Paid'}: ${u.description || u.category}`, `
    <div class="small muted">${esc(u.category)} · ${esc(u.repeat)} · due ${fdate(u.next_due)} (${esc(u.when)})</div>
    <label class="field">Amount<input class="input amount" id="pdAmount" inputmode="decimal" value="${Math.abs(u.amount).toFixed(2)}"></label>
    <label class="field">Date ${income ? 'received' : 'paid'}<input class="input" type="date" id="pdDate" value="${date}"></label>
    ${single ? `<label class="field">Account<select class="input" id="pdAcct">${S.boot.accounts.filter(a => !a.archived || a.id === acct).map(a => `<option value="${a.id}" ${a.id === acct ? 'selected' : ''}>${esc(a.name)}</option>`).join('')}</select></label>`
      : `<div class="small muted">Spread over ${src.entries.length} accounts like last time.</div>`}
    <div class="small muted">Last time ${fm(u.amount)} on ${fdate(u.last_date)}</div>`,
    `<button class="btn ghost" style="margin-right:auto" onclick="skipDue()" title="It didn't come this time - move on to the next due date">Skip this one</button>
     <button class="btn" onclick="closeForm()">Cancel</button><button class="btn primary" onclick="savePaid()">Mark ${income ? 'received' : 'paid'}</button>`);
  setTimeout(() => { const a = $('#pdAmount'); if (a) a.select(); }, 60);
}
async function savePaid() {
  const u = S.due; if (!u) return;
  const amount = val('pdAmount').trim();
  if (!(Math.abs(parseFloat(amount.replace(',', '.'))) > 0)) return toast('Enter the amount', 1);
  try {
    await api('/api/recurring/pay', { method: 'POST', json: { last_id: u.last_id, amount, date: val('pdDate'), account_id: val('pdAcct') || null } });
    closeForm(); toast(`${u.description || u.category} marked ${u.amount > 0 ? 'received' : 'paid'}`);
    await Promise.all([loadBoot(), route()]);
  } catch (e) { toast(e.message, 1); }
}
async function skipDue() {
  const u = S.due; if (!u) return;
  try {
    await api('/api/recurring/skip', { method: 'POST', json: { key: u.key, due: u.next_due } });
    closeForm(); toast(`Skipped ${fdate(u.next_due)}`); route();
  } catch (e) { toast(e.message, 1); }
}

/* ---------------------------------------------------------------- ask AI */
S.chat = [];
const ASK_RANGES = [['1', 'This month', 1, 1], ['3', 'Last 3 months', 3, 1], ['6', 'Last 6 months', 6, 1], ['12', 'Last 12 months', 12, 1],
  ['all', 'All years (summary only)', 600, 0]];
const SUGGESTIONS = ['Where is most of my money going?', 'Why was my most expensive month so high?', 'How could I save €200 a month?',
  'Which subscriptions or bills could I cut?', 'Am I spending more on food than last year?', 'How am I doing compared with last year?'];
function mdLite(t) {
  let h = esc(t);
  h = h.replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/`([^`]+)`/g, '<code>$1</code>');
  h = h.replace(/^#{1,4} (.+)$/gm, '<b>$1</b>');
  h = h.replace(/^\s*[-*] (.+)$/gm, '<li>$1</li>').replace(/(<li>.*<\/li>\n?)+/g, m => `<ul>${m}</ul>`);
  return h.replace(/\n{2,}/g, '<br><br>').replace(/\n/g, '<br>').replace(/<\/li><br>/g, '</li>').replace(/<ul><br>/g, '<ul>');
}
async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch (e) { }
  const ta = document.createElement('textarea'); ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
  document.body.appendChild(ta); ta.select();
  let ok = false; try { ok = document.execCommand('copy'); } catch (e) { }
  ta.remove(); return ok;
}
VIEWS.ask = async function () {
  S.redraw = null;
  const cfg = await api('/api/ai/config');
  const sel = S.askRange || '3';
  $('#view').innerHTML = `
  <div class="page-head"><div><h1>Ask AI</h1><div class="sub">Get ChatGPT, Claude or Gemini to analyse your finances</div></div></div>
  <div class="card"><div class="card-head"><h2>Copy your data into any chatbot</h2><span class="hint">Free – works with ChatGPT, Claude, Gemini, Copilot…</span></div>
    <div class="grid g-2">
      <div class="grid">
        <label class="field">What to include<select class="input" id="askRange">${ASK_RANGES.map(([k, n]) => `<option value="${k}" ${k === sel ? 'selected' : ''}>${n}</option>`).join('')}</select></label>
        <div class="row"><button class="btn primary" onclick="copyExport()">Copy for AI</button><button class="btn" onclick="downloadExport()">Download .json</button></div>
        <div class="small muted" id="exportInfo"></div>
      </div>
      <ol class="small muted" style="margin:0;padding-left:18px;line-height:1.8">
        <li>Choose a period and press <b>Copy for AI</b>.</li>
        <li>Open <a href="https://chatgpt.com" target="_blank" rel="noopener">ChatGPT</a>, <a href="https://claude.ai" target="_blank" rel="noopener">Claude</a> or <a href="https://gemini.google.com" target="_blank" rel="noopener">Gemini</a> and paste it into a new chat.</li>
        <li>It replies with an overview – then ask follow-up questions.</li>
        <li>For “All years”, or if the paste is too long, use <b>Download</b> and attach the file instead.</li>
      </ol>
    </div>
    <p class="small muted" style="margin-bottom:0">This shares your balances and transactions with that company. Nothing is sent until you paste it.</p>
  </div>
  <div class="card mt"><div class="card-head"><h2>Built-in chat</h2><span class="hint">${cfg.model ? `${cfg.provider === 'ollama' ? 'Local' : 'API'} · ${esc(cfg.model)}` : 'Optional – needs a local model (Ollama) or an API key'}</span></div>
    ${cfg.model ? `<div id="chatLog" class="grid" style="gap:12px;margin-bottom:12px"></div>
      <div class="row" id="chatSuggest" style="margin-bottom:12px">${SUGGESTIONS.map(q => `<button class="chip" style="cursor:pointer" onclick="askQ(this.textContent)">${esc(q)}</button>`).join('')}</div>
      <form class="row" onsubmit="event.preventDefault();askQ($('#askInput').value)"><input class="input" id="askInput" placeholder="Ask about your spending…" style="flex:1" autocomplete="off"><button class="btn primary" id="askBtn">Ask</button>
      ${S.chat.length ? '<button type="button" class="btn ghost" onclick="S.chat=[];VIEWS.ask()">Clear</button>' : ''}</form>`
    : `<p class="muted" style="margin:0">Run a model on your own server with Ollama (free and private), or use an OpenAI-compatible API key. <a href="#/settings/ai">Set it up in Settings</a>.</p>`}
  </div>`;
  $('#askRange').addEventListener('change', e => { S.askRange = e.target.value; exportInfo(); });
  exportInfo();
  if (cfg.model) renderChat();
};
function exportUrl() { const r = ASK_RANGES.find(x => x[0] === (S.askRange || '3')); return `/api/ai/export?months=${r[2]}&transactions=${r[3]}`; }
async function exportText() {
  const j = await api(exportUrl());
  return { json: j, text: `${j.instructions}\n\n\`\`\`json\n${JSON.stringify({ ...j, instructions: undefined })}\n\`\`\`` };
}
async function exportInfo() {
  try { const { json, text } = await exportText(); const kb = Math.round(text.length / 1024);
    $('#exportInfo').textContent = `${json.transactions.length ? json.transactions.length.toLocaleString() + ' transactions, ' : ''}${json.monthly.length} months · about ${kb} KB${kb > 60 ? ' – large; attaching the file may work better than pasting' : ''}`;
  } catch (e) { }
}
async function copyExport() {
  const { text } = await exportText();
  if (await copyText(text)) toast('Copied – paste it into ChatGPT or Claude'); else { toast('Couldn’t copy – downloading instead', 1); downloadExport(); }
}
async function downloadExport() {
  const { json } = await exportText();
  if (window.AccountsApp && AccountsApp.saveFile) {
    const b64 = btoa(unescape(encodeURIComponent(JSON.stringify(json, null, 1))));
    AccountsApp.saveFile(`accounts-for-ai-${today()}.json`, 'application/json', b64); return;
  }
  const blob = new Blob([JSON.stringify(json, null, 1)], { type: 'application/json' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `accounts-for-ai-${today()}.json`; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
function renderChat() {
  const log = $('#chatLog'); if (!log) return;
  log.innerHTML = S.chat.map(m => `<div style="${m.role === 'user' ? 'justify-self:end;background:var(--accent-soft);' : 'background:var(--surface-2);'}padding:10px 14px;border-radius:12px;max-width:min(760px,100%);line-height:1.55">${m.role === 'user' ? esc(m.content) : (m.content ? mdLite(m.content) : '<span class="muted">Thinking… (local models can take a minute)</span>')}</div>`).join('');
  const sg = $('#chatSuggest'); if (sg) sg.style.display = S.chat.length ? 'none' : '';
}
async function askQ(q) {
  q = (q || '').trim(); if (!q || S.asking) return;
  S.asking = true; $('#askBtn').disabled = true; $('#askInput').value = '';
  const history = S.chat.slice(-8);
  S.chat.push({ role: 'user', content: q }, { role: 'assistant', content: '' });
  const msg = S.chat[S.chat.length - 1];
  renderChat();
  try {
    const r = await fetch('/api/ask', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'accounts' }, body: JSON.stringify({ question: q, history }) });
    if (r.status === 401) return location.href = '/login';
    if (!r.ok) { const j = await r.json().catch(() => ({})); msg.content = j.error || 'Request failed'; }
    else {
      const reader = r.body.getReader(), dec = new TextDecoder();
      for (;;) { const { done, value } = await reader.read(); if (done) break; msg.content += dec.decode(value, { stream: true }); renderChat(); }
    }
  } catch (e) { msg.content += '\n\n' + e.message; }
  S.asking = false; renderChat(); const b = $('#askBtn'); if (b) b.disabled = false;
}

/* ---------------------------------------------------------------- accounts & categories */
VIEWS.accounts = async function () {
  await loadBoot();
  const b = S.boot;
  S.redraw = null;
  const active = b.accounts.filter(a => !a.archived), closed = b.accounts.filter(a => a.archived);
  const cats = b.categories.filter(c => c.kind !== 'system');
  const acctRow = a => `<div class="list-row" onclick="editAccount(${a.id})">
      <div class="desc" style="min-width:0">${esc(a.name)}<span class="d2">${esc(a.type)}${a.manual_value != null ? ' · value set manually' : ''}</span></div>
      <div class="amount ${isDebt(a.type) ? 'down' : ''}">${fm(isDebt(a.type) ? -Math.abs(a.balance) : a.balance)}</div><span class="chev">›</span></div>`;
  $('#view').innerHTML = `${banner()}
  <div class="page-head"><div><h1>Accounts & categories</h1><div class="sub">Total ${fm(b.totals.assets)}${b.totals.liabilities ? ` · owed ${fm(b.totals.liabilities)} · net worth ${fm(b.totals.net_worth)}` : ''}</div></div></div>
  <div class="grid g-2">
    <div class="card"><div class="card-head"><h2>Accounts</h2><button class="btn small primary" onclick="editAccount()">+ Add account</button></div>
      ${active.map(acctRow).join('') || '<div class="muted">No accounts yet.</div>'}
      ${closed.length ? `<details style="margin-top:12px"><summary class="small muted" style="cursor:pointer">${closed.length} closed account${closed.length === 1 ? '' : 's'}</summary>${closed.map(acctRow).join('')}</details>` : ''}
    </div>
    <div class="card"><div class="card-head"><h2>Categories</h2><button class="btn small primary" onclick="editCategory()">+ Add category</button></div>
      ${cats.map(c => `<div class="list-row" onclick="editCategory(${c.id})">
        <div class="desc" style="min-width:0"><span class="chip"><i style="background:${catColor(c.name)}"></i>${esc(c.name)}</span>
          <span class="d2">${c.kind === 'transfer' ? 'Transfer · ' : ''}${c.n} transaction${c.n === 1 ? '' : 's'}${c.last_used ? ' · last ' + c.last_used.slice(0, 4) : ''}</span></div>
        <div class="small muted">${c.budget ? fm0(c.budget) + '/mo budget' : ''}</div><span class="chev">›</span></div>`).join('')}
    </div>
  </div>
  <div class="card mt"><div class="card-head"><h2>Account types</h2><span class="hint">Types marked “Money owed” are subtracted to give your net worth</span></div>
    <div class="grid" id="typeRows">${b.account_types.map((t, i) => typeRow(t, i)).join('')}</div>
    <div class="row mt"><button class="btn" onclick="addTypeRow()">+ Add type</button><button class="btn primary" onclick="saveTypes()">Save types</button></div></div>`;
};

function typeRow(t, i) {
  return `<div class="row" data-type-row data-orig="${esc(t.name)}"><input class="input" data-f="name" value="${esc(t.name)}" placeholder="e.g. Credit card" style="flex:1;max-width:260px">
    <label class="check small"><input type="checkbox" data-f="debt" ${t.debt ? 'checked' : ''}> Money owed</label>
    <span class="muted small" style="min-width:80px">${(n => n ? `${n} account${n === 1 ? '' : 's'}` : '')(S.boot.accounts.filter(a => a.type.toLowerCase() === t.name.toLowerCase()).length)}</span>
    <button class="btn ghost small danger" onclick="this.closest('[data-type-row]').remove()">Remove</button></div>`;
}
function addTypeRow() { $('#typeRows').insertAdjacentHTML('beforeend', typeRow({ name: '', debt: false })); $('#typeRows [data-type-row]:last-child input').focus(); }
async function saveTypes() {
  const rows = [...document.querySelectorAll('[data-type-row]')];
  const types = rows.map(r => ({ name: r.querySelector('[data-f=name]').value.trim(), debt: r.querySelector('[data-f=debt]').checked })).filter(t => t.name);
  const renames = rows.filter(r => r.dataset.orig && r.dataset.orig !== r.querySelector('[data-f=name]').value.trim() && r.querySelector('[data-f=name]').value.trim())
    .map(r => ({ from: r.dataset.orig, to: r.querySelector('[data-f=name]').value.trim() }));
  try { await api('/api/account-types', { method: 'PUT', json: { types, renames } }); toast('Types saved'); VIEWS.accounts(); } catch (e) { toast(e.message, 1); }
}

/* small form dialog used for accounts and categories (no prompt(): it doesn't work everywhere in the app) */
function formModal(title, fieldsHtml, buttons) {
  let ov = $('#formModal');
  if (!ov) {
    document.body.insertAdjacentHTML('beforeend', '<div class="overlay" id="formModal"><div class="modal" role="dialog" aria-modal="true"><div class="mh"><h2></h2><button class="btn ghost icon" onclick="closeForm()" aria-label="Close">✕</button></div><div class="mb"></div><div class="mf"></div></div></div>');
    ov = $('#formModal');
    ov.addEventListener('click', e => { if (e.target === ov) closeForm(); });
  }
  ov.querySelector('h2').textContent = title;
  ov.querySelector('.mb').innerHTML = fieldsHtml;
  ov.querySelector('.mf').innerHTML = buttons;
  ov.classList.add('open');
  setTimeout(() => { const f = ov.querySelector('.mb input'); if (f) f.focus(); }, 50);
}
function closeForm() { const ov = $('#formModal'); if (ov) ov.classList.remove('open'); }

function editAccount(id) {
  const a = id ? S.boot.accounts.find(x => x.id === id) : { name: '', type: 'Bank', manual_value: null, archived: 0, n: 0, computed: 0 };
  formModal(id ? 'Edit account' : 'New account', `
    <label class="field">Name<input class="input" id="faName" value="${esc(a.name)}" placeholder="e.g. AIB current, Revolut, Credit card"></label>
    <label class="field">Type<select class="input" id="faType">${S.boot.account_types.map(t => `<option ${t.name.toLowerCase() === a.type.toLowerCase() ? 'selected' : ''}>${esc(t.name)}</option>`).join('')}</select></label>
    ${id ? '' : `<label class="field">Current balance (or amount owed)<input class="input amount" id="faOpen" inputmode="decimal" placeholder="0.00"></label>`}
    <label class="field">Value override <span class="small muted">– optional, for stocks/crypto value or a loan balance; replaces the balance from transactions</span><input class="input amount" id="faValue" inputmode="decimal" value="${a.manual_value ?? ''}" placeholder="leave empty to use transactions"></label>
    ${id ? `<div class="small muted">From transactions: <b>${fm(a.computed)}</b> · ${a.n} entries</div>` : ''}`,
    `${id ? `<button class="btn ghost" style="margin-right:auto" onclick="saveAccount(${id}, {archived: ${a.archived ? 0 : 1}})">${a.archived ? 'Reopen' : 'Close account'}</button>` : ''}
     ${id && !a.n ? `<button class="btn danger" onclick="deleteAccount(${id})">Delete</button>` : ''}
     <button class="btn" onclick="closeForm()">Cancel</button><button class="btn primary" onclick="saveAccount(${id || 0})">Save</button>`);
}
async function saveAccount(id, extra) {
  const body = extra || { name: val('faName').trim(), type: val('faType'), manual_value: val('faValue').replace(',', '.') };
  if (!extra && !body.name) return toast('Give the account a name', 1);
  try {
    if (id) await api('/api/accounts/' + id, { method: 'PUT', json: body });
    else await api('/api/accounts', { method: 'POST', json: { ...body, opening_balance: val('faOpen').replace(',', '.') } });
    closeForm(); toast(id ? 'Account saved' : 'Account added'); VIEWS.accounts();
  } catch (e) { toast(e.message, 1); }
}
async function deleteAccount(id) {
  if (!confirm('Delete this account?')) return;
  try { await api('/api/accounts/' + id, { method: 'DELETE' }); closeForm(); toast('Account deleted'); VIEWS.accounts(); } catch (e) { toast(e.message, 1); }
}
function editCategory(id) {
  const c = id ? S.boot.categories.find(x => x.id === id) : { name: '', kind: 'normal', budget: null, n: 0 };
  formModal(id ? 'Edit category' : 'New category', `
    <label class="field">Name ${id ? '<span class="small muted">– rename to an existing category to merge them</span>' : ''}<input class="input" id="fcName" value="${esc(c.name)}" placeholder="e.g. Groceries"></label>
    <label class="field">Counts as<select class="input" id="fcKind"><option value="normal" ${c.kind === 'normal' ? 'selected' : ''}>Income / spending</option><option value="transfer" ${c.kind === 'transfer' ? 'selected' : ''}>Transfer between my accounts (not counted)</option></select></label>
    <label class="field">Monthly budget <span class="small muted">– optional, used for warnings and the Monthly page</span><input class="input amount" id="fcBudget" inputmode="decimal" value="${c.budget ?? ''}" placeholder="none"></label>`,
    `${id ? `<button class="btn danger" style="margin-right:auto" onclick="deleteCategory(${id})">Delete</button>` : ''}
     <button class="btn" onclick="closeForm()">Cancel</button><button class="btn primary" onclick="saveCategory(${id || 0})">Save</button>`);
}
async function saveCategory(id) {
  const body = { name: val('fcName').trim(), kind: val('fcKind'), budget: val('fcBudget').replace(',', '.') };
  if (!body.name) return toast('Give the category a name', 1);
  try {
    if (id) { const r = await api('/api/categories/' + id, { method: 'PUT', json: body }); toast(r.merged_into ? 'Merged' : 'Category saved'); }
    else { const r = await api('/api/categories', { method: 'POST', json: body }); await api('/api/categories/' + r.id, { method: 'PUT', json: body }); toast('Category added'); }
    closeForm(); VIEWS.accounts();
  } catch (e) { toast(e.message, 1); }
}
async function deleteCategory(id) {
  if (!confirm('Delete this category? Its transactions move to Uncategorised.')) return;
  try { await api('/api/categories/' + id, { method: 'DELETE' }); closeForm(); VIEWS.accounts(); } catch (e) { toast(e.message, 1); }
}

/* ---------------------------------------------------------------- settings */
VIEWS.settings = async function (section) {
  S.settingsSec = section || '';
  const [sec, ai, rem] = await Promise.all([api('/api/security'), api('/api/ai/config'), api('/api/reminders')]);
  if (S.aiPreset) { ai.provider = S.aiPreset; ai.base_url = S.aiPreset === 'ollama' ? 'http://ollama:11434' : 'https://api.openai.com/v1'; ai.model = ''; S.aiPreset = null; }
  S.redraw = null;
  const theme = document.documentElement.dataset.theme || 'dark';
  const cur = sec.password_set ? `<label class="field">Current password<input class="input" type="password" id="curPw" autocomplete="current-password"></label>` : '';
  const html = `
    <div class="card" data-sec="security"><div class="card-head"><h2>Password</h2><span class="chip">${sec.password_set ? '<i style="background:var(--pos)"></i>On' : '<i style="background:var(--warn)"></i>Off'}</span></div>
      <div class="grid">${cur}
        <label class="field">${sec.password_set ? 'New password (leave blank to remove the password)' : 'New password (at least 8 characters)'}<input class="input" type="password" id="newPw" autocomplete="new-password"></label>
        <label class="field">Confirm new password<input class="input" type="password" id="newPw2" autocomplete="new-password"></label>
        <div><button class="btn primary" onclick="savePassword()">${sec.password_set ? 'Update password' : 'Set password'}</button></div></div></div>

    <div class="card" data-sec="security"><div class="card-head"><h2>Two-factor (authenticator app)</h2><span class="chip">${sec.totp_enabled ? '<i style="background:var(--pos)"></i>On' : 'Off'}</span></div>
      <div id="totpArea" class="grid">
        ${!sec.password_set ? '<p class="muted">Set a password first.</p>' : sec.totp_enabled
          ? `<p class="muted">You'll be asked for a 6-digit code after your password.</p>${cur ? `<label class="field">Current password<input class="input" type="password" id="curPw2"></label>` : ''}<div><button class="btn danger" onclick="disableTotp()">Turn off two-factor</button></div>`
          : `<p class="muted">Works with Google Authenticator, Aegis, 2FAS, Authy, Bitwarden, 1Password, etc.</p><label class="field">Current password<input class="input" type="password" id="curPw2"></label><div><button class="btn primary" onclick="beginTotp()">Set up two-factor</button></div>`}
      </div></div>

    <div class="card span-2" data-sec="security"><div class="card-head"><h2>Skip sign-in on my home network</h2><span class="chip">${sec.lan_bypass ? '<i style="background:var(--pos)"></i>On' : 'Off'}</span></div>
      <div class="grid g-2">
        <div class="grid">
          <label class="check"><input type="checkbox" id="lanOn" ${sec.lan_bypass ? 'checked' : ''} ${sec.password_set ? '' : 'disabled'}> Don't ask for a password from these networks</label>
          <label class="field">Trusted networks (comma separated, CIDR)<input class="input" id="lanNets" value="${esc(sec.lan_networks)}"></label>
          ${sec.password_set ? `<label class="field">Current password<input class="input" type="password" id="curPw3"></label>` : ''}
          <div><button class="btn primary" onclick="saveLan()" ${sec.password_set ? '' : 'disabled'}>Save</button></div>
        </div>
        <div class="card" style="background:var(--surface-2)">
          <div class="small muted">This device, as the server sees it</div>
          <div style="font-size:20px;font-weight:650;margin:4px 0;font-family:var(--mono)">${esc(sec.client_ip)}</div>
          <div>${sec.client_is_local ? '<span class="up">● Inside a trusted network</span>' : '<span class="muted">● Not in a trusted network</span>'}</div>
          <p class="small muted" style="margin-bottom:0">Behind a reverse proxy (Nginx Proxy Manager, Caddy, Traefik)? Set the <code>TRUSTED_PROXIES</code> environment variable to the proxy's IP so the real visitor address is used – otherwise every visitor looks like the proxy. ${sec.trusted_proxies ? `Currently: <code>${esc(sec.trusted_proxies)}</code>` : 'Currently not set.'}</p>
        </div>
      </div></div>

    <div class="card span-2" data-sec="ai"><div class="card-head"><h2>Ask AI – built-in chat (optional)</h2><span class="hint">Not needed for “Copy for AI”</span></div>
      <div class="grid g-2">
        <div class="grid">
          <div class="seg" style="justify-self:start"><button class="${ai.provider === 'ollama' ? 'on' : ''}" onclick="aiPreset('ollama')">Ollama (local, free)</button><button class="${ai.provider === 'openai' ? 'on' : ''}" onclick="aiPreset('openai')">OpenAI-compatible API</button></div>
          <label class="field">Server address<input class="input" id="aiUrl" value="${esc(ai.base_url || '')}" placeholder="${ai.provider === 'ollama' ? 'http://ollama:11434' : 'https://api.openai.com/v1'}"></label>
          ${ai.provider === 'openai' ? `<label class="field">API key ${ai.has_key ? '(saved – leave blank to keep)' : ''}<input class="input" id="aiKey" type="password" placeholder="sk-…" autocomplete="off"></label>` : ''}
          <label class="field">Model<div class="row" style="flex-wrap:nowrap"><input class="input" id="aiModel" list="dlModels" value="${esc(ai.model || '')}" placeholder="${ai.provider === 'ollama' ? 'e.g. llama3.2:3b or qwen2.5:7b' : 'pick from the list after Test'}" style="flex:1"><button class="btn" onclick="aiTest()">Test</button></div></label>
          <datalist id="dlModels"></datalist>
          <div class="row"><button class="btn primary" onclick="aiSave()">Save</button>${ai.provider === 'ollama' ? '<button class="btn" onclick="aiPull()">Download model</button>' : ''}${ai.has_key ? '<button class="btn ghost danger" onclick="aiSave(true)">Remove key</button>' : ''}</div>
          <pre class="code small" id="aiOut" style="display:none;white-space:pre-wrap;margin:0"></pre>
        </div>
        <div class="small muted" style="line-height:1.7">
          <b>Ollama</b> runs the AI on your own server – free, and your data never leaves home. Add the <code>ollama</code> service from the README to your stack, then type a model name and press <b>Download model</b>. Small models (3–8B) run on a CPU but are slow; a GPU helps a lot.<br><br>
          <b>OpenAI-compatible</b> works with OpenAI, OpenRouter, Groq, Mistral and others. It's pay-per-use (usually cents per question) and your summary is sent to that company.<br><br>
          <a href="/api/ai/context" target="_blank">See exactly what gets sent</a>
        </div>
      </div></div>

    <div class="card span-2" data-sec="reminders"><div class="card-head"><h2>Reminders</h2><span class="hint">Based on transactions marked as repeating and your category budgets</span></div>
      <div class="grid g-2">
        <div class="grid">
          <label class="field">Upcoming bills<select class="input" id="remDays">${[['0', 'Off'], ['1', '1 day before'], ['2', '2 days before'], ['3', '3 days before'], ['5', '5 days before'], ['7', 'A week before']].map(([v, n]) => `<option value="${v}" ${rem.notify_bills_days === v ? 'selected' : ''}>${n}</option>`).join('')}</select></label>
          <label class="check"><input type="checkbox" id="remBudget" ${rem.notify_budget === '1' ? 'checked' : ''}> Warn at 80% and 100% of a category budget</label>
          <label class="check"><input type="checkbox" id="remSummary" ${rem.notify_summary === '1' ? 'checked' : ''}> Monthly summary at the start of each month</label>
          ${window.AccountsApp && AccountsApp.notifyStatus ? `<div class="row"><span class="small">Phone notifications: <b>${esc(AccountsApp.notifyStatus())}</b></span>${AccountsApp.notifyStatus() !== 'on' ? '<button class="btn small" onclick="AccountsApp.requestNotifications()">Allow</button>' : ''}<button class="btn small ghost" onclick="AccountsApp.checkNow()">Check now</button></div>` : ''}
          <div><button class="btn primary" onclick="saveReminders()">Save</button></div>
        </div>
        <div class="grid">
          ${window.AccountsLocal ? '<p class="small muted" style="margin:0">In phone-only mode the app shows these as phone notifications. Push via ntfy is only available on the server.</p>' : `
          <label class="field"><span>Push to your phone with <a href="https://ntfy.sh" target="_blank" rel="noopener">ntfy</a> (optional) – topic URL</span><input class="input" id="ntfyUrl" value="${esc(rem.ntfy_url)}" placeholder="https://ntfy.sh/my-secret-topic or your own ntfy server"></label>
          <label class="field">Access token (if your ntfy server needs one) ${rem.ntfy_token ? '– saved' : ''}<input class="input" id="ntfyToken" type="password" placeholder="tk_…" autocomplete="off"></label>
          <div class="row"><button class="btn" onclick="testNtfy()">Send test</button><span class="small muted">Sent between 8:00 and 21:00, each reminder once. Works without the Android app.</span></div>`}
        </div>
      </div></div>
    ${window.AccountsApp && AccountsApp.lockStatus ? `<div class="card" data-sec="app"><div class="card-head"><h2>App lock</h2><span class="chip">${AccountsApp.lockStatus() === 'on' ? '<i style="background:var(--pos)"></i>On' : 'Off'}</span></div>
      <p class="muted" style="margin-top:0">Ask for your fingerprint, face or screen lock when opening the app.</p>
      <button class="btn ${AccountsApp.lockStatus() === 'on' ? '' : 'primary'}" onclick="AccountsApp.setLock(${AccountsApp.lockStatus() !== 'on'}); setTimeout(() => VIEWS.settings(S.settingsSec), 600)">${AccountsApp.lockStatus() === 'on' ? 'Turn off' : 'Turn on'}</button></div>` : ''}

    ${window.AccountsApp && AccountsApp.updateInfo ? (() => { const u = JSON.parse(AccountsApp.updateInfo()); return `<div class="card" data-sec="app"><div class="card-head"><h2>App updates</h2><span class="hint">Version ${esc(u.version)} · build ${u.build}</span></div>
      <div class="grid">
        <label class="check"><input type="checkbox" ${u.auto ? 'checked' : ''} onchange="AccountsApp.setAutoUpdate(this.checked)"> Check for updates automatically</label>
        <label class="field">GitHub token ${u.hasToken ? '(saved – leave blank to keep)' : '(needed while the repo is private)'}<input class="input" id="updToken" type="password" placeholder="github_pat_…" autocomplete="off"></label>
        <div class="row"><button class="btn primary" onclick="if (val('updToken')) AccountsApp.setUpdateToken(val('updToken')); AccountsApp.checkUpdate()">Check for updates</button>${u.hasToken ? '<button class="btn ghost small danger" onclick="AccountsApp.setUpdateToken(\'\'); VIEWS.settings(S.settingsSec)">Remove token</button>' : ''}</div>
        <span class="small muted">${u.lastCheck ? 'Last checked ' + esc(u.lastCheck) : 'Not checked yet'}${u.latest ? ' · latest ' + esc(u.latest) : ''}</span>
      </div></div>`; })() : ''}

    <div class="card" data-sec="data"><div class="card-head"><h2>Import spreadsheet</h2></div>
      <p class="muted" style="margin-top:0">Upload your Accounts .xlsx. <b>This replaces all current data</b> (a backup is saved first in <code>/data/backups</code>). Yearly sheets are read and reconciled so balances match the spreadsheet.</p>
      <div class="row"><input type="file" id="xlsx" accept=".xlsx,.xlsm" class="input" style="flex:1"><button class="btn primary" onclick="doImport()">Import</button></div>
      <div id="impResult" class="small muted" style="margin-top:10px"></div>
      <h2 style="margin:18px 0 8px">Restore a backup</h2>
      <p class="muted" style="margin-top:0">Upload a <code>.db</code> file from <b>Download database backup</b> – e.g. to move data between your server and the phone app. Replaces all data here; your password, 2FA and AI settings on this device are kept.</p>
      <div class="row"><input type="file" id="dbfile" accept=".db,.sqlite,application/octet-stream,application/x-sqlite3" class="input" style="flex:1"><button class="btn" onclick="doRestore()">Restore</button></div></div>

    <div class="card" data-sec="data"><div class="card-head"><h2>Export & backup</h2></div>
      <div class="grid">
        <p class="muted" style="margin:0">A CSV of every transaction, or a full copy of the database you can restore here or on another device.</p>
        <div class="row"><a class="btn" href="/api/export.csv">Export CSV</a><a class="btn" href="/api/backup">Download database backup</a></div>
      </div></div>

    <div class="card" data-sec="appearance"><div class="card-head"><h2>Theme</h2></div>
      <div class="seg"><button class="${theme === 'dark' ? 'on' : ''}" onclick="setTheme('dark')">Dark</button><button class="${theme === 'light' ? 'on' : ''}" onclick="setTheme('light')">Light</button></div></div>

    ${window.AccountsApp ? `<div class="card" data-sec="app"><div class="card-head"><h2>${AccountsApp.mode && AccountsApp.mode() === 'local' ? 'Phone-only mode' : 'Server'}</h2></div>
      <div class="grid">
        ${AccountsApp.serverUrl && AccountsApp.mode && AccountsApp.mode() !== 'local' ? `<div class="small muted">${esc(AccountsApp.serverUrl())}</div>` : ''}
        <div class="row">${AccountsApp.openAppSettings ? '<button class="btn" onclick="AccountsApp.openAppSettings()">App settings</button>' : ''}
        <button class="btn" onclick="AccountsApp.changeServer()">${AccountsApp.mode && AccountsApp.mode() === 'local' ? 'Switch to a server' : 'Change server / use phone-only'}</button></div>
      </div></div>` : ''}
`;
  renderSettings(html, section, sec, ai, rem, theme);
};
const SETTINGS_SECTIONS = [
  ['security', 'Security', 'Password, two-factor sign-in, home network', 'M12 3l7 3v5c0 4.5-3 8.3-7 10-4-1.7-7-5.5-7-10V6z'],
  ['reminders', 'Reminders', 'Bill reminders, budget warnings, ntfy push', 'M6 8a6 6 0 1 1 12 0c0 7 3 8 3 8H3s3-1 3-8M10 20a2 2 0 0 0 4 0'],
  ['ai', 'Ask AI', 'Built-in chat with Ollama or an API', 'M12 3l1.8 4.7L18.5 9.5l-4.7 1.8L12 16l-1.8-4.7L5.5 9.5l4.7-1.8z'],
  ['data', 'Data & backups', 'Import spreadsheet, restore, export, backup', 'M4 6c0-1.7 3.6-3 8-3s8 1.3 8 3-3.6 3-8 3-8-1.3-8-3zM4 6v12c0 1.7 3.6 3 8 3s8-1.3 8-3V6M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3'],
  ['appearance', 'Appearance', 'Dark or light theme', 'M12 3a9 9 0 1 0 9 9 7 7 0 0 1-9-9z'],
  ['app', 'Android app', 'Updates, app lock, server or phone-only', 'M7 2h10a2 2 0 0 1 2 2v16a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2zM11 18h2'],
];
function renderSettings(html, section, sec, ai, rem, theme) {
  const tmp = document.createElement('div');
  tmp.innerHTML = html;
  const cards = sec => [...tmp.querySelectorAll(`[data-sec="${sec}"]`)];
  const meta = SETTINGS_SECTIONS.find(x => x[0] === section);
  if (meta && cards(section).length) {
    $('#view').innerHTML = `<div class="page-head"><div><a class="small" href="#/settings">‹ Settings</a><h1 style="margin-top:4px">${meta[1]}</h1></div></div>
      <div class="grid g-2" id="secGrid"></div>`;
    cards(section).forEach(c => $('#secGrid').appendChild(c));
    if (cards(section).length === 1) $('#secGrid').firstElementChild.classList.add('span-2');
    return;
  }
  const summary = {
    security: !sec.password_set ? '<span class="down">No password set</span>' : ['Password on', sec.totp_enabled ? '2FA on' : '2FA off', sec.lan_bypass ? 'home network skips sign-in' : ''].filter(Boolean).join(' · '),
    reminders: [rem.notify_bills_days !== '0' ? `bills ${rem.notify_bills_days} day${rem.notify_bills_days === '1' ? '' : 's'} before` : 'bill reminders off', rem.ntfy_url ? 'ntfy on' : ''].filter(Boolean).join(' · '),
    ai: ai.model ? `${ai.provider === 'ollama' ? 'Ollama' : 'API'} · ${esc(ai.model)}` : 'Built-in chat not set up',
    data: 'Import, restore, export, backup',
    appearance: theme === 'light' ? 'Light' : 'Dark',
    app: window.AccountsApp ? (AccountsApp.mode && AccountsApp.mode() === 'local' ? 'Phone-only mode' : 'Server mode') + ' · updates, app lock' : '',
  };
  const items = SETTINGS_SECTIONS.filter(([k]) => cards(k).length);
  $('#view').innerHTML = `<div class="page-head"><div><h1>Settings</h1></div></div>
    <div class="card" style="max-width:760px">${items.map(([k, n, d, icon]) => `<a class="list-row" href="#/settings/${k}" style="color:inherit">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="${icon}"/></svg>
      <div class="desc" style="min-width:0">${n}<span class="d2">${summary[k] || d}</span></div><span class="chev">›</span></a>`).join('')}</div>
    <div class="row mt" style="max-width:760px;justify-content:space-between">
      <span class="small muted">${window.AccountsLocal ? 'Phone-only mode' : 'Server'} version ${esc(S.boot.version || '?')}</span>
      ${sec.password_set && sec.access !== 'lan' ? '<button class="btn" onclick="logout()">Sign out</button>' : ''}</div>`;
}
const val = id => ($('#' + id) || {}).value || '';
async function savePassword() {
  if (val('newPw') !== val('newPw2')) return toast('New passwords don\'t match', 1);
  if (!val('newPw') && !confirm('Remove the password? Anyone who can reach this page will see your finances.')) return;
  try { await api('/api/security/password', { method: 'POST', json: { current_password: val('curPw'), new_password: val('newPw') } }); toast('Password updated'); await loadBoot(); VIEWS.settings(S.settingsSec); } catch (e) { toast(e.message, 1); }
}
async function beginTotp() {
  try {
    const r = await api('/api/security/totp/begin', { method: 'POST', json: { current_password: val('curPw2') } });
    $('#totpArea').innerHTML = `<p class="muted" style="margin:0">Scan this with your authenticator app${r.qr_svg ? '' : ' (or add the key manually)'}:</p>
      ${r.qr_svg ? `<div class="qr">${r.qr_svg}</div>` : ''}
      <div class="small muted">Setup key</div><div class="code">${esc(r.secret.replace(/(.{4})/g, '$1 ').trim())}</div>
      <label class="field">Enter the 6-digit code to confirm<input class="input" id="totpCode" inputmode="numeric" maxlength="6" style="font-size:20px;letter-spacing:.3em;font-family:var(--mono)"></label>
      <div><button class="btn primary" onclick="confirmTotp()">Turn on</button></div>`;
    $('#totpCode').focus();
  } catch (e) { toast(e.message, 1); }
}
async function confirmTotp() { try { await api('/api/security/totp/confirm', { method: 'POST', json: { code: val('totpCode') } }); toast('Two-factor is on'); VIEWS.settings(S.settingsSec); } catch (e) { toast(e.message, 1); } }
async function disableTotp() { try { await api('/api/security/totp/disable', { method: 'POST', json: { current_password: val('curPw2') } }); toast('Two-factor turned off'); VIEWS.settings(S.settingsSec); } catch (e) { toast(e.message, 1); } }
async function saveLan() { try { await api('/api/security/lan', { method: 'POST', json: { enabled: $('#lanOn').checked, networks: val('lanNets'), current_password: val('curPw3') } }); toast('Saved'); await loadBoot(); VIEWS.settings(S.settingsSec); } catch (e) { toast(e.message, 1); } }
async function logout() { await api('/api/logout', { method: 'POST' }); location.href = '/login'; }
async function saveReminders() {
  const body = { notify_bills_days: val('remDays'), notify_budget: $('#remBudget').checked ? '1' : '0', notify_summary: $('#remSummary').checked ? '1' : '0' };
  if ($('#ntfyUrl')) body.ntfy_url = val('ntfyUrl');
  if (val('ntfyToken')) body.ntfy_token = val('ntfyToken');
  try { await api('/api/reminders', { method: 'POST', json: body }); toast('Reminders saved'); } catch (e) { toast(e.message, 1); }
}
async function testNtfy() {
  try { await api('/api/reminders/test', { method: 'POST', json: { ntfy_url: val('ntfyUrl'), ntfy_token: val('ntfyToken') } }); toast('Test sent – check your phone'); } catch (e) { toast(e.message, 1); }
}
function aiPreset(p) { S.aiPreset = p; VIEWS.settings(S.settingsSec); }
function aiOut(t) { const o = $('#aiOut'); o.style.display = t ? '' : 'none'; o.textContent = t; }
async function aiSave(clearKey) {
  const provider = document.querySelector('.seg button.on').textContent.startsWith('Ollama') ? 'ollama' : 'openai';
  const body = { provider, base_url: val('aiUrl'), model: val('aiModel') };
  if (val('aiKey')) body.api_key = val('aiKey');
  if (clearKey === true) body.clear_key = true;
  try { await api('/api/ai/config', { method: 'POST', json: body }); toast('Saved'); if (clearKey === true) VIEWS.settings(S.settingsSec); return true; } catch (e) { toast(e.message, 1); return false; }
}
async function aiTest() {
  if (!(await aiSave())) return;
  aiOut('Connecting…');
  try { const r = await api('/api/ai/models');
    $('#dlModels').innerHTML = r.models.map(m => `<option value="${esc(m)}">`).join('');
    aiOut(r.models.length ? `Connected. ${r.models.length} model(s) available:\n` + r.models.slice(0, 40).join('\n') : 'Connected, but no models yet. Type a model name and press Download model.');
  } catch (e) { aiOut(e.message); }
}
async function aiPull() {
  const name = val('aiModel'); if (!name) return toast('Type a model name first, e.g. llama3.2:3b', 1);
  if (!(await aiSave())) return;
  aiOut('Starting download of ' + name + '…');
  const r = await fetch('/api/ai/pull', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'accounts' }, body: JSON.stringify({ model: name }) });
  const reader = r.body.getReader(), dec = new TextDecoder(); let last = '';
  for (;;) { const { done, value } = await reader.read(); if (done) break; last = (last + dec.decode(value)).split('\n').filter(Boolean).slice(-1)[0] || last; aiOut(last); }
  aiOut(last + (last.startsWith('success') ? '\nReady – try it on the Ask AI page.' : ''));
}
function setTheme(t) { document.documentElement.dataset.theme = t; try { localStorage.setItem('theme', t); } catch (e) { } VIEWS.settings(S.settingsSec); }
async function doRestore() {
  const f = $('#dbfile').files[0]; if (!f) return toast('Choose a backup file first', 1);
  if (!confirm('Replace all data here with this backup?')) return;
  const fd = new FormData(); fd.append('file', f);
  try { const r = await api('/api/restore', { method: 'POST', body: fd }); await loadBoot(); toast(`Restored ${r.transactions.toLocaleString()} transactions`); }
  catch (e) { toast(e.message, 1); }
}
async function doImport() {
  const f = $('#xlsx').files[0]; if (!f) return toast('Choose a file first', 1);
  if (!confirm('Replace all current data with this spreadsheet?')) return;
  const fd = new FormData(); fd.append('file', f);
  $('#impResult').textContent = 'Importing…';
  try {
    const r = await api('/api/import', { method: 'POST', body: fd });
    $('#impResult').innerHTML = `Imported <b>${r.transactions.toLocaleString()}</b> transactions from ${r.sheets.length} sheets (${r.sheets.map(s => esc(s.title)).join(', ')}) into ${r.accounts} accounts and ${r.categories} categories.${r.dates_fixed ? ` Fixed ${r.dates_fixed} dates with a mistyped year.` : ''}`;
    await loadBoot(); toast('Import complete');
  } catch (e) { $('#impResult').textContent = e.message; toast(e.message, 1); }
}

/* ---------------------------------------------------------------- add / edit transaction */
let TX = null;
async function openTx(id) {
  if (!S.boot) await loadBoot();
  const accts = S.boot.accounts;
  TX = { id: id || null, mode: 'expense', date: today(), amount: '', account_id: S.boot.default_account_id || (accts.find(a => !a.archived) || {}).id, to_id: '', category: '', description: '', details: '', repeat: '', rows: [], splits: null, parts: 0 };
  if (id) {
    const t = await api('/api/transactions/' + id);
    Object.assign(TX, { date: t.date, category: t.category === 'Uncategorised' ? '' : t.category, description: t.description, details: t.details, repeat: t.repeat });
    const e = t.entries;
    if (t.split && t.split.length > 1) {
      TX.mode = t.split_total < 0 ? 'expense' : 'income'; TX.amount = Math.abs(t.split_total); TX.account_id = e[0].account_id; TX.category = '';
      TX.splits = t.split.map(p => ({ category: p.category === 'Uncategorised' ? '' : p.category, amount: Math.abs(p.amount) }));
      TX.parts = t.split.length;
    } else if (e.length === 1) { TX.mode = e[0].amount < 0 ? 'expense' : 'income'; TX.amount = Math.abs(e[0].amount); TX.account_id = e[0].account_id; }
    else if (e.length === 2 && Math.abs(e[0].amount + e[1].amount) < 0.005) {
      TX.mode = 'transfer'; const from = e.find(x => x.amount < 0); const to = e.find(x => x.amount > 0);
      TX.amount = Math.abs(from.amount); TX.account_id = from.account_id; TX.to_id = to.account_id;
    } else { TX.mode = 'split'; TX.rows = e.map(x => ({ account_id: x.account_id, amount: x.amount })); }
  }
  $('#txTitle').textContent = id ? (TX.splits ? 'Edit split bill' : 'Edit transaction') : 'Add transaction';
  $('#txDelete').style.display = id ? '' : 'none';
  renderTxForm();
  $('#txModal').classList.add('open');
  setTimeout(() => { const a = $('#txAmount'); if (a) a.focus(); }, 30);
}
function acctOptions(sel) {
  return S.boot.accounts.filter(a => !a.archived || a.id === sel).map(a => `<option value="${a.id}" ${a.id === +sel ? 'selected' : ''}>${esc(a.name)}</option>`).join('');
}
function renderTxForm() {
  const t = TX;
  const modes = [['expense', 'Expense'], ['income', 'Income'], ['transfer', 'Transfer'], ['split', 'Multi-account']];
  const canSplit = t.mode === 'expense' || t.mode === 'income';
  const splitting = canSplit && t.splits;
  $('#txBody').innerHTML = `
    <div class="seg" style="justify-self:start">${modes.map(([k, n]) => `<button class="${t.mode === k ? 'on' : ''}" onclick="txMode('${k}')">${n}</button>`).join('')}</div>
    ${t.mode !== 'split' ? `<input class="input amount-input" id="txAmount" inputmode="decimal" placeholder="0.00" value="${t.amount}">` : ''}
    <div class="grid g-2">
      <label class="field">Date<input class="input" type="date" id="txDate" value="${t.date}"></label>
      ${t.mode === 'split' ? '' : `<label class="field">${t.mode === 'transfer' ? 'From account' : 'Account'}<select class="input" id="txAcct">${acctOptions(t.account_id)}</select></label>`}
      ${t.mode === 'transfer' ? `<label class="field">To account<select class="input" id="txTo"><option value="">Choose…</option>${acctOptions(t.to_id)}</select></label>` : ''}
      ${splitting ? '' : `<label class="field">Category<input class="input" id="txCat" autocomplete="off" value="${esc(t.category)}" placeholder="${t.mode === 'transfer' ? 'Transfer' : 'e.g. Food'}"><div class="suggest" id="sgCat"></div>
        ${canSplit ? '<button type="button" class="linkbtn" onclick="startSplit()">⑂ Split between categories</button>' : ''}</label>`}
    </div>
    ${splitting ? `<div class="splitbox">
      <div class="row" style="justify-content:space-between"><b>Split between categories</b><button type="button" class="linkbtn" onclick="stopSplit()">Don't split</button></div>
      <div class="grid" id="splitParts">${t.splits.map((p, i) => `<div class="part-row">
        <div class="part-cat"><input class="input" data-p="${i}" data-f="category" autocomplete="off" value="${esc(p.category)}" placeholder="Category"><div class="suggest" id="sgPart${i}"></div></div>
        <input class="input amount" data-p="${i}" data-f="amount" inputmode="decimal" value="${p.amount}" placeholder="0.00">
        <button type="button" class="btn ghost icon" aria-label="Remove part" onclick="removePart(${i})">✕</button></div>`).join('')}</div>
      <div class="row" style="justify-content:space-between"><button type="button" class="btn small" onclick="addPart()">+ Add part</button><span class="small" id="splitLeft"></span></div>
    </div>` : ''}
    ${t.mode === 'split' ? `<div class="grid" id="splitRows">${t.rows.map((r, i) => `<div class="split-row"><select class="input" data-i="${i}" data-f="account_id">${acctOptions(r.account_id)}</select>
      <input class="input amount" data-i="${i}" data-f="amount" value="${r.amount}" placeholder="-0.00"><button class="btn ghost icon" onclick="TX.rows.splice(${i},1);syncTx(true)">✕</button></div>`).join('')}
      <div><button class="btn small" onclick="syncTx();TX.rows.push({account_id:TX.account_id,amount:''});renderTxForm()">+ Add account line</button>
      <span class="small muted" style="margin-left:8px">Negative = money out, positive = money in</span></div></div>` : ''}
    <label class="field">Description<input class="input" id="txDesc" autocomplete="off" value="${esc(t.description)}" placeholder="e.g. Tesco, AIB, Zooplus"><div class="suggest" id="sgDesc"></div></label>
    <div class="grid g-2">
      <label class="field">More details<input class="input" id="txDet" value="${esc(t.details)}"></label>
      <label class="field">Repeats<select class="input" id="txRep">${['', 'Weekly', 'Monthly', 'Quarterly', 'Annual'].map(r => `<option value="${r}" ${r === t.repeat ? 'selected' : ''}>${r || 'Does not repeat'}</option>`).join('')}${t.repeat && !['Weekly', 'Monthly', 'Quarterly', 'Annual'].includes(t.repeat) ? `<option selected>${esc(t.repeat)}</option>` : ''}</select></label>
    </div>`;
  $('#txBody').querySelectorAll('input').forEach(i => i.addEventListener('keydown', e => { if (e.key === 'Enter') saveTx(); }));
  setupSuggest();
  if (splitting) setupSplit();
}
/* lightweight suggestions: one row of tappable chips instead of the phone's full-screen datalist */
function matches(list, q, n) {
  q = q.trim().toLowerCase();
  if (!q) return list.slice(0, n);
  const starts = list.filter(x => x.toLowerCase().startsWith(q));
  const inside = list.filter(x => !x.toLowerCase().startsWith(q) && x.toLowerCase().includes(q));
  return starts.concat(inside).filter(x => x.toLowerCase() !== q).slice(0, n);
}
function catNames() { return S.boot.categories.filter(c => c.kind !== 'system').slice().sort((a, b) => (b.n - a.n) || a.name.localeCompare(b.name)).map(c => c.name); }
function chipsInto(box, items, pick) {
  box.innerHTML = items.map(x => `<button type="button" class="chip">${esc(x)}</button>`).join('');
  box.querySelectorAll('button').forEach((b, k) => b.addEventListener('mousedown', e => { e.preventDefault(); pick(items[k]); }));
  box.querySelectorAll('button').forEach((b, k) => b.addEventListener('click', e => { e.preventDefault(); pick(items[k]); }));
}
function catSuggest(input, box, after) {
  const cats = catNames();
  const show = () => chipsInto(box, matches(cats, input.value, 12), v => { input.value = v; box.innerHTML = ''; if (after) after(); });
  input.addEventListener('input', show); input.addEventListener('focus', show);
  input.addEventListener('blur', () => setTimeout(() => { box.innerHTML = ''; }, 150));
}
function setupSuggest() {
  const cat = $('#txCat'), desc = $('#txDesc'), sc = $('#sgCat'), sd = $('#sgDesc');
  const chips = chipsInto;
  const showDesc = () => {
    if (!desc.value.trim()) { sd.innerHTML = ''; return; }
    chips(sd, matches(S.boot.descriptions, desc.value, 8), v => {
      desc.value = v; sd.innerHTML = '';
      const c = (S.boot.desc_categories || {})[v.toLowerCase()];
      if (c && cat && !cat.value.trim()) { cat.value = c; sc.innerHTML = ''; }
    });
  };
  if (cat) catSuggest(cat, sc);
  desc.addEventListener('input', showDesc); desc.addEventListener('focus', showDesc);
  desc.addEventListener('blur', () => setTimeout(() => { sd.innerHTML = ''; }, 150));
}
const num = v => Math.abs(parseFloat(String(v ?? '').replace(',', '.'))) || 0;
function startSplit() {
  syncTx();
  TX.splits = [{ category: TX.category, amount: TX.amount ? num(TX.amount) : '' }, { category: '', amount: '' }];
  if (TX.amount) TX.splits[0].amount = '';
  renderTxForm();
  const f = document.querySelector('#splitParts input[data-f="category"]'); if (f) f.focus();
}
function stopSplit() {
  syncTx();
  const first = (TX.splits || []).find(p => p.category) || {};
  TX.category = first.category || ''; TX.splits = null; renderTxForm();
}
function addPart() { syncTx(); TX.splits.push({ category: '', amount: splitLeft() > 0 ? splitLeft().toFixed(2) : '' }); renderTxForm(); const r = document.querySelectorAll('#splitParts input[data-f="category"]'); r[r.length - 1].focus(); }
function removePart(i) { syncTx(); TX.splits.splice(i, 1); if (TX.splits.length < 2) return stopSplit(); renderTxForm(); }
function splitLeft() { return Math.round((num(TX.amount) - (TX.splits || []).reduce((a, p) => a + num(p.amount), 0)) * 100) / 100; }
function updateSplitLeft() {
  const el = $('#splitLeft'); if (!el) return;
  const total = num(TX.amount), sum = TX.splits.reduce((a, p) => a + num(p.amount), 0), left = Math.round((total - sum) * 100) / 100;
  el.innerHTML = !total ? `Total ${fm(sum)}` : Math.abs(left) < 0.005 ? `<span class="up">✓ Adds up to ${fm(total)}</span>`
    : left > 0 ? `<span class="down">${fm(left)} left to assign</span>` : `<span class="down">${fm(-left)} over the total</span>`;
}
function setupSplit() {
  document.querySelectorAll('#splitParts input[data-f="category"]').forEach(inp => catSuggest(inp, $('#sgPart' + inp.dataset.p)));
  document.querySelectorAll('#splitParts input[data-f="amount"]').forEach(inp => {
    inp.addEventListener('focus', () => { syncTx(); if (!inp.value && splitLeft() > 0) { inp.value = splitLeft().toFixed(2); syncTx(); updateSplitLeft(); inp.select(); } });
    inp.addEventListener('input', () => { syncTx(); updateSplitLeft(); });
  });
  const total = $('#txAmount'); if (total) total.addEventListener('input', () => { syncTx(); updateSplitLeft(); });
  updateSplitLeft();
}
function syncTx(rerender) {
  const t = TX, g = id => $('#' + id);
  if (g('txAmount')) t.amount = g('txAmount').value;
  if (g('txDate')) t.date = g('txDate').value;
  if (g('txAcct')) t.account_id = +g('txAcct').value;
  if (g('txTo')) t.to_id = +g('txTo').value;
  if (g('txCat')) t.category = g('txCat').value;
  t.description = g('txDesc').value; t.details = g('txDet').value; t.repeat = g('txRep').value;
  document.querySelectorAll('#splitRows [data-i]').forEach(i => { t.rows[+i.dataset.i][i.dataset.f] = i.dataset.f === 'account_id' ? +i.value : i.value; });
  document.querySelectorAll('#splitParts [data-p]').forEach(i => { if (t.splits && t.splits[+i.dataset.p]) t.splits[+i.dataset.p][i.dataset.f] = i.value; });
  if (rerender) renderTxForm();
}
function txMode(m) {
  syncTx(); const t = TX;
  if (m === 'split' && t.mode !== 'split') {
    const a = parseFloat(String(t.amount).replace(',', '.')) || 0;
    t.rows = t.mode === 'transfer' ? [{ account_id: t.account_id, amount: -a }, { account_id: t.to_id || t.account_id, amount: a }]
      : [{ account_id: t.account_id, amount: t.mode === 'expense' ? -a : a }];
  }
  if (m !== 'split' && t.mode === 'split' && t.rows.length) { t.amount = Math.abs(t.rows[0].amount) || ''; t.account_id = t.rows[0].account_id; }
  if (m === 'transfer' || m === 'split') t.splits = null;
  t.mode = m; renderTxForm();
}
function closeTx() { $('#txModal').classList.remove('open'); TX = null; }
async function saveTx() {
  syncTx(); const t = TX;
  let amt = Math.abs(parseFloat(String(t.amount).replace(',', '.')));
  let entries, splits = null;
  if (t.splits && (t.mode === 'expense' || t.mode === 'income')) {
    const parts = t.splits.filter(p => num(p.amount) > 0);
    const sum = Math.round(parts.reduce((a, p) => a + num(p.amount), 0) * 100) / 100;
    if (parts.length >= 2) {
      if (!amt) amt = sum;
      if (Math.abs(sum - amt) > 0.005) return toast(`The parts add up to ${fm(sum)} but the total is ${fm(amt)}`, 1);
      const sign = t.mode === 'expense' ? -1 : 1;
      splits = parts.map(p => ({ category: p.category.trim(), amount: sign * num(p.amount) }));
    } else if (parts.length === 1) { t.category = parts[0].category; if (!amt) amt = sum; }
  }
  if (t.mode === 'split') entries = t.rows.map(r => ({ account_id: r.account_id, amount: parseFloat(String(r.amount).replace(',', '.')) }));
  else {
    if (!amt) return toast('Enter an amount', 1);
    if (t.mode === 'expense') entries = [{ account_id: t.account_id, amount: -amt }];
    else if (t.mode === 'income') entries = [{ account_id: t.account_id, amount: amt }];
    else {
      if (!t.to_id || t.to_id === t.account_id) return toast('Choose a different "to" account', 1);
      entries = [{ account_id: t.account_id, amount: -amt }, { account_id: t.to_id, amount: amt }];
    }
  }
  const body = { date: t.date, category: t.category || (t.mode === 'transfer' ? 'Transfer' : ''), description: t.description, details: t.details, repeat: t.repeat, entries };
  if (splits) { body.splits = splits; body.category = ''; }
  try {
    await api(t.id ? '/api/transactions/' + t.id : '/api/transactions', { method: t.id ? 'PUT' : 'POST', json: body });
    toast(t.id ? 'Saved' : 'Added'); closeTx(); await Promise.all([loadBoot(), route()]);
  } catch (e) { toast(e.message, 1); }
}
async function deleteTx() {
  if (!TX || !TX.id || !confirm(TX.parts > 1 ? `Delete this split bill (all ${TX.parts} parts)?` : 'Delete this transaction?')) return;
  await api('/api/transactions/' + TX.id, { method: 'DELETE' }); toast('Deleted'); closeTx(); await Promise.all([loadBoot(), route()]);
}
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && TX) closeTx();
  if (e.key.toLowerCase() === 'n' && !TX && !['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement.tagName) && !e.ctrlKey && !e.metaKey) { e.preventDefault(); openTx(); }
});


/* ---------------------------------------------------------------- global search */
const SR = { items: [], sel: -1, seq: 0 };
function hl(text, q) {
  const t = esc(text || ''); if (!q) return t;
  const i = String(text || '').toLowerCase().indexOf(q.toLowerCase());
  if (i < 0) return t;
  return esc(text.slice(0, i)) + '<mark>' + esc(text.slice(i, i + q.length)) + '</mark>' + esc(text.slice(i + q.length));
}
const PAGES = [['Overview', '#/overview'], ['Transactions', '#/transactions'], ['Monthly', '#/monthly'], ['Analysis', '#/analysis'],
  ['Recurring bills', '#/recurring'], ['Ask AI', '#/ask'], ['Accounts & categories', '#/accounts'], ['Settings', '#/settings'],
  ['Security · password & two-factor', '#/settings/security'], ['Reminders & notifications', '#/settings/reminders'],
  ['Import spreadsheet · backups', '#/settings/data'], ['Theme · dark / light', '#/settings/appearance']];
function goTx(filter) { S.txFilter = { q: '', year: '', month: '', category_id: '', account_id: '', ...filter }; if (location.hash === '#/transactions') route(); else location.hash = '#/transactions'; }
async function runSearch() {
  const q = $('#q').value.trim(), box = $('#results'), id = ++SR.seq;
  if (!q) { box.classList.remove('open'); SR.items = []; return; }
  const lq = q.toLowerCase();
  const items = [];
  const pages = PAGES.filter(([n]) => n.toLowerCase().includes(lq)).slice(0, 3);
  const accts = (S.boot ? S.boot.accounts : []).filter(a => a.name.toLowerCase().includes(lq)).slice(0, 4);
  const cats = (S.boot ? S.boot.categories : []).filter(c => c.kind !== 'system' && c.name.toLowerCase().includes(lq)).slice(0, 4);
  accts.forEach(a => items.push({ grp: 'Accounts', html: `<div class="desc">${hl(a.name, q)}<span class="d2">${esc(a.type)}${a.archived ? ' · closed' : ''}</span></div><div class="amount">${fm(a.balance)}</div>`, go: () => goTx({ account_id: String(a.id) }) }));
  cats.forEach(c => items.push({ grp: 'Categories', html: `<div class="desc"><span class="chip"><i style="background:${catColor(c.name)}"></i>${hl(c.name, q)}</span><span class="d2">${c.n} transactions</span></div>`, go: () => goTx({ category_id: String(c.id) }) }));
  pages.forEach(([n, h]) => items.push({ grp: 'Pages', html: `<div class="desc">${hl(n, q)}</div><span class="chev">›</span>`, go: () => { location.hash = h; } }));
  items.push({ grp: 'Transactions', html: `<div class="desc">Search all transactions for “${esc(q)}”</div><span class="chev">↵</span>`, go: () => goTx({ q }), all: true });
  render(items, true);
  try {
    const r = await api('/api/transactions?limit=8&q=' + encodeURIComponent(q));
    if (id !== SR.seq) return;
    const txs = r.rows.map(t => ({ grp: 'Transactions', html: `<div class="desc">${hl(t.description || t.category || '—', q)}<span class="d2">${fdate(t.date)} · ${hl(t.category || '', q)}${t.details ? ' · ' + hl(t.details, q) : ''}</span></div><div class="amount ${t.net > 0 ? 'in' : ''}">${amt(t)}</div>`, go: () => openTx(t.id) }));
    const all = items.pop();
    if (r.total > txs.length) all.html = `<div class="desc">See all ${r.total.toLocaleString()} matching transactions</div><span class="chev">↵</span>`;
    render(items.concat(txs, r.total ? [all] : []), false);
  } catch (e) { /* keep the instant results */ }
  function render(list, pending) {
    SR.items = list; SR.sel = list.length ? 0 : -1;
    let html = '', last = '';
    list.forEach((it, i) => {
      if (it.grp !== last) { html += `<div class="grp">${it.grp}</div>`; last = it.grp; }
      html += `<div class="it ${i === SR.sel ? 'sel' : ''}" data-i="${i}" role="option">${it.html}</div>`;
    });
    if (!pending && !list.length) html = `<div class="empty-r">Nothing matches “${esc(q)}”.</div>`;
    box.innerHTML = html; box.classList.add('open');
  }
}
function pickSearch(i) {
  const it = SR.items[i]; if (!it) return;
  $('#results').classList.remove('open'); $('#q').blur();
  if (!it.all) $('#q').value = '';
  it.go();
}
function setupSearch() {
  const q = $('#q'), box = $('#results');
  q.addEventListener('input', () => { clearTimeout(SR.t); SR.t = setTimeout(runSearch, 160); });
  q.addEventListener('focus', () => { if (q.value.trim()) runSearch(); });
  q.addEventListener('keydown', e => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault(); if (!SR.items.length) return;
      SR.sel = (SR.sel + (e.key === 'ArrowDown' ? 1 : -1) + SR.items.length) % SR.items.length;
      box.querySelectorAll('.it').forEach(el => el.classList.toggle('sel', +el.dataset.i === SR.sel));
      const el = box.querySelector('.it.sel'); if (el) el.scrollIntoView({ block: 'nearest' });
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (SR.sel >= 0 && box.classList.contains('open')) pickSearch(SR.sel);
      else if (q.value.trim()) { box.classList.remove('open'); goTx({ q: q.value.trim() }); q.blur(); }
    } else if (e.key === 'Escape') { box.classList.remove('open'); q.blur(); }
  });
  box.addEventListener('mousedown', e => { const it = e.target.closest('.it'); if (it) { e.preventDefault(); pickSearch(+it.dataset.i); } });
  document.addEventListener('click', e => { if (!e.target.closest('#search')) box.classList.remove('open'); });
  document.addEventListener('keydown', e => {
    if (e.key === '/' && !TX && !['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement.tagName)) { e.preventDefault(); q.focus(); q.select(); }
  });
}

/* ---------------------------------------------------------------- start */
setupSearch();
loadBoot().then(route).then(() => { if (location.search.includes('add=1')) { history.replaceState(null, '', location.pathname + location.hash); openTx(); } });
