use serde_json::{Value, json};
use sqlx::postgres::PgPoolOptions;
use vercel_runtime::{Error, Request, run, service_fn};

async fn handler(_req: Request) -> Result<Value, Error> {
    let database_url = std::env::var("DATABASE_URL")
        .map_err(|_| "DATABASE_URL is not configured")?;
    let pool = PgPoolOptions::new()
        .max_connections(1)
        .acquire_timeout(std::time::Duration::from_secs(8))
        .connect(&database_url)
        .await?;
    let result: i32 = sqlx::query_scalar("SELECT 1").fetch_one(&pool).await?;
    pool.close().await;
    Ok(json!({
        "ok": result == 1,
        "service": "webxemphim-rust-api",
        "database": "connected"
    }))
}

#[tokio::main]
async fn main() -> Result<(), Error> {
    run(service_fn(handler)).await
}
