import { NextRequest, NextResponse } from "next/server";
import { ensureDatabase, getPool } from "@/lib/db";
import { getSessionUser } from "@/lib/auth";
export const runtime = "nodejs";
export async function GET() {
  try {
    await ensureDatabase();
    const user = await getSessionUser();
    if (!user) return NextResponse.json({ history: [] });
    const result = await getPool().query("SELECT v.id,v.youtube_id,v.description,v.music,u.username,u.avatar,h.watch_seconds,h.updated_at FROM watch_history h JOIN videos v ON v.id=h.video_id JOIN users u ON u.id=v.creator_id WHERE h.user_id=$1 ORDER BY h.updated_at DESC LIMIT 50", [user.id]);
    return NextResponse.json({ history: result.rows });
  } catch (error) {
    console.error("history/get", error);
    return NextResponse.json({ error: "Không thể tải lịch sử xem." }, { status: 500 });
  }
}
export async function POST(request: NextRequest) {
  try {
    await ensureDatabase();
    const user = await getSessionUser();
    if (!user) return NextResponse.json({ ok: true });
    const body = await request.json();
    const videoId = String(body.videoId || "");
    const seconds = Math.max(0, Math.min(86400, Number(body.seconds || 0)));
    await getPool().query("INSERT INTO watch_history(user_id,video_id,watch_seconds) VALUES($1,$2,$3) ON CONFLICT(user_id,video_id) DO UPDATE SET watch_seconds=GREATEST(watch_history.watch_seconds,EXCLUDED.watch_seconds),updated_at=NOW()", [user.id, videoId, seconds]);
    await getPool().query("UPDATE videos SET view_count=view_count+1 WHERE id=$1", [videoId]);
    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error("history/post", error);
    return NextResponse.json({ error: "Không thể lưu lịch sử xem." }, { status: 500 });
  }
}
