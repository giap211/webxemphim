import { NextRequest, NextResponse } from "next/server";
import { ensureDatabase, getPool } from "@/lib/db";
import { getSessionUser } from "@/lib/auth";

export const runtime = "nodejs";

export async function DELETE(_request: NextRequest, context: { params: Promise<{ id: string }> }) {
  try {
    await ensureDatabase();
    const user = await getSessionUser();
    if (!user) return NextResponse.json({ error: "Bạn cần đăng nhập để xóa video." }, { status: 401 });

    const { id } = await context.params;
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)) {
      return NextResponse.json({ error: "Video ID không hợp lệ." }, { status: 400 });
    }

    const db = getPool();
    const client = await db.connect();
    let storageRetained = false;
    try {
      await client.query("BEGIN");
      const found = await client.query(
        "SELECT id, videas_asset_id FROM videos WHERE id=$1::uuid AND creator_id=$2::uuid FOR UPDATE",
        [id, user.id]
      );
      if (!found.rows[0]) {
        await client.query("ROLLBACK");
        return NextResponse.json({ error: "Không tìm thấy video hoặc bạn không có quyền xóa video này." }, { status: 404 });
      }

      const assetId = found.rows[0].videas_asset_id as string | null;
      if (assetId) {
        // Keep the original in Videas, but prevent the sync job from re-publishing it.
        await client.query(
          "UPDATE videas_uploads SET status='deleted',updated_at=NOW() WHERE creator_id=$1::uuid AND videas_asset_id=$2::text",
          [user.id, assetId]
        );
        storageRetained = true;
      }

      await client.query("DELETE FROM videos WHERE id=$1::uuid AND creator_id=$2::uuid", [id, user.id]);
      await client.query("COMMIT");
      return NextResponse.json({ ok: true, storageRetained });
    } catch (error) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  } catch (error) {
    console.error("videos/delete", error);
    return NextResponse.json({ error: "Không thể xóa video. Vui lòng thử lại." }, { status: 500 });
  }
}
