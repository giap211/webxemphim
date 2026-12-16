use gloo_net::http::Request;
use leptos::prelude::*;
use serde_json::Value;
use wasm_bindgen::{JsCast, JsValue};
use wasm_bindgen_futures::{JsFuture, spawn_local};

fn js_err(v: JsValue) -> String {
    v.as_string().unwrap_or_else(|| "Lỗi upload Videas.".into())
}

async fn raw_upload(
    url: &str,
    method: &str,
    token: &str,
    offset: Option<u64>,
    body: Option<&JsValue>,
    content_type: Option<&str>,
) -> Result<web_sys::Response, String> {
    let window = web_sys::window().ok_or("Không có trình duyệt.")?;
    let headers = web_sys::Headers::new().map_err(js_err)?;
    headers.set("X-Upload-Token", token).map_err(js_err)?;
    if method != "PUT" {
        headers.set("Tus-Resumable", "1.0.0").map_err(js_err)?;
    }
    if let Some(value) = offset {
        headers
            .set("Upload-Offset", &value.to_string())
            .map_err(js_err)?;
    }
    if let Some(value) = content_type {
        headers.set("Content-Type", value).map_err(js_err)?;
    }
    let init = web_sys::RequestInit::new();
    init.set_method(method);
    init.set_headers(&headers);
    if let Some(value) = body {
        init.set_body(value);
    }
    let request = web_sys::Request::new_with_str_and_init(url, &init).map_err(js_err)?;
    let result = JsFuture::from(window.fetch_with_request(&request))
        .await
        .map_err(js_err)?;
    result.dyn_into::<web_sys::Response>().map_err(js_err)
}

async fn perform_upload(
    file: web_sys::File,
    title: String,
    progress: WriteSignal<u32>,
) -> Result<(), String> {
    let mime = if file.type_().is_empty() {
        "video/mp4".to_owned()
    } else {
        file.type_()
    };
    let payload = serde_json::json!({"filename":file.name(),"size":file.size() as u64,"contentType":mime,"name":if title.trim().is_empty(){file.name()}else{title}});
    let builder = Request::post("/api/videas/uploads")
        .json(&payload)
        .map_err(|e| e.to_string())?;
    let response = builder.send().await.map_err(|e| e.to_string())?;
    let data = response.json::<Value>().await.map_err(|e| e.to_string())?;
    if !response.ok() {
        return Err(data
            .get("error")
            .and_then(Value::as_str)
            .unwrap_or("Không tạo được phiên upload.")
            .into());
    }
    let url = data["uploadUrl"]
        .as_str()
        .ok_or("Thiếu upload URL.")?
        .to_owned();
    let token = data["uploadToken"]
        .as_str()
        .ok_or("Thiếu upload token.")?
        .to_owned();
    let max = data["maxPutBytes"]
        .as_u64()
        .filter(|v| *v > 0)
        .ok_or("Thiếu giới hạn chunk.")?;
    let size = file.size() as u64;
    if size <= max {
        let body: &JsValue = file.as_ref();
        let result = raw_upload(&url, "PUT", &token, None, Some(body), Some(&mime)).await?;
        if !result.ok() {
            return Err(format!("Upload lỗi HTTP {}.", result.status()));
        }
        progress.set(100);
    } else {
        let chunk_size = max.min(10 * 1024 * 1024).max(1);
        let mut offset = 0u64;
        while offset < size {
            let head = raw_upload(&url, "HEAD", &token, None, None, None).await?;
            if !head.ok() {
                return Err("Không đọc được trạng thái upload Videas.".into());
            }
            if let Ok(Some(v)) = head.headers().get("Upload-Offset") {
                if let Ok(n) = v.parse::<u64>() {
                    if n <= size {
                        offset = n;
                    }
                }
            }
            if offset >= size {
                break;
            }
            let end = (offset + chunk_size).min(size);
            let chunk = file
                .slice_with_f64_and_f64(offset as f64, end as f64)
                .map_err(js_err)?;
            let body: &JsValue = chunk.as_ref();
            let result = raw_upload(
                &url,
                "PATCH",
                &token,
                Some(offset),
                Some(body),
                Some("application/offset+octet-stream"),
            )
            .await?;
            if !result.ok() {
                return Err(format!("Videas từ chối chunk ({}).", result.status()));
            }
            offset = result
                .headers()
                .get("Upload-Offset")
                .ok()
                .flatten()
                .and_then(|v| v.parse().ok())
                .filter(|v| *v > offset)
                .unwrap_or(end);
            progress.set(((offset as f64 / size as f64) * 100.0).round().min(99.0) as u32);
        }
        progress.set(100);
    }
    let _ = Request::get("/api/videas/uploads/status?force=1")
        .send()
        .await;
    Ok(())
}

