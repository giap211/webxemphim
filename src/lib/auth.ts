import { cookies } from "next/headers";
import { SignJWT } from "jose";
import { currentUserIdFromToken, getPool } from "@/lib/db";

const COOKIE_NAME = "tikshorts_session";

function secret() {
  const value = process.env.AUTH_SECRET || process.env.DATABASE_URL;
  if (!value) throw new Error("Thiếu DATABASE_URL.");
  return new TextEncoder().encode(value);
}

export async function getSessionUser() {
  const store = await cookies();
  const id = await currentUserIdFromToken(store.get(COOKIE_NAME)?.value);
  if (!id) return null;
  const result = await getPool().query("SELECT id, username, avatar, bio FROM users WHERE id=$1", [id]);
  return result.rows[0] || null;
}

export async function createSession(userId: string) {
  const token = await new SignJWT({})
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(userId)
    .setIssuedAt()
    .setExpirationTime("30d")
    .sign(secret());
  const store = await cookies();
  store.set(COOKIE_NAME, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: 60 * 60 * 24 * 30,
  });
}

export async function clearSession() {
  const store = await cookies();
  store.set(COOKIE_NAME, "", { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/", maxAge: 0 });
}
