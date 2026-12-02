use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
use rustls::pki_types::{CertificateDer, PrivateKeyDer, ServerName};
use rustls::{ClientConfig, RootCertStore, ServerConfig};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs::File;
use std::io::BufReader;
use std::net::SocketAddr;
use std::pin::Pin;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::task::{Context, Poll};
use std::time::Duration;
use tokio::io::{AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt, ReadBuf};
use tokio::net::{TcpListener, TcpStream};
use tokio_rustls::{TlsAcceptor, TlsConnector};
use tokio_util::sync::CancellationToken;

#[derive(Clone)]
struct RelayConfig {
    listen_addr: String,
    control_addr: String,
    panel_internal_url: String,
    relay_shared_secret: String,
    tls_cert_path: String,
    tls_key_path: String,
    flush_interval_secs: u64,
}

impl RelayConfig {
    fn from_env() -> Result<Self, String> {
        let listen_addr =
            std::env::var("RELAY_LISTEN_ADDR").unwrap_or_else(|_| "0.0.0.0:443".to_string());
        let control_addr =
            std::env::var("RELAY_CONTROL_ADDR").unwrap_or_else(|_| "0.0.0.0:9090".to_string());
        let panel_internal_url = std::env::var("PANEL_INTERNAL_URL")
            .unwrap_or_else(|_| "http://127.0.0.1:3000".to_string())
            .trim_end_matches('/')
            .to_string();
        let relay_shared_secret = std::env::var("RELAY_SHARED_SECRET")
            .map_err(|_| "RELAY_SHARED_SECRET environment variable is required".to_string())?;
        let tls_cert_path = std::env::var("RELAY_TLS_CERT_PATH")
            .unwrap_or_else(|_| "/certs/fullchain.pem".to_string());
        let tls_key_path = std::env::var("RELAY_TLS_KEY_PATH")
            .unwrap_or_else(|_| "/certs/privkey.pem".to_string());
        let flush_interval_secs = std::env::var("USAGE_FLUSH_INTERVAL_SECS")
            .ok()
            .and_then(|s| s.parse::<u64>().ok())
            .unwrap_or(10)
            .max(2);

        Ok(Self {
            listen_addr,
            control_addr,
            panel_internal_url,
            relay_shared_secret,
            tls_cert_path,
            tls_key_path,
            flush_interval_secs,
        })
    }
}

#[derive(Default)]
struct ActiveRegistry {
    next_conn_id: AtomicU64,
    conns: Mutex<HashMap<u64, ActiveConnEntry>>,
}

struct ActiveConnEntry {
    session_id: String,
    user_id: String,
    token: CancellationToken,
}

impl ActiveRegistry {
    fn register(&self, session_id: String, user_id: String) -> (u64, CancellationToken) {
        let id = self.next_conn_id.fetch_add(1, Ordering::Relaxed) + 1;
        let token = CancellationToken::new();
        if let Ok(mut guard) = self.conns.lock() {
            guard.insert(
                id,
                ActiveConnEntry {
                    session_id,
                    user_id,
                    token: token.clone(),
                },
            );
        }
        (id, token)
    }

    fn unregister(&self, conn_id: u64) {
        if let Ok(mut guard) = self.conns.lock() {
            guard.remove(&conn_id);
        }
    }

    fn kick(&self, session_ids: &[String], user_ids: &[String]) -> usize {
        let mut kicked = 0usize;
        if let Ok(guard) = self.conns.lock() {
            for entry in guard.values() {
                if session_ids.iter().any(|s| s == &entry.session_id)
                    || user_ids.iter().any(|u| u == &entry.user_id)
                {
                    entry.token.cancel();
                    kicked += 1;
                }
            }
        }
        kicked
    }
}

struct RegistryGuard {
    registry: Arc<ActiveRegistry>,
    conn_id: u64,
}

impl Drop for RegistryGuard {
    fn drop(&mut self) {
        self.registry.unregister(self.conn_id);
    }
}

#[derive(Default)]
struct UsageAccumulator {
    deltas: Mutex<HashMap<(String, String), AtomicU64>>,
}

impl UsageAccumulator {
    fn add_bytes(&self, user_id: &str, session_id: &str, bytes: u64) {
        if bytes == 0 {
            return;
        }
        if let Ok(mut guard) = self.deltas.lock() {
            let key = (user_id.to_string(), session_id.to_string());
            let counter = guard.entry(key).or_insert_with(|| AtomicU64::new(0));
            counter.fetch_add(bytes, Ordering::Relaxed);
        }
    }

