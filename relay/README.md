# Windscribe TLS Relay Edge (Model B)

High-performance Rust TLS forward proxy + upstream proxy chaining edge for `windscribe-panel`.

## Responsibilities
1. Terminates client TLS on port `443` using your wildcard certificate (`*.nodes.yourdomain.com`).
2. Reads client TLS SNI + HTTP `CONNECT` / `Proxy-Authorization: Basic ...`.
3. Authorizes each connection against `${PANEL_INTERNAL_URL}/api/internal/relay/authorize` (enforcing user status, quota, expiry, and Redis sliding-window concurrent IP limits).
4. Chains upstream TLS + HTTP `CONNECT` to the mapped Windscribe node using Master credentials.
5. Meters RX/TX bytes per `(userId, sessionId)` and flushes deltas to `/api/internal/relay/usage`.
6. Listens on internal control port (`9090`) for `POST /kick` to terminate revoked sessions/users immediately.

## Environment Variables
- `RELAY_LISTEN_ADDR` (default `0.0.0.0:443`)
- `RELAY_CONTROL_ADDR` (default `0.0.0.0:9090`)
- `PANEL_INTERNAL_URL` (e.g. `http://panel:3000` or `http://127.0.0.1:3000`)
- `RELAY_SHARED_SECRET` (must match Next.js `RELAY_SHARED_SECRET`)
- `RELAY_TLS_CERT_PATH` (PEM fullchain path, e.g. `/certs/fullchain.pem`)
- `RELAY_TLS_KEY_PATH` (PEM private key path, e.g. `/certs/privkey.pem`)
- `USAGE_FLUSH_INTERVAL_SECS` (default `10`)
