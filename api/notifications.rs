#[path = "common.rs"]
mod common;
use serde_json::json;
use vercel_runtime::{Error, Request, run, service_fn};

async fn handler(
    req: Request,
) -> Result<vercel_runtime::Response<vercel_runtime::ResponseBody>, Error> {
    let db = common::pool().await?;
    let Some(user) = common::current_user(&req, &db).await? else {
        return common::respond(200, json!({ "notifications": [], "unread": 0 }), None);
    };
    let notifications: serde_json::Value = sqlx::query_scalar("SELECT COALESCE(json_agg(row_to_json(x) ORDER BY x.created_at DESC),'[]'::json) FROM (SELECT n.id::text AS id,n.kind,n.is_read,n.created_at,a.username AS actor,v.youtube_id FROM notifications n LEFT JOIN users a ON a.id=n.actor_id LEFT JOIN videos v ON v.id=n.video_id WHERE n.recipient_id=$1::uuid ORDER BY n.created_at DESC LIMIT 50) x")
        .bind(&user.id).fetch_one(&db).await?;
    let unread: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM notifications WHERE recipient_id=$1::uuid AND is_read=FALSE",
    )
    .bind(&user.id)
    .fetch_one(&db)
    .await?;
    sqlx::query(
        "UPDATE notifications SET is_read=TRUE WHERE recipient_id=$1::uuid AND is_read=FALSE",
    )
    .bind(&user.id)
    .execute(&db)
    .await?;
    common::respond(
        200,
        json!({ "notifications": notifications, "unread": unread }),
        None,
    )
}

#[tokio::main]
async fn main() -> Result<(), Error> {
    run(service_fn(handler)).await
}