    fn drain_entries(&self) -> Vec<UsageEntry> {
        let mut out = Vec::new();
        if let Ok(mut guard) = self.deltas.lock() {
            for ((user_id, session_id), counter) in guard.drain() {
                let bytes = counter.into_inner();
                if bytes > 0 {
                    out.push(UsageEntry {
                        user_id,
                        session_id,
                        bytes,
                    });
                }
            }
        }
        out
    }
}

struct MeteredStream<S> {
    inner: S,
    user_id: String,
    session_id: String,
    usage: Arc<UsageAccumulator>,
}

impl<S: AsyncRead + Unpin> AsyncRead for MeteredStream<S> {
    fn poll_read(
        mut self: Pin<&mut Self>,
        cx: &mut Context<'_>,
        buf: &mut ReadBuf<'_>,
    ) -> Poll<std::io::Result<()>> {
        let before = buf.filled().len();
        let poll = Pin::new(&mut self.inner).poll_read(cx, buf);
        if let Poll::Ready(Ok(())) = &poll {
            let delta = buf.filled().len().saturating_sub(before) as u64;
            self.usage.add_bytes(&self.user_id, &self.session_id, delta);
        }
        poll
    }
}

impl<S: AsyncWrite + Unpin> AsyncWrite for MeteredStream<S> {
    fn poll_write(
        mut self: Pin<&mut Self>,
        cx: &mut Context<'_>,
        buf: &[u8],
    ) -> Poll<std::io::Result<usize>> {
        let poll = Pin::new(&mut self.inner).poll_write(cx, buf);
        if let Poll::Ready(Ok(n)) = &poll {
            self.usage
                .add_bytes(&self.user_id, &self.session_id, *n as u64);
        }
        poll
    }

