use http_body_util::BodyExt;
use jsonwebtoken::{Algorithm, DecodingKey, EncodingKey, Header, Validation, decode, encode};
use serde::{Deserialize, Serialize, de::DeserializeOwned};
use serde_json::{Value, json};
use sqlx::{PgPool, Row, postgres::PgPoolOptions};
use std::time::{SystemTime, UNIX_EPOCH};
use vercel_runtime::{Error, Request, Response, ResponseBody};

const COOKIE_NAME: &str = "tikshorts_session";
const SESSION_SECONDS: u64 = 60 * 60 * 24 * 30;

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct User {
    pub id: String,
    pub username: String,
    pub avatar: String,
    pub bio: String,
}

#[derive(Debug, Serialize, Deserialize)]
struct Claims {
    sub: String,
    exp: usize,
}

pub async fn pool() -> Result<PgPool, Error> {
    let database_url = std::env::var("DATABASE_URL")?;
    Ok(PgPoolOptions::new()
        .max_connections(3)
        .acquire_timeout(std::time::Duration::from_secs(10))
        .connect(&database_url)
        .await?)
}

fn secret() -> Result<String, Error> {
    Ok(std::env::var("AUTH_SECRET").or_else(|_| std::env::var("DATABASE_URL"))?)
}

pub fn session_token(req: &Request) -> Option<String> {
    let cookies = req.headers().get("cookie")?.to_str().ok()?;
    cookies
        .split(';')
        .map(str::trim)
        .find_map(|part| part.strip_prefix("tikshorts_session=").map(str::to_owned))
}

pub async fn current_user(req: &Request, db: &PgPool) -> Result<Option<User>, Error> {
    let Some(token) = session_token(req) else {
        return Ok(None);
    };
    let key = match secret() {
        Ok(value) => value,
        Err(_) => return Ok(None),
    };
    let validation = Validation::new(Algorithm::HS256);
    let claims = match decode::<Claims>(
        &token,
        &DecodingKey::from_secret(key.as_bytes()),
        &validation,
    ) {
        Ok(value) => value.claims,
        Err(_) => return Ok(None),
    };
    let row =
        sqlx::query("SELECT id::text AS id, username, avatar, bio FROM users WHERE id=$1::uuid")
            .bind(claims.sub)
            .fetch_optional(db)
            .await?;
    Ok(row.map(|r| User {
        id: r.get("id"),
        username: r.get("username"),
        avatar: r.get("avatar"),
        bio: r.get("bio"),
    }))
}

pub fn make_session_cookie(user_id: &str) -> Result<String, Error> {
    let now = SystemTime::now().duration_since(UNIX_EPOCH)?.as_secs();
    let claims = Claims {
        sub: user_id.to_owned(),
        exp: (now + SESSION_SECONDS) as usize,
    };
    let token = encode(
        &Header::new(Algorithm::HS256),
        &claims,
        &EncodingKey::from_secret(secret()?.as_bytes()),
    )?;
    Ok(format!(
        "{COOKIE_NAME}={token}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age={SESSION_SECONDS}"
    ))
}

pub fn clear_session_cookie() -> String {
    format!("{COOKIE_NAME}=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0")
}

pub fn respond(
    status: u16,
    payload: Value,
    cookie: Option<String>,
) -> Result<Response<ResponseBody>, Error> {
    let mut builder = Response::builder()
        .status(status)
        .header("Content-Type", "application/json; charset=utf-8")
        .header("Cache-Control", "no-store");
    if let Some(value) = cookie {
        builder = builder.header("Set-Cookie", value);
    }
    Ok(builder.body(ResponseBody::from(payload.to_string()))?)
}

pub async fn read_json<T: DeserializeOwned>(req: Request) -> Result<T, Error> {
    let bytes = req.into_body().collect().await?.to_bytes();
    Ok(serde_json::from_slice(&bytes)?)
}

pub fn path_id(req: &Request) -> Option<String> {
    let parts: Vec<&str> = req
        .uri()
        .path()
        .split('/')
        .filter(|p| !p.is_empty())
        .collect();
    let last = parts.last().copied()?;
    let id = if matches!(last, "like" | "bookmark" | "comments" | "follow") {
        parts.get(parts.len().checked_sub(2)?).copied()?
    } else {
        last
    };
    let valid_uuid = id.len() == 36
        && id.bytes().enumerate().all(|(index, byte)| {
            if matches!(index, 8 | 13 | 18 | 23) {
                byte == b'-'
            } else {
                byte.is_ascii_hexdigit()
            }
        });
    if !valid_uuid {
        return None;
    }
    Some(id.to_owned())
}

pub fn error(status: u16, message: &str) -> Result<Response<ResponseBody>, Error> {
    respond(status, json!({ "error": message }), None)
}

// Vercel scans every Rust file under /api as a function entrypoint.
// This no-op entrypoint keeps the shared helper module compilable by its scanner.
fn main() {}
