use gloo_net::http::Request;
use js_sys::{Array, Function, Reflect};
use leptos::mount::mount_to_body;
use leptos::prelude::*;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use wasm_bindgen::{JsCast, JsValue};
use wasm_bindgen_futures::spawn_local;
mod upload;
use upload::UploadPage;

fn attach_hls(video: &web_sys::HtmlVideoElement, src: &str) -> bool {
    let Some(window) = web_sys::window() else {
        return false;
    };
    let Ok(value) = Reflect::get(window.as_ref(), &JsValue::from_str("Hls")) else {
        return false;
    };
    let Ok(constructor) = value.dyn_into::<Function>() else {
        return false;
    };
    let Ok(supported_value) = Reflect::get(constructor.as_ref(), &JsValue::from_str("isSupported"))
    else {
        return false;
    };
    let Ok(supported_fn) = supported_value.dyn_into::<Function>() else {
        return false;
    };
    let supported = supported_fn
        .call0(constructor.as_ref())
        .ok()
        .and_then(|v| v.as_bool())
        .unwrap_or(false);
    if !supported {
        return false;
    }
    let Ok(instance) = Reflect::construct(&constructor, &Array::new()) else {
        return false;
    };
    let Ok(load_value) = Reflect::get(&instance, &JsValue::from_str("loadSource")) else {
        return false;
    };
    let Ok(load_fn) = load_value.dyn_into::<Function>() else {
        return false;
    };
    let Ok(attach_value) = Reflect::get(&instance, &JsValue::from_str("attachMedia")) else {
        return false;
    };
    let Ok(attach_fn) = attach_value.dyn_into::<Function>() else {
        return false;
    };
    if attach_fn.call1(&instance, video.as_ref()).is_err() {
        return false;
    }
    load_fn.call1(&instance, &JsValue::from_str(src)).is_ok()
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Comment {
    #[serde(default)]
    user: String,
    #[serde(default)]
    text: String,
    #[serde(default)]
    time: String,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Video {
    id: String,
    #[serde(default)]
    creator_id: String,
    #[serde(default)]
    username: String,
    #[serde(default)]
    description: String,
    #[serde(default)]
    music: String,
    #[serde(default)]
    avatar: String,
    #[serde(default)]
    yt_id: Option<String>,
    #[serde(default)]
    videas_asset_id: Option<String>,
    #[serde(default)]
    reelshort_book_id: Option<String>,
    #[serde(default)]
    reelshort_episode: Option<i32>,
    #[serde(default)]
    reelshort_chapter_id: Option<String>,
    #[serde(default)]
    reelshort_filtered_title: Option<String>,
    #[serde(default)]
    reelshort_cover_url: Option<String>,
    #[serde(default)]
    apishort_video_url: Option<String>,
    #[serde(default)]
    episode_count: i32,
    #[serde(default)]
    likes: i64,
    #[serde(default)]
    comment_count: i64,
    #[serde(default)]
    is_liked: bool,
    #[serde(default)]
    is_bookmarked: bool,
    #[serde(default)]
    is_following: bool,
    #[serde(default)]
    comments: Vec<Comment>,
}

#[derive(Deserialize)]
struct FeedResponse {
    #[serde(default)]
    videos: Vec<Video>,
}

#[derive(Deserialize)]
struct UserResponse {
    user: Option<User>,
}

#[derive(Clone, Debug, Deserialize)]
struct User {
    id: String,
    username: String,
    #[serde(default)]
    avatar: String,
    #[serde(default)]
    bio: String,
}

#[derive(Serialize)]
struct AuthInput {
    username: String,
    password: String,
}

#[component]
fn VideasPlayer(
    asset_id: String,
    video_id: String,
    active_id: ReadSignal<String>,
    muted_state: ReadSignal<bool>,
) -> impl IntoView {
    let (embed_url, set_embed_url) = signal(String::new());
    let asset = asset_id.clone();
    let (requested, set_requested) = signal(false);
    let request_video_id = video_id.clone();
    Effect::new(move |_| {
        if active_id.get() == request_video_id && !requested.get() {
            set_requested.set(true);
            let asset = asset.clone();
            let set_embed_url = set_embed_url;
            spawn_local(async move {
                let url = format!("/api/videas/playback?assetId={asset}");
                if let Ok(response) = Request::get(&url).send().await {
                    if response.ok() {
                        if let Ok(data) = response.json::<Value>().await {
                            if let Some(url) = data.get("embedUrl").and_then(Value::as_str) {
                                set_embed_url.set(url.to_owned());
                            }
                        }
                    }
                }
            });
        }
    });
    let id = video_id.clone();
    view! {
        <div class="absolute inset-0 bg-black">
            <iframe
                title="Videas video player"
                class="absolute inset-0 w-full h-full border-0"
                src=move || {
                    let base = embed_url.get();
                    if base.is_empty() || active_id.get() != id { return String::new(); }
                    let autoplay = "1";
                    let muted = if muted_state.get() { "1" } else { "0" };
                    format!("{base}{}autoplay={autoplay}&muted={muted}", if base.contains('?') { "&" } else { "?" })
                }
                allow="autoplay; encrypted-media; picture-in-picture"
                allowfullscreen=true
            ></iframe>
        </div>
    }
}

#[component]
fn HuangguoPlayer(
    video_id: String,
    episode: i32,
    active_id: ReadSignal<String>,
    muted_state: ReadSignal<bool>,
) -> impl IntoView {
    let (video_url, set_video_url) = signal(String::new());
    let (error, set_error) = signal(String::new());
    let video_ref: NodeRef<leptos::html::Video> = NodeRef::new();
    let request_id = video_id.clone();
    let (requested, set_requested) = signal(false);
    Effect::new(move |_| {
        if active_id.get() == request_id && !requested.get() {
            set_requested.set(true);
            let request_id = request_id.clone();
            let set_video_url = set_video_url;
            let set_error = set_error;
            spawn_local(async move {
                let url = format!("/api/huangguo?mode=playback&id={request_id}&ep={episode}");
                match Request::get(&url).send().await {
                    Ok(response) if response.ok() => match response.json::<Value>().await {
                        Ok(data) => {
                            if let Some(src) = data.get("videoUrl").and_then(Value::as_str) {
                                if src.starts_with("https://") {
                                    set_video_url.set(src.to_owned());
                                } else {
                                    set_error.set("Nguồn phát trả về URL không hợp lệ.".into());
                                }
                            } else {
                                set_error.set(data.get("error").and_then(Value::as_str)
                                    .unwrap_or("Không tìm thấy luồng video.").to_owned());
                            }
                        }
                        Err(_) => set_error.set("Không đọc được dữ liệu phát video.".into()),
                    },
                    Ok(response) => {
                        let status = response.status();
                        let message = response.text().await.unwrap_or_default();
                        set_error.set(format!("Không lấy được luồng phát ({status}): {}", message.chars().take(180).collect::<String>()));
                    }
                    Err(_) => set_error.set("Không kết nối được máy chủ phát video.".into()),
                }
            });
        }
    });
    Effect::new(move |_| {
        let src = video_url.get();
        let active = active_id.get() == video_id;
        if let Some(video) = video_ref.get() {
            video.set_muted(muted_state.get());
            if active && !src.is_empty() {
                if src.contains(".m3u8") {
                    if !attach_hls(&video, &src) {
                        video.set_src(&src);
                    }
                } else if video.get_attribute("src").as_deref() != Some(src.as_str()) {
                    video.set_src(&src);
                }
                let _ = video.play();
            } else {
                video.pause();
                let _ = video.remove_attribute("src");
                video.load();
            }
        }
    });
    view! {
        <div class="absolute inset-0 bg-black">
            <video
                node_ref=video_ref
                class="absolute inset-0 h-full w-full object-contain"
                autoplay=true
                muted=move || muted_state.get()
                playsinline=true
                controls=false
                preload="none"
            ></video>
            <Show when=move || video_url.get().is_empty() && error.get().is_empty()>
                <div class="absolute inset-0 flex items-center justify-center text-sm text-white/70">"Đang lấy luồng phát Huangguo…"</div>
            </Show>
            <Show when=move || !error.get().is_empty()>
                <div class="absolute inset-x-5 bottom-36 rounded-xl bg-black/80 p-3 text-center text-xs text-white">{move || error.get()}</div>
            </Show>
        </div>
    }
}

#[component]
fn ApiShortPlayer(
    book_id: String,
    chapter_id: String,
    platform: String,
    episode: i32,
    video_id: String,
    active_id: ReadSignal<String>,
    muted_state: ReadSignal<bool>,
    cached_url: Option<String>,
) -> impl IntoView {
    let (video_url, set_video_url) = signal(cached_url.unwrap_or_default());
    let video_ref: NodeRef<leptos::html::Video> = NodeRef::new();
    let (requested, set_requested) = signal(false);
    let request_video_id = video_id.clone();
    let book = book_id.clone();
    let chapter = chapter_id.clone();
    let slug = platform.clone();
    Effect::new(move |_| {
        if active_id.get() == request_video_id && video_url.get().is_empty() && !requested.get() {
            set_requested.set(true);
            let book = book.clone();
            let chapter = chapter.clone();
            let slug = slug.clone();
            let set_video_url = set_video_url;
            spawn_local(async move {
                let url = format!(
                    "/api/apishort?slug={slug}&bookId={book}&episode={episode}&chapterId={chapter}"
                );
                if let Ok(response) = Request::get(&url).send().await {
                    if response.ok() {
                        if let Ok(data) = response.json::<Value>().await {
                            if let Some(src) = data.get("videoUrl").and_then(Value::as_str) {
                                set_video_url.set(src.to_owned());
                            }
                        }
                    }
                }
            });
        }
    });
    let player_video_id = video_id.clone();
    Effect::new(move |_| {
        let active = active_id.get() == player_video_id;
        let src = video_url.get();
        if let Some(video) = video_ref.get() {
            video.set_muted(muted_state.get());
            if active && !src.is_empty() {
                if src.contains(".m3u8") {
                    if !attach_hls(&video, &src) {
                        video.set_src(&src);
                    }
                } else if video.get_attribute("src").as_deref() != Some(src.as_str()) {
                    video.set_src(&src);
                }
                let _ = video.play();
            } else {
                video.pause();
                let _ = video.remove_attribute("src");
                video.load();
            }
        }
    });
    let id = video_id.clone();
    view! {
        <div class="absolute inset-0 bg-black">
            <video
                node_ref=video_ref
                class="absolute inset-0 h-full w-full object-contain"
                muted=move || muted_state.get()
                playsinline=true
                loop=true
                controls=false
                preload="none"
            ></video>
            <Show when=move || video_url.get().is_empty()>
                <div class="absolute inset-0 flex items-center justify-center text-sm text-white/70">"Đang tải video tập phim…"</div>
            </Show>
        </div>
    }
}

#[component]
fn VideoCard(
    video: Video,
    active_id: ReadSignal<String>,
    muted_state: ReadSignal<bool>,
    on_like: Callback<String>,
    on_comment: Callback<String>,
    on_bookmark: Callback<String>,
    on_follow: Callback<String>,
    on_series: Callback<String>,
) -> impl IntoView {
    let video_id = video.id.clone();
    let media = if let Some(yt_id) = video.yt_id.clone() {
        let id = video_id.clone();
        view! {
            <div class="yt-wrapper">
                <iframe
                    title="YouTube Shorts player"
                    src=move || if active_id.get() == id {
                        format!("https://www.youtube.com/embed/{yt_id}?autoplay=1&mute={}&controls=0&playsinline=1&loop=1&playlist={yt_id}&rel=0&modestbranding=1",
                            if muted_state.get() { 1 } else { 0 })
                    } else { String::new() }
                    allow="autoplay; encrypted-media; picture-in-picture"
                    allowfullscreen=true
                ></iframe>
            </div>
        }.into_any()
    } else if let Some(asset_id) = video.videas_asset_id.clone() {
        view! { <VideasPlayer asset_id=asset_id video_id=video_id.clone() active_id=active_id muted_state=muted_state /> }.into_any()
    } else if video.id.starts_with("hg-") {
        view! {
            <HuangguoPlayer
                video_id=video.id.clone()
                episode=video.reelshort_episode.unwrap_or(1)
                active_id=active_id
                muted_state=muted_state
            />
        }.into_any()
    } else if let (Some(book_id), Some(chapter_id), Some(episode)) = (
        video.reelshort_book_id.clone(),
        video.reelshort_chapter_id.clone(),
        video.reelshort_episode,
    ) {
        view! {
            <ApiShortPlayer
                book_id=book_id
                chapter_id=chapter_id
                platform=video.reelshort_filtered_title.clone().unwrap_or_else(|| "shortmax".into())
                episode=episode
                video_id=video_id.clone()
                active_id=active_id
                muted_state=muted_state
                cached_url=video.apishort_video_url.clone()
            />
        }
        .into_any()
    } else {
        let cover = video
            .reelshort_cover_url
            .clone()
            .unwrap_or_else(|| video.avatar.clone());
        view! {
            <div class="absolute inset-0 bg-black">
                <img src=cover loading="lazy" decoding="async" class="absolute inset-0 h-full w-full object-cover" />
                <div class="absolute inset-0 bg-black/30"></div>
            </div>
        }
        .into_any()
    };
    let id_for_like = video_id.clone();
    let id_for_double = video_id.clone();
    let id_for_comment = video_id.clone();
    let id_for_bookmark = video_id.clone();
    let creator_for_follow = video.creator_id.clone();
    let (creator_id_signal, _) = signal(creator_for_follow);
    let username = video.username.clone();
    let description = video.description.clone();
    let music = video.music.clone();
    let likes = video.likes;
    let comments = video.comment_count;
    let liked = video.is_liked;
    let bookmarked = video.is_bookmarked;
    let following = video.is_following;
    let episode_count = video.episode_count;
    let book_id = video.reelshort_book_id.clone();
    let (book_id_signal, _) = signal(book_id);
    let (series_open, set_series_open) = signal(false);
    let (series_data, set_series_data) = signal(Value::Null);
    let (series_loading, set_series_loading) = signal(false);
    view! {
        <article class="video-item" on:dblclick=move |_| on_like.run(id_for_double.clone())>
            {media}
            <div class="absolute inset-0 bg-gradient-to-b from-black/10 via-transparent to-black/75 pointer-events-none"></div>
            <div class="absolute bottom-28 left-4 right-20 z-10 text-white pointer-events-auto">
                <div class="font-bold text-sm drop-shadow">{username}</div>
                <p class="mt-2 text-sm leading-5 drop-shadow">{description}</p>
                <p class="mt-2 text-xs text-white/80 marquee-container"><span class="marquee-text"><i class="fa-solid fa-music mr-2"></i>{music}</span></p>
                <Show when=move || book_id_signal.get().is_some()>
                    <button class="mt-3 rounded-full border border-white/40 bg-black/35 px-3 py-2 text-xs font-semibold backdrop-blur-md" on:click=move |_| {
                        let id = book_id_signal.get().unwrap_or_default();
                        set_series_loading.set(true);
                        spawn_local(async move {
                            if id.starts_with("hg-") {
                                let detail = format!("/api/huangguo?mode=episodes&id={id}");
                                let _ = Request::get(&detail).send().await;
                            }
                            let url = format!("/api/series?bookId={id}");
                            if let Ok(response) = Request::get(&url).send().await {
                                if response.ok() {
                                    if let Ok(data) = response.json::<Value>().await {
                                        set_series_data.set(data);
                                        set_series_open.set(true);
                                    }
                                }
                            }
                            set_series_loading.set(false);
                        });
                    }>{move || if series_loading.get() { "Đang tải…" } else { "Xem toàn bộ phim" }} <span>{episode_count}" tập"</span></button>
                </Show>
            </div>
            <div class="absolute right-3 bottom-32 z-20 flex flex-col items-center gap-5 text-white">
                <button class="flex flex-col items-center gap-1" aria-label="Thích video" on:click=move |_| on_like.run(id_for_like.clone())>
                    <i class=if liked { "fa-solid fa-heart text-2xl text-[#fe2c55]" } else { "fa-regular fa-heart text-2xl" }></i>
                    <span class="text-[11px]">{likes}</span>
                </button>
                <button class="flex flex-col items-center gap-1" aria-label="Bình luận" on:click=move |_| on_comment.run(id_for_comment.clone())>
                    <i class="fa-regular fa-comment-dots text-2xl"></i>
                    <span class="text-[11px]">{comments}</span>
                </button>
                <button class="flex flex-col items-center gap-1" aria-label="Lưu video" on:click=move |_| on_bookmark.run(id_for_bookmark.clone())>
                    <i class=if bookmarked { "fa-solid fa-bookmark text-xl text-yellow-300" } else { "fa-regular fa-bookmark text-xl" }></i>
                    <span class="text-[11px]">"Lưu"</span>
                </button>
                <Show when=move || !following && !creator_id_signal.get().is_empty()>
                    <button class="w-8 h-8 rounded-full bg-[#fe2c55] text-white" aria-label="Theo dõi" on:click=move |_| on_follow.run(creator_id_signal.get())>
                        <i class="fa-solid fa-plus"></i>
                    </button>
                </Show>
            </div>
            <Show when=move || series_open.get()>
                <div class="absolute inset-0 z-[60] bg-black/75" on:click=move |_| set_series_open.set(false)>
                    <section class="absolute bottom-0 left-0 right-0 h-[72%] rounded-t-3xl border border-white/15 bg-[#17171b] p-4" on:click=|ev| ev.stop_propagation()>
                        <div class="mx-auto mb-4 h-1 w-10 rounded-full bg-white/25"></div>
                        <div class="mb-4 flex items-center justify-between">
                            <div class="min-w-0">
                                <h3 class="truncate text-sm font-bold">{move || series_data.get().get("book").and_then(|b| b.get("title")).and_then(Value::as_str).unwrap_or("Danh sách tập").to_owned()}</h3>
                                <p class="mt-1 text-[10px] text-white/50">{move || series_data.get().get("episodes").and_then(Value::as_array).map(|v| format!("{} tập",v.len())).unwrap_or_default()}</p>
                            </div>
                            <button class="rounded-full bg-white/10 px-3 py-2 text-xs" on:click=move |_| set_series_open.set(false)>"Đóng"</button>
                        </div>
                        <div class="h-[calc(100%-70px)] overflow-y-auto space-y-2">
                            <For
                                each=move || series_data.get().get("episodes").and_then(Value::as_array).cloned().unwrap_or_default()
                                key=|item| item.get("episode").and_then(Value::as_i64).unwrap_or(0).to_string()
                                children=move |item| {
                                    let number = item.get("episode").and_then(Value::as_i64).unwrap_or(0);
                                    let title = item.get("title").and_then(Value::as_str).unwrap_or("Tập phim").to_owned();
                                    let book = book_id_signal.get().unwrap_or_default();
                                    view! {
                                        <button class="flex w-full items-center gap-3 rounded-xl bg-white/[0.06] p-3 text-left" on:click=move |_| {
                                            set_series_open.set(false);
                                            on_series.run(book.clone());
                                        }>
                                            <span class="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-white/10 text-xs font-bold">{number}</span>
                                            <span class="min-w-0 flex-1 truncate text-xs">{title}</span>
                                            <i class="fa-solid fa-play text-xs text-white/60"></i>
                                        </button>
                                    }
                                }
                            />
                        </div>
                    </section>
                </div>
            </Show>
        </article>
    }
}

#[component]
fn App() -> impl IntoView {
    let (videos, set_videos) = signal(Vec::<Video>::new());
    let (notice, set_notice) = signal("Đang tải bảng tin…".to_string());
    let (search_open, set_search_open) = signal(false);
    let (search_query, set_search_query) = signal(String::new());
    let (tab, set_tab) = signal("foryou".to_string());
    let (muted, set_muted) = signal(true);
    let (active_id, set_active_id) = signal(String::new());
    let (comment_video, set_comment_video) = signal(None::<String>);
    let (comment_text, set_comment_text) = signal(String::new());
    let (add_open, set_add_open) = signal(false);
    let (add_url, set_add_url) = signal(String::new());
    let (add_description, set_add_description) = signal(String::new());
    let (auth_open, set_auth_open) = signal(false);
    let (registering, set_registering) = signal(false);
    let (auth_username, set_auth_username) = signal(String::new());
    let (auth_password, set_auth_password) = signal(String::new());
    let (user, set_user) = signal(None::<User>);
    let (profile_open, set_profile_open) = signal(false);
    let (profile_data, set_profile_data) = signal(Value::Null);
    let (inbox_open, set_inbox_open) = signal(false);
    let (inbox_data, set_inbox_data) = signal(Value::Null);
    let (toast, set_toast) = signal(String::new());
    let (upload_open, set_upload_open) = signal(false);
    let close_upload = Callback::new(move |_: ()| set_upload_open.set(false));

    let refresh_feed = Callback::new(move |_: ()| {
        let set_videos = set_videos;
        let set_notice = set_notice;
        let set_active_id = set_active_id;
        let url = "/api/huangguo";
        spawn_local(async move {
            match Request::get(url).send().await {
                Ok(response) if response.ok() => match response.json::<FeedResponse>().await {
                    Ok(feed) => {
                        let first = feed
                            .videos
                            .first()
                            .map(|v| v.id.clone())
                            .unwrap_or_default();
                        let count = feed.videos.len();
                        set_videos.set(feed.videos);
                        if !first.is_empty() {
                            set_active_id.set(first);
                        }
                        set_notice.set(if count == 0 {
                            "Chưa có video để hiển thị".into()
                        } else {
                            String::new()
                        });
                    }
                    Err(_) => set_notice.set("Không đọc được dữ liệu bảng tin.".into()),
                },
                _ => set_notice.set("Không thể kết nối máy chủ.".into()),
            }
        });
    });
    refresh_feed.run(());

    // Authentication endpoints are intentionally deferred until the Huangguo feed is stable.

    let like_action = Callback::new(move |id: String| {
        let set_videos = set_videos;
        let set_toast = set_toast;
        spawn_local(async move {
            if let Ok(response) = Request::post(&format!("/api/videos/{id}/like"))
                .send()
                .await
            {
                if response.status() == 401 {
                    set_toast.set("Hãy đăng nhập để thích video.".into());
                    return;
                }
                if let Ok(data) = response.json::<Value>().await {
                    let liked = data
                        .get("isLiked")
                        .and_then(Value::as_bool)
                        .unwrap_or(false);
                    let count = data.get("likes").and_then(Value::as_i64).unwrap_or(0);
                    set_videos.update(|items| {
                        if let Some(v) = items.iter_mut().find(|v| v.id == id) {
                            v.is_liked = liked;
                            v.likes = count;
                        }
                    });
                }
            }
        });
    });
    let comment_action = Callback::new(move |id: String| set_comment_video.set(Some(id)));
    let bookmark_action = Callback::new(move |id: String| {
        let set_videos = set_videos;
        let set_toast = set_toast;
        spawn_local(async move {
            if let Ok(response) = Request::post(&format!("/api/videos/{id}/bookmark"))
                .send()
                .await
            {
                if response.status() == 401 {
                    set_toast.set("Hãy đăng nhập để lưu video.".into());
                    return;
                }
                if let Ok(data) = response.json::<Value>().await {
                    let saved = data
                        .get("isBookmarked")
                        .and_then(Value::as_bool)
                        .unwrap_or(false);
                    set_videos.update(|items| {
                        if let Some(v) = items.iter_mut().find(|v| v.id == id) {
                            v.is_bookmarked = saved;
                        }
                    });
                }
            }
        });
    });
    let series_action = Callback::new(move |book_id: String| {
        let set_videos = set_videos;
        let set_active_id = set_active_id;
        let set_notice = set_notice;
        spawn_local(async move {
            if book_id.starts_with("hg-") {
                let detail = format!("/api/huangguo?mode=episodes&id={book_id}");
                let _ = Request::get(&detail).send().await;
            }
            let url = format!("/api/videos?bookId={book_id}&limit=500");
            if let Ok(response) = Request::get(&url).send().await {
                if response.ok() {
                    if let Ok(feed) = response.json::<FeedResponse>().await {
                        let first = feed
                            .videos
                            .first()
                            .map(|v| v.id.clone())
                            .unwrap_or_default();
                        set_videos.set(feed.videos);
                        set_active_id.set(first);
                        set_notice.set(String::new());
                    }
                }
            }
        });
    });

    let follow_action = Callback::new(move |id: String| {
        let set_videos = set_videos;
        let set_toast = set_toast;
        spawn_local(async move {
            if let Ok(response) = Request::post(&format!("/api/users/{id}/follow"))
                .send()
                .await
            {
                if response.status() == 401 {
                    set_toast.set("Hãy đăng nhập để theo dõi.".into());
                    return;
                }
                if let Ok(data) = response.json::<Value>().await {
                    let following = data
                        .get("isFollowing")
                        .and_then(Value::as_bool)
                        .unwrap_or(false);
                    set_videos.update(|items| {
                        for v in items.iter_mut() {
                            if v.creator_id == id {
                                v.is_following = following;
                            }
                        }
                    });
                }
            }
        });
    });

    view! {
        <main class="app-container">
            <header class="absolute top-0 left-0 right-0 z-30 pt-4 pb-6 px-4 flex items-center justify-between gradient-top pointer-events-none">
                <button class="pointer-events-auto w-9 h-9 rounded-full bg-white/15 backdrop-blur-md border border-white/20 flex items-center justify-center text-white/95" aria-label="Tìm kiếm" on:click=move |_| { set_search_open.set(true); }>
                    <i class="fa-solid fa-magnifying-glass text-sm"></i>
                </button>
                <div class="pointer-events-auto flex items-center gap-4 text-[15px] font-semibold">
                    <button class=move || if tab.get() == "following" { "text-white font-bold" } else { "text-white/60" } on:click=move |_| { set_tab.set("following".into()); refresh_feed.run(()); }>"Following"</button>
                    <button class=move || if tab.get() != "following" { "text-white font-bold" } else { "text-white/60" } on:click=move |_| { set_tab.set("foryou".into()); refresh_feed.run(()); }>"For You"</button>
                </div>
                <button class="pointer-events-auto w-9 h-9 rounded-full bg-white/15 backdrop-blur-md border border-white/20 text-white" aria-label="Bật tắt âm thanh" on:click=move |_| set_muted.update(|v| *v = !*v)>
                    <i class=move || if muted.get() { "fa-solid fa-volume-xmark" } else { "fa-solid fa-volume-high" }></i>
                </button>
            </header>
            <Show when=move || search_open.get()>
                <div class="absolute inset-0 z-[65] bg-black/80 p-5 pt-20">
                    <form class="mx-auto flex w-full max-w-md gap-2" on:submit=move |ev| {
                        ev.prevent_default();
                        let query = search_query.get().trim().to_string();
                        if query.is_empty() { return; }
                        let encoded = js_sys::encode_uri_component(&query).as_string().unwrap_or_default();
                        let set_videos = set_videos;
                        let set_active_id = set_active_id;
                        let set_notice = set_notice;
                        spawn_local(async move {
                            match Request::get(&format!("/api/videos?search={encoded}&limit=100")).send().await {
                                Ok(response) if response.ok() => match response.json::<FeedResponse>().await {
                                    Ok(feed) => {
                                        let first = feed.videos.first().map(|v| v.id.clone()).unwrap_or_default();
                                        let count = feed.videos.len();
                                        set_videos.set(feed.videos);
                                        set_active_id.set(first);
                                        set_notice.set(if count == 0 { "Không tìm thấy video phù hợp.".into() } else { String::new() });
                                        set_search_open.set(false);
                                    }
                                    Err(_) => set_notice.set("Không đọc được kết quả tìm kiếm.".into()),
                                },
                                _ => set_notice.set("Không thể tìm kiếm lúc này.".into()),
                            }
                        });
                    }>
                        <input autofocus=true class="min-w-0 flex-1 rounded-full border border-white/20 bg-[#17171b] px-4 py-3 text-sm text-white outline-none" placeholder="Tìm video, phim hoặc tài khoản…" prop:value=move || search_query.get() on:input=move |ev| set_search_query.set(event_target_value(&ev)) />
                        <button type="submit" class="rounded-full bg-[#fe2c55] px-4 text-sm font-bold">"Tìm"</button>
                        <button type="button" class="rounded-full bg-white/10 px-4 text-sm" on:click=move |_| set_search_open.set(false)>"Đóng"</button>
                    </form>
                </div>
            </Show>

            <section
                class="video-feed"
                aria-label="Bảng tin video"
                on:scroll=move |ev| {
                    let element = event_target::<web_sys::HtmlElement>(&ev);
                    let height = element.client_height().max(1);
                    let index = (element.scroll_top() / height) as usize;
                    if let Some(video) = videos.get().get(index) { set_active_id.set(video.id.clone()); }
                }
            >
                <Show when=move || !notice.get().is_empty()>
                    <div class="absolute inset-0 flex items-center justify-center px-8 text-center text-sm text-white/70">{move || notice.get()}</div>
                </Show>
                <For
                    each=move || videos.get()
                    key=|video| video.id.clone()
                    children=move |video| view! {
                        <VideoCard
                            video=video
                            active_id=active_id
                            muted_state=muted
                            on_like=like_action
                            on_comment=comment_action
                            on_bookmark=bookmark_action
                            on_follow=follow_action
                            on_series=series_action
                        />
                    }
                />
            </section>
            <nav class="liquid-glass-dock" aria-label="Điều hướng chính">
                <button class="glass-nav-item active" on:click=move |_| { set_tab.set("foryou".into()); refresh_feed.run(()); }><i class="fa-solid fa-house"></i><span class="text-[10px]">Home</span></button>
                <button class="glass-nav-item" on:click=move |_| set_tab.set("discover".into())><i class="fa-solid fa-compass"></i><span class="text-[10px]">Discover</span></button>
                <button class="glass-nav-item" on:click=move |_| set_add_open.set(true)><span class="tiktok-plus-btn"><i class="fa-solid fa-plus"></i></span></button>
                <button class="glass-nav-item" on:click=move |_| {
                    set_inbox_open.set(true);
                    spawn_local(async move { if let Ok(r) = Request::get("/api/notifications").send().await { if let Ok(v) = r.json::<Value>().await { set_inbox_data.set(v); } } });
                }><i class="fa-solid fa-inbox"></i><span class="text-[10px]">Inbox</span></button>
                <button class="glass-nav-item" on:click=move |_| {
                    set_profile_open.set(true);
                    spawn_local(async move { if let Ok(r) = Request::get("/api/profile").send().await { if let Ok(v) = r.json::<Value>().await { set_profile_data.set(v); } } });
                }><i class="fa-solid fa-user"></i><span class="text-[10px]">Profile</span></button>
            </nav>

            <Show when=move || comment_video.get().is_some()>
                <div class="absolute inset-0 z-40 bg-black/55 drawer-backdrop" on:click=move |_| set_comment_video.set(None)></div>
                <section class="absolute bottom-0 left-0 right-0 z-50 h-[65%] rounded-t-3xl border border-white/15 bg-[#17171b] p-4 drawer-panel">
                    <div class="mx-auto mb-4 h-1 w-10 rounded-full bg-white/25"></div>
                    <div class="mb-4 text-center text-sm font-bold">"Bình luận"</div>
                    <div class="h-[calc(100%-100px)] overflow-y-auto">
                        {move || comment_video.get().and_then(|id| videos.get().into_iter().find(|v| v.id == id).map(|video| view! {
                            <For each=move || video.comments.clone() key=|comment| format!("{}-{}", comment.user, comment.time) let:comment>
                                <div class="mb-4 flex gap-3 text-sm">
                                    <div class="h-8 w-8 rounded-full bg-white/10 flex items-center justify-center"><i class="fa-solid fa-user text-xs"></i></div>
                                    <div><div class="text-xs text-white/60">{comment.user}</div><div class="mt-1">{comment.text}</div><div class="mt-1 text-[10px] text-white/40">{comment.time}</div></div>
                                </div>
                            </For>
                        }))}
                    </div>
                    <form class="absolute bottom-4 left-4 right-4 flex gap-2" on:submit=move |ev| {
                        ev.prevent_default();
                        let Some(id) = comment_video.get() else { return; };
                        let text = comment_text.get();
                        let set_toast = set_toast;
                        let refresh_feed = refresh_feed;
                        spawn_local(async move {
                            let payload = serde_json::json!({ "text": text });
                            if let Ok(builder) = Request::post(&format!("/api/videos/{id}/comments")).json(&payload) {
                                if let Ok(response) = builder.send().await {
                                    if response.ok() { set_comment_text.set(String::new()); refresh_feed.run(()); }
                                    else { set_toast.set("Không thể gửi bình luận. Hãy đăng nhập.".into()); }
                                }
                            }
                        });
                    }>
                        <input class="min-w-0 flex-1 rounded-full bg-white/10 px-4 py-3 text-sm text-white outline-none" placeholder="Thêm bình luận…" prop:value=move || comment_text.get() on:input=move |ev| set_comment_text.set(event_target_value(&ev)) />
                        <button class="rounded-full bg-[#fe2c55] px-4 text-sm font-semibold text-white" type="submit">"Gửi"</button>
                    </form>
                </section>
            </Show>

            <Show when=move || add_open.get()>
                <div class="absolute inset-0 z-50 flex items-center justify-center bg-black/70 p-5" on:click=move |_| set_add_open.set(false)>
                    <form class="w-full max-w-sm rounded-3xl border border-white/15 bg-[#1b1b20] p-5" on:click=|ev| ev.stop_propagation() on:submit=move |ev| {
                        ev.prevent_default();
                        let url = add_url.get();
                        let description = add_description.get();
                        let set_toast = set_toast;
                        let refresh_feed = refresh_feed;
                        spawn_local(async move {
                            let payload = serde_json::json!({ "url": url, "description": description });
                            if let Ok(builder) = Request::post("/api/videos").json(&payload) {
                                if let Ok(response) = builder.send().await {
                                    if response.ok() { set_add_open.set(false); set_add_url.set(String::new()); refresh_feed.run(()); }
                                    else { set_toast.set("Không thể thêm video YouTube.".into()); }
                                }
                            }
                        });
                    }>
                        <h2 class="mb-4 text-lg font-bold">"Thêm video YouTube"</h2>
                        <button type="button" class="mb-3 w-full rounded-xl border border-cyan-300/25 bg-cyan-300/10 p-3 text-xs font-semibold text-cyan-100" on:click=move |_| { set_add_open.set(false); set_upload_open.set(true); }><i class="fa-solid fa-cloud-arrow-up mr-2"></i>"Tải video từ thiết bị lên Videas"</button>
                        <input class="mb-3 w-full rounded-xl bg-white/10 p-3 text-sm text-white outline-none" placeholder="Dán link YouTube…" prop:value=move || add_url.get() on:input=move |ev| set_add_url.set(event_target_value(&ev)) />
                        <textarea class="mb-4 w-full rounded-xl bg-white/10 p-3 text-sm text-white outline-none" placeholder="Mô tả video…" prop:value=move || add_description.get() on:input=move |ev| set_add_description.set(event_target_value(&ev))></textarea>
                        <div class="flex gap-2"><button type="button" class="flex-1 rounded-full bg-white/10 p-3 text-sm" on:click=move |_| set_add_open.set(false)>"Hủy"</button><button type="submit" class="flex-1 rounded-full bg-[#fe2c55] p-3 text-sm font-bold">"Đăng video"</button></div>
                    </form>
                </div>
            </Show>

            <Show when=move || auth_open.get()>
                <div class="absolute inset-0 z-50 flex items-center justify-center bg-black/70 p-5" on:click=move |_| set_auth_open.set(false)>
                    <form class="w-full max-w-sm rounded-3xl border border-white/15 bg-[#1b1b20] p-5" on:click=|ev| ev.stop_propagation() on:submit=move |ev| {
                        ev.prevent_default();
                        let username = auth_username.get();
                        let password = auth_password.get();
                        let register = registering.get();
                        let set_user = set_user;
                        let set_toast = set_toast;
                        spawn_local(async move {
                            let payload = AuthInput { username, password };
                            let endpoint = if register { "/api/auth/register" } else { "/api/auth/login" };
                            if let Ok(builder) = Request::post(endpoint).json(&payload) {
                                if let Ok(response) = builder.send().await {
                                    if response.ok() {
                                        if let Ok(data) = response.json::<UserResponse>().await { set_user.set(data.user); }
                                        set_auth_open.set(false);
                                    } else { set_toast.set("Thông tin đăng nhập không hợp lệ.".into()); }
                                }
                            }
                        });
                    }>
                        <h2 class="mb-4 text-lg font-bold">{move || if registering.get() { "Tạo tài khoản" } else { "Đăng nhập" }}</h2>
                        <input class="mb-3 w-full rounded-xl bg-white/10 p-3 text-sm text-white outline-none" placeholder="Tên tài khoản" prop:value=move || auth_username.get() on:input=move |ev| set_auth_username.set(event_target_value(&ev)) />
                        <input type="password" class="mb-4 w-full rounded-xl bg-white/10 p-3 text-sm text-white outline-none" placeholder="Mật khẩu" prop:value=move || auth_password.get() on:input=move |ev| set_auth_password.set(event_target_value(&ev)) />
                        <button type="submit" class="w-full rounded-full bg-[#fe2c55] p-3 text-sm font-bold">{move || if registering.get() { "Đăng ký" } else { "Đăng nhập" }}</button>
                        <button type="button" class="mt-3 w-full text-xs text-white/60" on:click=move |_| set_registering.update(|v| *v = !*v)>{move || if registering.get() { "Đã có tài khoản? Đăng nhập" } else { "Chưa có tài khoản? Đăng ký" }}</button>
                    </form>
                </div>
            </Show>

            <Show when=move || profile_open.get()>
                <div class="absolute inset-0 z-50 flex items-end justify-center bg-black/70" on:click=move |_| set_profile_open.set(false)>
                    <section class="w-full rounded-t-3xl bg-[#17171b] p-5" on:click=|ev| ev.stop_propagation()>
                        <div class="mb-4 text-center text-lg font-bold">"Hồ sơ"</div>
                        <Show when=move || user.get().is_some() fallback=move || view! { <button class="w-full rounded-full bg-[#fe2c55] p-3 text-sm font-bold" on:click=move |_| { set_profile_open.set(false); set_auth_open.set(true); }>"Đăng nhập / Đăng ký"</button> }>
                            <div class="mb-4 text-center"><div class="font-bold">{move || user.get().map(|u| format!("@{}",u.username)).unwrap_or_default()}</div><div class="mt-1 text-xs text-white/50">{move || profile_data.get().get("stats").map(|s| s.to_string()).unwrap_or_default()}</div></div>
                            <div class="mb-4 max-h-[35vh] space-y-2 overflow-y-auto">
                                <For
                                    each=move || profile_data.get().get("videos").and_then(Value::as_array).cloned().unwrap_or_default()
                                    key=|item| item.get("id").and_then(Value::as_str).unwrap_or("").to_owned()
                                    children=move |item| {
                                        let id = item.get("id").and_then(Value::as_str).unwrap_or("").to_owned();
                                        let (id_signal, _) = signal(id);
                                        let title = item.get("description").and_then(Value::as_str).unwrap_or("Video").to_owned();
                                        view! {
                                            <div class="flex items-center gap-2 rounded-xl bg-white/5 p-3 text-left text-xs">
                                                <span class="min-w-0 flex-1 truncate">{title}</span>
                                                <button class="rounded-full bg-red-500/20 px-3 py-2 text-red-300" on:click=move |_| {
                                                    let id = id_signal.get();
                                                    spawn_local(async move {
                                                        if let Ok(response) = Request::delete(&format!("/api/videos/{id}")).send().await {
                                                            if response.ok() {
                                                                if let Ok(profile) = Request::get("/api/profile").send().await {
                                                                    if let Ok(data) = profile.json::<Value>().await { set_profile_data.set(data); }
                                                                }
                                                                if let Ok(feed) = Request::get("/api/videos").send().await {
                                                                    if let Ok(data) = feed.json::<FeedResponse>().await { set_videos.set(data.videos); }
                                                                }
                                                            }
                                                        }
                                                    });
                                                }>"Xóa"</button>
                                            </div>
                                        }
                                    }
                                />
                            </div>
                            <button class="w-full rounded-full bg-white/10 p-3 text-sm" on:click=move |_| {
                                spawn_local(async move { let _ = Request::post("/api/auth/logout").send().await; set_user.set(None); set_profile_open.set(false); });
                            }>"Đăng xuất"</button>
                        </Show>
                    </section>
                </div>
            </Show>

            <Show when=move || inbox_open.get()>
                <div class="absolute inset-0 z-50 flex items-end justify-center bg-black/70" on:click=move |_| set_inbox_open.set(false)>
                    <section class="w-full rounded-t-3xl bg-[#17171b] p-5" on:click=|ev| ev.stop_propagation()>
                        <div class="mb-4 text-center text-lg font-bold">"Hộp thư"</div>
                        <div class="max-h-[55vh] overflow-y-auto text-sm text-white/75">{move || inbox_data.get().get("unread").map(|v| format!("{} thông báo chưa đọc",v)).unwrap_or_else(|| "Chưa có thông báo".into())}</div>
                    </section>
                </div>
            </Show>

            <Show when=move || upload_open.get()><UploadPage on_close=close_upload /></Show>
            <Show when=move || !toast.get().is_empty()>
                <div class="absolute top-20 left-6 right-6 z-[70] rounded-xl bg-black/80 p-3 text-center text-sm text-white shadow-xl">{move || toast.get()}</div>
            </Show>
        </main>
    }
}

fn main() {
    mount_to_body(|| view! { <App/> });
}
