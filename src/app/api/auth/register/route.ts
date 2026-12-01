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
    if (!/^[a-z0-9_]{3,20}$/.test(username)) return NextResponse.json({ error: "Tên tài khoản cần 3–20 ký tự, chỉ gồm chữ thường, số và dấu gạch dưới." }, { status: 400 });
    if (password.length < 8 || password.length > 72) return NextResponse.json({ error: "Mật khẩu cần từ 8 đến 72 ký tự." }, { status: 400 });
    const hash = await bcrypt.hash(password, 12);
    const result = await getPool().query(
      "INSERT INTO users(username,password_hash) VALUES($1,$2) RETURNING id,username,avatar,bio",
      [username, hash]
    );
    await createSession(result.rows[0].id);
    return NextResponse.json({ user: result.rows[0] }, { status: 201 });
  } catch (error: any) {
    if (error?.code === "23505") return NextResponse.json({ error: "Tên tài khoản đã được sử dụng." }, { status: 409 });
    console.error("auth/register", error);
    return NextResponse.json({ error: "Không thể tạo tài khoản. Hãy thử lại." }, { status: 500 });
  }
}
