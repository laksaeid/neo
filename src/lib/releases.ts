import fs from "node:fs";
import path from "node:path";

export type ReleasePlatform = "android" | "windows";

export interface ReleaseEntry {
  platform: ReleasePlatform;
  filename: string;
  originalName: string;
  version: string;
  sizeBytes: number;
  sha256: string;
  updatedAt: string;
  downloadPath: string;
}

export interface ReleasesManifest {
  android: ReleaseEntry | null;
  windows: ReleaseEntry | null;
}

export const ALLOWED_RELEASE_EXTS: Record<ReleasePlatform, string[]> = {
  android: [".apk"],
  windows: [".exe", ".msi", ".zip"],
};

export const MAX_RELEASE_BYTES = 150 * 1024 * 1024; // 150 MB

export function getReleasesDir(): string {
  const dir = process.env.RELEASES_DIR?.trim() || path.join(process.cwd(), "releases");
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export function sanitizeReleaseFilename(name: string): string | null {
  const base = path.basename(name.trim());
  if (!base || base !== name.trim() || !/^[a-zA-Z0-9._-]+$/.test(base)) {
    return null;
  }
  return base;
}

export function sanitizeReleaseVersion(raw: string | null | undefined): string {
  const cleaned = (raw ?? "")
    .trim()
    .replace(/[^a-zA-Z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32);
  return cleaned || "latest";
}

export function getContentTypeForFile(filename: string): string {
  const lower = filename.toLowerCase();
  if (lower.endsWith(".apk")) return "application/vnd.android.package-archive";
  if (lower.endsWith(".msi")) return "application/x-msi";
  if (lower.endsWith(".zip")) return "application/zip";
  return "application/octet-stream";
}

function getManifestPath(): string {
  return path.join(getReleasesDir(), "manifest.json");
}

export function readReleasesManifest(): ReleasesManifest {
  const manifestPath = getManifestPath();
  if (!fs.existsSync(manifestPath)) {
    return { android: null, windows: null };
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(manifestPath, "utf8")) as Partial<ReleasesManifest>;
    return {
      android: parsed.android ?? null,
      windows: parsed.windows ?? null,
    };
  } catch {
    return { android: null, windows: null };
  }
}

export function writeReleasesManifest(manifest: ReleasesManifest): void {
  const manifestPath = getManifestPath();
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2), "utf8");
}

export function resolvePublicDownloadUrl(publicApiUrl: string, downloadPath: string): string {
  const base = publicApiUrl.trim().replace(/\/+$/, "");
  return `${base}${downloadPath.startsWith("/") ? downloadPath : `/${downloadPath}`}`;
}
