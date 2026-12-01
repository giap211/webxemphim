import { NextRequest, NextResponse } from "next/server";
import { ensureDatabase, getPool } from "@/lib/db";
import { getSessionUser } from "@/lib/auth";
export const runtime = "nodejs";
export async function POST(_request: NextRequest, context: { params: Promise<{ id: string }> }) {
  try {
    await ensureDatabase();
    const user = await getSessionUser();
    if (!user) return NextResponse.json({ error: "Hãy đăng nhập để lưu video." }, { status: 401 });
    const { id } = await context.params;
    const db = getPool();
    const removed = await db.query("DELETE FROM bookmarks WHERE user_id=$1 AND video_id=$2 RETURNING video_id", [user.id, id]);
    const isBookmarked = !removed.rowCount;
    if (isBookmarked) await db.query("INSERT INTO bookmarks(user_id,video_id) VALUES($1,$2) ON CONFLICT DO NOTHING", [user.id, id]);
    return NextResponse.json({ isBookmarked });
  } catch (error) {
    console.error("bookmark", error);
    return NextResponse.json({ error: "Không thể lưu video." }, { status: 500 });
  }
}
