use serde::Deserialize;
use serde_json::{Value, json};
use sqlx::postgres::PgPoolOptions;
use vercel_runtime::{Error, Request, Response, ResponseBody, run, service_fn};

#[derive(Deserialize)]
struct CreateVideoInput {
    url: Option<String>,
    #[serde(rename = "ytId")]
    yt_id: Option<String>,
    description: Option<String>,
}

fn query_value(req: &Request, key: &str) -> Option<String> {
    req.uri()
        .query()
        .unwrap_or_default()
        .split('&')
        .find_map(|part| {
            let (name, value) = part.split_once('=')?;
            if name == key {
                Some(value.replace("%20", " ").replace("+", " "))
            } else {
                None
            }
        })
}

fn requested_limit(req: &Request) -> i64 {
    query_value(req, "limit")
        .and_then(|value| value.parse::<i64>().ok())
        .unwrap_or(30)
        .clamp(1, 500)
}

fn youtube_id(raw: &str) -> Option<String> {
    let value = raw.trim();
    let candidate = if value.len() == 11
        && value
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-')
    {
        value.to_owned()
    } else if let Some((_, rest)) = value.split_once("youtu.be/") {
        rest.split(['?', '&', '#', '/']).next()?.to_owned()
    } else if let Some((_, rest)) = value.split_once("v=") {
        rest.split(['&', '#']).next()?.to_owned()
    } else if let Some((_, rest)) = value.split_once("/embed/") {
        rest.split(['?', '&', '#', '/']).next()?.to_owned()
    } else if let Some((_, rest)) = value.split_once("/shorts/") {
        rest.split(['?', '&', '#', '/']).next()?.to_owned()
    } else {
        return None;
    };
    if candidate.len() == 11
        && candidate
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-')
    {
        Some(candidate)
    } else {
        None
    }
}

async fn create_video(req: Request) -> Result<Response<ResponseBody>, Error> {
    let db = common::pool().await?;
    let Some(user) = common::current_user(&req, &db).await? else {
        return common::error(401, "Bạn cần đăng nhập để đăng video.");
    };
    let input: CreateVideoInput = common::read_json(req).await?;
    let raw = input.url.or(input.yt_id).unwrap_or_default();
    let Some(yt_id) = youtube_id(&raw) else {
        return common::error(400, "Link YouTube không hợp lệ.");
    };
    let description = input
        .description
        .unwrap_or_default()
        .trim()
        .chars()
        .take(500)
        .collect::<String>();
    let row = sqlx::query(
        "INSERT INTO videos(youtube_id,creator_id,description,music) VALUES($1,$2::uuid,$3,$4) ON CONFLICT(youtube_id) DO NOTHING RETURNING id::text AS id",
    )
    .bind(&yt_id)
    .bind(&user.id)
    .bind(if description.is_empty() { "Video mới được đăng lên TikShorts 🎬 #shorts" } else { &description })
    .bind(format!("Âm thanh gốc - @{}", user.username))
    .fetch_optional(&db)
    .await?;
    let Some(row) = row else {
        return common::error(409, "Video này đã có trên TikShorts.");
    };
    use sqlx::Row;
    common::respond(
        201,
        json!({ "ok": true, "id": row.try_get::<String,_>("id")? }),
        None,
    )
}

