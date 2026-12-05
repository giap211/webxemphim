import { ensureDatabase, getPool } from "@/lib/db";

type Item = Record<string, any>;

const ROOT = "https://apishort.com/v1";
const SOURCE = {
  platform: "dramawave",
  catalog: "/dramawave/api/anime?lang=vi&next=1",
  detail: (id: string) => `/dramawave/api/drama/${encodeURIComponent(id)}?lang=vi`,
};

function flatten(value: any, out: Item[] = [], depth = 0): Item[] {
  if (depth > 6 || value == null) return out;
  if (Array.isArray(value)) {
    for (const item of value) flatten(item, out, depth + 1);
    return out;
  }
  if (typeof value !== "object") return out;
  // DramaWave catalog uses { items: [{ playlet_id, name, cover, desc, episode_count }] }.
  if (value.playlet_id || value.chapter_id || value.chapterId || value.episode_id || value.episodeId ||
      value.video_id || value.videoId || value.vid || value.book_id || value.bookId ||
      value.drama_id || value.dramaId || value.id) out.push(value);
  for (const child of Object.values(value)) {
    if (child && typeof child === "object") flatten(child, out, depth + 1);
  }
  return out;
}
function pick(item: Item, keys: string[]) {
  for (const key of keys) if (item[key] !== undefined && item[key] !== null && item[key] !== "") return item[key];
  return undefined;
}
function idOf(item: Item) {
  return String(pick(item, ["playlet_id","playletId","bookId","book_id","dramaId","drama_id","series_id","seriesId","id","vid","video_id"]) ?? "");
}
function titleOf(item: Item) {
  return String(pick(item, ["name","bookTitle","book_title","title","drama_name","drama_title","series_name"]) ?? "");
}
function coverOf(item: Item) {
  return String(pick(item, ["cover","bookPic","book_pic","cover_url","coverUrl","poster","poster_url","thumbnail","image"]) ?? "");
}
function episodeNo(item: Item, fallback: number) {
  const n = Number(pick(item, ["episode","episodeNo","episode_no","chapter","chapterNo","chapter_no","ep","ep_no","index","number","sort"]) ?? fallback);
  return Number.isInteger(n) && n > 0 ? n : fallback;
}
async function api(path: string, budget: { used: number }) {
  if (budget.used >= 5) throw new Error("APIShort request budget exhausted (5 per sync).");
  budget.used += 1;
  const key = process.env.APISHORT_API_KEY;
  if (!key) throw new Error("Thiếu APISHORT_API_KEY trên môi trường máy chủ.");
  const response = await fetch(ROOT + path, {
    headers: { "X-API-Key": key, Accept: "application/json" },
    cache: "no-store",
    signal: AbortSignal.timeout(18000),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new Error("APIShort HTTP " + response.status + ": " + JSON.stringify(data).slice(0, 300));
  return data;
}
function streamUrlOf(value: any, depth = 0): string {
  if (depth > 8 || value == null) return "";
  if (typeof value === "string") return /^https?:\/\//i.test(value) ? value : "";
  if (Array.isArray(value)) {
    for (const item of value) { const found = streamUrlOf(item, depth + 1); if (found) return found; }
    return "";
  }
  if (typeof value !== "object") return "";
  const preferred = ["video_1080","video_720","video","video_url","videoUrl","play_url","playUrl","stream_url","streamUrl","url","src","video_480","hls_url","m3u8"];
  for (const key of preferred) if (value[key] !== undefined) {
    const found = streamUrlOf(value[key], depth + 1);
    if (found) return found;
  }
  for (const [key, child] of Object.entries(value)) if (/(video|play|stream|url|hls|file|link)/i.test(key)) {
    const found = streamUrlOf(child, depth + 1);
    if (found) return found;
  }
  return "";
}
function streamExpiryOf(item: Item): Date {
  const raw = pick(item, ["expires","expires_at","expiresAt","expire_time","expireTime"]);
  const numeric = Number(raw);
  if (Number.isFinite(numeric) && numeric > 1e12) return new Date(numeric);
  if (Number.isFinite(numeric) && numeric > 1e9) return new Date(numeric * 1000);
  if (typeof raw === "string") { const parsed = Date.parse(raw); if (Number.isFinite(parsed)) return new Date(parsed); }
  const seconds = Number(pick(item, ["expires_in","expiresIn"]));
  return new Date(Date.now() + (Number.isFinite(seconds) && seconds > 0 ? seconds : 30 * 60) * 1000);
}

export async function syncApiShortFeed(force = false) {
  const now = Date.now();
  await ensureDatabase();
  const db = getPool();
  const lockClient = await db.connect();
  const lock = await lockClient.query("SELECT pg_try_advisory_lock(72420261203) AS locked");
  if (!lock.rows[0]?.locked) { lockClient.release(); return; }
  try {
    const state = await db.query("SELECT synced_at FROM source_sync_state WHERE source='apishort_drama_anime_v4'");
    if (!force && state.rows[0] && now - new Date(state.rows[0].synced_at).getTime() < 30 * 60 * 1000) return;
    const user = await db.query("INSERT INTO users(username,avatar,bio) VALUES('apishort_ai_cn','https://placehold.co/100x100/fe2c55/ffffff?text=AI','Hoạt hình Trung Quốc · APIShort') ON CONFLICT(username) DO UPDATE SET bio=EXCLUDED.bio RETURNING id");
    const creatorId = user.rows[0].id;
    let inserted = 0;
    let rateLimited = false;
    const budget = { used: 0 };
    let catalogCount = 0;
    let selectedCount = 0;
    let episodeCount = 0;
    try {
      const payload = await api(SOURCE.catalog, budget);
      const rawItems = Array.isArray(payload?.items) ? payload.items : [];
      const catalogItems = rawItems.filter((item: Item) => item && idOf(item) && titleOf(item));
      catalogCount = catalogItems.length;
      const candidates: Item[] = Array.from(new Map<string, Item>(catalogItems.map((item: Item) => [idOf(item), item] as [string, Item])).values()).slice(0, 4);
      selectedCount = candidates.length;
      for (const drama of candidates) {
        if (budget.used >= 5 || rateLimited) break;
        const dramaId = idOf(drama);
        const poster = coverOf(drama);
        try {
          const detailPayload = await api(SOURCE.detail(dramaId), budget);
          // Accept common DramaWave episode collection keys, including nested payloads.
          const episodeContainer = detailPayload?.items ?? detailPayload?.episodes ??
            detailPayload?.data?.items ?? detailPayload?.data?.episodes ??
            detailPayload?.data?.episode_list ?? detailPayload?.episode_list ??
            detailPayload?.data ?? detailPayload;
          const episodes = flatten(episodeContainer).filter((item: Item) => {
            const episodeId = pick(item, ["chapter_id","chapterId","episode_id","episodeId","video_id","videoId","vid","id"]);
            const episodeNumber = pick(item, ["episode","episodeNo","episode_no","chapter","chapterNo","chapter_no","ep","ep_no","number","sort"]);
            return !!episodeId && (episodeNumber !== undefined || !!streamUrlOf(item));
          }).slice(0, 100);
          episodeCount += episodes.length;
          let fallback = 0;
          for (const ep of episodes) {
            fallback++;
            const number = episodeNo(ep, fallback);
            const chapterId = String(pick(ep, ["chapter_id","chapterId","episode_id","episodeId","video_id","videoId","id","vid"]) ?? number);
            const desc = (titleOf(drama) + " · Tập " + number).slice(0, 500);
            const videoUrl = streamUrlOf(ep);
            const expiresAt = videoUrl ? streamExpiryOf(ep) : null;
            const result = await db.query(
              "INSERT INTO videos(creator_id,description,music,reelshort_book_id,reelshort_episode,reelshort_chapter_id,reelshort_filtered_title,reelshort_cover_url,apishort_video_url,apishort_video_expires_at,created_at) VALUES($1::uuid,$2,$3,$4,$5,$6,$7,$8,$9,$10,NOW() - (($11::int - $5::int) * INTERVAL '1 second')) ON CONFLICT (reelshort_book_id,reelshort_episode) WHERE reelshort_book_id IS NOT NULL DO UPDATE SET apishort_video_url=COALESCE(EXCLUDED.apishort_video_url,videos.apishort_video_url),apishort_video_expires_at=COALESCE(EXCLUDED.apishort_video_expires_at,videos.apishort_video_expires_at) RETURNING id",
              [creatorId, desc, "APIShort · DramaWave · Hoạt hình Trung Quốc", dramaId, number, chapterId, SOURCE.platform, poster || null, videoUrl || null, expiresAt, number]
            );
            inserted += result.rowCount || 0;
          }
        } catch (error) {
          console.error("apishort DramaWave detail", dramaId, error);
          if (String(error).includes("429")) rateLimited = true;
        }
      }
    } catch (error) {
      console.error("apishort DramaWave anime catalog", error);
      if (String(error).includes("429")) rateLimited = true;
    }
    await db.query(
      "INSERT INTO source_sync_state(source,synced_at) VALUES('apishort_drama_anime_v4', CASE WHEN $1::boolean THEN NOW() ELSE NOW() - INTERVAL '29 minutes' END) ON CONFLICT(source) DO UPDATE SET synced_at=EXCLUDED.synced_at",
      [selectedCount > 0 && episodeCount > 0]
    );
    console.info("APIShort DramaWave Anime sync result", {
      inserted, catalogCandidates: catalogCount, selectedDramas: selectedCount,
      episodesFound: episodeCount, apiRequests: budget.used, apiRequestLimit: 5,
      source: SOURCE.catalog, language: "vi", rateLimited,
      outcome: episodeCount > 0 ? "episodes-found" : "empty-or-error",
    });
  } finally {
    try { await lockClient.query("SELECT pg_advisory_unlock(72420261203)"); } finally { lockClient.release(); }
  }
}
