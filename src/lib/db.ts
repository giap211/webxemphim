import { Pool } from "pg";

declare global {
  // eslint-disable-next-line no-var
  var tikShortsPool: Pool | undefined;
  // eslint-disable-next-line no-var
  var tikShortsSchemaReady: Promise<void> | undefined;
}

export function getPool() {
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL chưa được cấu hình trên Vercel.");
  if (!globalThis.tikShortsPool) {
    globalThis.tikShortsPool = new Pool({
      connectionString: process.env.DATABASE_URL,
      max: 5,
      idleTimeoutMillis: 20000,
      connectionTimeoutMillis: 10000,
      ssl: process.env.DATABASE_URL.includes("sslmode=require") ? { rejectUnauthorized: false } : undefined,
    });
  }
  return globalThis.tikShortsPool;
}

const seedVideos = [
  ["aqz-KE-bpKQ","hoathinh_3d","https://placehold.co/100x100/fe2c55/ffffff?text=3D","Khoảnh khắc chú thỏ khổng lồ siêu đáng yêu trong khu rừng phép thuật 🐰✨ #animation #3d #shorts #fyp","Âm thanh gốc - Hoạt Hình 3D Studio"],
  ["LXb3EKWsInQ","khampha_thiennhien","https://placehold.co/100x100/10b981/ffffff?text=TN","Vẻ đẹp kỳ vĩ của rừng nhiệt đới Costa Rica qua ống kính 4K sắc nét 🌿🦜 #nature #travel #vietnam #chill","Nhạc nền thư giãn - Nature Sounds Official"],
  ["jNQXAC9IVRw","lichsu_youtube","https://placehold.co/100x100/3b82f6/ffffff?text=YT","Huyền thoại video đầu tiên được đăng tải lên YouTube năm 2005! Bạn đã xem chưa? 🐘🎬 #history #throwback #viral","Original Sound - Jawed Karim (2005)"],
  ["ysz5S6PUM-U","chill_vibes_vn","https://placehold.co/100x100/8b5cf6/ffffff?text=CV","Góc nhìn nghệ thuật giúp bạn xả stress sau một ngày dài làm việc mệt mỏi 🌌🎧 #lofi #relax #xuhuong","Lofi Beats to Relax - Chill Vibes VN"],
  ["ScMzIvxBSi4","sangtao_so","https://placehold.co/100x100/f59e0b/ffffff?text=ST","Hiệu ứng chuyển động tối giản nhưng cực kỳ hút mắt cho dân thiết kế 🎨🔥 #design #motion #creative","Nhạc nền Trending - Sáng Tạo Số"],
] as const;

