use chrono::{Duration, Utc};
use reqwest::Client;
use serde_json::Value;
use sqlx::PgPool;
use std::collections::HashSet;

const HUANGGUO_SITE: &str = "https://huangguoai.io";
const HUANGGUO_WORKER: &str = "https://huangguo-parser.13681235735.workers.dev";
const HUANGGUO_CATEGORIES: [&str; 5] = [
    "recommend",
    "ai-duanju",
    "ai-manju",
    "ai-huanlian",
    "ai-mogai",
];
const API_SHORT_ROOT: &str = "https://apishort.com/v1";
const API_SHORT_CATALOGS: [&str; 3] = [
    "/shortmax/api/v1/new?lang=vi&page=1",
    "/shortmax/api/v1/popular?lang=vi&page=1",
    "/shortmax/api/v1/hot?lang=vi&page=1",
];

fn flatten<'a>(value: &'a Value, out: &mut Vec<&'a Value>, depth: usize) {
    if depth > 7 {
        return;
    }
    match value {
        Value::Array(items) => {
            for item in items {
                flatten(item, out, depth + 1);
            }
        }
        Value::Object(map) => {
            out.push(value);
            for child in map.values() {
                if child.is_array() || child.is_object() {
                    flatten(child, out, depth + 1);
                }
            }
        }
        _ => {}
    }
}

fn field<'a>(item: &'a Value, keys: &[&str]) -> Option<&'a str> {
    keys.iter().find_map(|key| {
        item.get(*key)
            .and_then(Value::as_str)
            .filter(|s| !s.trim().is_empty())
    })
}

fn numeric(item: &Value, keys: &[&str]) -> Option<i64> {
    keys.iter().find_map(|key| {
        item.get(*key)
            .and_then(|v| v.as_i64().or_else(|| v.as_str()?.parse::<i64>().ok()))
    })
}

fn item_id(item: &Value) -> String {
    field(
        item,
        &[
            "bookId",
            "book_id",
            "dramaId",
            "drama_id",
            "series_id",
            "seriesId",
            "id",
            "vid",
            "video_id",
        ],
    )
    .unwrap_or("")
    .to_owned()
}

fn item_title(item: &Value) -> String {
    field(
        item,
        &[
            "bookTitle",
            "book_title",
            "title",
            "name",
            "drama_name",
            "series_name",
        ],
    )
    .unwrap_or("")
    .to_owned()
}

fn item_cover(item: &Value) -> String {
    field(
        item,
        &[
            "bookPic",
            "book_pic",
            "cover",
            "cover_url",
            "coverUrl",
            "poster",
            "poster_url",
            "thumbnail",
            "image",
        ],
    )
    .unwrap_or("")
    .to_owned()
}

