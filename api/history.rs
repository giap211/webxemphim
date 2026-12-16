#[path = "common.rs"]
mod common;
use serde::Deserialize;
use serde_json::json;
use vercel_runtime::{Error, Request, run, service_fn};

#[derive(Deserialize)]
struct Input {
    #[serde(rename = "videoId")]
    video_id: String,
    seconds: Option<i64>,
}

async fn handler(
    req: Request,
) -> Result<vercel_runtime::Response<vercel_runtime::ResponseBody>, Error> {
    let db = common::pool().await?;
    let Some(user) = common::current_user(&req, &db).await? else {
        if req.method().as_str() == "GET" {
            return common::respond(200, json!({ "history": [] }), None);
        }
        return common::respond(200, json!({ "ok": true }), None);
    };
    if req.method() == http::Method::GET {
        let history: serde_json::Value = sqlx::query_scalar("SELECT COALESCE(json_agg(row_to_json(x) ORDER BY x.updated_at DESC),'[]'::json) FROM (SELECT v.id::text AS id,v.youtube_id,v.description,v.music,u.username,u.avatar,h.watch_seconds,h.updated_at FROM watch_history h JOIN videos v ON v.id=h.video_id JOIN users u ON u.id=v.creator_id WHERE h.user_id=$1::uuid ORDER BY h.updated_at DESC LIMIT 50) x")
            .bind(&user.id).fetch_one(&db).await?;
        return common::respond(200, json!({ "history": history }), None);
    }
    let input: Input = common::read_json(req).await?;
    if input.video_id.is_empty() {
        return common::error(400, "Video ID không hợp lệ.");
    }
    let seconds = input.seconds.unwrap_or(0).clamp(0, 86400);
    sqlx::query("INSERT INTO watch_history(user_id,video_id,watch_seconds) VALUES($1::uuid,$2::uuid,$3) ON CONFLICT(user_id,video_id) DO UPDATE SET watch_seconds=GREATEST(watch_history.watch_seconds,EXCLUDED.watch_seconds),updated_at=NOW()")
        .bind(&user.id).bind(&input.video_id).bind(seconds).execute(&db).await?;
    sqlx::query("UPDATE videos SET view_count=view_count+1 WHERE id=$1::uuid")
        .bind(&input.video_id)
        .execute(&db)
        .await?;
    common::respond(200, json!({ "ok": true }), None)
}

#[tokio::main]
async fn main() -> Result<(), Error> {
    run(service_fn(handler)).await
}