export async function ensureDatabase() {
  if (!globalThis.tikShortsSchemaReady) {
    globalThis.tikShortsSchemaReady = (async () => {
      const db = getPool();
      const client = await db.connect();
      try {
      await client.query("BEGIN");
      await client.query("SELECT pg_advisory_xact_lock(72420261201)");
      await client.query([
        "CREATE TABLE IF NOT EXISTS users (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), username VARCHAR(20) NOT NULL UNIQUE, password_hash TEXT, avatar TEXT NOT NULL DEFAULT 'https://placehold.co/100x100/fe2c55/ffffff?text=U', bio VARCHAR(160) NOT NULL DEFAULT '', created_at TIMESTAMPTZ NOT NULL DEFAULT NOW())",
        "CREATE TABLE IF NOT EXISTS videos (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), youtube_id VARCHAR(11) UNIQUE, videas_asset_id TEXT UNIQUE, creator_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE, description VARCHAR(500) NOT NULL DEFAULT '', music VARCHAR(160) NOT NULL DEFAULT 'Âm thanh gốc', created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), view_count BIGINT NOT NULL DEFAULT 0)",
        "ALTER TABLE videos ALTER COLUMN youtube_id DROP NOT NULL",
        "ALTER TABLE videos ADD COLUMN IF NOT EXISTS videas_asset_id TEXT",
        "CREATE UNIQUE INDEX IF NOT EXISTS videos_videas_asset_idx ON videos(videas_asset_id)",
        "CREATE TABLE IF NOT EXISTS likes (user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE, video_id UUID NOT NULL REFERENCES videos(id) ON DELETE CASCADE, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), PRIMARY KEY(user_id, video_id))",
        "CREATE TABLE IF NOT EXISTS bookmarks (user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE, video_id UUID NOT NULL REFERENCES videos(id) ON DELETE CASCADE, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), PRIMARY KEY(user_id, video_id))",
        "CREATE TABLE IF NOT EXISTS follows (follower_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE, following_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), PRIMARY KEY(follower_id, following_id), CHECK(follower_id <> following_id))",
        "CREATE TABLE IF NOT EXISTS comments (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE, video_id UUID NOT NULL REFERENCES videos(id) ON DELETE CASCADE, body VARCHAR(500) NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW())",
        "CREATE TABLE IF NOT EXISTS watch_history (user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE, video_id UUID NOT NULL REFERENCES videos(id) ON DELETE CASCADE, watch_seconds INTEGER NOT NULL DEFAULT 0, updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), PRIMARY KEY(user_id, video_id))",
        "CREATE TABLE IF NOT EXISTS notifications (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), recipient_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE, actor_id UUID REFERENCES users(id) ON DELETE SET NULL, video_id UUID REFERENCES videos(id) ON DELETE CASCADE, kind VARCHAR(20) NOT NULL, is_read BOOLEAN NOT NULL DEFAULT FALSE, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW())",
        "CREATE TABLE IF NOT EXISTS videas_uploads (id UUID PRIMARY KEY, creator_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE, videas_asset_id TEXT UNIQUE, videas_upload_id TEXT UNIQUE, filename VARCHAR(255) NOT NULL, name VARCHAR(500) NOT NULL DEFAULT '', description TEXT NOT NULL DEFAULT '', size_bytes BIGINT NOT NULL, received_bytes BIGINT NOT NULL DEFAULT 0, status VARCHAR(24) NOT NULL DEFAULT 'creating', thumbnail_url TEXT, duration_ms BIGINT, error TEXT, last_synced_at TIMESTAMPTZ, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW())",
        "CREATE INDEX IF NOT EXISTS videas_uploads_creator_idx ON videas_uploads(creator_id, created_at DESC)",
        "CREATE TABLE IF NOT EXISTS reelshort_books (book_id TEXT PRIMARY KEY, filtered_title TEXT NOT NULL, book_title TEXT NOT NULL, book_pic TEXT, special_desc TEXT, chapter_count INTEGER NOT NULL DEFAULT 0, shelf_name TEXT NOT NULL DEFAULT 'newrelease', synced_at TIMESTAMPTZ NOT NULL DEFAULT NOW())",
        "CREATE INDEX IF NOT EXISTS reelshort_books_title_idx ON reelshort_books(book_title)",
        "CREATE TABLE IF NOT EXISTS reelshort_episodes (book_id TEXT NOT NULL REFERENCES reelshort_books(book_id) ON DELETE CASCADE, episode INTEGER NOT NULL, chapter_id TEXT NOT NULL, chapter_name TEXT, PRIMARY KEY(book_id, episode))",
        "ALTER TABLE videos ADD COLUMN IF NOT EXISTS reelshort_book_id TEXT",
        "ALTER TABLE videos ADD COLUMN IF NOT EXISTS reelshort_episode INTEGER",
        "ALTER TABLE videos ADD COLUMN IF NOT EXISTS reelshort_chapter_id TEXT",
        "ALTER TABLE videos ADD COLUMN IF NOT EXISTS reelshort_filtered_title TEXT",
        "ALTER TABLE videos ADD COLUMN IF NOT EXISTS reelshort_cover_url TEXT",
        "CREATE UNIQUE INDEX IF NOT EXISTS videos_reelshort_episode_idx ON videos(reelshort_book_id,reelshort_episode) WHERE reelshort_book_id IS NOT NULL",
        "ALTER TABLE videos ADD COLUMN IF NOT EXISTS phimapi_slug TEXT",
        "ALTER TABLE videos ADD COLUMN IF NOT EXISTS phimapi_episode INTEGER",
        "ALTER TABLE videos ADD COLUMN IF NOT EXISTS phimapi_episode_name TEXT",
        "ALTER TABLE videos ADD COLUMN IF NOT EXISTS phimapi_server_name TEXT",
        "ALTER TABLE videos ADD COLUMN IF NOT EXISTS phimapi_cover_url TEXT",
        "CREATE UNIQUE INDEX IF NOT EXISTS videos_phimapi_episode_idx ON videos(phimapi_slug,phimapi_episode) WHERE phimapi_slug IS NOT NULL",
        "CREATE TABLE IF NOT EXISTS source_sync_state (source TEXT PRIMARY KEY, synced_at TIMESTAMPTZ NOT NULL DEFAULT NOW())",
        "CREATE INDEX IF NOT EXISTS videos_created_idx ON videos(created_at DESC)",
        "CREATE INDEX IF NOT EXISTS videos_views_idx ON videos(view_count DESC)",
        "CREATE INDEX IF NOT EXISTS comments_video_idx ON comments(video_id, created_at DESC)",
        "CREATE INDEX IF NOT EXISTS notifications_user_idx ON notifications(recipient_id, created_at DESC)"
      ].join(";"));
      for (const [youtubeId, username, avatar, description, music] of seedVideos) {
        await client.query("INSERT INTO users(username, avatar) VALUES($1::varchar(20),$2::text) ON CONFLICT(username) DO UPDATE SET avatar=EXCLUDED.avatar", [username, avatar]);
        await client.query(
          "INSERT INTO videos(youtube_id, creator_id, description, music) SELECT $1::varchar(11),id,$3::varchar(500),$4::varchar(160) FROM users WHERE username=$2::varchar(20) ON CONFLICT(youtube_id) DO NOTHING",
          [youtubeId, username, description, music]
        );
      }
      const starterComments = [
        ["aqz-KE-bpKQ","minh_anh99","Đồ họa mượt thật sự luôn á 😍"],
        ["aqz-KE-bpKQ","hoang_nam","Tuổi thơ ùa về, xem lại vẫn thấy cuốn!"],
        ["LXb3EKWsInQ","linh_chi","Màu xanh nhìn mát cả mắt luôn 🍃"],
        ["LXb3EKWsInQ","tuan_kiet","Ước gì được đặt chân tới đây một lần!"],
        ["jNQXAC9IVRw","genz_hanoi","Di sản của nhân loại đây rồi haha 😂"],
        ["ysz5S6PUM-U","thao_vy","Nghe nhạc này dễ ngủ cực kỳ!"],
      ] as const;
      for (const [youtubeId, username, body] of starterComments) {
        await client.query("INSERT INTO users(username) VALUES($1::varchar(20)) ON CONFLICT(username) DO NOTHING", [username]);
        await client.query(
          "INSERT INTO comments(user_id,video_id,body) SELECT u.id,v.id,$3::varchar(500) FROM users u CROSS JOIN videos v WHERE u.username=$1::varchar(20) AND v.youtube_id=$2::varchar(11) AND NOT EXISTS (SELECT 1 FROM comments c WHERE c.user_id=u.id AND c.video_id=v.id AND c.body=$3::varchar(500))",
          [username, youtubeId, body]
        );
      }
      await client.query("COMMIT");
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally {
        client.release();
      }
    })().catch((error) => {
      globalThis.tikShortsSchemaReady = undefined;
      throw error;
    });
  }
  await globalThis.tikShortsSchemaReady;
}

export async function currentUserIdFromToken(token?: string) {
  if (!token) return null;
  try {
    const { jwtVerify } = await import("jose");
    const secret = process.env.AUTH_SECRET || process.env.DATABASE_URL;
    if (!secret) return null;
    const verified = await jwtVerify(token, new TextEncoder().encode(secret));
    return typeof verified.payload.sub === "string" ? verified.payload.sub : null;
  } catch {
    return null;
  }
}