fn clean(raw: &str) -> String {
    let mut output = String::new();
    let mut tag = false;
    for ch in raw.chars() {
        match ch {
            '<' => tag = true,
            '>' => tag = false,
            _ if !tag => output.push(ch),
            _ => {}
        }
    }
    output.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn has_vietnamese_metadata(value: &Value, depth: usize) -> bool {
    if depth > 7 {
        return false;
    }
    match value {
        Value::Object(map) => {
            for (key, child) in map {
                let key = key.to_lowercase();
                if [
                    "lang",
                    "language",
                    "locale",
                    "audio",
                    "dub",
                    "voice",
                    "subtitle",
                    "caption",
                    "translation",
                ]
                .iter()
                .any(|part| key.contains(part))
                {
                    let text = child
                        .as_str()
                        .map(str::to_lowercase)
                        .unwrap_or_else(|| child.to_string().to_lowercase());
                    if ["vi", "vie", "vietnamese"].contains(&text.as_str())
                        || text.contains("vietnamese")
                        || text.contains("tiếng việt")
                        || text.contains("lồng tiếng")
                        || text.contains("vietsub")
                        || text.contains("viet sub")
                    {
                        return true;
                    }
                }
                if (child.is_object() || child.is_array())
                    && has_vietnamese_metadata(child, depth + 1)
                {
                    return true;
                }
            }
            false
        }
        Value::Array(items) => items
            .iter()
            .any(|child| has_vietnamese_metadata(child, depth + 1)),
        _ => false,
    }
}

fn is_vietnamese(item: &Value) -> bool {
    let data = serde_json::to_string(item)
        .unwrap_or_default()
        .to_lowercase();
    has_vietnamese_metadata(item, 0)
        || data.contains("lồng tiếng")
        || data.contains("vietsub")
        || data.contains("viet sub")
        || data.contains("tiếng việt")
        || data.contains("vietnamese")
        || data.contains("vi-vn")
        || data.contains("phụ đề việt")
        || data.contains("sub việt")
}
fn is_chinese_animation(item: &Value) -> bool {
    let data = serde_json::to_string(item)
        .unwrap_or_default()
        .to_lowercase();
    let china = data.contains("china")
        || data.contains("chinese")
        || data.contains("中国")
        || data.contains("中國")
        || data.contains("\"cn\"")
        || data.contains("\"chn\"")
        || data.contains("国产")
        || data.contains("國產")
        || data.contains("国漫")
        || data.contains("國漫");
    let animation = data.contains("animation")
        || data.contains("animated")
        || data.contains("anime")
        || data.contains("donghua")
        || data.contains("动画")
        || data.contains("動漫")
        || data.contains("动漫")
        || data.contains("番剧")
        || data.contains("番劇");
    china && animation
}

fn stream_url(value: &Value) -> Option<String> {
    let mut items = Vec::new();
    flatten(value, &mut items, 0);
    let preferred = [
        "video_1080",
        "video_720",
        "video",
        "video_url",
        "videoUrl",
        "play_url",
        "playUrl",
        "stream_url",
        "streamUrl",
        "url",
        "src",
        "video_480",
        "hls_url",
        "m3u8",
    ];
    for item in &items {
        for key in preferred {
            if let Some(url) = item
                .get(key)
                .and_then(Value::as_str)
                .filter(|s| s.starts_with("https://"))
            {
                return Some(url.to_owned());
            }
        }
    }
    for item in items {
        if let Some(map) = item.as_object() {
            for (key, value) in map {
                let key = key.to_lowercase();
                if (key.contains("video")
                    || key.contains("play")
                    || key.contains("stream")
                    || key.contains("url")
                    || key.contains("hls")
                    || key.contains("file")
                    || key.contains("link"))
                {
                    if let Some(url) = value.as_str().filter(|s| s.starts_with("https://")) {
                        return Some(url.to_owned());
                    }
                }
            }
        }
    }
    None
}

fn cover_proxy(raw: &str) -> Option<String> {
    let absolute = if raw.starts_with("//") {
        format!("https:{raw}")
    } else if raw.starts_with('/') {
        format!("{HUANGGUO_SITE}{raw}")
    } else {
        raw.to_owned()
    };
    if !absolute.starts_with("https://") {
        return None;
    }
    let encoded: String = url::form_urlencoded::byte_serialize(absolute.as_bytes()).collect();
    Some(format!("{HUANGGUO_WORKER}/media?url={encoded}"))
}

async fn recently_synced(pool: &PgPool, source: &str) -> bool {
    let last: Option<chrono::DateTime<Utc>> =
        sqlx::query_scalar("SELECT synced_at FROM source_sync_state WHERE source=$1")
            .bind(source)
            .fetch_optional(pool)
            .await
            .unwrap_or(None);
    last.is_some_and(|time| Utc::now() - time < Duration::minutes(30))
}

async fn lock_source(
    pool: &PgPool,
    key: i64,
) -> Option<sqlx::pool::PoolConnection<sqlx::Postgres>> {
    let mut conn = pool.acquire().await.ok()?;
    let locked: bool = sqlx::query_scalar("SELECT pg_try_advisory_lock($1)")
        .bind(key)
        .fetch_one(&mut *conn)
        .await
        .ok()?;
    if locked { Some(conn) } else { None }
}

async fn unlock_source(mut conn: sqlx::pool::PoolConnection<sqlx::Postgres>, key: i64) {
    let _ = sqlx::query("SELECT pg_advisory_unlock($1)")
        .bind(key)
        .execute(&mut *conn)
        .await;
}

pub async fn sync_huangguo_feed(pool: &PgPool) {
    const SOURCE: &str = "huangguo_all_categories_v1";
    const LOCK: i64 = 72420261215;
    if recently_synced(pool, SOURCE).await {
        return;
    }
    let Some(lock) = lock_source(pool, LOCK).await else {
        return;
    };
    let result = sync_huangguo_inner(pool).await;
    if let Err(error) = result {
        eprintln!("Huangguo feed sync: {error}");
    }
    unlock_source(lock, LOCK).await;
}

async fn sync_huangguo_inner(
    pool: &PgPool,
) -> Result<(), Box<dyn std::error::Error + Send + Sync>> {
    let client = Client::builder()
        .timeout(std::time::Duration::from_secs(8))
        .build()?;
    let creator_id: String = sqlx::query_scalar("INSERT INTO users(username,avatar,bio) VALUES('huangguo_official','https://placehold.co/100x100/25252b/ffffff?text=HG','Phim ngắn từ Huangguo') ON CONFLICT(username) DO UPDATE SET bio=EXCLUDED.bio RETURNING id::text")
        .fetch_one(pool).await?;
    let page = (Utc::now().timestamp() / 1800 % 12 + 1).max(1);
    let mut unique = std::collections::HashMap::<String, (Value, String)>::new();
    let mut successful = 0;
    for category in HUANGGUO_CATEGORIES {
        let url = format!(
            "{HUANGGUO_SITE}/api/videos/category/{category}?page={page}&size=40&sort=latest"
        );
        let response = client.get(url).header("Accept", "application/json, text/plain, */*")
            .header("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120 Safari/537.36")
            .header("Referer", format!("{HUANGGUO_SITE}/")).send().await;
        let Ok(response) = response else {
            continue;
        };
        if !response.status().is_success() {
            continue;
        }
        let Ok(payload) = response.json::<Value>().await else {
            continue;
        };
        successful += 1;
        let data = payload.get("data").unwrap_or(&payload);
        let items = data
            .get("items")
            .or_else(|| data.get("list"))
            .and_then(Value::as_array)
            .or_else(|| data.as_array());
        if let Some(items) = items {
            for item in items {
                let id = field(item, &["id", "video_id", "vod_id"])
                    .unwrap_or("")
                    .to_owned();
                let title = clean(field(item, &["title", "name", "vod_name"]).unwrap_or(""));
                if !id.is_empty() && !title.is_empty() {
                    unique
                        .entry(id)
                        .or_insert((item.clone(), category.to_owned()));
                }
            }
        }
    }
    for (source_id, (item, category)) in &unique {
        let book_id = format!("hg-{source_id}");
        let title = clean(field(item, &["title", "name", "vod_name"]).unwrap_or("Phim Huangguo"));
        let title = title.chars().take(240).collect::<String>();
        let description = clean(field(item, &["description", "desc", "vod_desc"]).unwrap_or(""));
        let count = numeric(item, &["episode_count", "total_episodes", "episodes_count"])
            .unwrap_or(1)
            .clamp(1, 2000);
        let cover =
            cover_proxy(field(item, &["cover", "cover_url", "poster", "vod_pic"]).unwrap_or(""));
        let text = [
            title.as_str(),
            description.as_str(),
            &format!("{count} tập"),
        ]
        .join(" · ");
        sqlx::query("INSERT INTO reelshort_books(book_id,filtered_title,book_title,book_pic,special_desc,chapter_count,shelf_name,synced_at) VALUES($1,'huangguo',$2,$3,$4,$5,$6,NOW()) ON CONFLICT(book_id) DO UPDATE SET book_title=EXCLUDED.book_title,book_pic=COALESCE(EXCLUDED.book_pic,reelshort_books.book_pic),special_desc=EXCLUDED.special_desc,chapter_count=GREATEST(EXCLUDED.chapter_count,reelshort_books.chapter_count),shelf_name=EXCLUDED.shelf_name,synced_at=NOW()")
            .bind(&book_id).bind(&title).bind(cover.as_deref()).bind(description.chars().take(1000).collect::<String>()).bind(count as i32).bind(category).execute(pool).await?;
        sqlx::query("INSERT INTO reelshort_episodes(book_id,episode,chapter_id,chapter_name) VALUES($1,1,'1','Tập 1') ON CONFLICT(book_id,episode) DO NOTHING")
            .bind(&book_id).execute(pool).await?;
        sqlx::query("INSERT INTO videos(creator_id,description,music,reelshort_book_id,reelshort_episode,reelshort_chapter_id,reelshort_filtered_title,reelshort_cover_url,created_at) VALUES($1::uuid,$2,$3,$4,1,'1','huangguo',$5,NOW()) ON CONFLICT (reelshort_book_id,reelshort_episode) WHERE reelshort_book_id IS NOT NULL DO UPDATE SET description=EXCLUDED.description,reelshort_cover_url=COALESCE(EXCLUDED.reelshort_cover_url,videos.reelshort_cover_url),music=EXCLUDED.music")
            .bind(&creator_id).bind(text.chars().take(500).collect::<String>()).bind(format!("Huangguo · {count} tập")).bind(&book_id).bind(cover.as_deref()).execute(pool).await?;
    }
    sqlx::query("INSERT INTO source_sync_state(source,synced_at) VALUES('huangguo_all_categories_v1',CASE WHEN $1::int>0 THEN NOW() ELSE NOW()-INTERVAL '29 minutes' END) ON CONFLICT(source) DO UPDATE SET synced_at=EXCLUDED.synced_at")
        .bind(successful).execute(pool).await?;
    Ok(())
}

pub async fn sync_apishort_feed(pool: &PgPool) {
    const SOURCE: &str = "apishort_shortmax_cn_animation_v1";
    const LOCK: i64 = 72420261203;
    if recently_synced(pool, SOURCE).await {
        return;
    }
    let Some(lock) = lock_source(pool, LOCK).await else {
        return;
    };
    let result = sync_apishort_inner(pool).await;
    if let Err(error) = result {
        eprintln!("APIShort feed sync: {error}");
    }
    unlock_source(lock, LOCK).await;
}

async fn sync_apishort_inner(
    pool: &PgPool,
) -> Result<(), Box<dyn std::error::Error + Send + Sync>> {
    let Some(key) = std::env::var("APISHORT_API_KEY")
        .ok()
        .filter(|v| !v.is_empty())
    else {
        return Ok(());
    };
    let client = Client::builder()
        .timeout(std::time::Duration::from_secs(8))
        .build()?;
    let creator_id: String = sqlx::query_scalar("INSERT INTO users(username,avatar,bio) VALUES('apishort_ai_cn','https://placehold.co/100x100/fe2c55/ffffff?text=AI','Hoạt hình Trung Quốc · APIShort / ShortMax') ON CONFLICT(username) DO UPDATE SET bio=EXCLUDED.bio RETURNING id::text")
        .fetch_one(pool).await?;
    let catalog_index =
        (Utc::now().timestamp() / (12 * 3600) % API_SHORT_CATALOGS.len() as i64) as usize;
    let catalog_url = format!("{API_SHORT_ROOT}{}", API_SHORT_CATALOGS[catalog_index]);
    let catalog_response = client
        .get(catalog_url)
        .header("X-API-Key", &key)
        .header("Accept", "application/json")
        .send()
        .await?;
    if !catalog_response.status().is_success() {
        sqlx::query("INSERT INTO source_sync_state(source,synced_at) VALUES('apishort_shortmax_cn_animation_v1',NOW()-INTERVAL '29 minutes') ON CONFLICT(source) DO UPDATE SET synced_at=EXCLUDED.synced_at").execute(pool).await?;
        return Ok(());
    }
    let payload: Value = catalog_response.json().await?;
    let mut flat = Vec::new();
    flatten(&payload, &mut flat, 0);
    let mut seen = HashSet::new();
    let candidates: Vec<Value> = flat
        .into_iter()
        .filter_map(|item| {
            let id = item_id(item);
            let title = item_title(item);
            if id.is_empty()
                || title.is_empty()
                || !seen.insert(id)
                || !is_vietnamese(item)
                || !is_chinese_animation(item)
            {
                return None;
            }
            Some(item.clone())
        })
        .take(4)
        .collect();

    let mut budget = 1usize;
    let mut found_episodes = 0usize;
    for drama in candidates {
        if budget >= 5 {
            break;
        }
        let drama_id = item_id(&drama);
        let title = item_title(&drama).chars().take(240).collect::<String>();
        let cover = item_cover(&drama);
        let description =
            clean(field(&drama, &["description", "desc", "intro", "synopsis"]).unwrap_or(""));
        let path = format!("/shortmax/api/v1/alleps/{drama_id}?lang=vi");
        let response = client
            .get(format!("{API_SHORT_ROOT}{path}"))
            .header("X-API-Key", &key)
            .header("Accept", "application/json")
            .send()
            .await;
        budget += 1;
        let Ok(response) = response else {
            continue;
        };
        if !response.status().is_success() {
            continue;
        }
        let Ok(episode_payload) = response.json::<Value>().await else {
            continue;
        };
        let mut episodes_flat = Vec::new();
        flatten(&episode_payload, &mut episodes_flat, 0);
        let episodes: Vec<&Value> = episodes_flat
            .into_iter()
            .filter(|ep| is_vietnamese(ep) || is_vietnamese(&drama))
            .filter(|ep| {
                numeric(
                    ep,
                    &[
                        "episode",
                        "episodeNo",
                        "episode_no",
                        "chapter",
                        "chapterNo",
                        "chapter_no",
                        "number",
                        "sort",
                    ],
                )
                .is_some()
                    || field(
                        ep,
                        &[
                            "chapterId",
                            "chapter_id",
                            "episodeId",
                            "episode_id",
                            "id",
                            "vid",
                        ],
                    )
                    .is_some()
            })
            .take(200)
            .collect();
        if episodes.is_empty() {
            continue;
        }
        let book_id = drama_id.clone();
        sqlx::query("INSERT INTO reelshort_books(book_id,filtered_title,book_title,book_pic,special_desc,chapter_count,shelf_name,synced_at) VALUES($1,'shortmax',$2,$3,$4,$5,'shortmax',NOW()) ON CONFLICT(book_id) DO UPDATE SET book_title=EXCLUDED.book_title,book_pic=COALESCE(EXCLUDED.book_pic,reelshort_books.book_pic),special_desc=EXCLUDED.special_desc,chapter_count=GREATEST(EXCLUDED.chapter_count,reelshort_books.chapter_count),synced_at=NOW()")
            .bind(&book_id).bind(&title).bind(if cover.is_empty() { None } else { Some(cover.as_str()) }).bind(description.chars().take(1000).collect::<String>()).bind(episodes.len() as i32).execute(pool).await?;
        for (index, ep) in episodes.iter().enumerate() {
            let fallback = index as i64 + 1;
            let number = numeric(
                ep,
                &[
                    "episode",
                    "episodeNo",
                    "episode_no",
                    "chapter",
                    "chapterNo",
                    "chapter_no",
                    "number",
                    "sort",
                ],
            )
            .filter(|n| *n > 0)
            .unwrap_or(fallback);
            let chapter_id = field(
                ep,
                &[
                    "chapterId",
                    "chapter_id",
                    "episodeId",
                    "episode_id",
                    "id",
                    "vid",
                ],
            )
            .map(str::to_owned)
            .unwrap_or_else(|| number.to_string());
            let chapter_name = field(ep, &["title", "name", "chapter_name"])
                .map(str::to_owned)
                .unwrap_or_else(|| format!("Tập {number}"));
            sqlx::query("INSERT INTO reelshort_episodes(book_id,episode,chapter_id,chapter_name) VALUES($1,$2,$3,$4) ON CONFLICT(book_id,episode) DO UPDATE SET chapter_id=EXCLUDED.chapter_id,chapter_name=EXCLUDED.chapter_name")
                .bind(&book_id).bind(number as i32).bind(&chapter_id).bind(&chapter_name).execute(pool).await?;
            let video_url = stream_url(ep);
            let expiry = numeric(
                ep,
                &[
                    "expires",
                    "expires_at",
                    "expiresAt",
                    "expire_time",
                    "expireTime",
                ],
            )
            .map(|v| if v > 1_000_000_000_000 { v / 1000 } else { v })
            .unwrap_or_else(|| {
                Utc::now().timestamp() + numeric(ep, &["expires_in", "expiresIn"]).unwrap_or(1800)
            });
            let text = format!("{title} · Tập {number}")
                .chars()
                .take(500)
                .collect::<String>();
            sqlx::query("INSERT INTO videos(creator_id,description,music,reelshort_book_id,reelshort_episode,reelshort_chapter_id,reelshort_filtered_title,reelshort_cover_url,apishort_video_url,apishort_video_expires_at,created_at) VALUES($1::uuid,$2,$3,$4,$5,$6,'shortmax',$7,$8,to_timestamp($9::double precision),NOW()-(($10::int-$5::int)*INTERVAL '1 second')) ON CONFLICT (reelshort_book_id,reelshort_episode) WHERE reelshort_book_id IS NOT NULL DO UPDATE SET apishort_video_url=COALESCE(EXCLUDED.apishort_video_url,videos.apishort_video_url),apishort_video_expires_at=COALESCE(EXCLUDED.apishort_video_expires_at,videos.apishort_video_expires_at)")
                .bind(&creator_id).bind(text).bind("APIShort · ShortMax · Hoạt hình Trung Quốc · Tiếng Việt").bind(&book_id).bind(number as i32).bind(&chapter_id).bind(if cover.is_empty() { None } else { Some(cover.as_str()) }).bind(video_url.as_deref()).bind(expiry).bind(episodes.len() as i32).execute(pool).await?;
            found_episodes += 1;
        }
    }
    sqlx::query("INSERT INTO source_sync_state(source,synced_at) VALUES('apishort_shortmax_cn_animation_v1',CASE WHEN $1::int>0 THEN NOW() ELSE NOW()-INTERVAL '29 minutes' END) ON CONFLICT(source) DO UPDATE SET synced_at=EXCLUDED.synced_at")
        .bind(found_episodes as i32).execute(pool).await?;
    eprintln!("APIShort sync: requests={budget}/5, episodes={found_episodes}");
    Ok(())
}

// Shared source-sync helpers; this no-op entrypoint satisfies Vercel Rust discovery.
fn main() {}
