# Agent desktop for the Orrery bridge: Chromium on a virtual display, a VNC view (noVNC) and a DevTools port.
# Built on the user's machine by `npm run bridge -- --desktops on`; never published.
# TODO: pin the base image by digest (FROM debian:trixie-slim@sha256:...): the digest could not be looked up offline.
FROM debian:trixie-slim

RUN apt-get update \
 && apt-get install -y --no-install-recommends chromium xvfb openbox x11vnc novnc websockify python3 fonts-liberation ca-certificates \
 && rm -rf /var/lib/apt/lists/* \
 && useradd --uid 1000 --no-create-home --home-dir /home/agent --shell /usr/sbin/nologin agent \
 && mkdir -p /etc/chromium/policies/managed /opt/desktop

COPY policies.json /etc/chromium/policies/managed/orrery.json
COPY --chmod=755 egress.py gate.py start.sh /opt/desktop/

USER 1000
# noVNC (websockify) on 6080, DevTools on 9223, both behind gate.py. Both are published on 127.0.0.1 only.
EXPOSE 6080 9223
ENTRYPOINT ["/opt/desktop/start.sh"]
