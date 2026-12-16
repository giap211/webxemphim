#[path = "../common.rs"]
mod common;
use serde_json::{Value, json};
use vercel_runtime::{Error, Request, run, service_fn};

fn asset_id(req: &Request) -> Option<String> {
    req.uri().query()?.split('&').find_map(|part| {
        let (key, value) = part.split_once('=')?;
        (key == "assetId").then(|| value.to_owned())
    })
}

async fn handler(
    req: Request,
) -> Result<vercel_runtime::Response<vercel_runtime::ResponseBody>, Error> {
    let Some(asset_id) = asset_id(&req) else {
        return common::error(400, "Asset ID không hợp lệ.");
    };
    if asset_id.len() != 36 || !asset_id.chars().all(|c| c.is_ascii_hexdigit() || c == '-') {
        return common::error(400, "Asset ID không hợp lệ.");
    }
    let Some(key) = std::env::var("VIDEAS_API_KEY")
        .ok()
        .filter(|v| !v.is_empty())
    else {
        return common::error(500, "Thiếu VIDEAS_API_KEY.");
    };
    let response = reqwest::Client::new()
        .post(format!(
            "https://api.videas.com/v1/assets/{}/embed",
            asset_id
        ))
        .bearer_auth(key)
        .header("Accept", "application/json")
        .send()
        .await?;
    let status = response.status();
    let payload: Value = response.json().await.unwrap_or(Value::Null);
    if !status.is_success() {
        let message = payload
            .get("message")
            .or_else(|| payload.get("code"))
            .and_then(Value::as_str)
            .unwrap_or("Videas từ chối yêu cầu.");
        return common::respond(
            502,
            json!({ "error": format!("Videas API ({}): {}", status.as_u16(), message) }),
            None,
        );
    }
    if payload.get("active").and_then(Value::as_bool) != Some(true) {
        return common::error(502, "Embed của video đang bị tắt trong Videas.");
    }
    if payload
        .get("access")
        .and_then(Value::as_str)
        .is_some_and(|access| access != "public")
    {
        return common::error(502, "Embed Videas không ở chế độ công khai.");
    }
    let Some(embed_url) = payload.get("embed_url").and_then(Value::as_str) else {
        return common::error(502, "Videas chưa có Embed URL.");
    };
    if !embed_url.starts_with("https://") {
        return common::error(502, "Videas trả về Embed URL không an toàn.");
    }
    common::respond(
        200,
        json!({ "embedUrl": embed_url, "embedId": payload.get("id").cloned().unwrap_or(Value::Null) }),
        None,
    )
}

#[tokio::main]
async fn main() -> Result<(), Error> {
    run(service_fn(handler)).await
}
