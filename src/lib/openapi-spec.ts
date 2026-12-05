export function buildOpenApiSpec(serverUrl: string) {
  return {
    openapi: "3.0.3",
    info: {
      title: "NeoVPN Panel — Control Plane & Admin API",
      version: "0.2.0",
      description: [
        "OpenAPI 3.0 specification for NeoVPN desktop/Android clients (`MrFarhann/neovpn`), the standalone Telegram bot (`laksaeid/neo_bot`), and the companion Rust TLS Relay Edge.",
        "",
        "### Client Connection Flow (5 Steps)",
        "1. `POST /AuthToken/login` with `{ username, password }` -> receives temporary `secure_token` (`data.token`).",
        "2. `POST /Session` with `{ username, password, session_type_id: 2, secure_token }` -> receives `session_auth_hash`, `is_premium`, `loc_hash`, `traffic_used`, `traffic_max`.",
        "3. `GET /assets/serverlist/chrome/{is_premium}/{loc_hash}` (or `GET /serverlist/chrome/{is_premium}/{loc_hash}`) -> receives locations, datacenters, and hostnames (relay hostnames in Model B, upstream Windscribe hostnames in Model A).",
        "4. `GET /ServerCredentials` with `Authorization: Bearer <session_auth_hash>` -> receives **Base64-encoded** `{ username, password }` for proxy tunneling.",
        "5. Open a **TLS** connection to `<hostname>:443` (with SNI = `<hostname>`), then send `CONNECT <target>:443 HTTP/1.1` with `Proxy-Authorization: Basic base64(decodedUser:decodedPass)`.",
        "",
        "### Account Hash One-Field Login",
        "- Sub-users with an `accountHash` can sign in by sending `username = accountHash` and `password = accountHash` to `/AuthToken/login` and `/Session`.",
        "",
        "### Error Envelope & Error Codes",
        "Control Plane errors always return HTTP `200` JSON with `{ data: null, errorCode, errorMessage, errorDescription }` so `windscribe-tauri` stops domain failover immediately:",
        "- `701`: Expired or invalid temporary auth token",
        "- `702`: Session revoked or expired (force disconnect & re-login)",
        "- `1337`: Missing `Authorization: Bearer` or `secure_token`",
        "- `1338`: Invalid credentials or disabled account",
        "- `1339`: Subscription expired",
        "- `1345`: Traffic quota exceeded",
        "- `1350`: Maximum concurrent device limit reached",
      ].join("\n"),
    },
    servers: [
      {
        url: serverUrl,
        description: "Current Panel & Control Plane Server",
      },
    ],
    tags: [
      {
        name: "Client Control Plane (Windscribe MV3)",
        description:
          "Endpoints consumed by windscribe-tauri and Windscribe MV3-compatible clients. Set this server's base URL in Settings -> Custom API Domain.",
      },
      {
        name: "Admin API",
        description:
          "Panel management APIs authenticated by the ws_admin_session HTTP-only cookie.",
      },
      {
        name: "Internal Relay Edge (Model B)",
        description:
          "Server-to-server endpoints called by the Rust TLS Relay Edge using x-relay-secret.",
      },
      {
        name: "Operations",
        description: "Healthcheck and scheduled synchronization endpoints.",
      },
    ],
    components: {
      securitySchemes: {
        SessionBearer: {
          type: "http",
          scheme: "bearer",
          description: "Client session_auth_hash returned by POST /Session",
        },
        AdminCookie: {
          type: "apiKey",
          in: "cookie",
          name: "ws_admin_session",
          description: "Admin session cookie set by POST /api/admin/auth/login",
        },
        RelaySecret: {
          type: "apiKey",
          in: "header",
          name: "x-relay-secret",
          description: "Shared secret matching RELAY_SHARED_SECRET",
        },
        CronBearer: {
          type: "http",
          scheme: "bearer",
          description: "Bearer token matching CRON_SECRET",
        },
      },
      schemas: {
        ApiErrorEnvelope: {
          type: "object",
          properties: {
            data: { nullable: true, example: null },
            errorCode: { type: "integer", example: 1338 },
            errorMessage: { type: "string", example: "Invalid credentials." },
            errorDescription: { type: "string", example: "" },
          },
        },
        AuthTokenRequest: {
          type: "object",
          required: ["username", "password"],
          properties: {
            username: { type: "string", example: "ali_user1" },
            password: { type: "string", example: "secret123" },
          },
        },
        AuthTokenData: {
          type: "object",
          properties: {
            token: { type: "string", example: "tok_9f8e7d6c5b4a..." },
            expires_at: { type: "integer", example: 1796000120 },
          },
        },
        SessionLoginRequest: {
          type: "object",
          required: ["username", "password", "secure_token"],
          properties: {
            username: { type: "string", example: "ali_user1" },
            password: { type: "string", example: "secret123" },
            session_type_id: { type: "integer", example: 2 },
            secure_token: { type: "string", example: "tok_9f8e7d6c5b4a..." },
            secure_token_sig: {
              type: "string",
              description: "Optional SHA-256 signature verified by Windscribe MV3 clients",
            },
          },
        },
        SessionData: {
          type: "object",
          properties: {
            username: { type: "string", example: "ali_user1" },
            user_id: { type: "string", example: "cm..." },
            email: { type: "string", nullable: true, example: null },
            email_status: { type: "integer", example: 1 },
            is_premium: { type: "integer", enum: [0, 1], example: 1 },
            status: { type: "integer", enum: [0, 1], example: 1 },
            traffic_used: { type: "integer", example: 52428800 },
            traffic_max: {
              type: "integer",
              description: "-1 means unlimited",
              example: 53687091200,
            },
            expires_at: { type: "string", format: "date-time", nullable: true },
            expires_at_ts: { type: "integer", nullable: true, example: 1796800000 },
            remaining_days: { type: "integer", nullable: true, example: 10 },
            remaining_seconds: { type: "integer", nullable: true, example: 864000 },
            max_devices: { type: "integer", example: 2 },
            active_devices: { type: "integer", example: 1 },
            loc_hash: { type: "string", example: "sync_a1b2c3d4e5f6" },
            loc_rev: { type: "integer", example: 4 },
            alc: { type: "array", items: { type: "string" }, example: [] },
            session_auth_hash: { type: "string", example: "sess_1a2b3c4d..." },
          },
        },
        SessionUsageRequest: {
          type: "object",
          properties: {
            rx_bytes_delta: { type: "integer", minimum: 0, example: 1048576 },
            tx_bytes_delta: { type: "integer", minimum: 0, example: 262144 },
            bytes_delta: { type: "integer", minimum: 0 },
          },
        },
        Host: {
          type: "object",
          properties: {
            hostname: { type: "string", example: "de-frankfurt-101-1.nodes.yourdomain.com" },
            weight: { type: "number", example: 100 },
            health: { type: "number", example: 94 },
          },
        },
        DataCenter: {
          type: "object",
          properties: {
            id: { type: "integer", example: 101 },
            city: { type: "string", example: "Frankfurt" },
            nick: { type: "string", example: "Castle" },
            pro: { type: "integer", enum: [0, 1], example: 1 },
            gps: { type: "string", example: "50.11,8.68" },
            health: { type: "number", example: 94 },
            hosts: { type: "array", items: { $ref: "#/components/schemas/Host" } },
          },
        },
        Location: {
          type: "object",
          properties: {
            id: { type: "integer", example: 1 },
            name: { type: "string", example: "Germany" },
            country_code: { type: "string", example: "DE" },
            short_name: { type: "string", example: "DE" },
            status: { type: "integer", example: 1 },
            premium_only: { type: "integer", example: 0 },
            p2p: { type: "integer", example: 1 },
            groups: { type: "array", items: { $ref: "#/components/schemas/DataCenter" } },
          },
        },
        ServerCredentialsData: {
          type: "object",
          description: "Base64-encoded proxy Basic Auth credentials",
          properties: {
            username: { type: "string", example: "dV8xMjM0NTY3OF9hYmNk" },
            password: { type: "string", example: "dHVubmVsX3NlY3JldA==" },
          },
        },
        BestLocationData: {
          type: "object",
          properties: {
            country_code: { type: "string", example: "DE" },
            location_name: { type: "string", example: "Germany" },
            short_name: { type: "string", example: "DE" },
            city: { type: "string", example: "Frankfurt" },
            dc_id: { type: "integer", example: 101 },
            hostname: { type: "string", example: "de-frankfurt-101-1.nodes.yourdomain.com" },
          },
        },
        RelayAuthorizeRequest: {
          type: "object",
          required: ["tunnelUsername", "tunnelPassword", "relayHostname"],
          properties: {
            tunnelUsername: { type: "string" },
            tunnelPassword: { type: "string" },
            relayHostname: { type: "string" },
            clientIp: { type: "string", example: "203.0.113.10" },
          },
        },
        RelayAuthorizeResponse: {
          type: "object",
          properties: {
            allowed: { type: "boolean" },
            code: { type: "integer" },
            reason: { type: "string" },
            sessionId: { type: "string" },
            userId: { type: "string" },
            upstreamHostname: { type: "string" },
            upstreamPort: { type: "integer", example: 443 },
            upstreamUsername: { type: "string" },
            upstreamPassword: { type: "string" },
          },
        },
        RelayUsageRequest: {
          type: "object",
          required: ["entries"],
          properties: {
            entries: {
              type: "array",
              items: {
                type: "object",
                required: ["userId", "sessionId", "bytes"],
                properties: {
                  userId: { type: "string" },
                  sessionId: { type: "string" },
                  bytes: { type: "integer", minimum: 0 },
                },
              },
            },
          },
        },
        RelayUsageResponse: {
          type: "object",
          properties: {
            revokedSessionIds: { type: "array", items: { type: "string" } },
            blockedUserIds: { type: "array", items: { type: "string" } },
          },
        },
        HealthResponse: {
          type: "object",
          properties: {
            status: { type: "string", enum: ["ok", "degraded"] },
            postgres: { type: "string", enum: ["ok", "error"] },
            redis: { type: "string", enum: ["ok", "unavailable"] },
            timestamp: { type: "string", format: "date-time" },
          },
        },
        SubUserCreateRequest: {
          type: "object",
          required: ["username", "password"],
          properties: {
            username: { type: "string", example: "ali_vip" },
            password: { type: "string", example: "Pass1234!" },
            generateAccountHash: { type: "boolean", default: true },
            accountHash: { type: "string" },
            maxDevices: { type: "integer", default: 2, minimum: 1, maximum: 100 },
            trafficMaxGb: { type: "number", default: -1, description: "-1 for unlimited" },
            expiresDays: { type: "integer", nullable: true, example: 30 },
            isPremium: { type: "boolean", default: true },
            note: { type: "string" },
          },
        },
        SubUserBulkRequest: {
          type: "object",
          required: ["prefix", "count"],
          properties: {
            prefix: { type: "string", example: "vip" },
            count: { type: "integer", minimum: 1, maximum: 100, example: 10 },
            maxDevices: { type: "integer", default: 2 },
            trafficMaxGb: { type: "number", default: -1 },
            expiresDays: { type: "integer", nullable: true, example: 30 },
            isPremium: { type: "boolean", default: true },
          },
        },
        SystemConfig: {
          type: "object",
          properties: {
            id: { type: "string", example: "default" },
            dataPlaneMode: { type: "string", enum: ["relay", "direct"] },
            relayBaseDomain: { type: "string", example: "nodes.yourdomain.com" },
            relayPort: { type: "integer", example: 443 },
            maxDevicesPolicy: { type: "string", enum: ["strict", "evict_oldest"] },
            locHash: { type: "string" },
            locRev: { type: "integer" },
            autoSyncMinutes: { type: "integer", example: 10 },
          },
        },
      },
    },
    paths: {
      "/AuthToken/login": {
        post: {
          tags: ["Client Control Plane (Windscribe MV3)"],
          summary: "Step 1: Obtain single-use secure_token",
          description:
            "Validates sub-user credentials (or Account Hash) and returns a 120-second single-use `token` to pass as `secure_token` in `POST /Session`.",
          parameters: [
            { name: "platform", in: "query", schema: { type: "string", example: "chrome" } },
            { name: "time", in: "query", schema: { type: "string" } },
            { name: "client_auth_hash", in: "query", schema: { type: "string" } },
          ],
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/AuthTokenRequest" },
              },
            },
          },
          responses: {
            "200": {
              description: "Success envelope with token or ApiErrorEnvelope",
              content: {
                "application/json": {
                  schema: {
                    type: "object",
                    properties: {
                      data: { $ref: "#/components/schemas/AuthTokenData" },
                    },
                  },
                },
              },
            },
          },
        },
      },
      "/Session": {
        post: {
          tags: ["Client Control Plane (Windscribe MV3)"],
          summary: "Step 2: Create client session (Login)",
          description:
            "Consumes `secure_token`, enforces user eligibility and `maxDevices` policy, and returns `SessionData` including `session_auth_hash` and `loc_hash`.",
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/SessionLoginRequest" },
              },
            },
          },
          responses: {
            "200": {
              description: "Session created or ApiErrorEnvelope",
              content: {
                "application/json": {
                  schema: {
                    type: "object",
                    properties: {
                      data: { $ref: "#/components/schemas/SessionData" },
                    },
                  },
                },
              },
            },
          },
        },
        get: {
          tags: ["Client Control Plane (Windscribe MV3)"],
          summary: "Refresh session status & traffic usage",
          security: [{ SessionBearer: [] }],
          responses: {
            "200": {
              description: "Current SessionData (always includes session_auth_hash and loc_hash)",
              content: {
                "application/json": {
                  schema: {
                    type: "object",
                    properties: {
                      data: { $ref: "#/components/schemas/SessionData" },
                    },
                  },
                },
              },
            },
          },
        },
        delete: {
          tags: ["Client Control Plane (Windscribe MV3)"],
          summary: "Logout & revoke current session",
          description: "Marks the session revoked and kicks active connections on the Rust relay.",
          security: [{ SessionBearer: [] }],
          responses: {
            "200": {
              description: "Revoked",
              content: {
                "application/json": {
                  schema: { type: "object", properties: { data: { type: "object" } } },
                },
              },
            },
          },
        },
      },
      "/Session/usage": {
        post: {
          tags: ["Client Control Plane (Windscribe MV3)"],
          summary: "Step 6: Report client session usage delta & refresh subscription",
          description:
            "Called periodically (~10s) and before disconnect by `windscribe-tauri`. In `direct` (Model A) mode, atomically increments `traffic_used` and enforces quota/expiry/device limits. In `relay` (Model B) mode, skips incrementing `traffic_used` (avoiding double counting) and returns fresh `SessionData`.",
          security: [{ SessionBearer: [] }],
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/SessionUsageRequest" },
              },
            },
          },
          responses: {
            "200": {
              description: "Updated SessionData with latest traffic_used & remaining_days, or ApiErrorEnvelope",
              content: {
                "application/json": {
                  schema: {
                    type: "object",
                    properties: {
                      data: { $ref: "#/components/schemas/SessionData" },
                    },
                  },
                },
              },
            },
          },
        },
      },
      "/assets/serverlist/chrome/{is_premium}/{loc_hash}": {
        get: {
          tags: ["Client Control Plane (Windscribe MV3)"],
          summary: "Step 3a: Fetch server locations (custom URL prefix)",
          description:
            "Called by `windscribe-tauri` when Custom API Domain includes `http://` or `https://`.",
          parameters: [
            { name: "is_premium", in: "path", required: true, schema: { type: "string", enum: ["0", "1"] } },
            { name: "loc_hash", in: "path", required: true, schema: { type: "string" } },
          ],
          responses: {
            "200": {
              description: "Array of enabled Location groups",
              content: {
                "application/json": {
                  schema: {
                    type: "object",
                    properties: {
                      data: { type: "array", items: { $ref: "#/components/schemas/Location" } },
                    },
                  },
                },
              },
            },
          },
        },
      },
      "/serverlist/chrome/{is_premium}/{loc_hash}": {
        get: {
          tags: ["Client Control Plane (Windscribe MV3)"],
          summary: "Step 3b: Fetch server locations (assets subdomain alias)",
          parameters: [
            { name: "is_premium", in: "path", required: true, schema: { type: "string", enum: ["0", "1"] } },
            { name: "loc_hash", in: "path", required: true, schema: { type: "string" } },
          ],
          responses: {
            "200": {
              description: "Array of enabled Location groups",
              content: {
                "application/json": {
                  schema: {
                    type: "object",
                    properties: {
                      data: { type: "array", items: { $ref: "#/components/schemas/Location" } },
                    },
                  },
                },
              },
            },
          },
        },
      },
      "/ServerCredentials": {
        get: {
          tags: ["Client Control Plane (Windscribe MV3)"],
          summary: "Step 4: Fetch Base64-encoded proxy tunnel credentials",
          description:
            "Returns per-session relay credentials in `relay` mode, or decrypted master proxy credentials in `direct` mode. Both fields are Base64-encoded.",
          security: [{ SessionBearer: [] }],
          responses: {
            "200": {
              description: "Base64 proxy credentials",
              content: {
                "application/json": {
                  schema: {
                    type: "object",
                    properties: {
                      data: { $ref: "#/components/schemas/ServerCredentialsData" },
                    },
                  },
                },
              },
            },
          },
        },
      },
      "/BestLocation": {
        get: {
          tags: ["Client Control Plane (Windscribe MV3)"],
          summary: "Get highest-health enabled datacenter",
          responses: {
            "200": {
              description: "Best datacenter",
              content: {
                "application/json": {
                  schema: {
                    type: "object",
                    properties: {
                      data: { $ref: "#/components/schemas/BestLocationData" },
                    },
                  },
                },
              },
            },
          },
        },
      },
      "/api/health": {
        get: {
          tags: ["Operations"],
          summary: "Service health check (Postgres & Redis)",
          responses: {
            "200": {
              description: "Healthy",
              content: {
                "application/json": {
                  schema: { $ref: "#/components/schemas/HealthResponse" },
                },
              },
            },
            "503": { description: "Database degraded" },
          },
        },
      },
      "/api/cron/sync": {
        post: {
          tags: ["Operations"],
          summary: "Sync all active Windscribe Master accounts",
          security: [{ CronBearer: [] }],
          responses: {
            "200": { description: "Per-account sync results" },
            "401": { description: "Invalid CRON_SECRET" },
          },
        },
      },
      "/api/internal/relay/authorize": {
        post: {
          tags: ["Internal Relay Edge (Model B)"],
          summary: "Authorize incoming relay TLS CONNECT tunnel",
          security: [{ RelaySecret: [] }],
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/RelayAuthorizeRequest" },
              },
            },
          },
          responses: {
            "200": {
              description: "Authorization decision + upstream master credentials",
              content: {
                "application/json": {
                  schema: { $ref: "#/components/schemas/RelayAuthorizeResponse" },
                },
              },
            },
            "401": { description: "Invalid x-relay-secret" },
          },
        },
      },
      "/api/internal/relay/usage": {
        post: {
          tags: ["Internal Relay Edge (Model B)"],
          summary: "Flush metered traffic bytes & receive revoked/blocked IDs",
          security: [{ RelaySecret: [] }],
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/RelayUsageRequest" },
              },
            },
          },
          responses: {
            "200": {
              description: "Usage recorded",
              content: {
                "application/json": {
                  schema: { $ref: "#/components/schemas/RelayUsageResponse" },
                },
              },
            },
            "401": { description: "Invalid x-relay-secret" },
          },
        },
      },
      "/api/admin/auth/login": {
        post: {
          tags: ["Admin API"],
          summary: "Admin sign in (sets ws_admin_session cookie)",
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/AuthTokenRequest" },
              },
            },
          },
          responses: {
            "200": { description: "Authenticated" },
            "401": { description: "Invalid credentials" },
          },
        },
      },
      "/api/admin/auth/logout": {
        post: {
          tags: ["Admin API"],
          summary: "Admin sign out",
          responses: { "200": { description: "Logged out" } },
        },
      },
      "/api/admin/auth/me": {
        get: {
          tags: ["Admin API"],
          summary: "Get current authenticated admin",
          security: [{ AdminCookie: [] }],
          responses: { "200": { description: "Current admin profile" } },
        },
      },
      "/api/admin/dashboard": {
        get: {
          tags: ["Admin API"],
          summary: "Dashboard KPIs, master health, and recent sessions",
          security: [{ AdminCookie: [] }],
          responses: { "200": { description: "Dashboard summary" } },
        },
      },
      "/api/admin/master": {
        get: {
          tags: ["Admin API"],
          summary: "List Windscribe Master accounts",
          security: [{ AdminCookie: [] }],
          responses: { "200": { description: "Master accounts list" } },
        },
        post: {
          tags: ["Admin API"],
          summary: "Connect Master Windscribe account (login or session_hash)",
          security: [{ AdminCookie: [] }],
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  description:
                    "Either { mode: 'login', label, username, password, twoFa? } or { mode: 'session_hash', label, sessionAuthHash }",
                },
              },
            },
          },
          responses: { "200": { description: "Connected or CAPTCHA challenge" } },
        },
      },
      "/api/admin/master/complete-login": {
        post: {
          tags: ["Admin API"],
          summary: "Complete Master login after solving slider CAPTCHA",
          security: [{ AdminCookie: [] }],
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  required: [
                    "label",
                    "username",
                    "password",
                    "secureToken",
                    "captchaSolution",
                    "captchaTrail",
                  ],
                  properties: {
                    label: { type: "string" },
                    username: { type: "string" },
                    password: { type: "string" },
                    secureToken: { type: "string" },
                    twoFa: { type: "string" },
                    captchaSolution: { type: "integer" },
                    captchaTrail: {
                      type: "object",
                      properties: {
                        x: { type: "array", items: { type: "integer" } },
                        y: { type: "array", items: { type: "integer" } },
                      },
                    },
                    workingApi: { type: "string" },
                  },
                },
              },
            },
          },
          responses: { "200": { description: "Connected & synced" } },
        },
      },
      "/api/admin/master/{id}": {
        patch: {
          tags: ["Admin API"],
          summary: "Update Master account label/status",
          security: [{ AdminCookie: [] }],
          parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
          responses: { "200": { description: "Updated" } },
        },
        delete: {
          tags: ["Admin API"],
          summary: "Delete Master account and its synced nodes",
          security: [{ AdminCookie: [] }],
          parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
          responses: { "200": { description: "Deleted" } },
        },
      },
      "/api/admin/master/{id}/sync": {
        post: {
          tags: ["Admin API"],
          summary: "Manually sync serverlist & proxy credentials for a Master account",
          security: [{ AdminCookie: [] }],
          parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
          responses: { "200": { description: "Sync result" } },
        },
      },
      "/api/admin/users": {
        get: {
          tags: ["Admin API"],
          summary: "List/search sub-users",
          security: [{ AdminCookie: [] }],
          parameters: [
            { name: "q", in: "query", schema: { type: "string" } },
            { name: "status", in: "query", schema: { type: "string", enum: ["0", "1"] } },
          ],
          responses: { "200": { description: "Users list" } },
        },
        post: {
          tags: ["Admin API"],
          summary: "Create a sub-user",
          security: [{ AdminCookie: [] }],
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/SubUserCreateRequest" },
              },
            },
          },
          responses: { "200": { description: "Created user" } },
        },
      },
      "/api/admin/users/bulk": {
        post: {
          tags: ["Admin API"],
          summary: "Bulk generate N sub-users",
          security: [{ AdminCookie: [] }],
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/SubUserBulkRequest" },
              },
            },
          },
          responses: { "200": { description: "Generated credentials list" } },
        },
      },
      "/api/admin/users/{id}": {
        patch: {
          tags: ["Admin API"],
          summary: "Update sub-user (disabling kicks active relay sessions)",
          security: [{ AdminCookie: [] }],
          parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
          responses: { "200": { description: "Updated" } },
        },
        delete: {
          tags: ["Admin API"],
          summary: "Delete sub-user and kick active sessions",
          security: [{ AdminCookie: [] }],
          parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
          responses: { "200": { description: "Deleted" } },
        },
      },
      "/api/admin/users/{id}/reset-traffic": {
        post: {
          tags: ["Admin API"],
          summary: "Reset sub-user traffic counter to 0",
          security: [{ AdminCookie: [] }],
          parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
          responses: { "200": { description: "Reset" } },
        },
      },
      "/api/admin/sessions": {
        get: {
          tags: ["Admin API"],
          summary: "List active/revoked user sessions with Redis online IPs",
          security: [{ AdminCookie: [] }],
          parameters: [
            { name: "includeRevoked", in: "query", schema: { type: "string", enum: ["0", "1"] } },
          ],
          responses: { "200": { description: "Sessions list" } },
        },
      },
      "/api/admin/sessions/{id}/revoke": {
        post: {
          tags: ["Admin API"],
          summary: "Revoke session and immediately kick from Rust relay",
          security: [{ AdminCookie: [] }],
          parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
          responses: { "200": { description: "Revoked" } },
        },
      },
      "/api/admin/nodes": {
        get: {
          tags: ["Admin API"],
          summary: "List synced Windscribe nodes",
          security: [{ AdminCookie: [] }],
          parameters: [
            { name: "q", in: "query", schema: { type: "string" } },
            { name: "country", in: "query", schema: { type: "string" } },
          ],
          responses: { "200": { description: "Nodes list" } },
        },
        patch: {
          tags: ["Admin API"],
          summary: "Enable/disable a single node or an entire country",
          security: [{ AdminCookie: [] }],
          responses: { "200": { description: "Updated" } },
        },
      },
      "/api/admin/settings": {
        get: {
          tags: ["Admin API"],
          summary: "Get SystemConfig (Data Plane mode, relay domain, device policy)",
          security: [{ AdminCookie: [] }],
          responses: {
            "200": {
              description: "Current SystemConfig",
              content: {
                "application/json": {
                  schema: {
                    type: "object",
                    properties: { config: { $ref: "#/components/schemas/SystemConfig" } },
                  },
                },
              },
            },
          },
        },
        patch: {
          tags: ["Admin API"],
          summary: "Update SystemConfig and rebuild relay hostnames if domain changed",
          security: [{ AdminCookie: [] }],
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/SystemConfig" },
              },
            },
          },
          responses: { "200": { description: "Updated SystemConfig" } },
        },
      },
      "/api/admin/bot": {
        get: {
          tags: ["Admin API"],
          summary: "Get Telegram Bot configuration & 12-tier pricing matrix",
          security: [{ AdminCookie: [] }],
          responses: { "200": { description: "Bot config + pricing matrix" } },
        },
        patch: {
          tags: ["Admin API"],
          summary:
            "Update Telegram Bot token, card details, admin IDs, base price, referral reward & min top-up",
          security: [{ AdminCookie: [] }],
          responses: { "200": { description: "Updated bot config" } },
        },
      },
      "/api/admin/payments": {
        get: {
          tags: ["Admin API"],
          summary: "List card-to-card payment orders",
          security: [{ AdminCookie: [] }],
          parameters: [
            { name: "status", in: "query", schema: { type: "string" } },
          ],
          responses: { "200": { description: "Payment orders + revenue stats" } },
        },
      },
      "/api/admin/payments/{id}/approve": {
        post: {
          tags: ["Admin API"],
          summary: "Approve payment order, provision/renew VPN user, and notify customer",
          security: [{ AdminCookie: [] }],
          parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
          responses: { "200": { description: "Approved" } },
        },
      },
      "/api/admin/payments/{id}/reject": {
        post: {
          tags: ["Admin API"],
          summary: "Reject payment order with reason and notify customer",
          security: [{ AdminCookie: [] }],
          parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
          responses: { "200": { description: "Rejected" } },
        },
      },
      "/api/admin/payments/{id}/refund": {
        post: {
          tags: ["Admin API"],
          summary:
            "Refund an approved payment order (credit wallet, optionally roll back subscription, notify user)",
          security: [{ AdminCookie: [] }],
          parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
          requestBody: {
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    reason: { type: "string" },
                    creditWallet: { type: "boolean", default: true },
                    revokeSubscription: { type: "boolean", default: false },
                  },
                },
              },
            },
          },
          responses: { "200": { description: "Refunded" } },
        },
      },
      "/api/admin/payments/{id}/receipt": {
        get: {
          tags: ["Admin API"],
          summary: "Stream Telegram receipt photo for admin inspection",
          security: [{ AdminCookie: [] }],
          parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
          responses: { "200": { description: "Receipt image" } },
        },
      },
      "/api/admin/releases": {
        get: {
          tags: ["Admin API"],
          summary: "Get uploaded Android/Windows NeoVPN release manifest",
          security: [{ AdminCookie: [] }],
          responses: { "200": { description: "Releases manifest" } },
        },
      },
      "/api/admin/releases/upload": {
        post: {
          tags: ["Admin API"],
          summary: "Upload Android APK or Windows installer and auto-update bot download URL",
          security: [{ AdminCookie: [] }],
          responses: { "200": { description: "Uploaded release entry" } },
        },
      },
      "/api/releases/latest": {
        get: {
          tags: ["Operations"],
          summary: "Public latest Android & Windows NeoVPN download metadata",
          responses: { "200": { description: "Latest download URLs & checksums" } },
        },
      },
      "/api/downloads/{filename}": {
        get: {
          tags: ["Operations"],
          summary: "Download hosted NeoVPN release binary (APK/EXE/MSI/ZIP)",
          parameters: [{ name: "filename", in: "path", required: true, schema: { type: "string" } }],
          responses: { "200": { description: "Binary file stream" } },
        },
      },
      "/api/internal/bot/runtime": {
        get: {
          tags: ["Operations"],
          summary: "Internal endpoint consumed by standalone neo_bot (requires x-bot-secret)",
          responses: { "200": { description: "Bot runtime config & credentials" } },
        },
      },
    },
  };
}
