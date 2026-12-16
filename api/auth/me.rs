#[path = "../common.rs"]
mod common;
use serde_json::json;
use vercel_runtime::{Error, Request, run, service_fn};

async fn handler(
    req: Request,
) -> Result<vercel_runtime::Response<vercel_runtime::ResponseBody>, Error> {
    let db = common::pool().await?;
    let user = common::current_user(&req, &db).await?;
    common::respond(200, json!({ "user": user }), None)
}

#[tokio::main]
async fn main() -> Result<(), Error> {
    run(service_fn(handler)).await
}
