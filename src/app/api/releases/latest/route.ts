import { NextResponse } from "next/server";
import { getOrCreateBotConfig } from "@/lib/payment-service";
import { readReleasesManifest, resolvePublicDownloadUrl } from "@/lib/releases";

export const dynamic = "force-dynamic";

export async function GET() {
  const cfg = await getOrCreateBotConfig();
  const manifest = readReleasesManifest();

  return NextResponse.json({
    android: manifest.android
      ? {
          version: manifest.android.version,
          filename: manifest.android.filename,
          sizeBytes: manifest.android.sizeBytes,
          sha256: manifest.android.sha256,
          updatedAt: manifest.android.updatedAt,
          downloadUrl: resolvePublicDownloadUrl(
            cfg.publicApiUrl,
            manifest.android.downloadPath,
          ),
        }
      : cfg.androidDownloadUrl
        ? {
            version: "external",
            filename: null,
            sizeBytes: null,
            sha256: null,
            updatedAt: cfg.updatedAt.toISOString(),
            downloadUrl: cfg.androidDownloadUrl,
          }
        : null,
    windows: manifest.windows
      ? {
          version: manifest.windows.version,
          filename: manifest.windows.filename,
          sizeBytes: manifest.windows.sizeBytes,
          sha256: manifest.windows.sha256,
          updatedAt: manifest.windows.updatedAt,
          downloadUrl: resolvePublicDownloadUrl(
            cfg.publicApiUrl,
            manifest.windows.downloadPath,
          ),
        }
      : cfg.windowsDownloadUrl
        ? {
            version: "external",
            filename: null,
            sizeBytes: null,
            sha256: null,
            updatedAt: cfg.updatedAt.toISOString(),
            downloadUrl: cfg.windowsDownloadUrl,
          }
        : null,
  });
}
