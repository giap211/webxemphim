import { ensureDatabase, getPool } from "@/lib/db";

type Item = Record<string, any>;
declare global { var apiShortSyncAt: number | undefined; }

const ROOT = "https://apishort.com/v1";
const SOURCE = {
  platform: "dramawave",
  catalog: "/dramawave/api/anime?lang=vi&next=1",
  detail: (id: string) => `/dramawave/api/drama/${encodeURIComponent(id)}?lang=vi`,
};

function flatten(value: any, out: Item[] = [], depth = 0): Item[] {
  if (depth > 5 || value == null) return out;
  if (Array.isArray(value)) { for (const item of value) flatten(item, out, depth + 1); return out; }
  if (typeof value !== "object") return out;
  if (Object.keys(value).some(k => /^(id|vid|book.?id|drama.?id|series.?id|video.?id|episode.?id)$/i.test(k))) out.push(value);
  for (const [key, child] of Object.entries(value)) if (typeof child === "object" && child !== null) flatten(child, out, depth + 1);
  return out;
}
function pick(item: Item, keys: string[]) {
  for (const key of keys) if (item[key] !== undefined && item[key] !== null && item[key] !== "") return item[key];
  return undefined;
}
function hasVietnamese(item: Item) {
  const metadata = languageFields(item).map(entry => entry.value).join(" ").toLowerCase();
  const text = [titleOf(item), item.description, item.desc, item.intro, item.synopsis].filter(Boolean).join(" ").toLowerCase();
  const explicitVietnamese = /lồng\s*tiếng|viet\s*sub|vietsub|phụ\s*đề.{0,18}việt|sub.{0,12}việt/i.test(text);
  return explicitVietnamese || /vietnamese|vietnam|tiếng việt|vietsub|vi-vn|(^|[\s"'=:,\[])vi([\s"'=:,\],]|$)/i.test(metadata);
}
async function api(path: string, budget: { used: number }) {
  if (budget.used >= 5) throw new Error("APIShort request budget exhausted (5 per sync).");
  budget.used += 1;
  const key = process.env.APISHORT_API_KEY;
  if (!key) throw new Error("Thiếu APISHORT_API_KEY trên môi trường máy chủ.");
  const response = await fetch(ROOT + path, { headers: { "X-API-Key": key, Accept: "application/json" }, cache: "no-store", signal: AbortSignal.timeout(18000) });
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new Error("APIShort HTTP " + response.status);
  return data;
}
function idOf(item: Item) { return String(pick(item, ["bookId","book_id","dramaId","drama_id","series_id","seriesId","drama_id","id","vid","video_id"]) ?? ""); }
function titleOf(item: Item) { return String(pick(item, ["bookTitle","book_title","title","name","drama_name","drama_title","series_name"]) ?? ""); }
function coverOf(item: Item) { return String(pick(item, ["bookPic","book_pic","cover","cover_url","coverUrl","poster","poster_url","thumbnail","image"]) ?? ""); }
function episodeNo(item: Item, fallback: number) { const n = Number(pick(item, ["episode","episodeNo","episode_no","chapter","chapterNo","chapter_no","ep","ep_no","index","number"]) ?? fallback); return Number.isInteger(n) && n > 0 ? n : fallback; }
function languageFields(value: any, out: Array<{key:string;value:string}> = [], depth = 0) {
  if (depth > 4 || value == null || typeof value !== "object") return out;
  for (const [key, child] of Object.entries(value)) {
    if (/(audio|dub|voice|subtitle|caption|language|lang|locale)/i.test(key)) {
      out.push({ key, value: typeof child === "string" ? child : JSON.stringify(child).slice(0, 180) });
    }
    if (child && typeof child === "object") languageFields(child, out, depth + 1);
  }
  return out.slice(0, 20);
}
function keyedMetadata(value: any, pattern: RegExp, out: string[] = [], depth = 0): string[] {
  if (depth > 5 || value == null || typeof value !== "object") return out;
  for (const [key, child] of Object.entries(value)) {
    if (pattern.test(key)) {
      if (typeof child === "string" || typeof child === "number") out.push(String(child));
      else if (typeof child === "boolean" && child) out.push(key);
      else if (Array.isArray(child)) out.push(child.map(String).join(" "));
    }
    if (child && typeof child === "object") keyedMetadata(child, pattern, out, depth + 1);
  }
  return out;
}
function isChineseAiAnimation(item: Item) {
  const country = keyedMetadata(item, /(country|country.?code|area|region|origin|nationality|production.?country)/i).join(" ").toLowerCase();
  const china = /中国|china|mainland|zh-cn|\bcn\b/.test(country);
  const aiMeta = keyedMetadata(item, /(ai|aigc|artificial|generated|generation|animation.?type|content.?type|production.?type|genre|category|tag)/i).join(" ");
  const text = [titleOf(item), item.description, item.desc, item.intro, item.synopsis].filter(Boolean).join(" ");
  const ai = /\bai\b|aigc|人工智能|ai动画|ai动漫|ai生成|ai制作|生成式|ai-generated|ai generated|made with ai/i.test(aiMeta + " " + text);
  return china && ai;
}
function streamUrlOf(value: any, depth = 0): string {
  if (depth > 7 || value == null) return "";
  if (typeof value === "string") return /^https?:\/\//i.test(value) ? value : "";
  if (Array.isArray(value)) {
    for (const item of value) { const found = streamUrlOf(item, depth + 1); if (found) return found; }
    return "";
  }
  if (typeof value !== "object") return "";
  const preferred = ["video_1080","video_720","video","video_url","videoUrl","play_url","playUrl","stream_url","streamUrl","url","src","video_480","hls_url","m3u8"];
  for (const key of preferred) if (value[key] !== undefined) { const found = streamUrlOf(value[key], depth + 1); if (found) return found; }
  for (const [key, child] of Object.entries(value)) if (/(video|play|stream|url|hls|file|link)/i.test(key)) { const found = streamUrlOf(child, depth + 1); if (found) return found; }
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
  if (!force && globalThis.apiShortSyncAt && now - globalThis.apiShortSyncAt < 12 * 60 * 60 * 1000) return;
  globalThis.apiShortSyncAt = now;
  await ensureDatabase();
  const db = getPool();
  const lockClient = await db.connect();
  const lock = await lockClient.query("SELECT pg_try_advisory_lock(72420261203) AS locked");
  if (!lock.rows[0]?.locked) { lockClient.release(); return; }
  try {
    const state = await db.query("SELECT synced_at FROM source_sync_state WHERE source='apishort_ai_cn_vi_v2'");
    if (!force && state.rows[0] && now - new Date(state.rows[0].synced_at).getTime() < 12 * 60 * 60 * 1000) return;
    const user = await db.query("INSERT INTO users(username,avatar,bio) VALUES('apishort_ai_cn','https://placehold.co/100x100/fe2c55/ffffff?text=AI','Hoạt hình AI Trung Quốc · APIShort') ON CONFLICT(username) DO UPDATE SET bio=EXCLUDED.bio RETURNING id");
    const creatorId = user.rows[0].id;
    let inserted = 0;
    let rateLimited = false;
    const budget = { used: 0 };
    try {
      // One Anime catalog call plus at most four DramaWave detail calls.
      const payload = await api(SOURCE.catalog, budget);
      const catalogItems = flatten(payload)
        .filter(item => idOf(item) && titleOf(item));
      // DramaWave's dedicated Anime endpoint is the reliable category filter.
      // Country/AI/Vietnamese flags are ranked when present, not required:
      // the provider often omits those fields even when lang=vi is requested.
      const candidates = Array.from(new Map(catalogItems
        .sort((a, b) => Number(isChineseAiAnimation(b)) - Number(isChineseAiAnimation(a)))
        .map(item => [idOf(item), item])).values()).slice(0, 4);
      let episodeCount = 0;
      for (const drama of candidates) {
        if (budget.used >= 5 || rateLimited) break;
        const dramaId = idOf(drama);
        const poster = coverOf(drama);
        try {
          const detailPayload = await api(SOURCE.detail(dramaId), budget);
          const episodes = flatten(detailPayload).filter(item => {
            const episodeId = pick(item, ["chapterId","chapter_id","episodeId","episode_id","id","vid"]);
            const episodeNumber = pick(item, ["episode","episodeNo","episode_no","chapter","chapterNo","chapter_no","ep","ep_no","number"]);
            return !!episodeId && (episodeNumber !== undefined || !!streamUrlOf(item));
          }).slice(0, 30);
          episodeCount += episodes.length;
          let fallback = 0;
          for (const ep of episodes) {
            fallback++;
            const number = episodeNo(ep, fallback);
            const chapterId = String(pick(ep, ["chapterId","chapter_id","episodeId","episode_id","id","vid"]) ?? number);
            const desc = (titleOf(drama) + " · Tập " + number).slice(0, 500);
            const videoUrl = streamUrlOf(ep);
            const expiresAt = videoUrl ? streamExpiryOf(ep) : null;
            const result = await db.query(
              "INSERT INTO videos(creator_id,description,music,reelshort_book_id,reelshort_episode,reelshort_chapter_id,reelshort_filtered_title,reelshort_cover_url,apishort_video_url,apishort_video_expires_at,created_at) VALUES($1::uuid,$2,$3,$4,$5,$6,$7,$8,$9,$10,NOW() - (($11::int - $5::int) * INTERVAL '1 second')) ON CONFLICT (reelshort_book_id,reelshort_episode) WHERE reelshort_book_id IS NOT NULL DO UPDATE SET apishort_video_url=COALESCE(EXCLUDED.apishort_video_url,videos.apishort_video_url),apishort_video_expires_at=COALESCE(EXCLUDED.apishort_video_expires_at,videos.apishort_video_expires_at) RETURNING id",
              [creatorId, desc, "APIShort · DramaWave Anime · lang=vi", dramaId, number, chapterId, SOURCE.platform, poster || null, videoUrl || null, expiresAt, number]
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
    await db.query("INSERT INTO source_sync_state(source,synced_at) VALUES('apishort_ai_cn_vi_v2',NOW()) ON CONFLICT(source) DO UPDATE SET synced_at=NOW()");
    console.info("APIShort Chinese AI animation feed synced", {
      inserted, catalogCandidates: catalogItems.length, selectedDramas: candidates.length,
      episodesFound: episodeCount, apiRequests: budget.used, apiRequestLimit: 5,
      source: SOURCE.catalog, metadataFlagsUsedForRanking: true, languageRequest: "vi", rateLimited
    });
  } finally {
    try { await lockClient.query("SELECT pg_advisory_unlock(72420261203)"); } finally { lockClient.release(); }
  }
}
