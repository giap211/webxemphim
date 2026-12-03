import { NextRequest, NextResponse } from "next/server";
import { ensureDatabase, getPool } from "@/lib/db";

export const runtime = "nodejs";
const API_ROOT = (process.env.REELSHORT_API_BASE_URL || "https://reelshort.dramaview.web.id/api/v1/reelshort").replace(/\/+$/, "");
type Book = { book_id?: string; book_title?: string; filtered_title?: string; book_pic?: string; special_desc?: string; chapter_count?: number };
type Episode = { episode?: number; chapter_id?: string; chapter_name?: string };

async function upstream(path: string) {
  const response = await fetch(API_ROOT + path, {
    headers: { Accept: "application/json", "User-Agent": "TikShorts/1.0" },
    cache: "no-store",
    signal: AbortSignal.timeout(20000),
  });
  const body = await response.json().catch(() => null);
  if (!response.ok) throw new Error("ReelShort API (" + response.status + "): " + String(body?.message || body?.error || response.statusText).slice(0, 220));
  return body;
}
async function saveBooks(books: Book[], shelf: string) {
  await ensureDatabase();
  for (const book of books) {
    if (!book.book_id || !book.filtered_title || !book.book_title) continue;
    await getPool().query(
      "INSERT INTO reelshort_books(book_id,filtered_title,book_title,book_pic,special_desc,chapter_count,shelf_name,synced_at) VALUES($1,$2,$3,$4,$5,$6,$7,NOW()) ON CONFLICT(book_id) DO UPDATE SET filtered_title=EXCLUDED.filtered_title,book_title=EXCLUDED.book_title,book_pic=EXCLUDED.book_pic,special_desc=EXCLUDED.special_desc,chapter_count=EXCLUDED.chapter_count,shelf_name=CASE WHEN EXCLUDED.shelf_name='search' THEN reelshort_books.shelf_name ELSE EXCLUDED.shelf_name END,synced_at=NOW()",
      [book.book_id, book.filtered_title, book.book_title, book.book_pic || null, book.special_desc || null, Number(book.chapter_count || 0), shelf],
    );
  }
}
async function cachedBooks(shelf: string, search?: string) {
  await ensureDatabase();
  const result = search
    ? await getPool().query("SELECT book_id,filtered_title,book_title,book_pic,special_desc,chapter_count,shelf_name FROM reelshort_books WHERE book_title ILIKE $1 OR filtered_title ILIKE $1 ORDER BY synced_at DESC LIMIT 30", ["%" + search + "%"])
    : await getPool().query("SELECT book_id,filtered_title,book_title,book_pic,special_desc,chapter_count,shelf_name FROM reelshort_books WHERE shelf_name=$1 ORDER BY synced_at DESC LIMIT 40", [shelf]);
  return result.rows;
}

