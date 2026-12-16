use gloo_net::http::Request;
use leptos::mount::mount_to_body;
use leptos::prelude::*;
use serde::Deserialize;
use wasm_bindgen_futures::spawn_local;

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Video {
    id: String,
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
    reelshort_cover_url: Option<String>,
}

#[derive(Deserialize)]
struct FeedResponse {
    #[serde(default)]
    videos: Vec<Video>,
}

#[component]
fn App() -> impl IntoView {
    let (videos, set_videos) = signal(Vec::<Video>::new());
    let (notice, set_notice) = signal("Đang tải bảng tin…".to_string());
    let (tab, set_tab) = signal("foryou".to_string());
    let (muted, set_muted) = signal(true);

    spawn_local(async move {
        match Request::get("/api/videos").send().await {
            Ok(response) if response.ok() => match response.json::<FeedResponse>().await {
                Ok(feed) => {
                    let count = feed.videos.len();
                    set_videos.set(feed.videos);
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

    view! {
        <main class="app-container">
            <header class="absolute top-0 left-0 right-0 z-30 pt-4 pb-6 px-4 flex items-center justify-between gradient-top pointer-events-none">
                <button class="pointer-events-auto w-9 h-9 rounded-full bg-white/15 backdrop-blur-md border border-white/20 flex items-center justify-center text-white/95" aria-label="Truyền phát">
                    <i class="fa-solid fa-tv text-sm"></i>
                </button>
                <div class="pointer-events-auto flex items-center gap-4 text-[15px] font-semibold">
                    <button class="text-white/70" class:font-bold=move || tab.get() == "following" on:click=move |_| set_tab.set("following".into())>"Following"</button>
                    <button class="text-white" class:font-bold=move || tab.get() == "foryou" on:click=move |_| set_tab.set("foryou".into())>"For You"</button>
                </div>
                <button class="pointer-events-auto w-9 h-9 rounded-full bg-white/15 backdrop-blur-md border border-white/20 text-white" aria-label="Bật tắt âm thanh" on:click=move |_| set_muted.update(|v| *v = !*v)>
                    <i class=move || if muted.get() { "fa-solid fa-volume-xmark" } else { "fa-solid fa-volume-high" }></i>
                </button>
            </header>
            <section class="video-feed" aria-label="Bảng tin video">
                <Show when=move || !notice.get().is_empty()>
                    <div class="absolute inset-0 flex items-center justify-center px-8 text-center text-sm text-white/70">{move || notice.get()}</div>
                </Show>
                <For each=move || videos.get() key=|video| video.id.clone() let:video>
                    <article class="video-item">
                        <div class="absolute inset-0 bg-black">
                            {move || video.reelshort_cover_url.clone().or_else(|| Some(video.avatar.clone())).filter(|url| !url.is_empty()).map(|url| view! { <img src=url class="absolute inset-0 h-full w-full object-cover opacity-40" /> })}
                            <div class="absolute inset-0 bg-gradient-to-b from-black/20 via-transparent to-black/80"></div>
                            <div class="absolute bottom-28 left-4 right-20 z-10 text-white">
                                <div class="font-bold text-sm">{video.username.clone()}</div>
                                <p class="mt-2 text-sm leading-5">{video.description.clone()}</p>
                                <p class="mt-2 text-xs text-white/75"><i class="fa-solid fa-music mr-2"></i>{video.music.clone()}</p>
                                <p class="mt-2 text-[10px] text-white/50">{if video.yt_id.is_some() { "YouTube" } else if video.videas_asset_id.is_some() { "Videas" } else { "Video phim" }}</p>
                            </div>
                        </div>
                    </article>
                </For>
            </section>
            <nav class="liquid-glass-dock" aria-label="Điều hướng chính">
                <button class="glass-nav-item active"><i class="fa-solid fa-house"></i><span class="text-[10px]">Home</span></button>
                <button class="glass-nav-item"><i class="fa-solid fa-compass"></i><span class="text-[10px]">Discover</span></button>
                <button class="glass-nav-item"><span class="tiktok-plus-btn"><i class="fa-solid fa-plus"></i></span></button>
                <button class="glass-nav-item"><i class="fa-solid fa-inbox"></i><span class="text-[10px]">Inbox</span></button>
                <button class="glass-nav-item"><i class="fa-solid fa-user"></i><span class="text-[10px]">Profile</span></button>
            </nav>
        </main>
    }
}

fn main() {
    mount_to_body(|| view! { <App/> });
}
