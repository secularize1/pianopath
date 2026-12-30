#!/bin/bash
set -eu
cd /root/zhiyin
umask 077
base="https://raw.githubusercontent.com/secularize1/pianopath/${1:?commit}/deploy/altare"
test -x /root/ngrok
curl -fsSL "$base/restore-ngrok.sh" -o restore-ngrok.sh.next
curl -fsSL "$base/api.py" -o update.py
bash -n restore-ngrok.sh.next
python3 -m py_compile update.py
PIANO_ALTARE_UPGRADE=1 python3 update.py --upgrade
mv restore-ngrok.sh.next restore-ngrok.sh
bash restore-ngrok.sh
hook='bash /root/zhiyin/restore-ngrok.sh >>/root/zhiyin/restore.log 2>&1 </dev/null &'
if ! grep -Fqx "$hook" /root/.bashrc; then
    printf '\n%s\n' "$hook" >> /root/.bashrc
fi
curl -fsS -X OPTIONS -H 'Origin: https://secularize1.github.io' -H 'Access-Control-Request-Method: GET' -H 'Access-Control-Request-Headers: ngrok-skip-browser-warning' -D - http://127.0.0.1:8787/health | grep -i '^Access-Control-Allow-Headers:.*ngrok-skip-browser-warning'
echo 'PianoPath ready'
