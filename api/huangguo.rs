use reqwest::Client;
use serde_json::{Value, json};
use std::{collections::HashSet, time::Duration};
use vercel_runtime::{Error, Request, Response, ResponseBody, run, service_fn};

const SITE: &str = "https://huangguoai.com";
const IMAGE_PROXY: &str = "https://huangguo-parser.13681235735.workers.dev";
const CATEGORIES: [&str; 4] = ["ai-duanju", "ai-manju", "ai-huanlian", "ai-mogai"];

fn value_string<'a>(item: &'a Value, keys: &[&str]) -> String {
    keys.iter().find_map(|key| item.get(*key)).map(|v| {
        v.as_str().map(str::to_owned).unwrap_or_else(|| {
            if v.is_number() { v.to_string() } else { String::new() }
        })
    }).filter(|s| !s.trim().is_empty()).unwrap_or_default()
}
fn clean(value: &str) -> String {
    let mut out = String::new();
    let mut in_tag = false;
    for ch in value.chars() {
        match ch { '<' => in_tag = true, '>' => in_tag = false, _ if !in_tag => out.push(ch), _ => {} }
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
        else if raw.starts_with('/') { format!("https://pic.qnlycc.cn{raw}") }
        else { raw.to_owned() };
    if !absolute.starts_with("https://") { return String::new(); }
    let encoded: String = url::form_urlencoded::byte_serialize(absolute.as_bytes()).collect();
    format!("{IMAGE_PROXY}/media?url={encoded}")
}
fn number(item: &Value, keys: &[&str], fallback: i64) -> i64 {
    keys.iter().find_map(|key| item.get(*key).and_then(|v| v.as_i64().or_else(|| v.as_str()?.parse().ok())))
        .unwrap_or(fallback).clamp(1, 2000)
}
async fn get_json(client: &Client, path: &str) -> Result<Value, reqwest::Error> {
    Ok(client.get(format!("{SITE}{path}"))
        .header("Accept", "application/json, text/plain, */*")
        .header("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120 Safari/537.36")
        .header("Referer", format!("{SITE}/"))
        .send().await?.error_for_status()?.json::<Value>().await?)
}
fn param(req: &Request, key: &str) -> Option<String> {
    req.uri().query()?.split('&').find_map(|pair| {
        let (k, v) = pair.split_once('=')?;
        (k == key).then(|| v.to_owned())
    })
}
async fn handler(req: Request) -> Result<Response<ResponseBody>, Error> {
    let client = Client::builder().timeout(Duration::from_secs(18)).build()?;
    if param(&req, "mode").as_deref() == Some("playback") {
        let id = param(&req, "id").unwrap_or_default();
        let ep = param(&req, "ep").unwrap_or_else(|| "1".to_owned());
        let source_id = id.strip_prefix("hg-").unwrap_or(&id);
        if source_id.is_empty()
            || !source_id.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-')
            || ep.parse::<u32>().is_err()
        {
            return Ok(Response::builder().status(400).header("Content-Type", "application/json")
                .body(ResponseBody::from(json!({"error":"Mã phim hoặc tập không hợp lệ"}).to_string()))?);
        }
        let playback_url = format!("{SITE}/api/videos/{source_id}/episodes/{ep}/playback");
        let upstream = client.post(playback_url)
            .header("Accept", "application/json, text/plain, */*")
            .header("Content-Type", "application/json")
            .header("Origin", SITE)
            .header("Referer", format!("{SITE}/"))
            .header("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120 Safari/537.36")
            .json(&json!({}))
            .send().await?;
        let status = upstream.status();
        let payload = upstream.json::<Value>().await.unwrap_or(Value::Null);
        let data = payload.get("data").unwrap_or(&payload);
        let stream = data.pointer("/streams/main").and_then(Value::as_str).unwrap_or("");
        if !status.is_success() || stream.is_empty() {
            return Ok(Response::builder().status(502).header("Content-Type", "application/json; charset=utf-8")
                .body(ResponseBody::from(json!({"error":"Huangguo chưa trả về luồng phát","upstreamStatus":status.as_u16(),"details":payload}).to_string()))?);
        }
        let body = json!({"videoUrl":stream,"format":"hls","timestamp":data.get("timestamp").cloned().unwrap_or(Value::Null)});
        return Ok(Response::builder().status(200).header("Content-Type", "application/json; charset=utf-8")
            .header("Cache-Control", "no-store")
            .body(ResponseBody::from(body.to_string()))?);
    }

    if param(&req, "mode").as_deref() == Some("episodes") {
        let id = param(&req, "id").unwrap_or_default();
        let source_id = id.strip_prefix("hg-").unwrap_or(&id);
        if source_id.is_empty() || !source_id.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-') {
            return Ok(Response::builder().status(400).header("Content-Type","application/json").body(ResponseBody::from(json!({"error":"Mã phim không hợp lệ"}).to_string()))?);
        }
        let detail = get_json(&client, &format!("/api/videos/{source_id}")).await?;
        let item = detail.get("data").unwrap_or(&detail);
        let episodes = item.get("episodes").and_then(Value::as_array).cloned().unwrap_or_default();
        let mapped: Vec<Value> = episodes.iter().enumerate().map(|(i, ep)| {
            let n = ep.get("ep_num").or_else(|| ep.get("episode")).and_then(|v| v.as_i64().or_else(|| v.as_str()?.parse().ok())).unwrap_or(i as i64+1);
            json!({"episode":n,"title":ep.get("title").and_then(Value::as_str).unwrap_or("Tập phim"),"chapterId":n.to_string()})
        }).collect();
        let body = json!({"book":{"title":value_string(item,&["title","name"])},"episodes":mapped});
        return Ok(Response::builder().status(200).header("Content-Type","application/json; charset=utf-8").body(ResponseBody::from(body.to_string()))?);
    }

    let mut unique = HashSet::new();
    let mut videos = Vec::new();
    let mut successes = 0usize;
    let mut errors = Vec::new();
    let mut catalogs = Vec::new();

    // The upstream API documents these as public GET endpoints. Four category calls per refresh.
    for category in CATEGORIES {
        match get_json(&client, &format!("/api/videos/category/{category}?page=1&size=20")).await {
            Ok(payload) => { successes += 1; catalogs.extend(items_from(&payload)); }
            Err(error) => errors.push(format!("{category}: {error}")),
        }
    }
    if successes == 0 {
        match get_json(&client, "/api/home/latest?page=1").await {
            Ok(payload) => { successes += 1; catalogs.extend(items_from(&payload)); }
            Err(error) => errors.push(format!("latest: {error}")),
        }
    }
    for item in catalogs {
        let source_id = value_string(&item, &["id","video_id","vod_id"]);
        let title = clean(&value_string(&item, &["title","name","vod_name"]));
        if source_id.is_empty() || title.is_empty() || !unique.insert(source_id.clone()) { continue; }
        let book_id = format!("hg-{source_id}");
        let cover = cover_url(&value_string(&item, &["cover","cover_url","poster","vod_pic"]));
        let description = clean(&value_string(&item, &["desc","description","vod_desc"]));
        let count = number(&item, &["episode_count","total_episodes","episodes_count"], 1);
        let caption = if description.is_empty() { format!("{title} · {count} tập") } else { format!("{title} · {description} · {count} tập") };
        videos.push(json!({
            "id":book_id,"creatorId":"huangguo-official","username":"@Huangguo",
            "description":caption.chars().take(500).collect::<String>(),
            "music":format!("Huangguo · {count} tập"),"avatar":cover,
            "reelshortBookId":book_id,"reelshortEpisode":1,"reelshortChapterId":"1",
            "reelshortFilteredTitle":"huangguo","reelshortCoverUrl":cover,
            "episodeCount":count,"likes":0,"commentCount":0,
            "isLiked":false,"isBookmarked":false,"isFollowing":false,"comments":[]
        }));
        if videos.len() >= 60 { break; }
    }
    let status = if videos.is_empty() { 502 } else { 200 };
    let body = if videos.is_empty() {
        json!({"videos":[],"source":"huangguo","error":"Không lấy được danh sách phim Huangguo.","details":errors})
    } else { json!({"videos":videos,"source":"huangguo","categoriesFetched":successes}) };
    Ok(Response::builder().status(status)
        .header("Content-Type","application/json; charset=utf-8")
        .header("Cache-Control","s-maxage=180, stale-while-revalidate=300")
        .body(ResponseBody::from(body.to_string()))?)
}
#[tokio::main]
async fn main() -> Result<(), Error> { run(service_fn(handler)).await }
