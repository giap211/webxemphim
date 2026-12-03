import { ensureDatabase, getPool } from "@/lib/db";

type MovieItem = {
  slug?: string;
  name?: string;
  origin_name?: string;
  thumb_url?: string;
  poster_url?: string;
  year?: number | string;
  category?: Array<{ name?: string; slug?: string }>;
  country?: Array<{ name?: string; slug?: string }>;
};
type EpisodeItem = { name?: string; slug?: string; filename?: string; link_m3u8?: string };
type EpisodeServer = { server_name?: string; server_data?: EpisodeItem[] };
type MovieDetail = {
  movie?: MovieItem & { episode_total?: string | number };
  episodes?: EpisodeServer[];
};
declare global { var phimApiSyncAt: number | undefined; }

const API_ROOT = "https://phimapi.com";
const IMAGE_ROOT = "https://phimimg.com";
const SYNC_INTERVAL_MS = 10 * 60 * 1000;

function slugOf(value?: string) { return String(value || "").toLowerCase().trim(); }
function isTargetMovie(movie: MovieItem) {
  const categories = Array.isArray(movie.category) ? movie.category : [];
  const countries = Array.isArray(movie.country) ? movie.country : [];
  return categories.some((x) => slugOf(x.slug) === "hoat-hinh" || slugOf(x.name) === "hoạt hình")
    && countries.some((x) => slugOf(x.slug) === "trung-quoc" || slugOf(x.name) === "trung quốc");
}
function imageUrl(value?: string) {
  if (!value) return null;
  if (/^https?:\/\//i.test(value)) return value;
  return IMAGE_ROOT + "/" + value.replace(/^\/+/, "");
}
async function getJson<T>(path: string): Promise<T> {
  const response = await fetch(API_ROOT + path, {
    headers: { Accept: "application/json", "User-Agent": "TikShorts/1.0" },
    cache: "no-store",
    signal: AbortSignal.timeout(18000),
  });
  if (!response.ok) throw new Error("PhimAPI trả về HTTP " + response.status);
  return response.json() as Promise<T>;
}
function episodeNumber(name: string, fallback: number) {
  const match = name.match(/\d+/);
  return match ? Math.max(1, Number(match[0])) : fallback;
}

export async function syncPhimApiFeed(force = false) {
  await ensureDatabase();
  const db = getPool();
  const client = await db.connect();
  let locked = false;
  try {
    const lock = await client.query("SELECT pg_try_advisory_lock(83420261203) AS locked");
    locked = Boolean(lock.rows[0]?.locked);
    if (!locked) return;
    const now = Date.now();
    if (!force && globalThis.phimApiSyncAt && now - globalThis.phimApiSyncAt < SYNC_INTERVAL_MS) return;
    const state = await client.query("SELECT synced_at FROM source_sync_state WHERE source='phimapi_china_animation' LIMIT 1");
    if (!force && state.rows[0]?.synced_at && Date.now() - new Date(state.rows[0].synced_at).getTime() < SYNC_INTERVAL_MS) {
      globalThis.phimApiSyncAt = now;
      return;
    }

    const list = await getJson<{ data?: { items?: MovieItem[] } }>(
      "/v1/api/danh-sach/hoat-hinh?country=trung-quoc&page=1&limit=20"
    );
    const movies = (Array.isArray(list?.data?.items) ? list.data.items : [])
      .filter((movie) => movie.slug && isTargetMovie(movie))
      .slice(0, 12);

    await client.query(
      "INSERT INTO users(username,avatar,bio) VALUES('phimapi_official','https://placehold.co/100x100/fe2c55/ffffff?text=PA','Phim hoạt hình Trung Quốc · PhimAPI') ON CONFLICT(username) DO NOTHING"
    );
    const creator = await client.query("SELECT id FROM users WHERE username='phimapi_official' LIMIT 1");
    const creatorId = creator.rows[0]?.id;
    if (!creatorId) throw new Error("Không khởi tạo được tài khoản nguồn PhimAPI.");

    let imported = 0;
    for (let offset = 0; offset < movies.length; offset += 3) {
      const batch = movies.slice(offset, offset + 3);
      await Promise.all(batch.map(async (item, batchIndex) => {
        try {
          const detail = await getJson<MovieDetail>("/phim/" + encodeURIComponent(item.slug!));
          const movie = detail.movie;
          if (!movie || !isTargetMovie(movie)) return;
          const title = String(movie.name || item.name || "Hoạt hình Trung Quốc").slice(0, 180);
          const cover = imageUrl(movie.poster_url || movie.thumb_url || item.poster_url || item.thumb_url);
          const seen = new Set<number>();
          for (const server of detail.episodes || []) {
            const serverName = String(server.server_name || "PhimAPI").slice(0, 120);
            for (let i = 0; i < (server.server_data || []).length; i++) {
              const ep = server.server_data![i];
              const episodeName = String(ep.name || ep.slug || ep.filename || "").trim();
              const m3u8 = String(ep.link_m3u8 || "").trim();
              if (!episodeName || !/^https:\/\//i.test(m3u8)) continue;
              const number = episodeNumber(episodeName, i + 1);
              if (seen.has(number)) continue;
              seen.add(number);
              const description = (title + " · " + episodeName + " · Hoạt hình Trung Quốc").slice(0, 500);
              const result = await client.query(
                "INSERT INTO videos(creator_id,description,music,phimapi_slug,phimapi_episode,phimapi_episode_name,phimapi_server_name,phimapi_cover_url,created_at) VALUES($1::uuid,$2,$3,$4,$5,$6,$7,$8,NOW() - (($9::int - $5::int) * INTERVAL '1 second') - ($10::int * INTERVAL '1 minute')) ON CONFLICT DO NOTHING RETURNING id",
                [creatorId, description, "PhimAPI · " + title, item.slug, number, episodeName, serverName, cover, Math.max(1, (movies.length - offset - batchIndex) * 100), offset + batchIndex]
              );
              if (result.rowCount) imported++;
            }
          }
        } catch (error) {
          console.error("phimapi/feed detail", item.slug, error);
        }
      }));
    }

    await client.query(
      "INSERT INTO source_sync_state(source,synced_at) VALUES('phimapi_china_animation',NOW()) ON CONFLICT(source) DO UPDATE SET synced_at=NOW()"
    );
    globalThis.phimApiSyncAt = Date.now();
    console.info("phimapi/feed synced", { movies: movies.length, imported });
  } finally {
    try { if (locked) await client.query("SELECT pg_advisory_unlock(83420261203)"); }
    finally { client.release(); }
  }
}
