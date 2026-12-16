#[path = "../common.rs"]
mod common;
use bcrypt::{DEFAULT_COST, hash};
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
    if username.len() < 3
        || username.len() > 20
        || !username
            .chars()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '_')
    {
        return common::error(
            400,
            "Tên tài khoản cần 3–20 ký tự, chỉ gồm chữ thường, số và dấu gạch dưới.",
        );
    }
    if input.password.len() < 8 || input.password.len() > 72 {
        return common::error(400, "Mật khẩu cần từ 8 đến 72 ký tự.");
    }
    let password_hash = hash(&input.password, DEFAULT_COST)?;
    let db = common::pool().await?;
    let row = match sqlx::query("INSERT INTO users(username,password_hash) VALUES($1,$2) RETURNING id::text AS id,username,avatar,bio")
        .bind(&username).bind(password_hash).fetch_one(&db).await {
        Ok(row) => row,
        Err(sqlx::Error::Database(err)) if err.code().as_deref() == Some("23505") => return common::error(409, "Tên tài khoản đã được sử dụng."),
        Err(err) => return Err(err.into()),
    };
    let user = json!({ "id": row.try_get::<String,_>("id")?, "username": row.try_get::<String,_>("username")?, "avatar": row.try_get::<String,_>("avatar")?, "bio": row.try_get::<String,_>("bio")? });
    let cookie = common::make_session_cookie(user["id"].as_str().unwrap_or_default())?;
    common::respond(201, json!({ "user": user }), Some(cookie))
}

#[tokio::main]
async fn main() -> Result<(), Error> {
    run(service_fn(handler)).await
}
