import { NextRequest, NextResponse } from "next/server";
import { ensureDatabase, getPool } from "@/lib/db";
import { getSessionUser } from "@/lib/auth";
export const runtime = "nodejs";
export async function POST(_request: NextRequest, context: { params: Promise<{ id: string }> }) {
  try {
    await ensureDatabase();
    const user = await getSessionUser();
    if (!user) return NextResponse.json({ error: "Hãy đăng nhập để thích video." }, { status: 401 });
    const { id } = await context.params;
    const db = getPool();
    const removed = await db.query("DELETE FROM likes WHERE user_id=$1 AND video_id=$2 RETURNING video_id", [user.id, id]);
    let isLiked = false;
    if (!removed.rowCount) {
      await db.query("INSERT INTO likes(user_id,video_id) VALUES($1,$2) ON CONFLICT DO NOTHING", [user.id, id]);
      isLiked = true;
      await db.query("INSERT INTO notifications(recipient_id,actor_id,video_id,kind) SELECT creator_id,$1,id,'like' FROM videos WHERE id=$2 AND creator_id<>$1", [user.id, id]);
    }
    const count = await db.query("SELECT COUNT(*)::int AS count FROM likes WHERE video_id=$1", [id]);
    return NextResponse.json({ isLiked, likes: count.rows[0]?.count ?? 0 });
  } catch (error) {
    console.error("like", error);
    return NextResponse.json({ error: "Không thể cập nhật lượt thích." }, { status: 500 });
  }
}
