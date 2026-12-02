import { md5Hex, sha256Hex } from "./crypto";

const CLIENT_AUTH_SECRET = "952b4412f002315aa50751032fcaab03";
const SECRET_KEY_PSY_OP = "if_you_copy_this_you_might_die_a_painful_death";
const PRIMARY_DOMAIN = "windscribe.com";
const BACKUP_DOMAIN = "totallyacdn.com";
const DOH_DOMAIN_HOST = "dynamic-api-host.windscribe.com";
const CHROME_USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36";

export interface CaptchaData {
  background?: string;
  slider?: string;
  top?: number;
}

export interface CaptchaTrail {
  x: number[];
  y: number[];
}

export interface UpstreamAuthTokenData {
  token?: string;
  captcha?: CaptchaData | null;
  expires_at?: number;
}

export interface UpstreamSessionData {
  username?: string;
  user_id?: string;
  email?: string | null;
  email_status?: number;
  is_premium?: number;
  status?: number;
  traffic_used?: number;
  traffic_max?: number;
  loc_hash?: string;
  loc_rev?: number;
  alc?: string[];
  session_auth_hash?: string;
  our_ip?: number;
  our_addr?: string;
  our_location?: string;
  working_api?: string;
}

export interface UpstreamHost {
  hostname: string;
  weight?: number;
  health?: number;
}

export interface UpstreamDataCenter {
  id: number;
  city: string;
  nick: string;
  pro: number;
  gps?: string;
  tz?: string;
  link_speed?: string;
  health?: number;
  hosts?: UpstreamHost[];
}

export interface UpstreamLocation {
  id: number;
  name: string;
  country_code: string;
  short_name?: string;
  status: number;
  premium_only?: number;
  p2p?: number;
  groups?: UpstreamDataCenter[];
}

export interface UpstreamProxyCredentials {
  username: string;
  password: string;
}

interface RawEnvelope<T> {
  data?: T;
  errorCode?: number;
  errorMessage?: string;
  errorDescription?: string;
}

function buildQueryString(endpoint: string, skipClientAuthHash: boolean): string {
  const time = Math.floor(Date.now() / 1000).toString();
  let qs = `${endpoint}?platform=chrome&time=${time}`;
  if (!skipClientAuthHash) {
    const hash = md5Hex(`${CLIENT_AUTH_SECRET}${time}`);
    qs += `&client_auth_hash=${hash}`;
  }
  return qs;
}

async function fetchDohApiDomain(): Promise<string> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const res = await fetch(
      `https://1.1.1.1/dns-query?name=${DOH_DOMAIN_HOST}&type=TXT`,
      {
        headers: { Accept: "application/dns-json" },
        signal: controller.signal,
      },
    );
    const json = (await res.json()) as {
      Answer?: Array<{ type?: number; data?: string }>;
    };
    const txt = json.Answer?.find((a) => Boolean(a.data))?.data ?? "";
    const cleaned = txt.trim().replace(/^"+|"+$/g, "");
    if (!cleaned) throw new Error("Empty dynamic API host from DoH");
    return cleaned;
  } finally {
    clearTimeout(timer);
  }
}

async function tryFetch<T>(
  domain: string,
  method: "GET" | "POST" | "DELETE",
  path: string,
  body?: unknown,
  useAssets = false,
  bearer?: string,
): Promise<T> {
  const cleanPath = path.replace(/^\/+/, "");
  const isUrl = domain.startsWith("https://") || domain.startsWith("http://");
  const url = isUrl
    ? `${domain.replace(/\/+$/, "")}/${useAssets ? "assets/" : ""}${cleanPath}`
    : `https://${
        domain.startsWith("api.") || domain.startsWith("assets.")
          ? domain
          : useAssets
            ? `assets.${domain}`
            : `api.${domain}`
      }/${cleanPath}`;

  const headers: Record<string, string> = {
    "User-Agent": CHROME_USER_AGENT,
    Accept: "application/json",
  };
  if (bearer) {
    headers.Authorization = `Bearer ${bearer}`;
  }
  if (body !== undefined) {
    headers["Content-Type"] = "application/json";
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const res = await fetch(url, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    });
    const text = await res.text();
    let parsed: RawEnvelope<T>;
    try {
      parsed = JSON.parse(text) as RawEnvelope<T>;
    } catch {
      throw new Error(`Invalid JSON from ${url} (HTTP ${res.status})`);
    }
    if (parsed.errorMessage) {
      const code = parsed.errorCode ?? 0;
      const desc = parsed.errorDescription ?? "";
      const msg = `[${code}] ${parsed.errorMessage} ${desc}`.trim();
      const apiErr = new Error(msg) as Error & { isApiError?: boolean };
      apiErr.isApiError = true;
      throw apiErr;
    }
    if (parsed.data === undefined) {
      throw new Error(`Missing data field from ${url}`);
    }
    return parsed.data;
  } finally {
    clearTimeout(timer);
  }
}

