import { NextRequest, NextResponse } from "next/server";
import { createHmac } from "node:crypto";
import { ensureDatabase, getPool } from "@/lib/db";
export const runtime = "nodejs";
const ROOT = "https://apishort.com/v1";
const HUANGGUO_SITE = "https://huangguoai.io";
const HUANGGUO_WORKER = "https://huangguo-parser.13681235735.workers.dev";
const HUANGGUO_SIG_SECRET = "hg-dx150-2026-11-w7Qm4pLz";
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
function streamExpiryOf(item: AnyObject): Date {
  const raw = item?.expires ?? item?.expires_at ?? item?.expiresAt ?? item?.expire_time ?? item?.expireTime;
  const numeric = Number(raw);
  if (Number.isFinite(numeric) && numeric > 1e12) return new Date(numeric);
  if (Number.isFinite(numeric) && numeric > 1e9) return new Date(numeric * 1000);
  if (typeof raw === "string") { const parsed = Date.parse(raw); if (Number.isFinite(parsed)) return new Date(parsed); }
  const seconds = Number(item?.expires_in ?? item?.expiresIn);
  return new Date(Date.now() + (Number.isFinite(seconds) && seconds > 0 ? seconds : 30 * 60) * 1000);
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
  if (platform === "huangguo") {
    const sourceId = bookId.replace(/^hg-/, "");
    const path = "/api/play?url=" + encodeURIComponent(HUANGGUO_SITE + "/video/" + sourceId + "/") + "&ep=" + episode;
    const windowNumber = Math.floor(Date.now() / 1000 / 300);
    const signature = createHmac("sha256", HUANGGUO_SIG_SECRET).update(windowNumber + "\n" + path).digest("hex");
    try {
      const response = await fetch(HUANGGUO_WORKER + path, {
        headers: {
          "Accept": "application/json, text/plain, */*",
          "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120 Safari/537.36",
          "Referer": HUANGGUO_SITE + "/",
          "X-HG-Ts": String(windowNumber * 300),
          "X-HG-Sig": signature,
        },
        cache: "no-store",
        signal: AbortSignal.timeout(20000),
      });
      const data = await response.json().catch(() => null);
      if (!response.ok || !(data?.url || data?.video_url)) return NextResponse.json({error:data?.error || "Huangguo chưa trả về đường dẫn phát cho tập này."},{status:502});
      return NextResponse.json({videoUrl:data.url || data.video_url,proxy:data.proxy || "",preferDirect:data.preferDirect !== false,episode},{headers:{"Cache-Control":"private, no-store"}});
    } catch (error) {
      console.error("Huangguo playback",error);
      return NextResponse.json({error:error instanceof Error?error.message:"Không thể phân giải video Huangguo."},{status:502});
    }
  }
  const paths: Record<string, string> = {
    shortmax: `/shortmax/api/v1/alleps/${encodeURIComponent(bookId)}?lang=vi`,
    dramawave: `/dramawave/api/drama/${encodeURIComponent(bookId)}?lang=vi`,
    dramabox: `/dramabox/api/dramabox/allepisode?bookId=${encodeURIComponent(bookId)}`,
    goodshort: `/goodshort/chapters/${encodeURIComponent(bookId)}?lang=vi`,
    microdrama: `/microdrama/api/microdrama/drama/${encodeURIComponent(bookId)}?lang=vi`,
  };
  if (!paths[platform]) return NextResponse.json({ error: "Nền tảng APIShort này chưa hỗ trợ lấy tập." }, { status: 400 });
  try {
    await ensureDatabase();
    const cached = await getPool().query(
      "SELECT apishort_video_url,apishort_video_expires_at FROM videos WHERE reelshort_book_id=$1 AND reelshort_episode=$2 AND reelshort_chapter_id=$3 AND reelshort_filtered_title=$4 LIMIT 1",
      [bookId, episode, chapterId, platform]
    );
    const cachedUrl = cached.rows[0]?.apishort_video_url;
    const cachedExpiry = cached.rows[0]?.apishort_video_expires_at ? new Date(cached.rows[0].apishort_video_expires_at).getTime() : 0;
    if (typeof cachedUrl === "string" && cachedUrl.startsWith("https://") && cachedExpiry > Date.now() + 45000) {
      return NextResponse.json({ videoUrl: cachedUrl, episode, cached: true }, { headers: { "Cache-Control": "private, no-store" } });
    }
    const payload = await requestApi(paths[platform]);
    const items = flatten(payload);
    const selected = items.find(item => {
      const n = Number(item.episode ?? item.episodeNo ?? item.episode_no ?? item.chapter ?? item.chapterNo ?? item.ep ?? item.ep_no ?? item.number);
      const id = String(item.chapterId ?? item.chapter_id ?? item.episodeId ?? item.episode_id ?? item.id ?? item.vid ?? "");
      return n === episode || id === chapterId;
    });
    const url = videoUrl(selected) || videoUrl(payload);
    if (!url) return NextResponse.json({ error: "APIShort chưa trả về đường dẫn phát cho tập này." }, { status: 502 });
    const parsed = new URL(url);
    if (parsed.protocol !== "https:") return NextResponse.json({ error: "Đường dẫn video không an toàn." }, { status: 502 });
    const expiresAt = streamExpiryOf(selected || payload || {});
    await getPool().query(
      "UPDATE videos SET apishort_video_url=$5,apishort_video_expires_at=$6 WHERE reelshort_book_id=$1 AND reelshort_episode=$2 AND reelshort_chapter_id=$3 AND reelshort_filtered_title=$4",
      [bookId, episode, chapterId, platform, url, expiresAt]
    );
    return NextResponse.json({ videoUrl: url, episode, cached: false }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Không thể kết nối APIShort.";
    const status = message.includes("HTTP 429") ? 429 : 502;
    return NextResponse.json({ error: status === 429 ? "APIShort đã hết lượt gọi miễn phí trong ngày. Video đã lưu vẫn phát được nếu còn link hợp lệ." : message }, { status });
  }
}
