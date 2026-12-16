use serde_json::{Value, json};
use sqlx::postgres::PgPoolOptions;
use vercel_runtime::{Error, Request, run, service_fn};

fn requested_limit(req: &Request) -> i64 {
    req.uri()
        .query()
        .unwrap_or_default()
        .split('&')
        .find_map(|part| {
            let (key, value) = part.split_once('=')?;
            if key == "limit" {
                value.parse::<i64>().ok()
            } else {
                None
            }
        })
        .unwrap_or(30)
        .clamp(1, 100)
}

async fn handler(req: Request) -> Result<Value, Error> {
    let database_url =
        std::env::var("DATABASE_URL").map_err(|_| "DATABASE_URL is not configured")?;
    let pool = PgPoolOptions::new()
        .max_connections(2)
        .acquire_timeout(std::time::Duration::from_secs(10))
        .connect(&database_url)
        .await?;

    let limit = requested_limit(&req);
    let videos: Value = sqlx::query_scalar(
        r#"
        SELECT COALESCE(
          json_agg(row_to_json(feed_row) ORDER BY feed_row.created_at DESC),
          '[]'::json
        )
        FROM (
          SELECT
            v.id::text AS id,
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
            false AS "isLiked",
            false AS "isBookmarked",
            false AS "isFollowing",
            '[]'::json AS comments
          FROM videos v
          JOIN users u ON u.id = v.creator_id
          LEFT JOIN reelshort_books rb ON rb.book_id = v.reelshort_book_id
          WHERE u.username NOT IN ('phimapi_official', 'apishort_vietnam')
            AND (
              v.reelshort_book_id IS NULL
              OR v.id = (
                SELECT v2.id FROM videos v2
                WHERE v2.reelshort_book_id = v.reelshort_book_id
                ORDER BY v2.reelshort_episode ASC NULLS LAST, v2.created_at DESC, v2.id DESC
                LIMIT 1
              )
            )
          ORDER BY v.created_at DESC
          LIMIT $1
        ) AS feed_row
        "#,
    )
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
