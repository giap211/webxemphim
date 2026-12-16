#[path = "../../common.rs"]
mod common;
use serde_json::json;
use vercel_runtime::{Error, Request, run, service_fn};

async fn handler(
    req: Request,
) -> Result<vercel_runtime::Response<vercel_runtime::ResponseBody>, Error> {
    let Some(id) = common::path_id(&req) else {
        return common::error(400, "Video ID không hợp lệ.");
    };
    let db = common::pool().await?;
    let Some(user) = common::current_user(&req, &db).await? else {
        return common::error(401, "Hãy đăng nhập để lưu video.");
    };
    let removed = sqlx::query(
        "DELETE FROM bookmarks WHERE user_id=$1::uuid AND video_id=$2::uuid RETURNING video_id",
    )
    .bind(&user.id)
    .bind(&id)
    .fetch_optional(&db)
    .await?;
    let is_bookmarked = removed.is_none();
    if is_bookmarked {
        sqlx::query("INSERT INTO bookmarks(user_id,video_id) VALUES($1::uuid,$2::uuid) ON CONFLICT DO NOTHING")
            .bind(&user.id).bind(&id).execute(&db).await?;
    }
    common::respond(200, json!({ "isBookmarked": is_bookmarked }), None)
}

#[tokio::main]
async fn main() -> Result<(), Error> {
    run(service_fn(handler)).await
}
