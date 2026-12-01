import { NextResponse } from "next/server";
import { ensureDatabase, getPool } from "@/lib/db";
import { getSessionUser } from "@/lib/auth";
export const runtime = "nodejs";
export async function GET() {
  try {
    await ensureDatabase();
    const user = await getSessionUser();
    if (!user) return NextResponse.json({ notifications: [], unread: 0 });
    const result = await getPool().query("SELECT n.id,n.kind,n.is_read,n.created_at,a.username AS actor, v.youtube_id FROM notifications n LEFT JOIN users a ON a.id=n.actor_id LEFT JOIN videos v ON v.id=n.video_id WHERE n.recipient_id=$1 ORDER BY n.created_at DESC LIMIT 50", [user.id]);
    await getPool().query("UPDATE notifications SET is_read=TRUE WHERE recipient_id=$1 AND is_read=FALSE", [user.id]);
    return NextResponse.json({ notifications: result.rows, unread: result.rows.filter((n) => !n.is_read).length });
  } catch (error) {
    console.error("notifications", error);
    return NextResponse.json({ error: "Không thể tải thông báo." }, { status: 500 });
  }
}
