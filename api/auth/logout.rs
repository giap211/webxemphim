#[path = "../common.rs"]
mod common;
use serde_json::json;
use vercel_runtime::{Error, Request, run, service_fn};

async fn handler(
    _req: Request,
) -> Result<vercel_runtime::Response<vercel_runtime::ResponseBody>, Error> {
    common::respond(
        200,
        json!({ "ok": true }),
        Some(common::clear_session_cookie()),
    )
}

#[tokio::main]
async fn main() -> Result<(), Error> {
    run(service_fn(handler)).await
}