async fn get_feed(req: Request) -> Result<Response<ResponseBody>, Error> {
    let database_url =
        std::env::var("DATABASE_URL").map_err(|_| "DATABASE_URL is not configured")?;
    let pool = PgPoolOptions::new()
        .max_connections(3)
        .acquire_timeout(std::time::Duration::from_secs(10))
        .connect(&database_url)
        .await?;

    // Keep both capped source syncs concurrent so the feed remains responsive.
    let _ = tokio::join!(
        sources::sync_huangguo_feed(&pool),
        sources::sync_apishort_feed(&pool)
    );

    let user_id = common::current_user(&req, &pool).await?.map(|user| user.id);
    let feed = query_value(&req, "feed").unwrap_or_default();
    let sort = query_value(&req, "sort").unwrap_or_default();
    let book_id = query_value(&req, "bookId");
    let limit = requested_limit(&req);
    let search = query_value(&req, "search");

    // Completed Videas uploads are published without modifying their source upload rows.
    sqlx::query(
        r#"
        INSERT INTO videos(videas_asset_id, creator_id, description, music)
        SELECT
          vu.videas_asset_id,
          vu.creator_id,
          LEFT(COALESCE(NULLIF(vu.description, ''), vu.name, vu.filename), 500),
          LEFT('Âm thanh gốc - @' || u.username, 160)
        FROM videas_uploads vu
        JOIN users u ON u.id = vu.creator_id
        WHERE vu.status = 'ready'
          AND vu.videas_asset_id IS NOT NULL
        ON CONFLICT(videas_asset_id) DO NOTHING
        "#,
    )
    .execute(&pool)
    .await?;

    let videos: Value = sqlx::query_scalar(
        r#"
        SELECT COALESCE(
          json_agg(row_to_json(feed_row) ORDER BY feed_row.created_at DESC),
          '[]'::json
        )
        FROM (
          SELECT
            v.id::text AS id,
            u.id::text AS "creatorId",
            v.youtube_id AS "ytId",
            v.videas_asset_id AS "videasAssetId",
            v.reelshort_book_id AS "reelshortBookId",
            v.reelshort_episode AS "reelshortEpisode",
            v.reelshort_chapter_id AS "reelshortChapterId",
            v.reelshort_filtered_title AS "reelshortFilteredTitle",
            v.reelshort_cover_url AS "reelshortCoverUrl",
            COALESCE(rb.chapter_count, 0) AS "episodeCount",
            '@' || u.username AS username,
            COALESCE(v.reelshort_cover_url, u.avatar) AS avatar,
            v.description,
            v.music,
            v.view_count AS "viewCount",
            v.created_at,
            (SELECT COUNT(*)::int FROM likes l WHERE l.video_id = v.id) AS likes,
            (SELECT COUNT(*)::int FROM comments cm WHERE cm.video_id = v.id) AS "commentCount",
            EXISTS(
              SELECT 1 FROM likes l
              WHERE l.video_id = v.id AND l.user_id = $1::uuid
            ) AS "isLiked",
            EXISTS(
              SELECT 1 FROM bookmarks b
              WHERE b.video_id = v.id AND b.user_id = $1::uuid
            ) AS "isBookmarked",
            EXISTS(
              SELECT 1 FROM follows f
              WHERE f.following_id = v.creator_id AND f.follower_id = $1::uuid
            ) AS "isFollowing",
            (
              SELECT COALESCE(
                json_agg(
                  json_build_object(
                    'user', c.username,
                    'text', c.body,
                    'time', to_char(c.created_at AT TIME ZONE 'Asia/Ho_Chi_Minh', 'DD/MM/YYYY HH24:MI')
                  ) ORDER BY c.created_at DESC
                ),
                '[]'::json
              )
              FROM (
                SELECT cu.username, cm.body, cm.created_at
                FROM comments cm
                JOIN users cu ON cu.id = cm.user_id
                WHERE cm.video_id = v.id
                ORDER BY cm.created_at DESC
                LIMIT 50
              ) c
            ) AS comments
          FROM videos v
          JOIN users u ON u.id = v.creator_id
          LEFT JOIN reelshort_books rb ON rb.book_id = v.reelshort_book_id
          WHERE u.username NOT IN ('phimapi_official', 'apishort_vietnam')
            AND (NOT $2::boolean OR EXISTS(
              SELECT 1 FROM follows f
              WHERE f.follower_id = $1::uuid AND f.following_id = v.creator_id
            ))
            AND ($3::text IS NULL OR v.reelshort_book_id = $3)
            AND ($6::text IS NULL OR v.description ILIKE '%' || $6 || '%' OR u.username ILIKE '%' || $6 || '%' OR COALESCE(rb.book_title, '') ILIKE '%' || $6 || '%')
            AND (
              $3::text IS NOT NULL
              OR v.reelshort_book_id IS NULL
              OR v.id = (
                SELECT v2.id FROM videos v2
                WHERE v2.reelshort_book_id = v.reelshort_book_id
                ORDER BY v2.reelshort_episode ASC NULLS LAST, v2.created_at DESC, v2.id DESC
                LIMIT 1
              )
            )
          ORDER BY
            CASE WHEN $4::text = 'popular' THEN v.view_count END DESC NULLS LAST,
            v.created_at DESC
          LIMIT $5
        ) AS feed_row
        "#,
    )
    .bind(user_id.as_deref())
    .bind(feed == "following")
    .bind(book_id.as_deref())
    .bind(sort.as_str())
    .bind(limit)
    .bind(search.as_deref())
    .fetch_one(&pool)
    .await?;

    pool.close().await;
    common::respond(200, json!({ "videos": videos }), None)
}

async fn handler(req: Request) -> Result<Response<ResponseBody>, Error> {
    match req.method().as_str() {
        "GET" => get_feed(req).await,
        "POST" => create_video(req).await,
        _ => common::error(405, "Phương thức không được hỗ trợ."),
    }
}

#[path = "common.rs"]
mod common;
#[path = "sources.rs"]
mod sources;

#[tokio::main]
async fn main() -> Result<(), Error> {
    run(service_fn(handler)).await
}
