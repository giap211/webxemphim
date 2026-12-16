#[path = "common.rs"]
mod common;
use serde_json::{Value, json};
use sqlx::Row;
use vercel_runtime::{Error, Request, run, service_fn};

const SITE: &str = "https://huangguoai.io";
const WORKER: &str = "https://huangguo-parser.13681235735.workers.dev";

fn param(req: &Request, name: &str) -> Option<String> {
    req.uri().query()?.split('&').find_map(|part| {
        let (key, value) = part.split_once('=')?;
        (key == name).then(|| value.to_owned())
    })
}

fn clean(raw: &str) -> String {
    let mut output = String::new();
    let mut in_tag = false;
    for ch in raw.chars() {
        match ch {
            '<' => in_tag = true,
            '>' => in_tag = false,
            _ if !in_tag => output.push(ch),
            _ => {}
        }
    }
    output.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn cover_url(raw: &str) -> Option<String> {
    let absolute = if raw.starts_with("//") {
        format!("https:{raw}")
    } else if raw.starts_with('/') {
        format!("{SITE}{raw}")
    } else {
        raw.to_owned()
    };
    if !absolute.starts_with("https://") {
        return None;
    }
    let encoded: String = url::form_urlencoded::byte_serialize(absolute.as_bytes()).collect();
    Some(format!("{WORKER}/media?url={encoded}"))
}

async fn handler(
    req: Request,
) -> Result<vercel_runtime::Response<vercel_runtime::ResponseBody>, Error> {
    if param(&req, "mode").as_deref() != Some("episodes") {
        return common::error(400, "Yêu cầu Huangguo không hợp lệ.");
    }
    let Some(book_id) = param(&req, "id") else {
        return common::error(400, "Thiếu mã phim Huangguo.");
    };
    let Some(source_id) = book_id.strip_prefix("hg-") else {
        return common::error(400, "Mã phim Huangguo không hợp lệ.");
    };
    if source_id.is_empty()
        || source_id.len() > 120
        || !source_id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-')
    {
        return common::error(400, "Mã phim Huangguo không hợp lệ.");
    }

    let response = reqwest::Client::new()
        .get(format!("{SITE}/api/videos/{}", source_id))
        .header("Accept", "application/json, text/plain, */*")
        .header(
            "User-Agent",
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120 Safari/537.36",
        )
        .header("Referer", format!("{SITE}/"))
        .send()
        .await?;
    let status = response.status();
    if !status.is_success() {
        return common::respond(
            502,
            json!({ "error": format!("Huangguo detail HTTP {}", status.as_u16()) }),
            None,
        );
    }
    let payload: Value = response.json().await.unwrap_or(Value::Null);
    let item = payload.get("data").unwrap_or(&payload);
    if item.get("id").is_none() && item.get("video_id").is_none() {
        return common::error(502, "Huangguo không trả về thông tin bộ phim.");
    }
    let title = clean(
        item.get("title")
            .or_else(|| item.get("name"))
            .or_else(|| item.get("vod_name"))
            .and_then(Value::as_str)
            .unwrap_or("Phim Huangguo"),
    );
    let title = title.chars().take(240).collect::<String>();
    let description = clean(
        item.get("description")
            .or_else(|| item.get("desc"))
            .and_then(Value::as_str)
            .unwrap_or(""),
    );
    let raw_cover = item
        .get("cover")
        .or_else(|| item.get("cover_url"))
        .or_else(|| item.get("poster"))
        .and_then(Value::as_str)
        .unwrap_or("");
    let cover = cover_url(raw_cover);
    let count = item
        .get("episode_count")
        .or_else(|| item.get("total_episodes"))
        .or_else(|| item.get("episodes_count"))
        .and_then(|v| v.as_i64().or_else(|| v.as_str()?.parse::<i64>().ok()))
        .unwrap_or(1)
        .clamp(1, 2000);
    let raw_episodes = item.get("episodes").and_then(Value::as_array);
    let mut episodes = Vec::new();
    if let Some(raw) = raw_episodes.filter(|v| !v.is_empty()) {
        for (index, ep) in raw.iter().enumerate() {
            let fallback = index as i64 + 1;
            let number = ep
                .get("ep_num")
                .or_else(|| ep.get("episode"))
                .or_else(|| ep.get("episode_no"))
                .or_else(|| ep.get("number"))
                .and_then(|v| v.as_i64().or_else(|| v.as_str()?.parse::<i64>().ok()))
                .filter(|n| *n > 0)
                .unwrap_or(fallback);
            let chapter_id = ep
                .get("id")
                .or_else(|| ep.get("chapter_id"))
                .or_else(|| ep.get("episode_id"))
                .or_else(|| ep.get("ep_num"))
                .map(|v| {
                    v.as_str()
                        .map(str::to_owned)
                        .unwrap_or_else(|| v.to_string())
                })
                .unwrap_or_else(|| number.to_string());
            let episode_title = clean(
                ep.get("title")
                    .or_else(|| ep.get("name"))
                    .and_then(Value::as_str)
                    .unwrap_or(&format!("Tập {number}")),
            );
            episodes.push((number, chapter_id, episode_title));
        }
    } else {
        for number in 1..=count {
            episodes.push((number, number.to_string(), format!("Tập {number}")));
        }
    }

    let db = common::pool().await?;
    let creator_id: String = sqlx::query_scalar(
        "INSERT INTO users(username,avatar,bio) VALUES('huangguo_official','https://placehold.co/100x100/25252b/ffffff?text=HG','Phim ngắn từ Huangguo') ON CONFLICT(username) DO UPDATE SET bio=EXCLUDED.bio RETURNING id::text"
    ).fetch_one(&db).await?;
    sqlx::query("INSERT INTO reelshort_books(book_id,filtered_title,book_title,book_pic,special_desc,chapter_count,shelf_name,synced_at) VALUES($1,'huangguo',$2,$3,$4,$5,'huangguo',NOW()) ON CONFLICT(book_id) DO UPDATE SET book_title=EXCLUDED.book_title,book_pic=COALESCE(EXCLUDED.book_pic,reelshort_books.book_pic),special_desc=EXCLUDED.special_desc,chapter_count=GREATEST(EXCLUDED.chapter_count,reelshort_books.chapter_count),synced_at=NOW()")
        .bind(&book_id).bind(&title).bind(cover.as_deref()).bind(description.chars().take(1000).collect::<String>()).bind(episodes.len() as i32).execute(&db).await?;
    for (number, chapter_id, episode_title) in &episodes {
        sqlx::query("INSERT INTO reelshort_episodes(book_id,episode,chapter_id,chapter_name) VALUES($1,$2,$3,$4) ON CONFLICT(book_id,episode) DO UPDATE SET chapter_id=EXCLUDED.chapter_id,chapter_name=EXCLUDED.chapter_name")
            .bind(&book_id).bind(*number as i32).bind(chapter_id).bind(episode_title).execute(&db).await?;
        let description = format!("{} · {}", title, episode_title)
            .chars()
            .take(500)
            .collect::<String>();
        sqlx::query("INSERT INTO videos(creator_id,description,music,reelshort_book_id,reelshort_episode,reelshort_chapter_id,reelshort_filtered_title,reelshort_cover_url,created_at) VALUES($1::uuid,$2,$3,$4,$5,$6,'huangguo',$7,NOW()-(($8::int-$5::int)*INTERVAL '1 second')) ON CONFLICT (reelshort_book_id,reelshort_episode) WHERE reelshort_book_id IS NOT NULL DO UPDATE SET description=EXCLUDED.description,reelshort_chapter_id=EXCLUDED.reelshort_chapter_id,reelshort_cover_url=COALESCE(EXCLUDED.reelshort_cover_url,videos.reelshort_cover_url),music=EXCLUDED.music")
            .bind(&creator_id).bind(description).bind(format!("Huangguo · {} tập", episodes.len())).bind(&book_id).bind(*number as i32).bind(chapter_id).bind(cover.as_deref()).bind(episodes.len() as i32).execute(&db).await?;
    }
    let episode_data: Vec<Value> = episodes.iter().map(|(number, chapter, name)| json!({ "number": number, "chapterId": chapter, "title": name })).collect();
    common::respond(
        200,
        json!({ "ok": true, "bookId": book_id, "title": title, "episodeCount": episodes.len(), "episodes": episode_data }),
        None,
    )
}

#[tokio::main]
async fn main() -> Result<(), Error> {
    run(service_fn(handler)).await
}
