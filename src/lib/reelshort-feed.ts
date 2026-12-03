import { ensureDatabase, getPool } from "@/lib/db";

type Book = { book_id?: string; filtered_title?: string; book_title?: string; book_pic?: string; special_desc?: string; chapter_count?: number };
type Episode = { episode?: number; chapter_id?: string; chapter_name?: string };
declare global { var reelShortFeedSyncAt: number | undefined; }

const API_ROOT = (process.env.REELSHORT_API_BASE_URL || "https://reelshort.dramaview.web.id/api/v1/reelshort").replace(/\/+$/, "");

async function getJson(path: string) {
  const response = await fetch(API_ROOT + path, {
    headers: { Accept: "application/json", "User-Agent": "TikShorts/1.0" },
    cache: "no-store",
    signal: AbortSignal.timeout(18000),
  });
  if (!response.ok) throw new Error("ReelShort API trả về HTTP " + response.status);
  return response.json();
}

export async function syncReelShortFeed(force = false) {
  const now = Date.now();
  if (!force && globalThis.reelShortFeedSyncAt && now - globalThis.reelShortFeedSyncAt < 5 * 60 * 1000) return;
  globalThis.reelShortFeedSyncAt = now;
  await ensureDatabase();
  const db = getPool();
  try {
    const payload = await getJson("/newrelease");
    const books: Book[] = Array.isArray(payload?.books) ? payload.books.slice(0, 30) : [];
    if (!books.length) return;
    await db.query(
      "INSERT INTO users(username,avatar,bio) VALUES('reelshort_official','https://placehold.co/100x100/fe2c55/ffffff?text=RS','Nguồn phim ngắn ReelShort') ON CONFLICT(username) DO NOTHING"
    );
    const creator = await db.query("SELECT id FROM users WHERE username='reelshort_official' LIMIT 1");
    const creatorId = creator.rows[0]?.id;
    if (!creatorId) throw new Error("Không khởi tạo được tài khoản nguồn ReelShort.");

    for (const book of books) {
      if (!book.book_id || !book.filtered_title || !book.book_title) continue;
      await db.query(
        "INSERT INTO reelshort_books(book_id,filtered_title,book_title,book_pic,special_desc,chapter_count,shelf_name,synced_at) VALUES($1,$2,$3,$4,$5,$6,'newrelease',NOW()) ON CONFLICT(book_id) DO UPDATE SET filtered_title=EXCLUDED.filtered_title,book_title=EXCLUDED.book_title,book_pic=EXCLUDED.book_pic,special_desc=EXCLUDED.special_desc,chapter_count=EXCLUDED.chapter_count,synced_at=NOW()",
        [book.book_id, book.filtered_title, book.book_title, book.book_pic || null, book.special_desc || null, Number(book.chapter_count || 0)]
      );
    }

    for (let offset = 0; offset < books.length; offset += 3) {
      const batch = books.slice(offset, offset + 3);
      await Promise.all(batch.map(async (book) => {
        if (!book.book_id || !book.filtered_title || !book.book_title) return;
        try {
          const episodePayload = await getJson("/episodes/" + encodeURIComponent(book.book_id) + "?filtered_title=" + encodeURIComponent(book.filtered_title));
          const episodes: Episode[] = Array.isArray(episodePayload?.episodes) ? episodePayload.episodes : [];
          for (const ep of episodes) {
            const episode = Number(ep.episode);
            if (!Number.isInteger(episode) || episode < 1 || !ep.chapter_id) continue;
            await db.query(
              "INSERT INTO reelshort_episodes(book_id,episode,chapter_id,chapter_name) VALUES($1,$2,$3,$4) ON CONFLICT(book_id,episode) DO UPDATE SET chapter_id=EXCLUDED.chapter_id,chapter_name=EXCLUDED.chapter_name",
              [book.book_id, episode, ep.chapter_id, ep.chapter_name || ("Tập " + episode)]
            );
            const description = (book.book_title + " · Tập " + episode + (book.special_desc ? " — " + book.special_desc : "")).slice(0, 500);
            await db.query(
              "INSERT INTO videos(creator_id,description,music,reelshort_book_id,reelshort_episode,reelshort_chapter_id,reelshort_filtered_title,reelshort_cover_url,created_at) VALUES($1::uuid,$2,$3,$4,$5,$6,$7,$8,NOW() - (($9::int - $5::int) * INTERVAL '1 second')) ON CONFLICT DO NOTHING",
              [creatorId, description, "ReelShort · " + book.book_title, book.book_id, episode, ep.chapter_id, book.filtered_title, book.book_pic || null, Number(book.chapter_count || episode)]
            );
          }
        } catch (error) {
          console.error("reelshort/feed episodes", book.book_id, error);
        }
      }));
    }
  } catch (error) {
    console.error("reelshort/feed sync", error);
    throw error;
  }
}
