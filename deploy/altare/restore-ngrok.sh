#!/bin/bash
set -eu
cd /root/zhiyin
exec 9>.ngrok-start.lock
flock -n 9 || exit 0
python3 api.py --resume 9>&-
url=https://appear-panhandle-eggbeater.ngrok-free.dev
active() {
    curl -fsS --max-time 3 http://127.0.0.1:4040/api/tunnels 2>/dev/null |
        python3 -c 'import json,sys
data=json.loads(sys.stdin.read() or "{}")
sys.exit(not any(t["public_url"]==sys.argv[1] and t["config"]["addr"].endswith(":8787") for t in data["tunnels"]))' "$url" 2>/dev/null
}
if ! active; then
    if curl -fsS --max-time 3 http://127.0.0.1:4040/api/tunnels >/dev/null 2>&1; then
        echo "Check existing tunnels on port 4040"
        exit 1
    fi
    nohup /root/ngrok http 8787 --url="$url" --log=stdout --inspect=false 9>&- >>/root/ngrok.log 2>&1 </dev/null &
    for _ in {1..15}; do
        sleep 1
        active && break
    done
    active || { echo 'Check /root/ngrok.log'; exit 1; }
fi
echo "Tunnel ready: $url"
