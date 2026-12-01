import { NextRequest, NextResponse } from "next/server";
export const runtime = "nodejs";
type EmbedResponse = { id?: string; asset_id?: string; embed_url?: string | null; script_url?: string | null; active?: boolean; access?: string; code?: string; message?: string; request_id?: string };
export async function GET(request: NextRequest) {
  try {
    const assetId = request.nextUrl.searchParams.get("assetId")?.trim();
    if (!assetId || !/^[0-9a-f-]{36}$/i.test(assetId)) return NextResponse.json({ error: "Asset ID không hợp lệ." }, { status: 400 });
    const key = process.env.VIDEAS_API_KEY;
    if (!key) throw new Error("Thiếu VIDEAS_API_KEY.");
    const response = await fetch(`https://api.videas.com/v1/assets/${encodeURIComponent(assetId)}/embed`, {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, Accept: "application/json" },
      cache: "no-store",
    });
    const payload = await response.json().catch(() => null) as EmbedResponse | null;
    if (!response.ok) {
      console.error("videas/embed API rejected request", { status: response.status, code: payload?.code, requestId: payload?.request_id });
      throw new Error(`Videas API (${response.status}): ${payload?.message || payload?.code || response.statusText}`);
    }
    if (!payload?.active) throw new Error("Embed của video đang bị tắt trong Videas.");
    if (payload.access && payload.access !== "public") throw new Error(`Embed Videas không ở chế độ công khai (access: ${payload.access}).`);
    if (!payload.embed_url) throw new Error("Videas chưa có Embed URL. Kiểm tra cấu hình domain/player của workspace.");
    const embedUrl = new URL(payload.embed_url);
    if (embedUrl.protocol !== "https:") throw new Error("Videas trả về Embed URL không an toàn.");
    return NextResponse.json({ embedUrl: payload.embed_url, embedId: payload.id }, { headers: { "Cache-Control": "private, max-age=300" } });
  } catch (error) {
    console.error("videas/playback", error);
    return NextResponse.json({ error: error instanceof Error ? error.message : "Không thể mở video Videas." }, { status: 502 });
  }
}