import fs from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { NextRequest, NextResponse } from "next/server";
import {
  getContentTypeForFile,
  getReleasesDir,
  sanitizeReleaseFilename,
} from "@/lib/releases";

export const dynamic = "force-dynamic";

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ filename: string }> },
) {
  const { filename: rawName } = await context.params;
  const filename = sanitizeReleaseFilename(rawName);
  if (!filename || filename === "manifest.json") {
    return NextResponse.json({ error: "Invalid filename" }, { status: 400 });
  }

  const filePath = path.join(getReleasesDir(), filename);
  if (!fs.existsSync(filePath)) {
    return NextResponse.json({ error: "File not found" }, { status: 404 });
  }

  const stat = fs.statSync(filePath);
  const stream = fs.createReadStream(filePath);
  const webStream = Readable.toWeb(stream) as unknown as BodyInit;

  return new NextResponse(webStream, {
    status: 200,
    headers: {
      "Content-Type": getContentTypeForFile(filename),
      "Content-Length": String(stat.size),
      "Content-Disposition": `attachment; filename="${filename}"`,
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "public, max-age=300",
    },
  });
}
