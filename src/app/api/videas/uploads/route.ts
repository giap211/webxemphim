import { NextRequest, NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { ensureDatabase, getPool } from "@/lib/db";
import { getSessionUser } from "@/lib/auth";
import { getVideasWorkspaceId, videasRequest } from "@/lib/videas";

export const runtime = "nodejs";
const MAX_FILE_SIZE = 10 * 1024 * 1024 * 1024;

export async function POST(request: NextRequest) {
  try {
    await ensureDatabase();
    const user = await getSessionUser();
    if (!user) return NextResponse.json({ error: "Bạn cần đăng nhập để tải video lên." }, { status: 401 });

    const body = await request.json();
    const filename = String(body.filename || "").trim().slice(0, 255);
    const size = Number(body.size);
    const contentType = String(body.contentType || "application/octet-stream").slice(0, 120);
    const name = String(body.name || filename).trim().slice(0, 500);
    const description = String(body.description || "").trim().slice(0, 5000);

    if (!filename) return NextResponse.json({ error: "Tên tệp không hợp lệ." }, { status: 400 });
    if (!Number.isSafeInteger(size) || size < 1 || size > MAX_FILE_SIZE) return NextResponse.json({ error: "Video phải có dung lượng tối đa 10 GiB." }, { status: 400 });
    if (!contentType.startsWith("video/")) return NextResponse.json({ error: "Chỉ hỗ trợ tệp video." }, { status: 415 });

    const localId = randomUUID();
    await getPool().query("INSERT INTO videas_uploads(id,creator_id,filename,name,description,size_bytes,status) VALUES($1::uuid,$2::uuid,$3::varchar(255),$4::varchar(500),$5::text,$6::bigint,$7)", [localId, user.id, filename, name, description, size, "creating"]);

    try {
      const workspaceId = await getVideasWorkspaceId();
      const upload = await videasRequest<{ id: string; asset_id: string; upload_url: string; upload_token: string; max_put_bytes: number }>("uploads", {
        method: "POST",
        body: JSON.stringify({ workspace_id: workspaceId, filename, size_bytes: size, content_type: contentType, name, description, external_ref: `tikshorts-upload:${localId}` }),
      });

      const uploadUrl = new URL(upload.upload_url);
      if (uploadUrl.protocol !== "https:" || uploadUrl.hostname !== "api.videas.com") throw new Error("Videas trả về địa chỉ upload không hợp lệ.");
      if (!upload.id || !upload.asset_id || !upload.upload_token || !upload.max_put_bytes) throw new Error("Phản hồi tạo phiên upload từ Videas không đầy đủ.");

      await getPool().query("UPDATE videas_uploads SET videas_asset_id=$2,videas_upload_id=$3,status=$4,updated_at=NOW() WHERE id=$1::uuid", [localId, upload.asset_id, upload.id, "pending"]);
      return NextResponse.json({ id: localId, assetId: upload.asset_id, uploadId: upload.id, uploadUrl: upload.upload_url, uploadToken: upload.upload_token, maxPutBytes: Number(upload.max_put_bytes) }, { status: 201 });
    } catch (error) {
      const message = error instanceof Error ? error.message : "Không thể mở phiên upload Videas.";
      await getPool().query("UPDATE videas_uploads SET status=$2,error=$3,updated_at=NOW() WHERE id=$1::uuid", [localId, "error", message.slice(0, 1000)]);
      throw error;
    }
  } catch (error) {
    console.error("videas/uploads/post", error);
    return NextResponse.json({ error: error instanceof Error ? error.message : "Không thể tạo phiên upload Videas." }, { status: 500 });
  }
}