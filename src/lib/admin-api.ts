"use client";

export async function adminFetch<T>(
  url: string,
  init?: RequestInit,
): Promise<T> {
  const isFormData =
    typeof FormData !== "undefined" && init?.body instanceof FormData;
  const res = await fetch(url, {
    ...init,
    headers: {
      ...(init?.body && !isFormData
        ? { "Content-Type": "application/json" }
        : {}),
      ...(init?.headers ?? {}),
    },
    credentials: "include",
  });

  const text = await res.text();
  let json: Record<string, unknown> = {};
  try {
    json = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    throw new Error(`Unexpected response (${res.status})`);
  }

  if (!res.ok) {
    const msg =
      typeof json.error === "string"
        ? json.error
        : `Request failed with status ${res.status}`;
    throw new Error(msg);
  }

  return json as T;
}
