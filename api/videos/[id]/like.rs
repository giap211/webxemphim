#[path = "../../common.rs"]
mod common;
use serde_json::json;
use sqlx::Row;
use vercel_runtime::{Error, Request, run, service_fn};

async fn handler(
    req: Request,
) -> Result<vercel_runtime::Response<vercel_runtime::ResponseBody>, Error> {
    let Some(id) = common::path_id(&req) else {
        return common::error(400, "Video ID không hợp lệ.");
    };
    let db = common::pool().await?;
    let Some(user) = common::current_user(&req, &db).await? else {
        return common::error(401, "Hãy đăng nhập để thích video.");
    };
    let removed = sqlx::query(
        "DELETE FROM likes WHERE user_id=$1::uuid AND video_id=$2::uuid RETURNING video_id",
    )
    .bind(&user.id)
    .bind(&id)
    .fetch_optional(&db)
    .await?;
    let is_liked = removed.is_none();
    if is_liked {
        sqlx::query(
            "INSERT INTO likes(user_id,video_id) VALUES($1::uuid,$2::uuid) ON CONFLICT DO NOTHING",
        )
        .bind(&user.id)
        .bind(&id)
        .execute(&db)
        .await?;
        sqlx::query("INSERT INTO notifications(recipient_id,actor_id,video_id,kind) SELECT creator_id,$1::uuid,id,'like' FROM videos WHERE id=$2::uuid AND creator_id<>$1::uuid")
            .bind(&user.id).bind(&id).execute(&db).await?;
    }
    let count: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM likes WHERE video_id=$1::uuid")
        .bind(&id)
        .fetch_one(&db)
        .await?;
    common::respond(200, json!({ "isLiked": is_liked, "likes": count }), None)
}

#[tokio::main]
async fn main() -> Result<(), Error> {
    run(service_fn(handler)).await
}
