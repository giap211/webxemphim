import { NextRequest, NextResponse } from "next/server";
import { ensureDatabase, getPool } from "@/lib/db";
import { getSessionUser } from "@/lib/auth";
export const runtime = "nodejs";
export async function POST(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  try {
    await ensureDatabase();
    const user = await getSessionUser();
    if (!user) return NextResponse.json({ error: "Hãy đăng nhập để bình luận." }, { status: 401 });
    const { id } = await context.params;
    const body = await request.json();
    const text = String(body.text || "").trim();
    if (!text || text.length > 500) return NextResponse.json({ error: "Bình luận cần từ 1 đến 500 ký tự." }, { status: 400 });
    const db = getPool();
    const result = await db.query("INSERT INTO comments(user_id,video_id,body) VALUES($1,$2,$3) RETURNING id,created_at", [user.id, id, text]);
    await db.query("INSERT INTO notifications(recipient_id,actor_id,video_id,kind) SELECT creator_id,$1,id,'comment' FROM videos WHERE id=$2 AND creator_id<>$1", [user.id, id]);
    return NextResponse.json({ comment: { id: result.rows[0].id, user: user.username, text, time: "Vừa xong" } }, { status: 201 });
  } catch (error) {
    console.error("comment", error);
    return NextResponse.json({ error: "Không thể gửi bình luận." }, { status: 500 });
  }
}
