import { NextRequest, NextResponse } from "next/server";
import { ensureDatabase, getPool } from "@/lib/db";
import { getSessionUser } from "@/lib/auth";
import { getYouTubeId } from "@/lib/http";
import { syncApiShortFeed } from "@/lib/apishort-feed";
import { syncHuangguoFeed } from "@/lib/huangguo-feed";

export const runtime = "nodejs";

export async function GET(request: NextRequest) {
  try {
    await ensureDatabase();
    try { await syncHuangguoFeed(); } catch (error) { console.error("huangguo/feed sync", error); }
    try { await syncApiShortFeed(); } catch (error) { console.error("apishort/feed sync", error); }
    const user = await getSessionUser();
    const feed = request.nextUrl.searchParams.get("feed");
    const sort = request.nextUrl.searchParams.get("sort");
    const limit = Math.min(500, Math.max(1, Number(request.nextUrl.searchParams.get("limit") || 30)));
    const bookId = request.nextUrl.searchParams.get("bookId");
    const values: unknown[] = [user?.id || null, limit];
    const bookFilter = bookId ? (values.push(bookId), "AND v.reelshort_book_id=$3") : "";
    const oneMovieFilter = bookId ? "" : "AND (v.reelshort_book_id IS NULL OR v.id = (SELECT v2.id FROM videos v2 WHERE v2.reelshort_book_id=v.reelshort_book_id ORDER BY v2.reelshort_episode ASC NULLS LAST, v2.created_at DESC, v2.id DESC LIMIT 1))";
    const followingFilter = feed === "following" && user ? "AND EXISTS (SELECT 1 FROM follows f WHERE f.follower_id=$1::uuid AND f.following_id=v.creator_id)" : "";
    const order = sort === "popular" ? "v.view_count DESC, v.created_at DESC" : "v.created_at DESC";
    await getPool().query("INSERT INTO videos(videas_asset_id,creator_id,description,music) SELECT vu.videas_asset_id,vu.creator_id,LEFT(COALESCE(NULLIF(vu.description, ''),vu.name,vu.filename),500),LEFT('Âm thanh gốc - @' || u.username,160) FROM videas_uploads vu JOIN users u ON u.id=vu.creator_id WHERE vu.status='ready' AND vu.videas_asset_id IS NOT NULL ON CONFLICT(videas_asset_id) DO NOTHING");
    const result = await getPool().query(
      "SELECT v.id, v.youtube_id, v.videas_asset_id, v.reelshort_book_id, v.reelshort_episode, v.reelshort_chapter_id, v.reelshort_filtered_title, v.reelshort_cover_url, (SELECT rb.chapter_count FROM reelshort_books rb WHERE rb.book_id=v.reelshort_book_id) AS episode_count, v.description, v.music, v.view_count, v.created_at, u.id AS creator_id, u.username, u.avatar, " +
      "(SELECT COUNT(*)::int FROM likes l WHERE l.video_id=v.id) AS likes, " +
      "(SELECT COUNT(*)::int FROM comments c WHERE c.video_id=v.id) AS comment_count, " +
      "EXISTS(SELECT 1 FROM likes l WHERE l.video_id=v.id AND l.user_id=$1::uuid) AS is_liked, " +
      "EXISTS(SELECT 1 FROM bookmarks b WHERE b.video_id=v.id AND b.user_id=$1::uuid) AS is_bookmarked, " +
      "EXISTS(SELECT 1 FROM follows f WHERE f.following_id=v.creator_id AND f.follower_id=$1::uuid) AS is_following, " +
      "COALESCE((SELECT json_agg(x ORDER BY x.created_at DESC) FROM (SELECT c.body AS text,cu.username AS username,c.created_at FROM comments c JOIN users cu ON cu.id=c.user_id WHERE c.video_id=v.id ORDER BY c.created_at DESC LIMIT 50) x),'[]'::json) AS comments " +
      "FROM videos v JOIN users u ON u.id=v.creator_id WHERE u.username <> 'phimapi_official' AND u.username <> 'apishort_vietnam' " + followingFilter + " " + bookFilter + " " + oneMovieFilter + " ORDER BY " + order + " LIMIT $2::int",
      values
    );
    return NextResponse.json({ videos: result.rows.map((v) => ({
      id: v.id, creatorId: v.creator_id, ytId: v.youtube_id, videasAssetId: v.videas_asset_id, reelshortBookId: v.reelshort_book_id, reelshortEpisode: v.reelshort_episode, reelshortChapterId: v.reelshort_chapter_id, reelshortFilteredTitle: v.reelshort_filtered_title, reelshortCoverUrl: v.reelshort_cover_url, episodeCount: Number(v.episode_count || 0), username: "@" + v.username, avatar: v.reelshort_cover_url || v.avatar,
      description: v.description, music: v.music, likes: Number(v.likes), isLiked: v.is_liked,
      isBookmarked: v.is_bookmarked, isFollowing: v.is_following, viewCount: Number(v.view_count),
      comments: (v.comments || []).map((c: any) => ({ user: c.username, text: c.text, time: new Date(c.created_at).toLocaleString("vi-VN") }))
    })) });
  } catch (error) {
    console.error("videos/get", error);
    return NextResponse.json({ error: "Không thể tải bảng tin. Kiểm tra DATABASE_URL trong Vercel." }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    await ensureDatabase();
    const user = await getSessionUser();
    if (!user) return NextResponse.json({ error: "Bạn cần đăng nhập để đăng video." }, { status: 401 });
    const body = await request.json();
    const ytId = getYouTubeId(String(body.url || body.ytId || ""));
    const description = String(body.description || "").trim().slice(0, 500);
    if (!ytId) return NextResponse.json({ error: "Link YouTube không hợp lệ." }, { status: 400 });
    const result = await getPool().query(
      "INSERT INTO videos(youtube_id,creator_id,description,music) VALUES($1::varchar(11),$2::uuid,$3::varchar(500),$4::varchar(160)) ON CONFLICT(youtube_id) DO NOTHING RETURNING id",
      [ytId, user.id, description || "Video mới được đăng lên TikShorts 🎬 #shorts", "Âm thanh gốc - @" + user.username]
    );
    if (!result.rows[0]) return NextResponse.json({ error: "Video này đã có trên TikShorts." }, { status: 409 });
    return NextResponse.json({ ok: true, id: result.rows[0].id }, { status: 201 });
  } catch (error) {
    console.error("videos/post", error);
    return NextResponse.json({ error: "Không thể đăng video." }, { status: 500 });
  }
}
