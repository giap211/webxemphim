import { NextResponse } from "next/server";
import { ensureDatabase, getPool } from "@/lib/db";
import { getSessionUser } from "@/lib/auth";
import { videasRequest } from "@/lib/videas";

export const runtime = "nodejs";
type RemoteUpload = { status?: string; received_bytes?: number };
type RemoteAsset = { status?: string; thumbnail_url?: string | null; duration_ms?: number | null };

async function refreshUpload(row: any) {
  try {
    let status = row.status;
    let received = Number(row.received_bytes || 0);
    let thumbnail = row.thumbnail_url;
    let duration = row.duration_ms;
    if (row.videas_upload_id && ["creating", "pending", "receiving", "processing"].includes(status)) {
      const remote = await videasRequest<RemoteUpload>(`uploads/${encodeURIComponent(row.videas_upload_id)}`);
      received = Number(remote.received_bytes ?? received);
      if (remote.status === "cancelled" || remote.status === "expired") status = "error";
      else if (remote.status === "completed") status = "processing";
      else if (remote.status === "receiving") status = "receiving";
      else if (remote.status === "pending") status = "pending";
    }
    // Asset state is authoritative once Videas has assigned an asset ID,
    // even when the upload endpoint still reports "pending".
    if (row.videas_asset_id && status !== "error") {
      const asset = await videasRequest<RemoteAsset>(`assets/${encodeURIComponent(row.videas_asset_id)}`);
      if (asset.status === "ready") status = "ready";
      else if (asset.status === "error") status = "error";
      else if (asset.status === "processing") status = "processing";
      thumbnail = asset.thumbnail_url ?? thumbnail;
      duration = asset.duration_ms ?? duration;
    }
    await getPool().query("UPDATE videas_uploads SET status=$2::varchar,received_bytes=$3::bigint,thumbnail_url=$4,duration_ms=$5::bigint,error=CASE WHEN $2::varchar=$6::varchar THEN COALESCE(error,$7::text) ELSE error END,last_synced_at=NOW(),updated_at=NOW() WHERE id=$1::uuid", [row.id, status, received, thumbnail, duration, "error", "Videas không thể xử lý video."]);
    if (status === "ready" && row.videas_asset_id) {
      await getPool().query("INSERT INTO videos(videas_asset_id,creator_id,description,music) SELECT $1::text,$2::uuid,LEFT(COALESCE(NULLIF($3::text, ''),$4::text),500),LEFT('Âm thanh gốc - @' || username,160) FROM users WHERE id=$2::uuid ON CONFLICT(videas_asset_id) DO NOTHING", [row.videas_asset_id, row.creator_id, row.description, row.name || row.filename]);
    }
  } catch (error) {
    console.error("videas/uploads/refresh", row.id, error);
    await getPool().query("UPDATE videas_uploads SET last_synced_at=NOW() WHERE id=$1::uuid", [row.id]).catch(() => undefined);
  }
}

export async function GET(request: Request) {
  try {
    await ensureDatabase();
    const user = await getSessionUser();
    if (!user) return NextResponse.json({ error: "Bạn cần đăng nhập." }, { status: 401 });
    const force = new URL(request.url).searchParams.get("force") === "1";
    const db = getPool();
    const pending = await db.query(`SELECT * FROM videas_uploads WHERE creator_id=$1::uuid AND status IN ($2,$3,$4,$5) ${force ? "" : "AND (last_synced_at IS NULL OR last_synced_at < NOW() - make_interval(mins => 1))"} ORDER BY created_at DESC LIMIT 20`, [user.id, "creating", "pending", "receiving", "processing"]);
    for (const row of pending.rows) await refreshUpload(row);
    const result = await db.query("SELECT id,filename,name,description,size_bytes,received_bytes,status,thumbnail_url,duration_ms,error,created_at,updated_at FROM videas_uploads WHERE creator_id=$1::uuid ORDER BY created_at DESC LIMIT 50", [user.id]);
    return NextResponse.json({ uploads: result.rows.map(row => ({ ...row, sizeBytes: Number(row.size_bytes), receivedBytes: Number(row.received_bytes), durationMs: row.duration_ms == null ? null : Number(row.duration_ms) })) });
  } catch (error) {
    console.error("videas/uploads/status", error);
    return NextResponse.json({ error: "Không thể đồng bộ thư viện Videas." }, { status: 500 });
  }
}