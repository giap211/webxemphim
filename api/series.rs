#[path = "common.rs"]
mod common;
use serde_json::json;
use vercel_runtime::{Error, Request, run, service_fn};

fn book_id(req: &Request) -> Option<String> {
    req.uri().query()?.split('&').find_map(|part| {
        let (key, value) = part.split_once('=')?;
        (key == "bookId").then(|| value.to_owned())
    })
}

async fn handler(
    req: Request,
) -> Result<vercel_runtime::Response<vercel_runtime::ResponseBody>, Error> {
    let Some(id) = book_id(&req) else {
        return common::error(400, "Thiếu mã phim.");
    };
    if id.is_empty()
        || id.len() > 140
        || !id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
    {
        return common::error(400, "Mã phim không hợp lệ.");
    }
    let db = common::pool().await?;
    let book: serde_json::Value = sqlx::query_scalar(
        "SELECT json_build_object('bookId',book_id,'title',book_title,'cover',book_pic,'description',special_desc,'episodeCount',chapter_count,'source',filtered_title) FROM reelshort_books WHERE book_id=$1"
    ).bind(&id).fetch_optional(&db).await?.unwrap_or(serde_json::Value::Null);
    if book.is_null() {
        return common::error(404, "Không tìm thấy bộ phim.");
    }
    let episodes: serde_json::Value = sqlx::query_scalar(
        "SELECT COALESCE(json_agg(json_build_object('episode',e.episode,'chapterId',e.chapter_id,'title',COALESCE(e.chapter_name,'Tập '||e.episode),'videoId',v.id::text) ORDER BY e.episode),'[]'::json) FROM reelshort_episodes e LEFT JOIN videos v ON v.reelshort_book_id=e.book_id AND v.reelshort_episode=e.episode WHERE e.book_id=$1"
    ).bind(&id).fetch_one(&db).await?;
    common::respond(200, json!({ "book": book, "episodes": episodes }), None)
}

#[tokio::main]
async fn main() -> Result<(), Error> {
    run(service_fn(handler)).await
}
