import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/admin-auth";
import {
  getDecryptedBotToken,
  getOrCreateBotConfig,
  tgApiCall,
} from "@/lib/payment-service";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  const order = await prisma.paymentOrder.findUnique({
    where: { id },
    select: { receiptFileId: true },
  });
  if (!order?.receiptFileId) {
    return NextResponse.json({ error: "No receipt image" }, { status: 404 });
  }

  const cfg = await getOrCreateBotConfig();
  const token = getDecryptedBotToken(cfg);
  if (!token) {
    return NextResponse.json(
      { error: "Bot token is not configured" },
      { status: 503 },
    );
  }

  const fileMeta = await tgApiCall<{ file_path?: string }>(token, "getFile", {
    file_id: order.receiptFileId,
  });
  if (!fileMeta?.file_path) {
    return NextResponse.json(
      { error: "Failed resolving Telegram file path" },
      { status: 502 },
    );
  }

  const fileUrl = `https://api.telegram.org/file/bot${token}/${fileMeta.file_path}`;
  const imgResp = await fetch(fileUrl);
  if (!imgResp.ok) {
    return NextResponse.json(
      { error: "Failed downloading receipt image from Telegram" },
      { status: 502 },
    );
  }

  const bytes = await imgResp.arrayBuffer();
  const contentType = imgResp.headers.get("content-type") || "image/jpeg";
  return new NextResponse(bytes, {
    status: 200,
    headers: {
      "Content-Type": contentType,
      "Cache-Control": "private, max-age=300",
    },
  });
}
