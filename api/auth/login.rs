#[path = "../common.rs"]
mod common;
use bcrypt::verify;
use serde::Deserialize;
use serde_json::json;
use sqlx::Row;
use vercel_runtime::{Error, Request, run, service_fn};

#[derive(Deserialize)]
struct Input {
    username: String,
    password: String,
}

async fn handler(
    req: Request,
) -> Result<vercel_runtime::Response<vercel_runtime::ResponseBody>, Error> {
    let input: Input = common::read_json(req).await?;
    let username = input.username.trim().to_ascii_lowercase();
    let db = common::pool().await?;
    let row = sqlx::query(
        "SELECT id::text AS id,username,avatar,bio,password_hash FROM users WHERE username=$1",
    )
    .bind(username)
    .fetch_optional(&db)
    .await?;
    let Some(row) = row else {
        return common::error(401, "Tên tài khoản hoặc mật khẩu không đúng.");
    };
    let password_hash: Option<String> = row.try_get("password_hash")?;
    if !password_hash
        .as_deref()
        .is_some_and(|hash| verify(&input.password, hash).unwrap_or(false))
    {
        return common::error(401, "Tên tài khoản hoặc mật khẩu không đúng.");
    }
    let id: String = row.try_get("id")?;
    let user = json!({ "id": id, "username": row.try_get::<String,_>("username")?, "avatar": row.try_get::<String,_>("avatar")?, "bio": row.try_get::<String,_>("bio")? });
    let cookie = common::make_session_cookie(&id)?;
    common::respond(200, json!({ "user": user }), Some(cookie))
}

#[tokio::main]
async fn main() -> Result<(), Error> {
    run(service_fn(handler)).await
}
