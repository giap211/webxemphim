use jsonwebtoken::{Algorithm, DecodingKey, Validation, decode};
use serde::Deserialize;
use serde_json::{Value, json};
use sqlx::postgres::PgPoolOptions;
use vercel_runtime::{Error, Request, run, service_fn};

#[derive(Debug, Deserialize)]
struct SessionClaims {
    sub: String,
    exp: usize,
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
        .clamp(1, 100)
}

fn session_user_id(req: &Request) -> Option<String> {
    let cookie = req.headers().get("cookie")?.to_str().ok()?;
    let token = cookie
        .split(';')
        .map(str::trim)
        .find_map(|part| part.strip_prefix("tikshorts_session="))?;
    let secret = std::env::var("AUTH_SECRET")
        .or_else(|_| std::env::var("DATABASE_URL"))
        .ok()?;
    let validation = Validation::new(Algorithm::HS256);
    decode::<SessionClaims>(
        token,
        &DecodingKey::from_secret(secret.as_bytes()),
        &validation,
    )
    .ok()
    .map(|claims| claims.claims.sub)
}

async fn handler(req: Request) -> Result<Value, Error> {
    let database_url =
        std::env::var("DATABASE_URL").map_err(|_| "DATABASE_URL is not configured")?;
    let pool = PgPoolOptions::new()
        .max_connections(2)
        .acquire_timeout(std::time::Duration::from_secs(10))
        .connect(&database_url)
        .await?;

    let user_id = session_user_id(&req);
    let feed = query_value(&req, "feed").unwrap_or_default();
    let sort = query_value(&req, "sort").unwrap_or_default();
    let book_id = query_value(&req, "bookId");
    let limit = requested_limit(&req);

    // Publish completed Videas uploads into the feed without changing existing records.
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
    .fetch_one(&pool)
    .await?;

    pool.close().await;
    Ok(json!({ "videos": videos }))
}

#[tokio::main]
async fn main() -> Result<(), Error> {
    run(service_fn(handler)).await
}
