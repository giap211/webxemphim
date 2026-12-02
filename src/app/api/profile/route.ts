import { NextResponse } from "next/server";
import { ensureDatabase, getPool } from "@/lib/db";
import { getSessionUser } from "@/lib/auth";
export const runtime = "nodejs";
export async function GET() {
  try {
    await ensureDatabase();
    const user = await getSessionUser();
    if (!user) return NextResponse.json({ error: "Bạn chưa đăng nhập." }, { status: 401 });
    const db = getPool();
    const [stats, videos, saved, history] = await Promise.all([
      db.query("SELECT (SELECT COUNT(*)::int FROM follows WHERE following_id=$1) AS followers,(SELECT COUNT(*)::int FROM follows WHERE follower_id=$1) AS following,(SELECT COUNT(*)::int FROM videos WHERE creator_id=$1) AS videos", [user.id]),
      db.query("SELECT v.id,v.youtube_id,v.videas_asset_id,v.description,v.created_at,vu.name,vu.thumbnail_url FROM videos v LEFT JOIN videas_uploads vu ON vu.videas_asset_id=v.videas_asset_id WHERE v.creator_id=$1 ORDER BY v.created_at DESC LIMIT 30", [user.id]),
      db.query("SELECT v.id,v.youtube_id,v.description,u.username FROM bookmarks b JOIN videos v ON v.id=b.video_id JOIN users u ON u.id=v.creator_id WHERE b.user_id=$1 ORDER BY b.created_at DESC LIMIT 30", [user.id]),
      db.query("SELECT v.id,v.youtube_id,v.description,u.username,h.watch_seconds,h.updated_at FROM watch_history h JOIN videos v ON v.id=h.video_id JOIN users u ON u.id=v.creator_id WHERE h.user_id=$1 ORDER BY h.updated_at DESC LIMIT 30", [user.id])
    ]);
    return NextResponse.json({ user, stats: stats.rows[0], videos: videos.rows, saved: saved.rows, history: history.rows });
  } catch (error) {
    console.error("profile", error);
    return NextResponse.json({ error: "Không thể tải hồ sơ." }, { status: 500 });
  }
}
