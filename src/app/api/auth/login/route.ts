import { NextRequest, NextResponse } from "next/server";
import bcrypt from "bcryptjs";
import { ensureDatabase, getPool } from "@/lib/db";
import { createSession } from "@/lib/auth";

export const runtime = "nodejs";
export async function POST(request: NextRequest) {
  try {
    await ensureDatabase();
    const body = await request.json();
    const username = String(body.username || "").trim().toLowerCase();
    const password = String(body.password || "");
    const result = await getPool().query("SELECT id,username,avatar,bio,password_hash FROM users WHERE username=$1", [username]);
    const row = result.rows[0];
    if (!row?.password_hash || !(await bcrypt.compare(password, row.password_hash))) {
      return NextResponse.json({ error: "Tên tài khoản hoặc mật khẩu không đúng." }, { status: 401 });
    }
    await createSession(row.id);
    return NextResponse.json({ user: { id: row.id, username: row.username, avatar: row.avatar, bio: row.bio } });
  } catch (error) {
    console.error("auth/login", error);
    return NextResponse.json({ error: "Không thể đăng nhập. Hãy thử lại." }, { status: 500 });
  }
}
