import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/admin-auth";
import { getOrCreateBotConfig } from "@/lib/payment-service";
import { prisma } from "@/lib/prisma";
import {
  ALLOWED_RELEASE_EXTS,
  getReleasesDir,
  MAX_RELEASE_BYTES,
  readReleasesManifest,
  resolvePublicDownloadUrl,
  sanitizeReleaseVersion,
  writeReleasesManifest,
  type ReleaseEntry,
  type ReleasePlatform,
} from "@/lib/releases";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  const formData = await req.formData().catch(() => null);
  if (!formData) {
    return NextResponse.json({ error: "Invalid multipart form data" }, { status: 400 });
  }

  const platformRaw = String(formData.get("platform") ?? "").trim().toLowerCase();
  if (platformRaw !== "android" && platformRaw !== "windows") {
    return NextResponse.json(
      { error: "Invalid platform; expected 'android' or 'windows'" },
      { status: 400 },
    );
  }
  const platform: ReleasePlatform = platformRaw;

  const file = formData.get("file");
  if (!(file instanceof File) || file.size <= 0) {
    return NextResponse.json({ error: "Release file is required" }, { status: 400 });
  }
  if (file.size > MAX_RELEASE_BYTES) {
    return NextResponse.json(
      { error: "File exceeds maximum 150 MB limit" },
      { status: 400 },
    );
  }

  const ext = path.extname(file.name).toLowerCase();
  if (!ALLOWED_RELEASE_EXTS[platform].includes(ext)) {
    return NextResponse.json(
      {
        error: `Invalid file extension '${ext}' for ${platform}. Allowed: ${ALLOWED_RELEASE_EXTS[platform].join(", ")}`,
      },
      { status: 400 },
    );
  }

  const version = sanitizeReleaseVersion(String(formData.get("version") ?? ""));
  const filename = `neovpn-${platform}-${version}${ext}`;
  const releasesDir = getReleasesDir();
  const targetPath = path.join(releasesDir, filename);

  const buf = Buffer.from(await file.arrayBuffer());
  const sha256 = crypto.createHash("sha256").update(buf).digest("hex");

  const manifest = readReleasesManifest();
  const prevEntry = manifest[platform];
  if (prevEntry && prevEntry.filename !== filename) {
    const prevPath = path.join(releasesDir, prevEntry.filename);
    if (fs.existsSync(prevPath)) {
      fs.unlinkSync(prevPath);
    }
  }

  fs.writeFileSync(targetPath, buf);

  const entry: ReleaseEntry = {
    platform,
    filename,
    originalName: file.name,
    version,
    sizeBytes: buf.byteLength,
    sha256,
    updatedAt: new Date().toISOString(),
    downloadPath: `/api/downloads/${filename}`,
  };

  manifest[platform] = entry;
  writeReleasesManifest(manifest);

  const cfg = await getOrCreateBotConfig();
  const downloadUrl = resolvePublicDownloadUrl(cfg.publicApiUrl, entry.downloadPath);

  await prisma.botConfig.update({
    where: { id: "default" },
    data:
      platform === "android"
        ? { androidDownloadUrl: downloadUrl }
        : { windowsDownloadUrl: downloadUrl },
  });

  return NextResponse.json({
    entry: {
      ...entry,
      downloadUrl,
    },
    downloadUrl,
  });
}
