#[path = "../common.rs"]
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
        return common::error(401, "Bạn cần đăng nhập để xóa video.");
    };
    let mut tx = db.begin().await?;
    let found = sqlx::query(
        "SELECT videas_asset_id FROM videos WHERE id=$1::uuid AND creator_id=$2::uuid FOR UPDATE",
    )
    .bind(&id)
    .bind(&user.id)
    .fetch_optional(&mut *tx)
    .await?;
    let Some(row) = found else {
        tx.rollback().await?;
        return common::error(
            404,
            "Không tìm thấy video hoặc bạn không có quyền xóa video này.",
        );
    };
    let asset_id: Option<String> = row.try_get("videas_asset_id")?;
    let storage_retained = asset_id.is_some();
    if let Some(asset) = asset_id {
        sqlx::query("UPDATE videas_uploads SET status='deleted',updated_at=NOW() WHERE creator_id=$1::uuid AND videas_asset_id=$2")
            .bind(&user.id).bind(asset).execute(&mut *tx).await?;
    }
    sqlx::query("DELETE FROM videos WHERE id=$1::uuid AND creator_id=$2::uuid")
        .bind(&id)
        .bind(&user.id)
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    common::respond(
        200,
        json!({ "ok": true, "storageRetained": storage_retained }),
        None,
    )
}

#[tokio::main]
async fn main() -> Result<(), Error> {
    run(service_fn(handler)).await
}
