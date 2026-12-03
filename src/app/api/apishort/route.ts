import { NextRequest, NextResponse } from "next/server";
export const runtime = "nodejs";
const ROOT = "https://apishort.com/v1";
type AnyObject = Record<string, any>;
function flatten(value: any, out: AnyObject[] = [], depth = 0): AnyObject[] {
  if (depth > 6 || value == null) return out;
  if (Array.isArray(value)) { for (const item of value) flatten(item, out, depth + 1); return out; }
  if (typeof value !== "object") return out;
  out.push(value);
  for (const child of Object.values(value)) if (typeof child === "object" && child !== null) flatten(child, out, depth + 1);
  return out;
}
function videoUrl(value: any): string {
  for (const item of flatten(value)) {
    for (const [key, raw] of Object.entries(item)) {
      const candidate = typeof raw === "string" ? raw : "";
      if (/^https?:\/\//i.test(candidate) && /(video|play|stream|cdn|url|m3u8|mp4|file|link)/i.test(key)) return candidate;
    }
  }
  return "";
}
async function requestApi(path: string) {
  const key = process.env.APISHORT_API_KEY;
  if (!key) throw new Error("Thiếu APISHORT_API_KEY trên Vercel.");
  const response = await fetch(ROOT + path, { headers: { "X-API-Key": key, Accept: "application/json" }, cache: "no-store", signal: AbortSignal.timeout(20000) });
  const body = await response.json().catch(() => null);
  if (!response.ok) throw new Error("APIShort HTTP " + response.status);
  return body;
}
export async function GET(request: NextRequest) {
  const p = request.nextUrl.searchParams;
  const platform = (p.get("slug") || "").toLowerCase();
  const bookId = (p.get("bookId") || "").trim();
  const episode = Number(p.get("episode"));
  const chapterId = (p.get("chapterId") || "").trim();
  if (!/^[a-z]+$/.test(platform) || !/^[A-Za-z0-9_-]{1,140}$/.test(bookId) || !Number.isInteger(episode) || episode < 1 || !/^[A-Za-z0-9_-]{1,180}$/.test(chapterId)) return NextResponse.json({ error: "Thông tin tập phim không hợp lệ." }, { status: 400 });
  const paths: Record<string, string> = {
    shortmax: `/shortmax/api/v1/alleps/${encodeURIComponent(bookId)}?lang=vi`,
    dramabox: `/dramabox/api/dramabox/allepisode?bookId=${encodeURIComponent(bookId)}`,
    goodshort: `/goodshort/chapters/${encodeURIComponent(bookId)}?lang=vi`,
    microdrama: `/microdrama/api/microdrama/drama/${encodeURIComponent(bookId)}?lang=vi`,
  };
  if (!paths[platform]) return NextResponse.json({ error: "Nền tảng APIShort này chưa hỗ trợ lấy tập." }, { status: 400 });
  try {
    const payload = await requestApi(paths[platform]);
    const items = flatten(payload);
    const selected = items.find(item => {
      const n = Number(item.episode ?? item.episodeNo ?? item.episode_no ?? item.chapter ?? item.chapterNo ?? item.number);
      const id = String(item.chapterId ?? item.chapter_id ?? item.episodeId ?? item.episode_id ?? item.id ?? item.vid ?? "");
      return n === episode || id === chapterId;
    });
    const url = videoUrl(selected) || videoUrl(payload);
    console.info("APIShort playback probe", { platform, rootKeys: Object.keys(payload || {}).slice(0, 30), itemCount: items.length, selectedKeys: selected ? Object.keys(selected).slice(0, 40) : [], videoType: typeof selected?.video, videoObjectKeys: selected?.video && typeof selected.video === "object" ? Object.keys(selected.video).slice(0, 30) : [], videoVariantTypes: { video: typeof selected?.video, video1080: typeof selected?.video_1080, video720: typeof selected?.video_720, video480: typeof selected?.video_480 }, mediaKeys: items.flatMap(item => Object.keys(item).filter(key => /(url|play|video|stream|hls|source|file|link)/i.test(key))).slice(0, 60) });
    if (!url) return NextResponse.json({ error: "APIShort chưa trả về đường dẫn phát cho tập này. Có thể nguồn chỉ cung cấp metadata hoặc yêu cầu mở khóa." }, { status: 502 });
    const parsed = new URL(url);
    if (parsed.protocol !== "https:") return NextResponse.json({ error: "Đường dẫn video không an toàn." }, { status: 502 });
    return NextResponse.json({ videoUrl: url, episode }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Không thể kết nối APIShort.";
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
