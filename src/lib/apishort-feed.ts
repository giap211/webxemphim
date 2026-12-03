import { ensureDatabase, getPool } from "@/lib/db";

type Item = Record<string, any>;
declare global { var apiShortSyncAt: number | undefined; }

const ROOT = "https://apishort.com/v1";
const SOURCES = [
  { platform: "shortmax", catalog: "/shortmax/api/v1/new?lang=vi&page=1", episodes: (id: string) => `/shortmax/api/v1/alleps/${encodeURIComponent(id)}?lang=vi` },
  { platform: "shortmax", catalog: "/shortmax/api/v1/popular?lang=vi&page=1", episodes: (id: string) => `/shortmax/api/v1/alleps/${encodeURIComponent(id)}?lang=vi` },
  { platform: "shortmax", catalog: "/shortmax/api/v1/hot?lang=vi&page=1", episodes: (id: string) => `/shortmax/api/v1/alleps/${encodeURIComponent(id)}?lang=vi` },
  { platform: "dramabox", catalog: "/dramabox/api/dramabox/dubbed?classify=terpopuler&page=1&lang=vi", episodes: (id: string) => `/dramabox/api/dramabox/allepisode?bookId=${encodeURIComponent(id)}` },
  { platform: "goodshort", catalog: "/goodshort/home?lang=vi&channel=-1&page=1&size=20", episodes: (id: string) => `/goodshort/chapters/${encodeURIComponent(id)}?lang=vi` },
  { platform: "microdrama", catalog: "/microdrama/api/microdrama/list?lang=vi&page=1&limit=20", episodes: (id: string) => `/microdrama/api/microdrama/drama/${encodeURIComponent(id)}?lang=vi` },
];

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
  const explicitVietnamese = /lồng\\s*tiếng|viet\\s*sub|vietsub|phụ\\s*đề.{0,18}việt|sub.{0,12}việt/i.test(text);
  return explicitVietnamese || /vietnamese|vietnam|tiếng việt|vietsub|vi-vn|(^|[\\s"'=:,\\[])vi([\\s"'=:,\\],]|$)/i.test(metadata);
}
async function api(path: string) {
  const key = process.env.APISHORT_API_KEY;
  if (!key) throw new Error("Thiếu APISHORT_API_KEY trên môi trường máy chủ.");
  const response = await fetch(ROOT + path, { headers: { "X-API-Key": key, Accept: "application/json" }, cache: "no-store", signal: AbortSignal.timeout(18000) });
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new Error("APIShort HTTP " + response.status);
  return data;
}
function idOf(item: Item) { return String(pick(item, ["bookId","book_id","dramaId","drama_id","series_id","seriesId","id","vid","video_id"]) ?? ""); }
function titleOf(item: Item) { return String(pick(item, ["bookTitle","book_title","title","name","drama_name","series_name"]) ?? ""); }
function coverOf(item: Item) { return String(pick(item, ["bookPic","book_pic","cover","cover_url","coverUrl","poster","poster_url","thumbnail","image"]) ?? ""); }
function episodeNo(item: Item, fallback: number) { const n = Number(pick(item, ["episode","episodeNo","episode_no","chapter","chapterNo","chapter_no","index","number"]) ?? fallback); return Number.isInteger(n) && n > 0 ? n : fallback; }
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
  const state = await db.query("SELECT synced_at FROM source_sync_state WHERE source='apishort_vi_v3'");
  if (!force && state.rows[0] && now - new Date(state.rows[0].synced_at).getTime() < 12 * 60 * 60 * 1000) return;
  const user = await db.query("INSERT INTO users(username,avatar,bio) VALUES('apishort_vietnam','https://placehold.co/100x100/fe2c55/ffffff?text=VI','Phim ngắn có tiếng Việt từ APIShort') ON CONFLICT(username) DO UPDATE SET bio=EXCLUDED.bio RETURNING id");
  const creatorId = user.rows[0].id;
  let inserted = 0;
  for (const source of SOURCES) {
    try {
      const payload = await api(source.catalog);
      const allCandidates = flatten(payload).filter(item => idOf(item) && titleOf(item));
      const candidates = allCandidates.filter(item => hasVietnamese(item)).slice(0, 3);
      console.info("APIShort catalog probe", { platform: source.platform, rootKeys: Object.keys(payload || {}).slice(0, 25), candidates: allCandidates.length, vietnamese: candidates.length, titleSample: allCandidates.slice(0, 15).map(titleOf), sample: allCandidates.slice(0, 2).map(item => ({ id: idOf(item), title: titleOf(item), keys: Object.keys(item).slice(0, 35), languages: languageFields(item) })) });
      for (const drama of candidates) {
        const dramaId = idOf(drama);
        const poster = coverOf(drama);
        try {
          const epPayload = await api(source.episodes(dramaId));
          const episodes = flatten(epPayload).filter(item => hasVietnamese(item) || hasVietnamese(drama)).slice(0, 30);
          let fallback = 0;
          for (const ep of episodes) {
            fallback++;
            const number = episodeNo(ep, fallback);
            const chapterId = String(pick(ep, ["chapterId","chapter_id","episodeId","episode_id","id","vid"]) ?? number);
            const desc = (titleOf(drama) + " · Tập " + number + (pick(drama, ["description","desc","intro","synopsis"]) ? " — " + String(pick(drama, ["description","desc","intro","synopsis"])) : "")).slice(0, 500);
            const result = await db.query(
              "INSERT INTO videos(creator_id,description,music,reelshort_book_id,reelshort_episode,reelshort_chapter_id,reelshort_filtered_title,reelshort_cover_url,created_at) VALUES($1::uuid,$2,$3,$4,$5,$6,$7,$8,NOW() - (($9::int - $5::int) * INTERVAL '1 second')) ON CONFLICT DO NOTHING RETURNING id",
              [creatorId, desc, "APIShort · " + source.platform + " · Tiếng Việt", dramaId, number, chapterId, source.platform, poster || null, number]
            );
            inserted += result.rowCount || 0;
          }
        } catch (error) { console.error("apishort episodes", source.platform, dramaId, error); }
      }
    } catch (error) { console.error("apishort catalog", source.platform, error); }
  }
  await db.query("INSERT INTO source_sync_state(source,synced_at) VALUES('apishort_vi_v3',NOW()) ON CONFLICT(source) DO UPDATE SET synced_at=NOW()");
  console.info("APIShort Vietnamese feed synced", { inserted, syncKey: "apishort_vi_v3" });
  } finally {
    try { await lockClient.query("SELECT pg_advisory_unlock(72420261203)"); } finally { lockClient.release(); }
  }
}
