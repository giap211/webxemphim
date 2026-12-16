#[path = "common.rs"]
mod common;
use hmac::{Hmac, Mac};
use serde_json::{Value, json};
use sha2::Sha256;
use sqlx::Row;
use std::time::{SystemTime, UNIX_EPOCH};
use vercel_runtime::{Error, Request, run, service_fn};

const API_ROOT: &str = "https://apishort.com/v1";
const HUANGGUO_SITE: &str = "https://huangguoai.io";
const HUANGGUO_WORKER: &str = "https://huangguo-parser.13681235735.workers.dev";
const HUANGGUO_SIG_SECRET: &str = "hg-dx150-2026-11-w7Qm4pLz";

fn param(req: &Request, name: &str) -> Option<String> {
    req.uri().query()?.split('&').find_map(|part| {
        let (key, value) = part.split_once('=')?;
        (key == name).then(|| value.replace("%20", " ").replace("+", " "))
    })
}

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

fn string_field<'a>(value: &'a Value, keys: &[&str]) -> Option<&'a str> {
    keys.iter().find_map(|key| {
        value
            .get(*key)
            .and_then(Value::as_str)
            .filter(|s| !s.is_empty())
    })
}

fn number_field(value: &Value, keys: &[&str]) -> Option<i64> {
    keys.iter().find_map(|key| {
        value
            .get(*key)
            .and_then(|v| v.as_i64().or_else(|| v.as_str()?.parse::<i64>().ok()))
    })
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
            if let Some(url) = item.get(key).and_then(Value::as_str) {
                if url.starts_with("https://") {
                    return Some(url.to_owned());
                }
            }
        }
    }
    for item in items {
        if let Some(map) = item.as_object() {
            for (key, child) in map {
                if key.to_lowercase().contains("video")
                    || key.to_lowercase().contains("play")
                    || key.to_lowercase().contains("stream")
                    || key.to_lowercase().contains("url")
                    || key.to_lowercase().contains("hls")
                    || key.to_lowercase().contains("cdn")
                    || key.to_lowercase().contains("mp4")
                    || key.to_lowercase().contains("file")
                    || key.to_lowercase().contains("link")
                {
                    if let Some(url) = child.as_str().filter(|s| s.starts_with("https://")) {
                        return Some(url.to_owned());
                    }
                }
            }
        }
    }
    None
}

fn selected_episode(payload: &Value, episode: i64, chapter_id: &str) -> Option<Value> {
    let mut items = Vec::new();
    flatten(payload, &mut items, 0);
    items
        .into_iter()
        .find(|item| {
            let number = number_field(
                item,
                &[
                    "episode",
                    "episodeNo",
                    "episode_no",
                    "chapter",
                    "chapterNo",
                    "ep",
                    "ep_no",
                    "number",
                ],
            );
            let id = string_field(
                item,
                &[
                    "chapterId",
                    "chapter_id",
                    "episodeId",
                    "episode_id",
                    "id",
                    "vid",
                ],
            );
            number == Some(episode) || id == Some(chapter_id)
        })
        .cloned()
}

fn url_encode(value: &str) -> String {
    url::form_urlencoded::byte_serialize(value.as_bytes()).collect()
}

fn expiry_epoch(item: Option<&Value>) -> i64 {
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0);
    if let Some(item) = item {
        if let Some(raw) = number_field(
            item,
            &[
                "expires",
                "expires_at",
                "expiresAt",
                "expire_time",
                "expireTime",
            ],
        ) {
            if raw > 1_000_000_000_000 {
                return raw / 1000;
            }
            if raw > 1_000_000_000 {
                return raw;
            }
        }
        for key in [
            "expires",
            "expires_at",
            "expiresAt",
            "expire_time",
            "expireTime",
        ] {
            if let Some(raw) = item.get(key).and_then(Value::as_str) {
                if let Ok(parsed) = chrono::DateTime::parse_from_rfc3339(raw) {
                    return parsed.timestamp();
                }
            }
        }
        if let Some(seconds) = number_field(item, &["expires_in", "expiresIn"]).filter(|v| *v > 0) {
            return now + seconds;
        }
    }
    now + 1800
}

async fn huangguo_play(book_id: &str, episode: i64) -> Result<Value, Error> {
    let source_id = book_id.strip_prefix("hg-").unwrap_or(book_id);
    let source_url = format!("{HUANGGUO_SITE}/video/{source_id}/");
    let path = format!("/api/play?url={}&ep={episode}", url_encode(&source_url));
    let window = SystemTime::now().duration_since(UNIX_EPOCH)?.as_secs() / 300;
    let timestamp = window * 300;
    let mut mac = Hmac::<Sha256>::new_from_slice(HUANGGUO_SIG_SECRET.as_bytes())?;
    mac.update(format!("{window}\n{path}").as_bytes());
    let signature = hex::encode(mac.finalize().into_bytes());
    let response = reqwest::Client::new()
        .get(format!("{HUANGGUO_WORKER}{path}"))
        .header("Accept", "application/json, text/plain, */*")
        .header(
            "User-Agent",
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120 Safari/537.36",
        )
        .header("Referer", format!("{HUANGGUO_SITE}/"))
        .header("X-HG-Ts", timestamp.to_string())
        .header("X-HG-Sig", signature)
        .send()
        .await?;
    let status = response.status();
    let data: Value = response.json().await.unwrap_or(Value::Null);
    if !status.is_success() {
        return Err(format!("Huangguo HTTP {}", status.as_u16()).into());
    }
    let url =
        string_field(&data, &["url", "video_url"]).ok_or("Huangguo chưa trả về đường dẫn phát.")?;
    Ok(
        json!({ "videoUrl": url, "proxy": data.get("proxy").cloned().unwrap_or(Value::Null), "preferDirect": data.get("preferDirect").and_then(Value::as_bool).unwrap_or(true), "episode": episode }),
    )
}

