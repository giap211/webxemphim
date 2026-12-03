import { NextRequest, NextResponse } from "next/server";

export const runtime = "nodejs";
const API_ROOT = "https://phimapi.com";

type EpisodeItem = { name?: string; link_m3u8?: string };
type EpisodeServer = { server_name?: string; server_data?: EpisodeItem[] };
type DetailResponse = { episodes?: EpisodeServer[] };

export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  if ((params.get("action") || "play") !== "play") {
    return NextResponse.json({ error: "Tác vụ PhimAPI không hợp lệ." }, { status: 400 });
  }
  const slug = (params.get("slug") || "").trim();
  const episodeName = (params.get("episodeName") || "").trim();
  const serverName = (params.get("server") || "").trim();
  if (!/^[a-z0-9-]{1,180}$/.test(slug) || !episodeName || episodeName.length > 100 || serverName.length > 120) {
    return NextResponse.json({ error: "Thông tin tập phim không hợp lệ." }, { status: 400 });
  }
  try {
    const response = await fetch(API_ROOT + "/phim/" + encodeURIComponent(slug), {
      headers: { Accept: "application/json", "User-Agent": "TikShorts/1.0" },
      cache: "no-store",
      signal: AbortSignal.timeout(18000),
    });
    if (!response.ok) throw new Error("PhimAPI trả về HTTP " + response.status);
    const detail = await response.json() as DetailResponse;
    const servers = detail.episodes || [];
    const preferred = servers.find((server) => server.server_name === serverName);
    const candidates = [...(preferred ? [preferred] : []), ...servers.filter((server) => server !== preferred)];
    let videoUrl = "";
    for (const server of candidates) {
      const episode = (server.server_data || []).find((item) => item.name === episodeName);
      const url = String(episode?.link_m3u8 || "").trim();
      if (/^https:\/\//i.test(url)) { videoUrl = url; break; }
    }
    if (!videoUrl) return NextResponse.json({ error: "PhimAPI không trả về link HLS cho tập này." }, { status: 502 });
    return NextResponse.json({ videoUrl }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Không thể kết nối PhimAPI.";
    console.error("phimapi/play", error);
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
