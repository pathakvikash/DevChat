#!/bin/sh
# Starts everything one agent desktop needs. Runs as uid 1000 on a read-only root; /tmp and /home/agent are tmpfs.
set -eu
export HOME=/home/agent DISPLAY=:99
mkdir -p "$HOME/Downloads"
umask 077
# x11vnc reads the per-desktop password from a file, so it never shows in `ps`.
printf '%s' "${VNC_PASSWORD:?}" > /tmp/vncpass
unset VNC_PASSWORD
umask 022

Xvfb :99 -screen 0 1280x800x24 -nolisten tcp &
i=0; while [ ! -S /tmp/.X11-unix/X99 ] && [ $i -lt 50 ]; do sleep 0.1; i=$((i+1)); done
openbox &
x11vnc -display :99 -rfbport 5900 -localhost -forever -shared -passwdfile /tmp/vncpass -quiet &
websockify --web=/usr/share/novnc 6080 127.0.0.1:5900 &
python3 /opt/desktop/egress.py &
# Chromium's DevTools port listens on loopback only; socat makes it reachable through the published port.
socat TCP-LISTEN:9223,fork,reuseaddr,bind=0.0.0.0 TCP:127.0.0.1:9222 &

# --no-sandbox: the container drops all capabilities, so Chromium's own sandbox cannot start; the container is the sandbox.
# <-loopback> sends loopback addresses through the proxy too, where egress.py refuses them.
# No --remote-allow-origins: web pages cannot drive the DevTools port.
chromium --no-sandbox --no-first-run --no-default-browser-check --disable-gpu --disable-dev-shm-usage \
  --user-data-dir="$(mktemp -d /tmp/profile.XXXXXX)" \
  --proxy-server=http://127.0.0.1:3128 --proxy-bypass-list='<-loopback>' \
  --remote-debugging-port=9222 --window-position=0,0 --window-size=1280,800 about:blank &

# If any piece dies the desktop is useless: exit so Docker (--rm) removes it.
wait -n
exit 1
