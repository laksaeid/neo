import { NextRequest } from "next/server";
import { errEnvelope, okEnvelope } from "@/lib/api-envelope";
import { randomHex } from "@/lib/crypto";
import { prisma } from "@/lib/prisma";
import { setCachedAuthToken } from "@/lib/redis";
import { checkSubUserEligible, findSubUserByLogin } from "@/lib/sub-user-service";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json().catch(() => ({}))) as {
      username?: string;
      password?: string;
    };

    const username = typeof body.username === "string" ? body.username : "";
    const password = typeof body.password === "string" ? body.password : "";

    if (!username.trim() || !password) {
      return errEnvelope(
        1338,
        "نام کاربری و رمز عبور الزامی است. / Username and password are required.",
      );
    }

    const user = await findSubUserByLogin(username, password);
    if (!user) {
      return errEnvelope(
        1338,
        "نام کاربری یا رمز عبور اشتباه است. / Invalid credentials.",
      );
    }

    const eligible = checkSubUserEligible(user);
    if (!eligible.ok) {
      return errEnvelope(eligible.errorCode, eligible.errorMessage);
    }

    const token = `tok_${randomHex(24)}`;
    const ttlSecs = 120;
    const expiresAt = new Date(Date.now() + ttlSecs * 1000);

    await prisma.authToken.create({
      data: {
        token,
        userId: user.id,
        expiresAt,
      },
    });
    await setCachedAuthToken(token, user.id, ttlSecs);

    return okEnvelope({
      token,
      expires_at: Math.floor(expiresAt.getTime() / 1000),
    });
  } catch (err) {
    console.error("[AuthToken/login] error:", err);
    return errEnvelope(500, "Internal authentication error");
  }
}
