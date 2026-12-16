#[path = "../common.rs"]
mod common;
use serde::Deserialize;
use serde_json::{Value, json};
use vercel_runtime::{Error, Request, run, service_fn};

const API_DEFAULT: &str = "https://api.videas.com/v1";
const MAX_FILE_SIZE: i64 = 10 * 1024 * 1024 * 1024;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Input {
    filename: String,
    size: i64,
    content_type: Option<String>,
    name: Option<String>,
    description: Option<String>,
}

fn api_base() -> String {
    std::env::var("VIDEAS_API_BASE_URL")
        .unwrap_or_else(|_| API_DEFAULT.to_owned())
        .trim_end_matches('/')
        .to_owned()
}

async fn api_request(
    method: reqwest::Method,
    path: &str,
    body: Option<Value>,
) -> Result<(reqwest::StatusCode, Value), Error> {
    let key = std::env::var("VIDEAS_API_KEY")?;
    let client = reqwest::Client::new();
    let mut request = client
        .request(method, format!("{}/{path}", api_base()))
        .bearer_auth(key)
        .header("Accept", "application/json");
    if let Some(body) = body {
        request = request.json(&body);
    }
    let response = request.send().await?;
    let status = response.status();
    let payload = response.json::<Value>().await.unwrap_or(Value::Null);
    Ok((status, payload))
}

async fn handler(
    req: Request,
) -> Result<vercel_runtime::Response<vercel_runtime::ResponseBody>, Error> {
    let db = common::pool().await?;
    let Some(user) = common::current_user(&req, &db).await? else {
        return common::error(401, "Bạn cần đăng nhập để tải video lên.");
    };
    let input: Input = common::read_json(req).await?;
    let filename = input.filename.trim().chars().take(255).collect::<String>();
    let content_type = input
        .content_type
        .unwrap_or_else(|| "application/octet-stream".into());
    let name = input
        .name
        .unwrap_or_else(|| filename.clone())
        .trim()
        .chars()
        .take(500)
        .collect::<String>();
    let description = input
        .description
        .unwrap_or_default()
        .trim()
        .chars()
        .take(5000)
        .collect::<String>();
    if filename.is_empty() {
        return common::error(400, "Tên tệp không hợp lệ.");
    }
    if input.size < 1 || input.size > MAX_FILE_SIZE {
        return common::error(400, "Video phải có dung lượng tối đa 10 GiB.");
    }
    if !content_type.starts_with("video/") {
        return common::error(415, "Chỉ hỗ trợ tệp video.");
    }

    let local_id = uuid::Uuid::new_v4().to_string();
    sqlx::query("INSERT INTO videas_uploads(id,creator_id,filename,name,description,size_bytes,status) VALUES($1::uuid,$2::uuid,$3,$4,$5,$6,'creating')")
        .bind(&local_id).bind(&user.id).bind(&filename).bind(&name).bind(&description).bind(input.size).execute(&db).await?;

    let result = async {
        let (workspace_status, workspace) = api_request(reqwest::Method::GET, "workspaces", None).await?;
        if !workspace_status.is_success() { return Err::<Value, Error>(format!("Videas workspace HTTP {}", workspace_status.as_u16()).into()); }
        let workspace_id = workspace.get("data").and_then(Value::as_array).and_then(|v| v.first()).and_then(|v| v.get("id")).and_then(Value::as_str).ok_or("Tài khoản Videas chưa có Workspace khả dụng.")?;
        let body = json!({
            "workspace_id": workspace_id,
            "filename": filename,
            "size_bytes": input.size,
            "content_type": content_type,
            "name": name,
            "description": description,
            "external_ref": format!("tikshorts-upload:{local_id}")
        });
        let (status, upload) = api_request(reqwest::Method::POST, "uploads", Some(body)).await?;
        if !status.is_success() { return Err(format!("Videas upload HTTP {}", status.as_u16()).into()); }
        let upload_url = upload.get("upload_url").and_then(Value::as_str).ok_or("Videas không trả về upload URL.")?;
        let parsed = url::Url::parse(upload_url)?;
        if parsed.scheme() != "https" || parsed.host_str() != Some("api.videas.com") {
            return Err("Videas trả về địa chỉ upload không hợp lệ.".into());
        }
        let upload_id = upload.get("id").and_then(Value::as_str).ok_or("Thiếu upload ID.")?;
        let asset_id = upload.get("asset_id").and_then(Value::as_str).ok_or("Thiếu asset ID.")?;
        let upload_token = upload.get("upload_token").and_then(Value::as_str).ok_or("Thiếu upload token.")?;
        let max_put_bytes = upload.get("max_put_bytes").and_then(Value::as_i64).unwrap_or(0);
        if max_put_bytes <= 0 { return Err("Thiếu giới hạn kích thước chunk từ Videas.".into()); }
        sqlx::query("UPDATE videas_uploads SET videas_asset_id=$2,videas_upload_id=$3,status='pending',updated_at=NOW() WHERE id=$1::uuid")
            .bind(&local_id).bind(asset_id).bind(upload_id).execute(&db).await?;
        Ok::<Value, Error>(json!({ "id": local_id, "assetId": asset_id, "uploadId": upload_id, "uploadUrl": upload_url, "uploadToken": upload_token, "maxPutBytes": max_put_bytes }))
    }.await;

    match result {
        Ok(payload) => common::respond(201, payload, None),
        Err(error) => {
            let message = error.to_string();
            let _ = sqlx::query("UPDATE videas_uploads SET status='error',error=$2,updated_at=NOW() WHERE id=$1::uuid")
                .bind(&local_id).bind(message.chars().take(1000).collect::<String>()).execute(&db).await;
            common::respond(502, json!({ "error": message }), None)
        }
    }
}

#[tokio::main]
async fn main() -> Result<(), Error> {
    run(service_fn(handler)).await
}
