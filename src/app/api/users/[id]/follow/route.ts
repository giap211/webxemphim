import { NextRequest, NextResponse } from "next/server";
import { ensureDatabase, getPool } from "@/lib/db";
import { getSessionUser } from "@/lib/auth";
export const runtime = "nodejs";
export async function POST(_request: NextRequest, context: { params: Promise<{ id: string }> }) {
  try {
    await ensureDatabase();
    const user = await getSessionUser();
    if (!user) return NextResponse.json({ error: "Hãy đăng nhập để theo dõi tài khoản." }, { status: 401 });
    const { id } = await context.params;
    if (id === user.id) return NextResponse.json({ error: "Bạn không thể tự theo dõi mình." }, { status: 400 });
    const db = getPool();
    const removed = await db.query("DELETE FROM follows WHERE follower_id=$1 AND following_id=$2 RETURNING following_id", [user.id, id]);
    const isFollowing = !removed.rowCount;
    if (isFollowing) {
      await db.query("INSERT INTO follows(follower_id,following_id) VALUES($1,$2) ON CONFLICT DO NOTHING", [user.id, id]);
      await db.query("INSERT INTO notifications(recipient_id,actor_id,kind) VALUES($1,$2,'follow')", [id, user.id]);
    }
    return NextResponse.json({ isFollowing });
  } catch (error) {
    console.error("follow", error);
    return NextResponse.json({ error: "Không thể cập nhật theo dõi." }, { status: 500 });
  }
}
