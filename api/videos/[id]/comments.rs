#[path = "../../common.rs"]
mod common;
use serde::Deserialize;
use serde_json::json;
use sqlx::Row;
use vercel_runtime::{Error, Request, run, service_fn};

#[derive(Deserialize)]
struct Input {
    text: String,
}

async fn handler(
    req: Request,
) -> Result<vercel_runtime::Response<vercel_runtime::ResponseBody>, Error> {
    let Some(id) = common::path_id(&req) else {
        return common::error(400, "Video ID không hợp lệ.");
    };
    let db = common::pool().await?;
    let Some(user) = common::current_user(&req, &db).await? else {
        return common::error(401, "Hãy đăng nhập để bình luận.");
    };
    let input: Input = common::read_json(req).await?;
    let text = input.text.trim();
    if text.is_empty() || text.chars().count() > 500 {
        return common::error(400, "Bình luận cần từ 1 đến 500 ký tự.");
    }
    let row = sqlx::query("INSERT INTO comments(user_id,video_id,body) VALUES($1::uuid,$2::uuid,$3) RETURNING id::text AS id")
        .bind(&user.id).bind(&id).bind(text).fetch_one(&db).await?;
    sqlx::query("INSERT INTO notifications(recipient_id,actor_id,video_id,kind) SELECT creator_id,$1::uuid,id,'comment' FROM videos WHERE id=$2::uuid AND creator_id<>$1::uuid")
        .bind(&user.id).bind(&id).execute(&db).await?;
    common::respond(
        201,
        json!({ "comment": { "id": row.try_get::<String,_>("id")?, "user": user.username, "text": text, "time": "Vừa xong" } }),
        None,
    )
}

#[tokio::main]
async fn main() -> Result<(), Error> {
    run(service_fn(handler)).await
}
