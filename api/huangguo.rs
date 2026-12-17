use reqwest::Client;
use serde_json::{Value, json};
use std::collections::HashSet;
use std::time::Duration;
use vercel_runtime::{Error, Request, Response, ResponseBody, run, service_fn};

const SITE: &str = "https://huangguoai.com";
const IMAGE_PROXY: &str = "https://huangguo-parser.13681235735.workers.dev";
const CATEGORIES: [&str; 4] = ["ai-duanju", "ai-manju", "ai-huanlian", "ai-mogai"];

fn text_field<'a>(item: &'a Value, keys: &[&str]) -> &'a str {
    keys.iter().find_map(|key| item.get(*key).and_then(Value::as_str))
        .filter(|value| !value.trim().is_empty()).unwrap_or("")
}
fn clean(value: &str) -> String {
    let mut out = String::new();
    let mut in_tag = false;
    for ch in value.chars() {
        match ch {
            '<' => in_tag = true, '>' => in_tag = false,
            _ if !in_tag => out.push(ch), _ => {}
        }
    }
    out.split_whitespace().collect::<Vec<_>>().join(" ")
}
fn items_from(payload: &Value) -> Vec<Value> {
    let data = payload.get("data").unwrap_or(payload);
    data.get("items").or_else(|| data.get("list")).and_then(Value::as_array)
        .cloned().or_else(|| data.as_array().cloned()).unwrap_or_default()
}
fn cover_url(raw: &str) -> String {
    let absolute = if raw.starts_with("//") { format!("https:{raw}") }
        else if raw.starts_with('/') { format!("{SITE}{raw}") } else { raw.to_owned() };
    if !absolute.starts_with("https://") { return String::new(); }
    let encoded: String = url::form_urlencoded::byte_serialize(absolute.as_bytes()).collect();
    format!("{IMAGE_PROXY}/media?url={encoded}")
}
fn episode_count(item: &Value) -> i64 {
    ["episode_count", "total_episodes", "episodes_count"].iter()
        .find_map(|key| item.get(*key).and_then(|v| v.as_i64().or_else(|| v.as_str()?.parse().ok())))
        .unwrap_or(1).clamp(1, 2000)
}
async fn fetch_catalog(client: &Client, path: &str) -> Result<Vec<Value>, reqwest::Error> {
    let response = client.get(format!("{SITE}{path}"))
        .header("Accept", "application/json, text/plain, */*")
        .header("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120 Safari/537.36")
        .header("Referer", format!("{SITE}/")).send().await?.error_for_status()?;
    let payload: Value = response.json().await?;
    Ok(items_from(&payload))
}
async fn handler(_req: Request) -> Result<Response<ResponseBody>, Error> {
    let client = Client::builder().timeout(Duration::from_secs(15)).build()?;
    let mut unique = HashSet::new();
    let mut videos = Vec::new();
    let mut successes = 0usize;
    let mut errors = Vec::new();
    let mut catalogs = Vec::new();

    // Four valid categories; if all fail, make one latest-feed fallback request.
    for category in CATEGORIES {
        let path = format!("/api/videos/category/{category}?page=1&size=20");
        match fetch_catalog(&client, &path).await {
            Ok(items) => { successes += 1; catalogs.extend(items); }
            Err(error) => errors.push(format!("{category}: {error}")),
        }
    }
    if successes == 0 {
        match fetch_catalog(&client, "/api/home/latest?page=1&size=20").await {
            Ok(items) => { successes += 1; catalogs.extend(items); }
            Err(error) => errors.push(format!("latest: {error}")),
        }
    }
    for item in catalogs {
        let source_id = text_field(&item, &["id", "video_id", "vod_id"]).trim();
        let title = clean(text_field(&item, &["title", "name", "vod_name"]));
        if source_id.is_empty() || title.is_empty() || !unique.insert(source_id.to_owned()) { continue; }
        let book_id = format!("hg-{source_id}");
        let cover = cover_url(text_field(&item, &["cover", "cover_url", "poster", "vod_pic"]));
        let description = clean(text_field(&item, &["description", "desc", "vod_desc"]));
        let count = episode_count(&item);
        let caption = if description.is_empty() { format!("{title} · {count} tập") }
            else { format!("{title} · {description} · {count} tập") };
        let direct_video = text_field(&item, &["video_url", "videoUrl", "play_url", "playUrl", "stream_url", "m3u8"]);
        videos.push(json!({
            "id": book_id, "creatorId": "huangguo-official", "username": "@Huangguo",
            "description": caption.chars().take(500).collect::<String>(),
            "music": format!("Huangguo · {count} tập"), "avatar": cover,
            "reelshortBookId": book_id, "reelshortEpisode": 1, "reelshortChapterId": "1",
            "reelshortFilteredTitle": "huangguo", "reelshortCoverUrl": cover,
            "apishortVideoUrl": if direct_video.starts_with("https://") { direct_video } else { "" },
            "episodeCount": count, "likes": 0, "commentCount": 0,
            "isLiked": false, "isBookmarked": false, "isFollowing": false, "comments": []
        }));
        if videos.len() >= 60 { break; }
    }
    let status = if videos.is_empty() { 502 } else { 200 };
    let payload = if videos.is_empty() {
        json!({"videos": [], "source": "huangguo", "error": "Không lấy được danh sách phim Huangguo.", "details": errors})
    } else { json!({"videos": videos, "source": "huangguo", "categoriesFetched": successes}) };
    Ok(Response::builder().status(status)
        .header("Content-Type", "application/json; charset=utf-8")
        .header("Cache-Control", "s-maxage=300, stale-while-revalidate=600")
        .body(ResponseBody::from(payload.to_string()))?)
}
#[tokio::main]
async fn main() -> Result<(), Error> { run(service_fn(handler)).await }
