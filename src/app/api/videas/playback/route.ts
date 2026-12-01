import { NextRequest, NextResponse } from "next/server";
export const runtime = "nodejs";
type PlayerResponse = { playback_token?: string };
type PlaybackResponse = { blocked?: boolean; hls_url?: string | { url?: string }; source_url?: string | { url?: string } };
const extractUrl = (value: string | { url?: string } | undefined) => typeof value === "string" ? value : value?.url || "";
export async function GET(request: NextRequest) {
  try {
    const assetId = request.nextUrl.searchParams.get("assetId")?.trim();
    if (!assetId || assetId.length > 200) return NextResponse.json({ error: "Asset ID không hợp lệ." }, { status: 400 });
    const key = process.env.VIDEAS_API_KEY;
    if (!key) throw new Error("Thiếu VIDEAS_API_KEY.");
    const playerResponse = await fetch(`https://api.videas.com/api/external/v1/videos/${encodeURIComponent(assetId)}/player/`, { headers: { Authorization: `Bearer ${key}` }, cache: "no-store" });
    const player = await playerResponse.json() as PlayerResponse;
    if (!playerResponse.ok || !player.playback_token) throw new Error("Videas không cấp được playback token.");
    const resolved = await fetch("https://api.videas.com/api/external/v1/playback/info/", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ asset_id: assetId, playback_token: player.playback_token }), cache: "no-store" });
    const info = await resolved.json() as PlaybackResponse;
    if (!resolved.ok || info.blocked) throw new Error("Videas đang chặn luồng phát video.");
    const hlsUrl = extractUrl(info.hls_url), sourceUrl = extractUrl(info.source_url);
    if (!hlsUrl && !sourceUrl) throw new Error("Videas chưa trả về URL phát video.");
    return NextResponse.json({ hlsUrl, sourceUrl }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    console.error("videas/playback", error);
    return NextResponse.json({ error: error instanceof Error ? error.message : "Không thể mở video Videas." }, { status: 502 });
  }
}