    fn poll_flush(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<std::io::Result<()>> {
        Pin::new(&mut self.inner).poll_flush(cx)
    }

    fn poll_shutdown(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<std::io::Result<()>> {
        Pin::new(&mut self.inner).poll_shutdown(cx)
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct AuthorizeRequest {
    tunnel_username: String,
    tunnel_password: String,
    relay_hostname: String,
    client_ip: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct AuthorizeResponse {
    allowed: bool,
    code: Option<u16>,
    reason: Option<String>,
    session_id: Option<String>,
    user_id: Option<String>,
    upstream_hostname: Option<String>,
    upstream_port: Option<u16>,
    upstream_username: Option<String>,
    upstream_password: Option<String>,
}

#[derive(Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
struct UsageEntry {
    user_id: String,
    session_id: String,
    bytes: u64,
}

#[derive(Serialize)]
struct UsageBatchRequest {
    entries: Vec<UsageEntry>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct UsageBatchResponse {
    #[serde(default)]
    revoked_session_ids: Vec<String>,
    #[serde(default)]
    blocked_user_ids: Vec<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct KickRequest {
    #[serde(default)]
    session_ids: Vec<String>,
    #[serde(default)]
    user_ids: Vec<String>,
}

#[derive(Clone)]
struct AppContext {
    cfg: RelayConfig,
    upstream_tls: TlsConnector,
    registry: Arc<ActiveRegistry>,
    usage: Arc<UsageAccumulator>,
}

fn parse_panel_url(base_url: &str, path: &str) -> Result<(bool, String, u16, String), String> {
    let trimmed = base_url.trim().trim_end_matches('/');
    let (use_tls, rest) = if let Some(r) = trimmed.strip_prefix("https://") {
        (true, r)
    } else if let Some(r) = trimmed.strip_prefix("http://") {
        (false, r)
    } else {
        return Err(format!("Unsupported PANEL_INTERNAL_URL scheme: '{base_url}'"));
    };

    let (authority, prefix) = match rest.find('/') {
        Some(idx) => (&rest[..idx], rest[idx..].trim_end_matches('/')),
        None => (rest, ""),
    };

    let (host, port) = if authority.starts_with('[') {
        if let Some((h, p)) = authority.rsplit_once("]:") {
            (
                h.trim_start_matches('[').to_string(),
                p.parse::<u16>().map_err(|_| "Invalid port in PANEL_INTERNAL_URL")?,
            )
        } else {
            (
                authority.trim_matches(|c| c == '[' || c == ']').to_string(),
                if use_tls { 443 } else { 80 },
            )
        }
    } else if let Some((h, p)) = authority.rsplit_once(':') {
        (
            h.to_string(),
            p.parse::<u16>().map_err(|_| "Invalid port in PANEL_INTERNAL_URL")?,
        )
    } else {
        (authority.to_string(), if use_tls { 443 } else { 80 })
    };

    if host.is_empty() {
        return Err("Empty host in PANEL_INTERNAL_URL".to_string());
    }

    let suffix = path.trim_start_matches('/');
    let req_path = if prefix.is_empty() {
        format!("/{suffix}")
    } else {
        format!("{prefix}/{suffix}")
    };

    Ok((use_tls, host, port, req_path))
}

fn decode_chunked_body(raw: &[u8]) -> Result<Vec<u8>, String> {
    let mut out = Vec::new();
    let mut pos = 0usize;
    while pos < raw.len() {
        let Some(rel_end) = raw[pos..].windows(2).position(|w| w == b"\r\n") else {
            return Err("Malformed chunked HTTP response".to_string());
        };
        let size_line = std::str::from_utf8(&raw[pos..pos + rel_end])
            .map_err(|_| "Invalid UTF-8 chunk size".to_string())?;
        let size_hex = size_line.split(';').next().unwrap_or("").trim();
        let chunk_len = usize::from_str_radix(size_hex, 16)
            .map_err(|_| format!("Invalid chunk hex length '{size_hex}'"))?;
        pos += rel_end + 2;
        if chunk_len == 0 {
            return Ok(out);
        }
        if pos + chunk_len > raw.len() {
            return Err("Truncated chunked body".to_string());
        }
        out.extend_from_slice(&raw[pos..pos + chunk_len]);
        pos += chunk_len;
        if raw.get(pos..pos + 2) != Some(b"\r\n") {
            return Err("Missing CRLF after chunk".to_string());
        }
        pos += 2;
    }
    Ok(out)
}

async fn send_http_post<S: AsyncRead + AsyncWrite + Unpin>(
    mut stream: S,
    req_bytes: &[u8],
) -> Result<Vec<u8>, String> {
    stream
        .write_all(req_bytes)
        .await
        .map_err(|e| format!("Failed writing HTTP request: {e}"))?;
    stream
        .flush()
        .await
        .map_err(|e| format!("Failed flushing HTTP request: {e}"))?;

    let mut raw = Vec::with_capacity(4096);
    tokio::time::timeout(Duration::from_secs(5), stream.read_to_end(&mut raw))
        .await
        .map_err(|_| "Timed out reading panel HTTP response".to_string())?
        .map_err(|e| format!("Failed reading panel HTTP response: {e}"))?;

    let header_end =
        find_header_end(&raw).ok_or_else(|| "Malformed HTTP response from panel".to_string())?;
    let head = String::from_utf8_lossy(&raw[..header_end]).to_ascii_lowercase();
    let body = &raw[header_end..];
    if head.contains("transfer-encoding: chunked") {
        decode_chunked_body(body)
    } else {
        Ok(body.to_vec())
    }
}

async fn post_panel_json<TReq: Serialize, TResp: for<'de> Deserialize<'de>>(
    base_url: &str,
    path: &str,
    secret: &str,
    body: &TReq,
    tls_connector: &TlsConnector,
) -> Result<TResp, String> {
    let (use_tls, host, port, req_path) = parse_panel_url(base_url, path)?;
    let json_bytes = serde_json::to_vec(body).map_err(|e| format!("JSON encode error: {e}"))?;
    let host_header = if (use_tls && port == 443) || (!use_tls && port == 80) {
        host.clone()
    } else {
        format!("{host}:{port}")
    };

    let req = format!(
        "POST {req_path} HTTP/1.1\r\nHost: {host_header}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nx-relay-secret: {secret}\r\nConnection: close\r\n\r\n",
        json_bytes.len()
    );
    let mut req_bytes = req.into_bytes();
    req_bytes.extend_from_slice(&json_bytes);

    let tcp = tokio::time::timeout(
        Duration::from_secs(5),
        TcpStream::connect((host.as_str(), port)),
    )
    .await
    .map_err(|_| format!("Timed out connecting to panel {host}:{port}"))?
    .map_err(|e| format!("Failed connecting to panel {host}:{port}: {e}"))?;

    let resp_body = if use_tls {
        let sni = ServerName::try_from(host.clone())
            .map_err(|_| format!("Invalid panel TLS host '{host}'"))?;
        let tls = tokio::time::timeout(Duration::from_secs(5), tls_connector.connect(sni, tcp))
            .await
            .map_err(|_| "Panel TLS handshake timed out".to_string())?
            .map_err(|e| format!("Panel TLS handshake failed: {e}"))?;
        send_http_post(tls, &req_bytes).await?
    } else {
        send_http_post(tcp, &req_bytes).await?
    };

    serde_json::from_slice::<TResp>(&resp_body)
        .map_err(|e| format!("Invalid JSON from panel {req_path}: {e}"))
}

fn ensure_rustls_provider() {
    static INIT: std::sync::Once = std::sync::Once::new();
    INIT.call_once(|| {
        let _ = rustls::crypto::ring::default_provider().install_default();
    });
}

fn build_upstream_tls_connector() -> TlsConnector {
    ensure_rustls_provider();
    let mut roots = RootCertStore::empty();
    roots.extend(webpki_roots::TLS_SERVER_ROOTS.iter().cloned());
    let mut cfg = ClientConfig::builder()
        .with_root_certificates(roots)
        .with_no_client_auth();
    cfg.alpn_protocols = vec![b"http/1.1".to_vec()];
    TlsConnector::from(Arc::new(cfg))
}

fn load_server_tls_acceptor(cert_path: &str, key_path: &str) -> Result<TlsAcceptor, String> {
    ensure_rustls_provider();
    let cert_file = File::open(cert_path)
        .map_err(|e| format!("Failed opening TLS cert '{cert_path}': {e}"))?;
    let mut cert_reader = BufReader::new(cert_file);
    let certs: Vec<CertificateDer<'static>> = rustls_pemfile::certs(&mut cert_reader)
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| format!("Failed parsing TLS certs: {e}"))?;
    if certs.is_empty() {
        return Err(format!("No certificates found in '{cert_path}'"));
    }

    let key_file =
        File::open(key_path).map_err(|e| format!("Failed opening TLS key '{key_path}': {e}"))?;
    let mut key_reader = BufReader::new(key_file);
    let key: PrivateKeyDer<'static> = rustls_pemfile::private_key(&mut key_reader)
        .map_err(|e| format!("Failed parsing TLS private key: {e}"))?
        .ok_or_else(|| format!("No private key found in '{key_path}'"))?;

    let mut server_cfg = ServerConfig::builder()
        .with_no_client_auth()
        .with_single_cert(certs, key)
        .map_err(|e| format!("Failed building rustls ServerConfig: {e}"))?;
    server_cfg.alpn_protocols = vec![b"http/1.1".to_vec()];

    Ok(TlsAcceptor::from(Arc::new(server_cfg)))
}

#[derive(Debug, PartialEq, Eq)]
enum ParsedProxyRequest {
    Connect {
        target: String,
        proxy_auth_basic: Option<String>,
        leftover: Vec<u8>,
    },
    Forward {
        target: String,
        proxy_auth_basic: Option<String>,
        rewritten_head: Vec<u8>,
        leftover: Vec<u8>,
    },
}

fn find_header_end(buf: &[u8]) -> Option<usize> {
    buf.windows(4)
        .position(|w| w == b"\r\n\r\n")
        .map(|pos| pos + 4)
}

fn ensure_port(host: &str, default_port: u16) -> String {
    let h = host.trim();
    if h.starts_with('[') {
        if h.contains("]:") {
            return h.to_string();
        }
        return format!("{h}:{default_port}");
    }
    if let Some((_addr, port)) = h.rsplit_once(':') {
        if port.parse::<u16>().is_ok() {
            return h.to_string();
        }
    }
    format!("{h}:{default_port}")
}

fn decode_basic_auth(header_val: &str) -> Option<(String, String)> {
    let trimmed = header_val.trim();
    let encoded = trimmed
        .strip_prefix("Basic ")
        .or_else(|| trimmed.strip_prefix("basic "))?
        .trim();
    let decoded = BASE64.decode(encoded).ok()?;
    let text = String::from_utf8(decoded).ok()?;
    let (user, pass) = text.split_once(':')?;
    Some((user.to_string(), pass.to_string()))
}

fn parse_proxy_request(raw: &[u8]) -> Result<ParsedProxyRequest, String> {
    let end = find_header_end(raw).ok_or_else(|| "Incomplete HTTP headers".to_string())?;
    let head =
        std::str::from_utf8(&raw[..end]).map_err(|_| "Non-UTF8 HTTP headers".to_string())?;
    let leftover = raw[end..].to_vec();

    let mut lines = head.split("\r\n");
    let req_line = lines.next().ok_or_else(|| "Missing request line".to_string())?;
    let mut parts = req_line.split_whitespace();
    let method = parts.next().ok_or_else(|| "Missing HTTP method".to_string())?;
    let uri = parts.next().ok_or_else(|| "Missing HTTP target".to_string())?;
    let version = parts.next().unwrap_or("HTTP/1.1");

    let mut proxy_auth_basic: Option<String> = None;
    let mut host_header: Option<String> = None;
    let mut rest_headers = Vec::new();

    for line in lines {
        if line.is_empty() {
            continue;
        }
        if let Some((k, v)) = line.split_once(':') {
            let key_lower = k.trim().to_ascii_lowercase();
            if key_lower == "proxy-authorization" {
                proxy_auth_basic = Some(v.trim().to_string());
                continue;
            }
            if key_lower == "proxy-connection" {
                continue;
            }
            if key_lower == "host" {
                host_header = Some(v.trim().to_string());
            }
        }
        rest_headers.push(line);
    }

    if method.eq_ignore_ascii_case("CONNECT") {
        let target = ensure_port(uri, 443);
        return Ok(ParsedProxyRequest::Connect {
            target,
            proxy_auth_basic,
            leftover,
        });
    }

    let (target_host, path_part) = if let Some(stripped) = uri.strip_prefix("http://") {
        let (h, p) = match stripped.find('/') {
            Some(idx) => (&stripped[..idx], &stripped[idx..]),
            None => (stripped, "/"),
        };
        (ensure_port(h, 80), p.to_string())
    } else {
        let h = host_header.ok_or_else(|| "Missing Host header for HTTP request".to_string())?;
        (ensure_port(&h, 80), uri.to_string())
    };

    let mut rewritten = format!("{method} {path_part} {version}\r\n");
    for h in rest_headers {
        rewritten.push_str(h);
        rewritten.push_str("\r\n");
    }
    rewritten.push_str("Connection: close\r\n\r\n");

    Ok(ParsedProxyRequest::Forward {
        target: target_host,
        proxy_auth_basic,
        rewritten_head: rewritten.into_bytes(),
        leftover,
    })
}

async fn read_until_headers<S: AsyncRead + Unpin>(
    stream: &mut S,
    max_bytes: usize,
) -> Result<Vec<u8>, String> {
    let mut buf = Vec::with_capacity(1024);
    let mut chunk = [0u8; 1024];
    loop {
        let n = stream
            .read(&mut chunk)
            .await
            .map_err(|e| format!("Read error: {e}"))?;
        if n == 0 {
            return Err("Unexpected EOF reading headers".into());
        }
        buf.extend_from_slice(&chunk[..n]);
        if find_header_end(&buf).is_some() {
            return Ok(buf);
        }
        if buf.len() > max_bytes {
            return Err("Headers exceed maximum buffer size".into());
        }
    }
}

async fn authorize_with_panel(
    ctx: &AppContext,
    tunnel_username: String,
    tunnel_password: String,
    relay_hostname: String,
    client_ip: String,
) -> Result<AuthorizeResponse, String> {
    let payload = AuthorizeRequest {
        tunnel_username,
        tunnel_password,
        relay_hostname,
        client_ip,
    };
    post_panel_json(
        &ctx.cfg.panel_internal_url,
        "/api/internal/relay/authorize",
        &ctx.cfg.relay_shared_secret,
        &payload,
        &ctx.upstream_tls,
    )
    .await
}

async fn connect_upstream_windscribe(
    ctx: &AppContext,
    upstream_host: &str,
    upstream_port: u16,
    upstream_user: &str,
    upstream_pass: &str,
    target: &str,
) -> Result<(tokio_rustls::client::TlsStream<TcpStream>, Vec<u8>), String> {
    let remote_addr = format!("{upstream_host}:{upstream_port}");
    let tcp = tokio::time::timeout(Duration::from_secs(10), TcpStream::connect(&remote_addr))
        .await
        .map_err(|_| format!("Timed out connecting to {remote_addr}"))?
        .map_err(|e| format!("TCP connect to {remote_addr} failed: {e}"))?;
    let _ = tcp.set_nodelay(true);

    let sni = ServerName::try_from(upstream_host.to_string())
        .map_err(|_| format!("Invalid upstream SNI '{upstream_host}'"))?;
    let mut tls = tokio::time::timeout(
        Duration::from_secs(10),
        ctx.upstream_tls.connect(sni, tcp),
    )
    .await
    .map_err(|_| format!("Upstream TLS handshake timed out ({remote_addr})"))?
    .map_err(|e| format!("Upstream TLS handshake failed: {e}"))?;

    let raw_auth = format!("{upstream_user}:{upstream_pass}");
    let auth_header = format!("Basic {}", BASE64.encode(raw_auth.as_bytes()));
    let req = format!(
        "CONNECT {target} HTTP/1.1\r\nHost: {target}\r\nProxy-Authorization: {auth_header}\r\nProxy-Connection: keep-alive\r\n\r\n"
    );
    tls.write_all(req.as_bytes())
        .await
        .map_err(|e| format!("Failed writing upstream CONNECT: {e}"))?;

    let resp_buf = read_until_headers(&mut tls, 8192).await?;
    let header_end = find_header_end(&resp_buf).ok_or("Missing upstream CONNECT header end")?;
    let status_line = std::str::from_utf8(&resp_buf[..header_end])
        .unwrap_or("")
        .lines()
        .next()
        .unwrap_or("")
        .trim()
        .to_string();

    if !status_line.contains(" 200") {
        return Err(format!("Upstream rejected {target}: {status_line}"));
    }

    Ok((tls, resp_buf[header_end..].to_vec()))
}

async fn send_proxy_rejection<W: AsyncWrite + Unpin>(stream: &mut W, code: u16, reason: &str) {
    let msg = if code == 407 {
        "HTTP/1.1 407 Proxy Authentication Required\r\nProxy-Authenticate: Basic realm=\"Windscribe Relay\"\r\nConnection: close\r\n\r\n"
    } else if code == 403 {
        "HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n"
    } else {
        "HTTP/1.1 502 Bad Gateway\r\nConnection: close\r\n\r\n"
    };
    let _ = stream.write_all(msg.as_bytes()).await;
    let _ = stream.shutdown().await;
    if !reason.is_empty() {
        eprintln!("[relay] rejected ({code}): {reason}");
    }
}

async fn handle_tls_client(
    tcp: TcpStream,
    peer: SocketAddr,
    acceptor: TlsAcceptor,
    ctx: Arc<AppContext>,
) {
    let _ = tcp.set_nodelay(true);
    let mut tls = match tokio::time::timeout(Duration::from_secs(10), acceptor.accept(tcp)).await {
        Ok(Ok(stream)) => stream,
        Ok(Err(e)) => {
            eprintln!("[relay] TLS accept failed from {peer}: {e}");
            return;
        }
        Err(_) => {
            eprintln!("[relay] TLS accept timed out from {peer}");
            return;
        }
    };

    let relay_hostname = tls
        .get_ref()
        .1
        .server_name()
        .map(|s| s.to_string())
        .unwrap_or_default();
    if relay_hostname.is_empty() {
        send_proxy_rejection(&mut tls, 403, "Missing TLS SNI").await;
        return;
    }

    let raw_req = match read_until_headers(&mut tls, 16384).await {
        Ok(b) => b,
        Err(e) => {
            eprintln!("[relay] header read failed from {peer}: {e}");
            return;
        }
    };

    let parsed = match parse_proxy_request(&raw_req) {
        Ok(p) => p,
        Err(e) => {
            send_proxy_rejection(&mut tls, 400, &e).await;
            return;
        }
    };

    let (target, auth_header, initial_client_payload, is_connect) = match parsed {
        ParsedProxyRequest::Connect {
            target,
            proxy_auth_basic,
            leftover,
        } => (target, proxy_auth_basic, leftover, true),
        ParsedProxyRequest::Forward {
            target,
            proxy_auth_basic,
            rewritten_head,
            mut leftover,
        } => {
            let mut combined = rewritten_head;
            combined.append(&mut leftover);
            (target, proxy_auth_basic, combined, false)
        }
    };

    let Some((tunnel_user, tunnel_pass)) = auth_header.as_deref().and_then(decode_basic_auth)
    else {
        send_proxy_rejection(&mut tls, 407, "Missing Proxy-Authorization Basic header").await;
        return;
    };

    let authz = match authorize_with_panel(
        &ctx,
        tunnel_user,
        tunnel_pass,
        relay_hostname,
        peer.ip().to_string(),
    )
    .await
    {
        Ok(r) => r,
        Err(e) => {
            send_proxy_rejection(&mut tls, 502, &e).await;
            return;
        }
    };

    if !authz.allowed {
        send_proxy_rejection(
            &mut tls,
            authz.code.unwrap_or(407),
            authz.reason.as_deref().unwrap_or("Denied by panel"),
        )
        .await;
        return;
    }

    let (
        Some(session_id),
        Some(user_id),
        Some(upstream_host),
        Some(upstream_user),
        Some(upstream_pass),
    ) = (
        authz.session_id,
        authz.user_id,
        authz.upstream_hostname,
        authz.upstream_username,
        authz.upstream_password,
    )
    else {
        send_proxy_rejection(&mut tls, 502, "Incomplete authorize response from panel").await;
        return;
    };
    let upstream_port = authz.upstream_port.unwrap_or(443);

    let (conn_id, cancel_token) = ctx.registry.register(session_id.clone(), user_id.clone());
    let _guard = RegistryGuard {
        registry: Arc::clone(&ctx.registry),
        conn_id,
    };

    let (upstream_tls, upstream_leftover) = match connect_upstream_windscribe(
        &ctx,
        &upstream_host,
        upstream_port,
        &upstream_user,
        &upstream_pass,
        &target,
    )
    .await
    {
        Ok(res) => res,
        Err(e) => {
            send_proxy_rejection(&mut tls, 502, &e).await;
            return;
        }
    };

    if is_connect {
        if tls
            .write_all(b"HTTP/1.1 200 Connection Established\r\n\r\n")
            .await
            .is_err()
        {
            return;
        }
    }

    let mut metered = MeteredStream {
        inner: upstream_tls,
        user_id,
        session_id,
        usage: Arc::clone(&ctx.usage),
    };

    if !initial_client_payload.is_empty() && metered.write_all(&initial_client_payload).await.is_err()
    {
        return;
    }
    if !upstream_leftover.is_empty() && tls.write_all(&upstream_leftover).await.is_err() {
        return;
    }

    tokio::select! {
        _ = cancel_token.cancelled() => {
            let _ = tls.shutdown().await;
        }
        _ = tokio::io::copy_bidirectional(&mut tls, &mut metered) => {}
    }
}

async fn handle_control_connection(mut stream: TcpStream, ctx: Arc<AppContext>) {
    let Ok(raw) = read_until_headers(&mut stream, 16384).await else {
        return;
    };
    let Some(header_end) = find_header_end(&raw) else {
        return;
    };
    let head = String::from_utf8_lossy(&raw[..header_end]);
    let mut lines = head.split("\r\n");
    let req_line = lines.next().unwrap_or("");
    let mut parts = req_line.split_whitespace();
    let method = parts.next().unwrap_or("");
    let path = parts.next().unwrap_or("");

    if method == "GET" && path == "/health" {
        let _ = stream
            .write_all(b"HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nConnection: close\r\n\r\n{\"status\":\"ok\"}")
            .await;
        return;
    }

    let mut content_len: usize = 0;
    let mut provided_secret = String::new();
    for line in lines {
        if let Some((k, v)) = line.split_once(':') {
            let kl = k.trim().to_ascii_lowercase();
            if kl == "content-length" {
                content_len = v.trim().parse::<usize>().unwrap_or(0);
            } else if kl == "x-relay-secret" {
                provided_secret = v.trim().to_string();
            }
        }
    }

    if provided_secret != ctx.cfg.relay_shared_secret {
        let _ = stream
            .write_all(b"HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n")
            .await;
        return;
    }

    if method == "POST" && path == "/kick" {
        let mut body = raw[header_end..].to_vec();
        while body.len() < content_len && body.len() < 1024 * 64 {
            let mut chunk = vec![0u8; (content_len - body.len()).min(4096)];
            match stream.read(&mut chunk).await {
                Ok(0) | Err(_) => break,
                Ok(n) => body.extend_from_slice(&chunk[..n]),
            }
        }
        let Ok(parsed) = serde_json::from_slice::<KickRequest>(&body) else {
            let _ = stream
                .write_all(b"HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n")
                .await;
            return;
        };
        let kicked = ctx.registry.kick(&parsed.session_ids, &parsed.user_ids);
        let resp_body = format!("{{\"kicked\":{kicked}}}");
        let resp = format!(
            "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
            resp_body.len(),
            resp_body
        );
        let _ = stream.write_all(resp.as_bytes()).await;
        return;
    }

    let _ = stream
        .write_all(b"HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n")
        .await;
}

async fn run_usage_flusher(ctx: Arc<AppContext>) {
    let mut interval = tokio::time::interval(Duration::from_secs(ctx.cfg.flush_interval_secs));
    loop {
        interval.tick().await;
        let entries = ctx.usage.drain_entries();
        if entries.is_empty() {
            continue;
        }
        let payload = UsageBatchRequest { entries };
        match post_panel_json::<UsageBatchRequest, UsageBatchResponse>(
            &ctx.cfg.panel_internal_url,
            "/api/internal/relay/usage",
            &ctx.cfg.relay_shared_secret,
            &payload,
            &ctx.upstream_tls,
        )
        .await
        {
            Ok(parsed) => {
                if !parsed.revoked_session_ids.is_empty()
                    || !parsed.blocked_user_ids.is_empty()
                {
                    ctx.registry
                        .kick(&parsed.revoked_session_ids, &parsed.blocked_user_ids);
                }
            }
            Err(e) => {
                eprintln!("[relay] usage flush error: {e}");
            }
        }
    }
}

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let cfg = RelayConfig::from_env()?;
    let acceptor = load_server_tls_acceptor(&cfg.tls_cert_path, &cfg.tls_key_path)?;

    let ctx = Arc::new(AppContext {
        cfg: cfg.clone(),
        upstream_tls: build_upstream_tls_connector(),
        registry: Arc::new(ActiveRegistry::default()),
        usage: Arc::new(UsageAccumulator::default()),
    });

    let proxy_listener = TcpListener::bind(&cfg.listen_addr).await?;
    let control_listener = TcpListener::bind(&cfg.control_addr).await?;
    println!(
        "[relay] TLS Proxy listening on {} | Control on {} | Panel {}",
        cfg.listen_addr, cfg.control_addr, cfg.panel_internal_url
    );

    let flusher_ctx = Arc::clone(&ctx);
    tokio::spawn(async move {
        run_usage_flusher(flusher_ctx).await;
    });

    let ctrl_ctx = Arc::clone(&ctx);
    tokio::spawn(async move {
        loop {
            if let Ok((stream, _)) = control_listener.accept().await {
                let c = Arc::clone(&ctrl_ctx);
                tokio::spawn(async move {
                    handle_control_connection(stream, c).await;
                });
            }
        }
    });

    loop {
        let (stream, peer) = proxy_listener.accept().await?;
        let acc = acceptor.clone();
        let c = Arc::clone(&ctx);
        tokio::spawn(async move {
            handle_tls_client(stream, peer, acc, c).await;
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_connect_with_basic_auth() {
        let req = b"CONNECT example.com:443 HTTP/1.1\r\nHost: example.com:443\r\nProxy-Authorization: Basic dXNlcjpwYXNz\r\n\r\n";
        assert_eq!(
            parse_proxy_request(req).unwrap(),
            ParsedProxyRequest::Connect {
                target: "example.com:443".to_string(),
                proxy_auth_basic: Some("Basic dXNlcjpwYXNz".to_string()),
                leftover: Vec::new(),
            }
        );
    }

    #[test]
    fn parses_plain_http_and_strips_proxy_headers() {
        let req = b"GET http://example.org/hello HTTP/1.1\r\nHost: example.org\r\nProxy-Authorization: Basic dXNlcjpwYXNz\r\nProxy-Connection: keep-alive\r\n\r\n";
        match parse_proxy_request(req).unwrap() {
            ParsedProxyRequest::Forward {
                target,
                proxy_auth_basic,
                rewritten_head,
                leftover,
            } => {
                assert_eq!(target, "example.org:80");
                assert_eq!(proxy_auth_basic, Some("Basic dXNlcjpwYXNz".to_string()));
                let head = String::from_utf8(rewritten_head).unwrap();
                assert!(head.starts_with("GET /hello HTTP/1.1\r\n"));
                assert!(!head.contains("Proxy-Authorization"));
                assert!(!head.contains("Proxy-Connection"));
                assert!(leftover.is_empty());
            }
            other => panic!("unexpected variant: {other:?}"),
        }
    }

    #[test]
    fn decodes_basic_auth_credentials() {
        let decoded = decode_basic_auth("Basic dV8xMjM6c2VjcmV0");
        assert_eq!(decoded, Some(("u_123".to_string(), "secret".to_string())));
        assert_eq!(decode_basic_auth("Bearer abc"), None);
    }

    #[test]
    fn usage_accumulator_aggregates_and_drains() {
        let acc = UsageAccumulator::default();
        acc.add_bytes("u1", "s1", 1024);
        acc.add_bytes("u1", "s1", 2048);
        acc.add_bytes("u2", "s2", 512);

        let mut drained = acc.drain_entries();
        drained.sort_by(|a, b| a.user_id.cmp(&b.user_id));
        assert_eq!(
            drained,
            vec![
                UsageEntry {
                    user_id: "u1".to_string(),
                    session_id: "s1".to_string(),
                    bytes: 3072
                },
                UsageEntry {
                    user_id: "u2".to_string(),
                    session_id: "s2".to_string(),
                    bytes: 512
                }
            ]
        );
        assert!(acc.drain_entries().is_empty());
    }

    #[test]
    fn active_registry_kicks_matching_sessions_and_users() {
        let reg = ActiveRegistry::default();
        let (id1, tok1) = reg.register("sess_1".to_string(), "user_1".to_string());
        let (_id2, tok2) = reg.register("sess_2".to_string(), "user_2".to_string());
        let (_id3, tok3) = reg.register("sess_3".to_string(), "user_1".to_string());

        let kicked = reg.kick(&["sess_2".to_string()], &["user_1".to_string()]);
        assert_eq!(kicked, 3);
        assert!(tok1.is_cancelled());
        assert!(tok2.is_cancelled());
        assert!(tok3.is_cancelled());

        reg.unregister(id1);
    }

    #[test]
    fn parses_panel_urls_and_chunked_bodies() {
        assert_eq!(
            parse_panel_url("http://panel:3000", "/api/internal/relay/authorize").unwrap(),
            (
                false,
                "panel".to_string(),
                3000,
                "/api/internal/relay/authorize".to_string()
            )
        );
        assert_eq!(
            parse_panel_url("https://api.example.com/", "api/internal/relay/usage").unwrap(),
            (
                true,
                "api.example.com".to_string(),
                443,
                "/api/internal/relay/usage".to_string()
            )
        );
        assert_eq!(
            parse_panel_url("http://127.0.0.1", "/test").unwrap(),
            (false, "127.0.0.1".to_string(), 80, "/test".to_string())
        );

        let chunked = b"5\r\nhello\r\n6\r\n world\r\n0\r\n\r\n";
        assert_eq!(decode_chunked_body(chunked).unwrap(), b"hello world");
    }
}
