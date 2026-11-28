#!/usr/bin/env bash
# Install the APK, choose phone-only mode, and report what's on screen.
set -x
mkdir -p smoke
APK=$(ls android/app/build/outputs/apk/release/*.apk | head -1)
adb install -r "$APK"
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
texts() {
  adb shell uiautomator dump /sdcard/ui.xml >/dev/null; adb pull /sdcard/ui.xml "smoke/$1.xml" >/dev/null
  python3 -c "import re,sys,html;x=open('smoke/$1.xml',encoding='utf-8').read();t=[html.unescape(a or b) for a,b in re.findall(r'text=\"([^\"]+)\"|content-desc=\"([^\"]+)\"',x)];print('SCREEN $1:',' | '.join(t)[:3000])"
  adb exec-out screencap -p > "smoke/$1.png"
}
texts 01-setup
tap_text "Use on this phone"
sleep 45
texts 02-local-overview
adb shell input tap 540 2280   # roughly the "+" FAB area on a 1080x2400 screen
sleep 3
texts 03-after-tap
adb shell am start -a android.intent.action.VIEW -n ie.flesheatingbug.accounts/.MainActivity >/dev/null
adb shell input keyevent KEYCODE_BACK
sleep 2
adb shell am force-stop ie.flesheatingbug.accounts
adb shell am start -n ie.flesheatingbug.accounts/.MainActivity
sleep 20
texts 04-relaunch
adb logcat -d | grep -iE "python|chromium|AndroidRuntime|accounts|FATAL" | tail -150 > smoke/logcat.txt
echo "----- LOGCAT (filtered) -----"; tail -80 smoke/logcat.txt
exit 0
