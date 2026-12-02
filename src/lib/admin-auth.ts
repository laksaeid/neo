import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { prisma } from "./prisma";
import {
  hashPassword,
  signAdminToken,
  verifyAdminToken,
  verifyPassword,
  type AdminTokenPayload,
} from "./crypto";

export const ADMIN_COOKIE_NAME = "ws_admin_session";
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export async function ensureDefaultAdmin(): Promise<void> {
  const count = await prisma.adminUser.count();
  if (count > 0) return;

  const username = process.env.ADMIN_USERNAME?.trim() || "admin";
  const password = process.env.ADMIN_PASSWORD?.trim() || "change_me_strong_password";

  await prisma.adminUser.upsert({
    where: { username },
    update: {},
    create: {
      username,
      passwordHash: hashPassword(password),
    },
  });
}

export async function authenticateAdmin(
  username: string,
  password: string,
): Promise<{ id: string; username: string } | null> {
  await ensureDefaultAdmin();
  const admin = await prisma.adminUser.findUnique({
    where: { username: username.trim() },
  });
  if (!admin) return null;
  if (!verifyPassword(password, admin.passwordHash)) return null;
  return { id: admin.id, username: admin.username };
}

export function createAdminSessionCookieValue(admin: {
  id: string;
  username: string;
}): string {
  return signAdminToken({
    sub: admin.id,
    username: admin.username,
    exp: Date.now() + SESSION_TTL_MS,
  });
}

export async function getAdminSession(): Promise<AdminTokenPayload | null> {
  const cookieStore = await cookies();
  const raw = cookieStore.get(ADMIN_COOKIE_NAME)?.value;
  if (!raw) return null;
  return verifyAdminToken(raw);
}

export async function requireAdmin(): Promise<
  | { ok: true; session: AdminTokenPayload }
  | { ok: false; response: NextResponse }
> {
  const session = await getAdminSession();
  if (!session) {
    return {
      ok: false,
      response: NextResponse.json({ error: "Unauthorized" }, { status: 401 }),
    };
  }
  return { ok: true, session };
}
