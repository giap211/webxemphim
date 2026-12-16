#[path = "../../common.rs"]
mod common;
use serde_json::{Value, json};
use sqlx::Row;
use vercel_runtime::{Error, Request, run, service_fn};

fn api_base() -> String {
    std::env::var("VIDEAS_API_BASE_URL")
        .unwrap_or_else(|_| "https://api.videas.com/v1".into())
        .trim_end_matches('/')
        .to_owned()
}

async fn remote(path: &str) -> Result<Value, Error> {
    let key = std::env::var("VIDEAS_API_KEY")?;
    let response = reqwest::Client::new()
        .get(format!("{}/{path}", api_base()))
        .bearer_auth(key)
        .header("Accept", "application/json")
        .send()
        .await?;
    let status = response.status();
    let data = response.json::<Value>().await.unwrap_or(Value::Null);
    if !status.is_success() {
        return Err(format!("Videas API HTTP {}", status.as_u16()).into());
    }
    Ok(data)
}

async fn refresh_row(db: &sqlx::PgPool, row: &sqlx::postgres::PgRow) -> Result<(), Error> {
    let id: String = row.try_get("id")?;
    let creator_id: String = row.try_get("creator_id")?;
    let asset_id: Option<String> = row.try_get("videas_asset_id")?;
    let upload_id: Option<String> = row.try_get("videas_upload_id")?;
    let mut status: String = row.try_get("status")?;
    let mut received: i64 = row.try_get("received_bytes")?;
    let mut thumbnail: Option<String> = row.try_get("thumbnail_url")?;
    let mut duration: Option<i64> = row.try_get("duration_ms")?;

    if let Some(upload_id) = upload_id {
        if let Ok(remote) = remote(&format!("uploads/{}", upload_id)).await {
            received = remote
                .get("received_bytes")
                .and_then(Value::as_i64)
                .unwrap_or(received);
            match remote.get("status").and_then(Value::as_str).unwrap_or("") {
                "cancelled" | "expired" => status = "error".into(),
                "completed" => status = "processing".into(),
                "receiving" => status = "receiving".into(),
                "pending" => status = "pending".into(),
                _ => {}
            }
        }
    }
    if let Some(asset_id) = asset_id.as_deref() {
        if status != "error" {
            if let Ok(asset) = remote(&format!("assets/{asset_id}")).await {
                match asset.get("status").and_then(Value::as_str).unwrap_or("") {
                    "ready" => status = "ready".into(),
                    "error" => status = "error".into(),
                    "processing" => status = "processing".into(),
                    _ => {}
                }
                thumbnail = asset
                    .get("thumbnail_url")
                    .and_then(Value::as_str)
                    .map(str::to_owned)
                    .or(thumbnail);
                duration = asset
                    .get("duration_ms")
                    .and_then(Value::as_i64)
                    .or(duration);
            }
        }
    }
    sqlx::query("UPDATE videas_uploads SET status=$2,received_bytes=$3,thumbnail_url=$4,duration_ms=$5,last_synced_at=NOW(),updated_at=NOW() WHERE id=$1::uuid")
        .bind(&id).bind(&status).bind(received).bind(&thumbnail).bind(duration).execute(db).await?;
    if status == "ready" {
        let description: String = row.try_get("description")?;
        let name: String = row.try_get("name")?;
        let filename: String = row.try_get("filename")?;
        if let Some(asset_id) = row.try_get::<Option<String>, _>("videas_asset_id")? {
            sqlx::query("INSERT INTO videos(videas_asset_id,creator_id,description,music) SELECT $1::text,$2::uuid,LEFT(COALESCE(NULLIF($3::text,''),$4::text),500),LEFT('Âm thanh gốc - @'||username,160) FROM users WHERE id=$2::uuid ON CONFLICT(videas_asset_id) DO NOTHING")
                .bind(asset_id).bind(creator_id).bind(description).bind(if name.is_empty() { filename } else { name }).execute(db).await?;
        }
    }
    Ok(())
}

async fn handler(
    req: Request,
) -> Result<vercel_runtime::Response<vercel_runtime::ResponseBody>, Error> {
    let db = common::pool().await?;
    let Some(user) = common::current_user(&req, &db).await? else {
        return common::error(401, "Bạn cần đăng nhập.");
    };
    let force = req.uri().query().unwrap_or_default().contains("force=1");
    let filter = if force {
        ""
    } else {
        "AND (last_synced_at IS NULL OR last_synced_at < NOW() - INTERVAL '1 minute')"
    };
    let pending = sqlx::query(&format!("SELECT * FROM videas_uploads WHERE creator_id=$1::uuid AND status IN ('creating','pending','receiving','processing') {filter} ORDER BY created_at DESC LIMIT 20"))
        .bind(&user.id).fetch_all(&db).await?;
    for row in &pending {
        if let Err(error) = refresh_row(&db, row).await {
            eprintln!("Videas status refresh: {error}");
        }
    }
    let uploads: Value = sqlx::query_scalar("SELECT COALESCE(json_agg(json_build_object('id',id::text,'filename',filename,'name',name,'description',description,'sizeBytes',size_bytes,'receivedBytes',received_bytes,'status',status,'thumbnailUrl',thumbnail_url,'durationMs',duration_ms,'error',error,'createdAt',created_at,'updatedAt',updated_at) ORDER BY created_at DESC),'[]'::json) FROM videas_uploads WHERE creator_id=$1::uuid")
        .bind(&user.id).fetch_one(&db).await?;
    common::respond(200, json!({ "uploads": uploads }), None)
}

#[tokio::main]
async fn main() -> Result<(), Error> {
    run(service_fn(handler)).await
}
