#!/usr/bin/env bash
# Install the APK, choose phone-only mode, and report what's on screen.
set -x
mkdir -p smoke
APK=$(ls android/app/build/outputs/apk/release/*.apk | head -1)
adb install -r "$APK"
adb shell pm grant ie.flesheatingbug.accounts android.permission.POST_NOTIFICATIONS
adb logcat -c
adb shell am start -n ie.flesheatingbug.accounts/.MainActivity
sleep 8
tap_text() {
  adb shell uiautomator dump /sdcard/ui.xml >/dev/null; adb pull /sdcard/ui.xml smoke/ui.xml >/dev/null
  python3 - "$1" <<'PY'
import re, sys, subprocess
xml = open('smoke/ui.xml', encoding='utf-8').read()
for m in re.finditer(r'<node [^>]*>', xml):
    n = m.group(0)
    if f'text="{sys.argv[1]}"' in n or f'content-desc="{sys.argv[1]}"' in n:
        a, b, c, d = map(int, re.search(r'bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"', n).groups())
        subprocess.run(['adb', 'shell', 'input', 'tap', str((a + c) // 2), str((b + d) // 2)])
        print('tapped', sys.argv[1]); break
else:
    print('NOT FOUND', sys.argv[1])
PY
}
page() {  # run JS in the app's WebView via DevTools and print the result
  PID=$(adb shell pidof ie.flesheatingbug.accounts | tr -d '\r')
  adb forward tcp:9222 localabstract:webview_devtools_remote_$PID >/dev/null
  python3 - "$1" <<'PY'
import json, sys, urllib.request, websocket
tabs = json.load(urllib.request.urlopen('http://127.0.0.1:9222/json'))
page = next((t for t in tabs if t.get('type') == 'page'), None)
if not page: print('NO PAGE', tabs); sys.exit()
ws = websocket.create_connection(page['webSocketDebuggerUrl'], timeout=60, suppress_origin=True)
ws.send(json.dumps({'id': 1, 'method': 'Runtime.evaluate', 'params': {'expression': sys.argv[1], 'awaitPromise': True, 'returnByValue': True}}))
while True:
    r = json.loads(ws.recv())
    if r.get('id') == 1: break
print('PAGE:', json.dumps(r.get('result', {}).get('result', {}).get('value', r))[:4000])
PY
}
texts() {
  adb shell uiautomator dump /sdcard/ui.xml >/dev/null; adb pull /sdcard/ui.xml "smoke/$1.xml" >/dev/null
  python3 -c "import re,sys,html;x=open('smoke/$1.xml',encoding='utf-8').read();t=[html.unescape(a or b) for a,b in re.findall(r'text=\"([^\"]+)\"|content-desc=\"([^\"]+)\"',x)];print('SCREEN $1:',' | '.join(t)[:3000])"
  adb exec-out screencap -p > "smoke/$1.png"
}
texts 01-setup
tap_text "Use on this phone"
sleep 45
texts 02-local-overview
page "location.href + ' || ' + document.body.innerText.slice(0, 1500)"
page "fetch('/api/bootstrap').then(r => r.status + ' ' + r.headers.get('content-type')).catch(e => 'ERR ' + e)"
page "fetch('/api/transactions', {method:'POST', headers:{'Content-Type':'application/json','X-Requested-With':'accounts'}, body: JSON.stringify({date:'2026-11-28', category:'Food', description:'SmokeTest', entries:[{account_id:1, amount:-1}]})}).then(r => r.status + ' ' + r.headers.get('content-type')).then(x => x).catch(e => 'ERR ' + e)"
page "fetch('/api/accounts', {method:'POST', headers:{'Content-Type':'application/json','X-Requested-With':'accounts'}, body: JSON.stringify({name:'Wallet', opening_balance: 50})}).then(r => r.text()).catch(e => 'ERR ' + e)"
page "fetch('/api/transactions', {method:'POST', headers:{'Content-Type':'application/json','X-Requested-With':'accounts'}, body: JSON.stringify({date:'2026-11-28', category:'Food', description:'SmokeTest', entries:[{account_id:1, amount:-1}]})}).then(r => r.text()).catch(e => 'ERR ' + e)"
page "(async () => { location.hash = '#/transactions'; await new Promise(r => setTimeout(r, 2500)); return document.body.innerText.slice(0, 800); })()"
page "(async () => { location.hash = '#/analysis'; await new Promise(r => setTimeout(r, 2500)); return document.body.innerText.slice(0, 600); })()"
page "(async () => { const fd = new FormData(); fd.append('file', new Blob(['junk']), 'x.db'); const r = await fetch('/api/restore', {method:'POST', body: fd, headers:{'X-Requested-With':'accounts'}}); return r.status + ' ' + await r.text(); })()"
DUE=$(date -d '-29 days' +%F)
page "fetch('/api/transactions', {method:'POST', headers:{'Content-Type':'application/json','X-Requested-With':'accounts'}, body: JSON.stringify({date:'$DUE', category:'Phone', description:'Gomo', repeat:'Monthly', entries:[{account_id:1, amount:-9.99}]})}).then(r => r.text())"
page "fetch('/api/notifications').then(r => r.text())"
page "(AccountsApp.checkNow(), 'checkNow called')"
sleep 4
echo "NOTIFICATIONS:"; adb shell dumpsys notification --noredact | grep -E "android.title=|android.text=" | grep -iv "android.title=null" | head -10
page "(async () => { location.hash = '#/settings'; await new Promise(r => setTimeout(r, 2500)); const t = document.body.innerText; return ['Reminders','App lock','App updates','Version'].map(k => k + ':' + t.includes(k)).join(' ') + ' | ' + JSON.parse(AccountsApp.updateInfo()).build; })()"
adb shell uiautomator dump /sdcard/ui.xml >/dev/null; adb pull /sdcard/ui.xml smoke/ui2.xml >/dev/null
python3 -c "import re;x=open('smoke/ui2.xml',encoding='utf-8').read();print('WEBVIEW BOUNDS', re.findall(r'class=\"android.webkit.WebView\"[^>]*bounds=\"([^\"]+)\"', x)[:2])"
adb shell am start -a ie.flesheatingbug.accounts.ADD -n ie.flesheatingbug.accounts/.MainActivity >/dev/null
sleep 3
page "document.getElementById('txModal').classList.contains('open') ? 'ADD MODAL OPEN' : 'modal closed'"
adb shell am start -a ie.flesheatingbug.accounts.SETTINGS -n ie.flesheatingbug.accounts/.MainActivity >/dev/null
sleep 3
texts 05-appsettings
adb shell input keyevent KEYCODE_BACK
texts 03-after
adb shell am force-stop ie.flesheatingbug.accounts
adb shell am start -n ie.flesheatingbug.accounts/.MainActivity
sleep 20
adb shell dumpsys activity activities | grep -iE "ResumedActivity|topResumed" | head -3
texts 04-relaunch
page "document.body.innerText.slice(0, 600)"
PID=$(adb shell pidof ie.flesheatingbug.accounts | tr -d '\r')
adb logcat -d | grep -E " E |FATAL|AccountsApp|python.std|chromium.*CONSOLE" | grep -vE "ResourceWarning|tracemalloc" | tail -120 > smoke/logcat.txt
echo "----- LOGCAT (filtered) -----"; tail -80 smoke/logcat.txt
exit 0