async function sendUpstreamRequest<T>(
  method: "GET" | "POST" | "DELETE",
  path: string,
  body?: unknown,
  useAssets = false,
  bearer?: string,
  preferredDomain?: string | null,
): Promise<{ data: T; workingApi: string }> {
  const candidates: string[] = [];
  if (preferredDomain?.trim()) {
    candidates.push(preferredDomain.trim());
  }
  if (!candidates.includes(PRIMARY_DOMAIN)) candidates.push(PRIMARY_DOMAIN);
  if (!candidates.includes(BACKUP_DOMAIN)) candidates.push(BACKUP_DOMAIN);

  let lastErr: Error = new Error("Windscribe upstream API connectivity failed");

  for (const domain of candidates) {
    try {
      const data = await tryFetch<T>(domain, method, path, body, useAssets, bearer);
      return { data, workingApi: domain };
    } catch (err) {
      const e = err as Error & { isApiError?: boolean };
      if (e.isApiError) throw e;
      lastErr = e;
    }
  }

  try {
    const dohDomain = await fetchDohApiDomain();
    const data = await tryFetch<T>(dohDomain, method, path, body, useAssets, bearer);
    return { data, workingApi: dohDomain };
  } catch (err) {
    const e = err as Error & { isApiError?: boolean };
    if (e.isApiError) throw e;
    lastErr = e;
  }

  throw lastErr;
}

export async function upstreamAuthToken(
  username: string,
  password: string,
): Promise<{ data: UpstreamAuthTokenData; workingApi: string }> {
  const path = buildQueryString("AuthToken/login", false);
  return sendUpstreamRequest<UpstreamAuthTokenData>("POST", path, {
    username,
    password,
  });
}

export async function upstreamLoginSession(params: {
  username: string;
  password: string;
  secureToken: string;
  twoFa?: string;
  captchaSolution?: number;
  captchaTrail?: CaptchaTrail;
  preferredDomain?: string | null;
}): Promise<UpstreamSessionData> {
  const path = buildQueryString("Session", false);
  const sig = sha256Hex(`${params.secureToken}${SECRET_KEY_PSY_OP}`);
  const payload: Record<string, unknown> = {
    username: params.username,
    password: params.password,
    session_type_id: 2,
    secure_token: params.secureToken,
    secure_token_sig: sig,
  };
  if (params.twoFa?.trim()) {
    payload["2fa_code"] = params.twoFa.trim();
  }
  if (typeof params.captchaSolution === "number") {
    payload.captcha_solution = params.captchaSolution;
  }
  if (params.captchaTrail) {
    payload.captcha_trail = params.captchaTrail;
  }

  const { data, workingApi } = await sendUpstreamRequest<UpstreamSessionData>(
    "POST",
    path,
    payload,
    false,
    undefined,
    params.preferredDomain,
  );
  return { ...data, working_api: workingApi };
}

export async function upstreamGetSessionStatus(
  sessionAuthHash: string,
  preferredDomain?: string | null,
): Promise<UpstreamSessionData> {
  const path = buildQueryString("Session", true);
  const { data, workingApi } = await sendUpstreamRequest<UpstreamSessionData>(
    "GET",
    path,
    undefined,
    false,
    sessionAuthHash,
    preferredDomain,
  );
  return { ...data, working_api: workingApi };
}

export async function upstreamGetServerList(
  locHash: string,
  isPremium: number,
  alc?: string[] | null,
  preferredDomain?: string | null,
): Promise<UpstreamLocation[]> {
  const alcQs = alc && alc.length > 0 ? `?alc=${alc.join(",")}` : "";
  const path = `serverlist/chrome/${isPremium}/${locHash}${alcQs}`;
  const { data } = await sendUpstreamRequest<UpstreamLocation[]>(
    "GET",
    path,
    undefined,
    true,
    undefined,
    preferredDomain,
  );
  return data;
}

function decodeBase64OrRaw(val: string): string {
  try {
    const trimmed = val.trim();
    const decoded = Buffer.from(trimmed, "base64").toString("utf8");
    if (decoded && Buffer.from(decoded, "utf8").toString("base64") === trimmed) {
      return decoded;
    }
    return decoded || val;
  } catch {
    return val;
  }
}

export async function upstreamGetServerCredentials(
  sessionAuthHash: string,
  preferredDomain?: string | null,
): Promise<UpstreamProxyCredentials> {
  const path = buildQueryString("ServerCredentials", true);
  const { data } = await sendUpstreamRequest<{
    username: string;
    password: string;
  }>("GET", path, undefined, false, sessionAuthHash, preferredDomain);
  return {
    username: decodeBase64OrRaw(data.username),
    password: decodeBase64OrRaw(data.password),
  };
}