#[component]
pub fn UploadPage(on_close: Callback<()>) -> impl IntoView {
    let (file, set_file) = signal(None::<web_sys::File>);
    let (title, set_title) = signal(String::new());
    let (busy, set_busy) = signal(false);
    let (progress, set_progress) = signal(0u32);
    let (message, set_message) = signal(String::new());
    let (error, set_error) = signal(String::new());
    view! {
        <div class="absolute inset-0 z-[80] flex flex-col bg-[#09090b] text-white">
            <header class="flex items-center gap-3 border-b border-white/10 p-4">
                <button class="h-9 w-9 rounded-full bg-white/10" on:click=move |_| on_close.run(())><i class="fa-solid fa-arrow-left"></i></button>
                <div><h2 class="text-base font-bold">"Tải video lên Videas"</h2><p class="text-[11px] text-white/50">"Upload trực tiếp từ thiết bị"</p></div>
            </header>
            <form class="space-y-4 p-4" on:submit=move |ev| {
                ev.prevent_default();
                if busy.get() { return; }
                let Some(selected)=file.get() else { set_error.set("Hãy chọn video.".into()); return; };
                if selected.size()>10.0*1024.0*1024.0*1024.0 || !selected.type_().starts_with("video/") { set_error.set("Tệp video không hợp lệ hoặc vượt quá 10 GiB.".into()); return; }
                set_busy.set(true); set_error.set(String::new()); set_message.set(String::new()); set_progress.set(0);
                let name=title.get();
                spawn_local(async move {
                    match perform_upload(selected,name,set_progress).await {
                        Ok(())=>set_message.set("Đã tải video lên Videas. Hệ thống đang đồng bộ vào Neon.".into()),
                        Err(e)=>set_error.set(e),
                    }
                    set_busy.set(false);
                });
            }>
                <div class="rounded-2xl border border-white/10 bg-white/[0.04] p-4">
                    <label class="mb-2 block text-xs font-semibold">"Chọn video"</label>
                    <input type="file" accept="video/*" class="block w-full text-xs text-white/70 file:mr-3 file:rounded-xl file:border-0 file:bg-[#fe2c55] file:px-4 file:py-2 file:text-white"
                        on:change=move |ev| { let input=event_target::<web_sys::HtmlInputElement>(&ev); set_file.set(input.files().and_then(|f|f.get(0))); }
                    />
                    <Show when=move || file.get().is_some()>
                        <p class="mt-3 text-xs text-white/60">{move || file.get().map(|f|format!("{} · {:.1} MB",f.name(),f.size()/1024.0/1024.0)).unwrap_or_default()}</p>
                    </Show>
                </div>
                <input class="w-full rounded-xl border border-white/10 bg-white/5 p-3 text-sm outline-none" placeholder="Tên video (không bắt buộc)" prop:value=move || title.get() on:input=move |ev|set_title.set(event_target_value(&ev)) />
                <Show when=move || busy.get()>
                    <div class="h-2 overflow-hidden rounded-full bg-white/10"><div class="h-full rounded-full bg-[#fe2c55]" style=move || format!("width:{}%",progress.get())></div></div>
                    <p class="text-right text-xs text-white/60">{move ||format!("{}%",progress.get())}</p>
                </Show>
                <Show when=move || !message.get().is_empty()><p class="rounded-xl bg-emerald-500/10 p-3 text-xs text-emerald-200">{move ||message.get()}</p></Show>
                <Show when=move || !error.get().is_empty()><p class="rounded-xl bg-red-500/10 p-3 text-xs text-red-200">{move ||error.get()}</p></Show>
                <button type="submit" disabled=move ||busy.get() class="w-full rounded-full bg-[#fe2c55] p-3 text-sm font-bold">{move ||if busy.get(){"Đang tải lên…"}else{"Tải lên Videas"}}</button>
            </form>
        </div>
    }
}