export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const action = params.get("action") || "catalog";
  try {
    if (action === "catalog") {
      const shelf = params.get("shelf") || "newrelease";
      const endpoints: Record<string, string> = { newrelease: "/newrelease", recommend: "/recommend", dramadub: "/dramadub" };
      if (!endpoints[shelf]) return NextResponse.json({ error: "Danh mục ReelShort không hợp lệ." }, { status: 400 });
      try {
        const payload = await upstream(endpoints[shelf]);
        const books = Array.isArray(payload?.books) ? payload.books as Book[] : [];
        await saveBooks(books, shelf);
        return NextResponse.json({ shelf, books, cached: false }, { headers: { "Cache-Control": "private, max-age=300" } });
      } catch (error) {
        console.error("reelshort/catalog upstream", error);
        const books = await cachedBooks(shelf);
        if (books.length) return NextResponse.json({ shelf, books, cached: true, warning: "Đang hiển thị dữ liệu đã lưu do nguồn ReelShort tạm thời không phản hồi." });
        throw error;
      }
    }
    if (action === "search") {
      const q = (params.get("q") || "").trim().slice(0, 80);
      if (q.length < 2) return NextResponse.json({ error: "Nhập ít nhất 2 ký tự để tìm phim." }, { status: 400 });
      try {
        const payload = await upstream("/search?keywords=" + encodeURIComponent(q));
        const books = Array.isArray(payload?.results) ? payload.results as Book[] : [];
        await saveBooks(books, "search");
        return NextResponse.json({ books, cached: false });
      } catch (error) {
        console.error("reelshort/search upstream", error);
        const books = await cachedBooks("search", q);
        if (books.length) return NextResponse.json({ books, cached: true, warning: "Đang hiển thị kết quả đã lưu." });
        throw error;
      }
    }
    if (action === "episodes") {
      const bookId = (params.get("bookId") || "").trim();
      const slug = (params.get("slug") || "").trim();
      if (!/^[A-Za-z0-9_-]{3,100}$/.test(bookId) || !/^[a-z0-9-]{1,180}$/.test(slug)) return NextResponse.json({ error: "Thông tin phim không hợp lệ." }, { status: 400 });
      try {
        const payload = await upstream("/episodes/" + encodeURIComponent(bookId) + "?filtered_title=" + encodeURIComponent(slug));
        const episodes = Array.isArray(payload?.episodes) ? payload.episodes as Episode[] : [];
        await ensureDatabase();
        for (const ep of episodes) {
          const number = Number(ep.episode);
          if (!Number.isInteger(number) || number < 1 || !ep.chapter_id) continue;
          await getPool().query(
            "INSERT INTO reelshort_episodes(book_id,episode,chapter_id,chapter_name) VALUES($1,$2,$3,$4) ON CONFLICT(book_id,episode) DO UPDATE SET chapter_id=EXCLUDED.chapter_id,chapter_name=EXCLUDED.chapter_name",
            [bookId, number, ep.chapter_id, ep.chapter_name || ("Tập " + number)],
          );
        }
        return NextResponse.json({ episodes, cached: false });
      } catch (error) {
        console.error("reelshort/episodes upstream", error);
        await ensureDatabase();
        const cached = await getPool().query("SELECT episode,chapter_id,chapter_name FROM reelshort_episodes WHERE book_id=$1 ORDER BY episode", [bookId]);
        if (cached.rows.length) return NextResponse.json({ episodes: cached.rows, cached: true });
        throw error;
      }
    }
    if (action === "video") {
      const bookId = (params.get("bookId") || "").trim();
      const slug = (params.get("slug") || "").trim();
      const chapterId = (params.get("chapterId") || "").trim();
      const episode = Number(params.get("episode"));
      if (!/^[A-Za-z0-9_-]{3,100}$/.test(bookId) || !/^[a-z0-9-]{1,180}$/.test(slug) || !/^[A-Za-z0-9_-]{1,150}$/.test(chapterId) || !Number.isInteger(episode) || episode < 1) return NextResponse.json({ error: "Thông tin tập phim không hợp lệ." }, { status: 400 });
      const payload = await upstream("/video/" + encodeURIComponent(bookId) + "/" + episode + "?filtered_title=" + encodeURIComponent(slug) + "&chapter_id=" + encodeURIComponent(chapterId));
      const videoUrl = typeof payload?.video_url === "string" ? payload.video_url : "";
      if (!videoUrl) return NextResponse.json({ error: "ReelShort chưa trả về đường dẫn phát cho tập này." }, { status: 502 });
      if (new URL(videoUrl).protocol !== "https:") return NextResponse.json({ error: "Nguồn video không an toàn." }, { status: 502 });
      return NextResponse.json({ videoUrl, duration: Number(payload?.duration || 0), episode }, { headers: { "Cache-Control": "private, no-store" } });
    }
    return NextResponse.json({ error: "Tác vụ ReelShort không hợp lệ." }, { status: 400 });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Không thể kết nối nguồn ReelShort.";
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
