#[path = "common.rs"]
mod common;
use serde_json::{Value, json};
use vercel_runtime::{Error, Request, run, service_fn};

async fn handler(
    req: Request,
) -> Result<vercel_runtime::Response<vercel_runtime::ResponseBody>, Error> {
    let db = common::pool().await?;
    let Some(user) = common::current_user(&req, &db).await? else {
        return common::error(401, "Bạn chưa đăng nhập.");
    };
    let stats: Value = sqlx::query_scalar("SELECT json_build_object('followers',(SELECT COUNT(*)::int FROM follows WHERE following_id=$1::uuid),'following',(SELECT COUNT(*)::int FROM follows WHERE follower_id=$1::uuid),'videos',(SELECT COUNT(*)::int FROM videos WHERE creator_id=$1::uuid))")
        .bind(&user.id).fetch_one(&db).await?;
    let videos: Value = sqlx::query_scalar("SELECT COALESCE(json_agg(row_to_json(x) ORDER BY x.created_at DESC),'[]'::json) FROM (SELECT v.id::text AS id,v.youtube_id AS youtube_id,v.videas_asset_id AS videas_asset_id,v.description,v.created_at,vu.name,vu.thumbnail_url FROM videos v LEFT JOIN videas_uploads vu ON vu.videas_asset_id=v.videas_asset_id WHERE v.creator_id=$1::uuid ORDER BY v.created_at DESC LIMIT 30) x")
        .bind(&user.id).fetch_one(&db).await?;
    let saved: Value = sqlx::query_scalar("SELECT COALESCE(json_agg(row_to_json(x) ORDER BY x.created_at DESC),'[]'::json) FROM (SELECT v.id::text AS id,v.youtube_id,v.description,u.username,b.created_at FROM bookmarks b JOIN videos v ON v.id=b.video_id JOIN users u ON u.id=v.creator_id WHERE b.user_id=$1::uuid ORDER BY b.created_at DESC LIMIT 30) x")
        .bind(&user.id).fetch_one(&db).await?;
    let history: Value = sqlx::query_scalar("SELECT COALESCE(json_agg(row_to_json(x) ORDER BY x.updated_at DESC),'[]'::json) FROM (SELECT v.id::text AS id,v.youtube_id,v.description,u.username,h.watch_seconds,h.updated_at FROM watch_history h JOIN videos v ON v.id=h.video_id JOIN users u ON u.id=v.creator_id WHERE h.user_id=$1::uuid ORDER BY h.updated_at DESC LIMIT 30) x")
        .bind(&user.id).fetch_one(&db).await?;
    common::respond(
        200,
        json!({ "user": user, "stats": stats, "videos": videos, "saved": saved, "history": history }),
        None,
    )
}

#[tokio::main]
async fn main() -> Result<(), Error> {
    run(service_fn(handler)).await
}
