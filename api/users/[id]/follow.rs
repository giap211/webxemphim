#[path = "../../common.rs"]
mod common;
use serde_json::json;
use vercel_runtime::{Error, Request, run, service_fn};

async fn handler(
    req: Request,
) -> Result<vercel_runtime::Response<vercel_runtime::ResponseBody>, Error> {
    let Some(id) = common::path_id(&req) else {
        return common::error(400, "Tài khoản không hợp lệ.");
    };
    let db = common::pool().await?;
    let Some(user) = common::current_user(&req, &db).await? else {
        return common::error(401, "Hãy đăng nhập để theo dõi tài khoản.");
    };
    if id == user.id {
        return common::error(400, "Bạn không thể tự theo dõi mình.");
    }
    let removed = sqlx::query("DELETE FROM follows WHERE follower_id=$1::uuid AND following_id=$2::uuid RETURNING following_id")
        .bind(&user.id).bind(&id).fetch_optional(&db).await?;
    let is_following = removed.is_none();
    if is_following {
        sqlx::query("INSERT INTO follows(follower_id,following_id) VALUES($1::uuid,$2::uuid) ON CONFLICT DO NOTHING")
            .bind(&user.id).bind(&id).execute(&db).await?;
        sqlx::query("INSERT INTO notifications(recipient_id,actor_id,kind) VALUES($1::uuid,$2::uuid,'follow')")
            .bind(&id).bind(&user.id).execute(&db).await?;
    }
    common::respond(200, json!({ "isFollowing": is_following }), None)
}

#[tokio::main]
async fn main() -> Result<(), Error> {
    run(service_fn(handler)).await
}
