import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/admin-auth";
import { getOrCreateBotConfig } from "@/lib/payment-service";
import { readReleasesManifest, resolvePublicDownloadUrl } from "@/lib/releases";

export const dynamic = "force-dynamic";

export async function GET() {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  const [cfg, manifest] = await Promise.all([
    getOrCreateBotConfig(),
    Promise.resolve(readReleasesManifest()),
  ]);

  return NextResponse.json({
    publicApiUrl: cfg.publicApiUrl,
    manifest: {
      android: manifest.android
        ? {
            ...manifest.android,
            downloadUrl: resolvePublicDownloadUrl(cfg.publicApiUrl, manifest.android.downloadPath),
          }
        : null,
      windows: manifest.windows
        ? {
            ...manifest.windows,
            downloadUrl: resolvePublicDownloadUrl(cfg.publicApiUrl, manifest.windows.downloadPath),
          }
        : null,
    },
  });
}
