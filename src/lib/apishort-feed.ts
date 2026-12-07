import { ensureDatabase, getPool } from "@/lib/db";

type Item = Record<string, any>;

const ROOT = "https://apishort.com/v1";
const SOURCES = [
  { platform: "shortmax", catalog: "/shortmax/api/v1/new?lang=vi&page=1", episodes: (id: string) => `/shortmax/api/v1/alleps/${encodeURIComponent(id)}?lang=vi` },
  { platform: "shortmax", catalog: "/shortmax/api/v1/popular?lang=vi&page=1", episodes: (id: string) => `/shortmax/api/v1/alleps/${encodeURIComponent(id)}?lang=vi` },
  { platform: "shortmax", catalog: "/shortmax/api/v1/hot?lang=vi&page=1", episodes: (id: string) => `/shortmax/api/v1/alleps/${encodeURIComponent(id)}?lang=vi` },
];

function flatten(value: any, out: Item[] = [], depth = 0): Item[] {
  if (depth > 6 || value == null) return out;
  if (Array.isArray(value)) {
    for (const item of value) flatten(item, out, depth + 1);
    return out;
  }
  if (typeof value !== "object") return out;
  if (Object.keys(value).some(k => /^(id|vid|book.?id|drama.?id|series.?id|video.?id|episode.?id|playlet.?id)$/i.test(k))) out.push(value);
  for (const child of Object.values(value)) if (child && typeof child === "object") flatten(child, out, depth + 1);
  return out;
}
function pick(item: Item, keys: string[]) {
  for (const key of keys) if (item[key] !== undefined && item[key] !== null && item[key] !== "") return item[key];
  return undefined;
}
function idOf(item: Item) {
  return String(pick(item, ["bookId","book_id","dramaId","drama_id","series_id","seriesId","id","vid","video_id"]) ?? "");
}
function titleOf(item: Item) {
  return String(pick(item, ["bookTitle","book_title","title","name","drama_name","series_name"]) ?? "");
}
function coverOf(item: Item) {
  return String(pick(item, ["bookPic","book_pic","cover","cover_url","coverUrl","poster","poster_url","thumbnail","image"]) ?? "");
}
function languageFields(value: any, out: Array<{key:string;value:string}> = [], depth = 0) {
  if (depth > 5 || value == null || typeof value !== "object") return out;
  for (const [key, child] of Object.entries(value)) {
    if (/(audio|dub|voice|subtitle|caption|language|lang|locale)/i.test(key)) {
      out.push({ key, value: typeof child === "string" ? child : JSON.stringify(child).slice(0, 180) });
    }
    if (child && typeof child === "object") languageFields(child, out, depth + 1);
  }
  return out.slice(0, 30);
}
function hasVietnamese(item: Item) {
  const metadata = languageFields(item).map(entry => entry.value).join(" ").toLowerCase();
  const text = [titleOf(item), item.description, item.desc, item.intro, item.synopsis].filter(Boolean).join(" ").toLowerCase();
  const explicitVietnamese = /lồng\s*tiếng|viet\s*sub|vietsub|phụ\s*đề.{0,18}việt|sub.{0,12}việt/i.test(text);
  return explicitVietnamese || /vietnamese|vietnam|tiếng việt|vietsub|vi-vn|(^|[\s"'=:,\[])vi([\s"'=:,\],]|$)/i.test(metadata);
}
function metadataValues(value: any, out: Array<{key:string;value:string}> = [], depth = 0) {
  if (depth > 5 || value == null || typeof value !== "object") return out;
  for (const [key, child] of Object.entries(value)) {
    if (/(country|region|origin|nation|area|genre|category|type|tag|class|kind|style|subject)/i.test(key)) {
      const values = Array.isArray(child) ? child : [child];
      for (const entry of values) {
        if (typeof entry === "string" || typeof entry === "number") out.push({ key: key.toLowerCase(), value: String(entry).toLowerCase() });
        else if (entry && typeof entry === "object") {
          const label = pick(entry as Item, ["name","title","label","value","text","code"]);
          if (label !== undefined) out.push({ key: key.toLowerCase(), value: String(label).toLowerCase() });
        }
      }
    }
    if (child && typeof child === "object") metadataValues(child, out, depth + 1);
  }
  return out.slice(0, 80);
}
function isChineseAnimation(item: Item) {
  const fields = metadataValues(item);
  const country = fields.filter(x => /(country|region|origin|nation|area)/i.test(x.key)).map(x => x.value).join(" ");
  const genres = fields.filter(x => /(genre|category|type|tag|class|kind|style|subject)/i.test(x.key)).map(x => x.value).join(" ");
  const titleAndDescription = [
    titleOf(item), item.description, item.desc, item.intro, item.synopsis,
    item.category, item.genre, item.tags, item.type, item.country, item.region, item.origin,
  ].flat().filter(Boolean).join(" ").toLowerCase();
  const isChina = /\b(china|chinese|cn|chn|mainland china)\b|中国|中國|国产|國產/.test(country) ||
    /\b(chinese animation|chinese anime|donghua)\b|中国动画|中國動畫|国漫|國漫/.test(titleAndDescription);
  const isAnimation = /\b(animation|animated|anime|donghua)\b|动画|動漫|动漫|番剧|番劇/.test(genres) ||
    /\b(chinese animation|chinese anime|donghua)\b|中国动画|中國動畫|国漫|國漫/.test(titleAndDescription);
  return isChina && isAnimation;
}
function episodeNo(item: Item, fallback: number) {
  const n = Number(pick(item, ["episode","episodeNo","episode_no","chapter","chapterNo","chapter_no","index","number","sort"]) ?? fallback);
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
    const state = await db.query("SELECT synced_at FROM source_sync_state WHERE source='apishort_shortmax_cn_animation_v1'");
    if (!force && state.rows[0] && now - new Date(state.rows[0].synced_at).getTime() < 30 * 60 * 1000) return;
    const user = await db.query("INSERT INTO users(username,avatar,bio) VALUES('apishort_ai_cn','https://placehold.co/100x100/fe2c55/ffffff?text=AI','Hoạt hình Trung Quốc · APIShort / ShortMax') ON CONFLICT(username) DO UPDATE SET bio=EXCLUDED.bio RETURNING id");
    const creatorId = user.rows[0].id;
    let inserted = 0;
    let rateLimited = false;
    let catalogCount = 0;
    let eligibleCount = 0;
    let selectedCount = 0;
    let episodeCount = 0;
    const budget = { used: 0 };
    const sourceIndex = Math.floor(now / (12 * 60 * 60 * 1000)) % SOURCES.length;
    const source = SOURCES[sourceIndex];
    try {
      const payload = await api(source.catalog, budget);
      const catalogItems = flatten(payload).filter(item => idOf(item) && titleOf(item));
      catalogCount = catalogItems.length;
      const uniqueItems = Array.from(new Map<string, Item>(catalogItems.map(item => [idOf(item), item] as [string, Item])).values());
      const candidates = uniqueItems.filter(item => hasVietnamese(item) && isChineseAnimation(item)).slice(0, 4);
      eligibleCount = candidates.length;
      selectedCount = candidates.length;
      for (const drama of candidates) {
        if (budget.used >= 5 || rateLimited) break;
        const dramaId = idOf(drama);
        const poster = coverOf(drama);
        try {
          const epPayload = await api(source.episodes(dramaId), budget);
          const episodes = flatten(epPayload).filter(item => hasVietnamese(item) || hasVietnamese(drama)).slice(0, 100);
          episodeCount += episodes.length;
          let fallback = 0;
          for (const ep of episodes) {
            fallback++;
            const number = episodeNo(ep, fallback);
            const chapterId = String(pick(ep, ["chapterId","chapter_id","episodeId","episode_id","id","vid"]) ?? number);
            const description = (titleOf(drama) + " · Tập " + number + (pick(drama, ["description","desc","intro","synopsis"]) ? " — " + String(pick(drama, ["description","desc","intro","synopsis"])) : "")).slice(0, 500);
            const videoUrl = streamUrlOf(ep);
            const expiresAt = videoUrl ? streamExpiryOf(ep) : null;
            const result = await db.query(
              "INSERT INTO videos(creator_id,description,music,reelshort_book_id,reelshort_episode,reelshort_chapter_id,reelshort_filtered_title,reelshort_cover_url,apishort_video_url,apishort_video_expires_at,created_at) VALUES($1::uuid,$2,$3,$4,$5,$6,$7,$8,$9,$10,NOW() - (($11::int - $5::int) * INTERVAL '1 second')) ON CONFLICT (reelshort_book_id,reelshort_episode) WHERE reelshort_book_id IS NOT NULL DO UPDATE SET apishort_video_url=COALESCE(EXCLUDED.apishort_video_url,videos.apishort_video_url),apishort_video_expires_at=COALESCE(EXCLUDED.apishort_video_expires_at,videos.apishort_video_expires_at) RETURNING id",
              [creatorId, description, "APIShort · ShortMax · Hoạt hình Trung Quốc · Tiếng Việt", dramaId, number, chapterId, source.platform, poster || null, videoUrl || null, expiresAt, number]
            );
            inserted += result.rowCount || 0;
          }
        } catch (error) {
          console.error("APIShort ShortMax episode list", dramaId, error);
          if (String(error).includes("429")) rateLimited = true;
        }
      }
    } catch (error) {
      console.error("APIShort ShortMax catalog", error);
      if (String(error).includes("429")) rateLimited = true;
    }
    await db.query(
      "INSERT INTO source_sync_state(source,synced_at) VALUES('apishort_shortmax_cn_animation_v1', CASE WHEN $1::boolean THEN NOW() ELSE NOW() - INTERVAL '29 minutes' END) ON CONFLICT(source) DO UPDATE SET synced_at=EXCLUDED.synced_at",
      [episodeCount > 0]
    );
    console.info("APIShort ShortMax Chinese animation sync", {
      inserted, catalogCandidates: catalogCount, chineseAnimationVietnameseCandidates: eligibleCount,
      selectedDramas: selectedCount, episodesFound: episodeCount, apiRequests: budget.used,
      apiRequestLimit: 5, source: source.catalog, language: "vi", rateLimited,
      outcome: episodeCount > 0 ? "episodes-found" : "no-matching-catalog-items-or-episodes",
    });
  } finally {
    try { await lockClient.query("SELECT pg_advisory_unlock(72420261203)"); } finally { lockClient.release(); }
  }
}
