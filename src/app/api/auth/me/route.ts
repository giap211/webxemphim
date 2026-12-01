import { NextResponse } from "next/server";
import { ensureDatabase } from "@/lib/db";
import { getSessionUser } from "@/lib/auth";

export const runtime = "nodejs";
export async function GET() {
  try {
    await ensureDatabase();
    const user = await getSessionUser();
    return NextResponse.json({ user });
  } catch (error) {
    console.error("auth/me", error);
    return NextResponse.json({ error: "Không thể kiểm tra phiên đăng nhập." }, { status: 500 });
  }
}
