import fs from "node:fs";
import path from "node:path";
import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/admin-auth";
import { getOrCreateBotConfig } from "@/lib/payment-service";
import { prisma } from "@/lib/prisma";
import {
  getReleasesDir,
  readReleasesManifest,
  writeReleasesManifest,
  type ReleasePlatform,
} from "@/lib/releases";

export const dynamic = "force-dynamic";

export async function DELETE(
  _req: NextRequest,
  context: { params: Promise<{ platform: string }> },
) {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  const { platform: rawPlatform } = await context.params;
  if (rawPlatform !== "android" && rawPlatform !== "windows") {
    return NextResponse.json({ error: "Invalid platform" }, { status: 400 });
  }
  const platform: ReleasePlatform = rawPlatform;

  const releasesDir = getReleasesDir();
  const manifest = readReleasesManifest();
  const existing = manifest[platform];
  if (existing) {
    const filePath = path.join(releasesDir, existing.filename);
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
    }
    manifest[platform] = null;
    writeReleasesManifest(manifest);
  }

  const cfg = await getOrCreateBotConfig();
  const currentUrl =
    platform === "android" ? cfg.androidDownloadUrl : cfg.windowsDownloadUrl;
  if (currentUrl.includes("/api/downloads/")) {
    await prisma.botConfig.update({
      where: { id: "default" },
      data:
        platform === "android"
          ? { androidDownloadUrl: "" }
          : { windowsDownloadUrl: "" },
    });
  }

  return NextResponse.json({ ok: true });
}