async fn handler(
    req: Request,
) -> Result<vercel_runtime::Response<vercel_runtime::ResponseBody>, Error> {
    let platform = param(&req, "slug").unwrap_or_default().to_lowercase();
    let book_id = param(&req, "bookId").unwrap_or_default();
    let chapter_id = param(&req, "chapterId").unwrap_or_default();
    let episode = param(&req, "episode")
        .and_then(|v| v.parse::<i64>().ok())
        .unwrap_or(0);
    if !matches!(
        platform.as_str(),
        "shortmax" | "dramawave" | "dramabox" | "goodshort" | "microdrama" | "huangguo"
    ) || book_id.is_empty()
        || book_id.len() > 140
        || episode < 1
        || chapter_id.is_empty()
        || chapter_id.len() > 180
    {
        return common::error(400, "Thông tin tập phim không hợp lệ.");
    }
    if platform == "huangguo" {
        return match huangguo_play(&book_id, episode).await {
            Ok(data) => common::respond(200, data, None),
            Err(error) => common::respond(502, json!({ "error": error.to_string() }), None),
        };
    }

    let db = common::pool().await?;
    let cached = sqlx::query("SELECT apishort_video_url,apishort_video_expires_at FROM videos WHERE reelshort_book_id=$1 AND reelshort_episode=$2 AND reelshort_chapter_id=$3 AND reelshort_filtered_title=$4 LIMIT 1")
        .bind(&book_id).bind(episode).bind(&chapter_id).bind(&platform).fetch_optional(&db).await?;
    if let Some(row) = cached {
        let url: Option<String> = row.try_get("apishort_video_url")?;
        let expiry: Option<chrono::DateTime<chrono::Utc>> =
            row.try_get("apishort_video_expires_at")?;
        if let (Some(url), Some(expiry)) = (url, expiry) {
            if url.starts_with("https://")
                && expiry.timestamp()
                    > SystemTime::now().duration_since(UNIX_EPOCH)?.as_secs() as i64 + 45
            {
                return common::respond(
                    200,
                    json!({ "videoUrl": url, "episode": episode, "cached": true }),
                    None,
                );
            }
        }
    }

    let Some(key) = std::env::var("APISHORT_API_KEY")
        .ok()
        .filter(|v| !v.is_empty())
    else {
        return common::error(500, "Thiếu APISHORT_API_KEY trên Vercel.");
    };
    let path = match platform.as_str() {
        "shortmax" => format!("/shortmax/api/v1/alleps/{}?lang=vi", book_id),
        "dramawave" => format!("/dramawave/api/drama/{}?lang=vi", book_id),
        "dramabox" => format!("/dramabox/api/dramabox/allepisode?bookId={}", book_id),
        "goodshort" => format!("/goodshort/chapters/{}?lang=vi", book_id),
        "microdrama" => format!("/microdrama/api/microdrama/drama/{}?lang=vi", book_id),
        _ => return common::error(400, "Nền tảng APIShort chưa hỗ trợ lấy tập."),
    };
    let response = reqwest::Client::new()
        .get(format!("{API_ROOT}{path}"))
        .header("X-API-Key", key)
        .header("Accept", "application/json")
        .send()
        .await?;
    let status = response.status();
    let payload: Value = response.json().await.unwrap_or(Value::Null);
    if !status.is_success() {
        return common::respond(
            if status.as_u16() == 429 { 429 } else { 502 },
            json!({ "error": format!("APIShort HTTP {}", status.as_u16()) }),
            None,
        );
    }
    let selected = selected_episode(&payload, episode, &chapter_id);
    let url = selected
        .as_ref()
        .and_then(stream_url)
        .or_else(|| stream_url(&payload));
    let Some(url) = url.filter(|u| u.starts_with("https://")) else {
        return common::error(502, "APIShort chưa trả về đường dẫn phát cho tập này.");
    };
    let expires = expiry_epoch(selected.as_ref().or(Some(&payload)));
    sqlx::query("UPDATE videos SET apishort_video_url=$5,apishort_video_expires_at=to_timestamp($6::double precision) WHERE reelshort_book_id=$1 AND reelshort_episode=$2 AND reelshort_chapter_id=$3 AND reelshort_filtered_title=$4")
        .bind(&book_id).bind(episode).bind(&chapter_id).bind(&platform).bind(&url).bind(expires).execute(&db).await?;
    common::respond(
        200,
        json!({ "videoUrl": url, "episode": episode, "cached": false }),
        None,
    )
}

#[tokio::main]
async fn main() -> Result<(), Error> {
    run(service_fn(handler)).await
}
