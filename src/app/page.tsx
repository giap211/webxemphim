"use client";

import { useEffect, useRef, useState } from "react";
import {
  Bookmark, Check, ChevronDown, Compass, Heart, Home, MessageCircle,
  MoreHorizontal, Music2, Plus, Search, Send, Share2, Upload, UserRound,
  Volume2, VolumeX, X, Play, Pause, Copy, Link2
} from "lucide-react";

type VideoItem = {
  id: number;
  user: string;
  name: string;
  caption: string;
  sound: string;
  src: string;
  poster: string;
  likes: number;
  comments: number;
  following?: boolean;
};

const starterVideos: VideoItem[] = [
  {
    id: 1, user: "minhthu.daily", name: "Minh Thư", caption: "Một chút bình yên giữa thành phố 🌿 Bạn thích khoảnh khắc nào nhất?",
    sound: "Âm thanh gốc · Minh Thư", src: "https://interactive-examples.mdn.mozilla.net/media/cc0-videos/flower.mp4",
    poster: "https://images.unsplash.com/photo-1470252649378-9c29740c9fa8?w=900&q=85", likes: 24800, comments: 326
  },
  {
    id: 2, user: "travel.with.me", name: "Travel With Me", caption: "Lưu lại địa điểm này cho chuyến đi tiếp theo nhé ✈️ #travel #nature",
    sound: "Chill Vibes · slowed", src: "https://www.w3schools.com/html/mov_bbb.mp4",
    poster: "https://images.unsplash.com/photo-1500530855697-b586d89ba3ee?w=900&q=85", likes: 18200, comments: 214
  },
  {
    id: 3, user: "daily.foodie", name: "Daily Foodie", caption: "Món ngon hôm nay. Nhìn thôi đã thấy đói rồi! 🍜",
    sound: "Original sound · Daily Foodie", src: "https://media.w3.org/2010/05/sintel/trailer.mp4",
    poster: "https://images.unsplash.com/photo-1569718212165-3a8278d5f624?w=900&q=85", likes: 9650, comments: 108
  }
];

const compact = (n: number) => n >= 1_000_000 ? (n / 1_000_000).toFixed(1) + "M" : n >= 1000 ? (n / 1000).toFixed(1) + "K" : String(n);

export default function HomePage() {
  const [videos, setVideos] = useState(starterVideos);
  const [liked, setLiked] = useState<number[]>([]);
  const [saved, setSaved] = useState<number[]>([]);
  const [activeTab, setActiveTab] = useState("Dành cho bạn");
  const [muted, setMuted] = useState(true);
  const [playing, setPlaying] = useState<number | null>(1);
  const [commentVideo, setCommentVideo] = useState<number | null>(null);
  const [shareVideo, setShareVideo] = useState<number | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [newUrl, setNewUrl] = useState("");
  const [newCaption, setNewCaption] = useState("");
  const [toast, setToast] = useState("");
  const [followed, setFollowed] = useState<string[]>([]);
  const [commentText, setCommentText] = useState("");
  const feedRef = useRef<HTMLDivElement>(null);
  const videoRefs = useRef<Record<number, HTMLVideoElement | null>>({});

  useEffect(() => {
    const nodes = Object.entries(videoRefs.current);
    const observer = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        const id = Number((entry.target as HTMLElement).dataset.videoId);
        const video = videoRefs.current[id];
        if (!video) return;
        if (entry.isIntersecting && entry.intersectionRatio >= 0.65) {
          setPlaying(id);
          void video.play().catch(() => setPlaying(null));
        } else {
          video.pause();
        }
      });
    }, { threshold: [0.25, 0.65, 0.9] });
    nodes.forEach(([, node]) => { if (node) observer.observe(node); });
    return () => observer.disconnect();
  }, [videos.length]);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(""), 2200);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const toggleLike = (id: number) => setLiked((old) => old.includes(id) ? old.filter((x) => x !== id) : [...old, id]);
  const toggleSave = (id: number) => {
    setSaved((old) => old.includes(id) ? old.filter((x) => x !== id) : [...old, id]);
    setToast(saved.includes(id) ? "Đã bỏ lưu video" : "Đã lưu vào bộ sưu tập");
  };
  const togglePlay = (id: number) => {
    const video = videoRefs.current[id];
    if (!video) return;
    if (video.paused) { void video.play(); setPlaying(id); } else { video.pause(); setPlaying(null); }
  };
  const addVideo = () => {
    const url = newUrl.trim();
    if (!url || !/^https?:\/\//i.test(url)) { setToast("Vui lòng nhập đường dẫn video hợp lệ"); return; }
    const item: VideoItem = {
      id: Date.now(), user: "ban", name: "Bạn", caption: newCaption.trim() || "Video mới của tôi ✨",
      sound: "Âm thanh gốc · Bạn", src: url, poster: "https://images.unsplash.com/photo-1492684223066-81342ee5ff30?w=900&q=85",
      likes: 0, comments: 0
    };
    setVideos((old) => [item, ...old]);
    setNewUrl(""); setNewCaption(""); setAddOpen(false);
    feedRef.current?.scrollTo({ top: 0, behavior: "smooth" });
    setToast("Đã thêm video vào bảng tin");
  };
  const copyShare = async (id: number) => {
    try { await navigator.clipboard.writeText(window.location.origin + "/?video=" + id); setToast("Đã sao chép liên kết"); }
    catch { setToast("Không thể sao chép liên kết trên thiết bị này"); }
    setShareVideo(null);
  };

  return (
    <main className="app-shell">
      <aside className="left-rail">
        <a className="brand" href="#"><span className="brand-mark">t</span><span>TikShorts</span></a>
        <nav className="side-nav">
          <button className="side-link selected"><Home size={21}/><span>Dành cho bạn</span></button>
          <button className="side-link" onClick={() => setActiveTab("Đang follow")}><UserRound size={21}/><span>Đang follow</span></button>
          <button className="side-link" onClick={() => setActiveTab("Khám phá")}><Compass size={21}/><span>Khám phá</span></button>
          <button className="side-link" onClick={() => setAddOpen(true)}><Plus size={21}/><span>Tải video lên</span></button>
        </nav>
        <div className="rail-divider"/>
        <p className="rail-label">Tài khoản đề xuất</p>
        {["linh.nguyen", "phuonganh", "khanhtravel"].map((u, i) => <div className="suggested" key={u}><div className={"avatar avatar-" + i}>{u[0].toUpperCase()}</div><div><b>{u}</b><small>Nhà sáng tạo</small></div></div>)}
        <p className="rail-foot">Giới thiệu · Trợ giúp · Quyền riêng tư<br/>© 2026 TikShorts</p>
      </aside>

      <section className="main-column">
        <header className="mobile-header">
          <a className="brand" href="#"><span className="brand-mark">t</span><span>TikShorts</span></a>
          <button className="icon-button" aria-label="Tìm kiếm"><Search/></button>
        </header>
        <div className="feed-tabs">
          {["Đang follow", "Dành cho bạn"].map((tab) => <button key={tab} className={activeTab === tab ? "feed-tab active" : "feed-tab"} onClick={() => setActiveTab(tab)}>{tab}</button>)}
        </div>
        <div className="video-feed" ref={feedRef}>
          {videos.map((video) => (
            <article className="video-card" key={video.id}>
              <div className="video-stage" onClick={() => togglePlay(video.id)}>
                <video
                  ref={(node) => { videoRefs.current[video.id] = node; }}
                  data-video-id={video.id}
                  src={video.src}
                  poster={video.poster}
                  muted={muted}
                  loop
                  playsInline
                  preload="metadata"
                  onPlay={() => setPlaying(video.id)}
                  onPause={() => setPlaying((old) => old === video.id ? null : old)}
                />
                {playing !== video.id && <button className="center-play" aria-label="Phát video"><Play fill="white" size={34}/></button>}
                <div className="video-top-gradient"/>
                <div className="video-bottom-gradient"/>
                <button className="sound-toggle" aria-label={muted ? "Bật âm thanh" : "Tắt âm thanh"} onClick={(e) => { e.stopPropagation(); setMuted(!muted); }} onTouchStart={(e) => e.stopPropagation()}>{muted ? <VolumeX/> : <Volume2/>}</button>
                <div className="video-info" onClick={(e) => e.stopPropagation()}>
                  <div className="creator-row"><b>@{video.user}</b><button className="follow-button" onClick={() => setFollowed((old) => old.includes(video.user) ? old.filter((x) => x !== video.user) : [...old, video.user])}>{followed.includes(video.user) || video.following ? <><Check size={14}/> Đang follow</> : "Follow"}</button></div>
                  <p>{video.caption}</p>
                  <div className="sound-line"><Music2 size={14}/><span>{video.sound}</span></div>
                </div>
              </div>
              <div className="action-stack">
                <div className="creator-avatar">{video.name.slice(0,1).toUpperCase()}<span className="avatar-plus">+</span></div>
                <button className={liked.includes(video.id) ? "action-button liked" : "action-button"} onClick={() => toggleLike(video.id)}><Heart fill={liked.includes(video.id) ? "currentColor" : "none"}/><small>{compact(video.likes + (liked.includes(video.id) ? 1 : 0))}</small></button>
                <button className="action-button" onClick={() => setCommentVideo(video.id)}><MessageCircle/><small>{compact(video.comments)}</small></button>
                <button className={saved.includes(video.id) ? "action-button saved" : "action-button"} onClick={() => toggleSave(video.id)}><Bookmark fill={saved.includes(video.id) ? "currentColor" : "none"}/><small>{saved.includes(video.id) ? "Đã lưu" : "Lưu"}</small></button>
                <button className="action-button" onClick={() => setShareVideo(video.id)}><Share2/><small>Chia sẻ</small></button>
                <button className="disc" aria-label="Âm thanh"><Music2 size={20}/></button>
              </div>
            </article>
          ))}
        </div>
      </section>

      <aside className="right-rail">
        <div className="right-top"><button className="upload-button" onClick={() => setAddOpen(true)}><Plus size={18}/> Tải lên</button><button className="login-button" onClick={() => setToast("Tính năng tài khoản sẽ được bổ sung ở bước tiếp theo")}>Đăng nhập</button><button className="more-button"><MoreHorizontal/></button></div>
        <div className="search-box"><Search size={18}/><input placeholder="Tìm kiếm video, người dùng..."/><span/></div>
        <section className="trend-box"><h3>Chủ đề thịnh hành</h3>{["#xuhuong", "#dulich", "#amthuc", "#cuocsong", "#learnontiktok"].map((tag, i) => <div className="trend" key={tag}><span className="trend-number">0{i+1}</span><div><b>{tag}</b><small>{[ "12,8M lượt xem", "8,2M lượt xem", "5,6M lượt xem", "3,9M lượt xem", "2,4M lượt xem" ][i]}</small></div></div>)}</section>
        <section className="creator-box"><h3>Khám phá nhà sáng tạo</h3>{["linh.nguyen", "phuonganh", "khanhtravel"].map((u, i) => <div className="creator-suggest" key={u}><div className={"avatar avatar-" + i}>{u[0].toUpperCase()}</div><div><b>{u}</b><small>Gợi ý cho bạn</small></div><button onClick={() => setFollowed((old) => old.includes(u) ? old.filter((x) => x !== u) : [...old, u])}>{followed.includes(u) ? "Đang follow" : "Follow"}</button></div>)}</section>
      </aside>

      <nav className="mobile-nav">
        <button className="mobile-nav-item active"><Home/><span>Trang chủ</span></button>
        <button className="mobile-nav-item" onClick={() => setActiveTab("Khám phá")}><Compass/><span>Khám phá</span></button>
        <button className="mobile-create" onClick={() => setAddOpen(true)}><Plus/></button>
        <button className="mobile-nav-item" onClick={() => setCommentVideo(videos[0]?.id ?? null)}><MessageCircle/><span>Hộp thư</span></button>
        <button className="mobile-nav-item" onClick={() => setToast("Vui lòng đăng nhập để xem hồ sơ")}><UserRound/><span>Hồ sơ</span></button>
      </nav>

      {addOpen && <div className="modal-backdrop" onClick={() => setAddOpen(false)}><section className="modal upload-modal" onClick={(e) => e.stopPropagation()}><div className="modal-head"><h2>Thêm video</h2><button className="icon-button" onClick={() => setAddOpen(false)}><X/></button></div><label className="field-label">Đường dẫn video (MP4)</label><div className="url-field"><Link2 size={18}/><input value={newUrl} onChange={(e) => setNewUrl(e.target.value)} placeholder="https://example.com/video.mp4"/></div><label className="field-label">Mô tả</label><textarea value={newCaption} onChange={(e) => setNewCaption(e.target.value)} placeholder="Chia sẻ điều thú vị..."/><p className="helper-text">Bản thử nghiệm hiện thêm video bằng đường dẫn công khai. Tải tệp trực tiếp và lưu trữ sẽ được tích hợp sau.</p><button className="primary-button" onClick={addVideo}><Upload size={17}/> Thêm vào bảng tin</button></section></div>}

      {commentVideo !== null && <div className="modal-backdrop" onClick={() => setCommentVideo(null)}><section className="modal comment-modal" onClick={(e) => e.stopPropagation()}><div className="modal-head"><h2>Bình luận</h2><button className="icon-button" onClick={() => setCommentVideo(null)}><X/></button></div><div className="empty-comments"><MessageCircle size={34}/><b>Chưa có bình luận</b><span>Hãy là người đầu tiên chia sẻ cảm nghĩ.</span></div><form className="comment-form" onSubmit={(e) => { e.preventDefault(); if (commentText.trim()) { setToast("Đã gửi bình luận (bản thử nghiệm)"); setCommentText(""); setCommentVideo(null); } }}><input value={commentText} onChange={(e) => setCommentText(e.target.value)} placeholder="Thêm bình luận..."/><button type="submit" disabled={!commentText.trim()}><Send size={18}/></button></form></section></div>}

      {shareVideo !== null && <div className="modal-backdrop" onClick={() => setShareVideo(null)}><section className="modal share-modal" onClick={(e) => e.stopPropagation()}><div className="modal-head"><h2>Chia sẻ video</h2><button className="icon-button" onClick={() => setShareVideo(null)}><X/></button></div><button className="share-option" onClick={() => copyShare(shareVideo)}><Copy/> Sao chép liên kết</button><button className="share-option" onClick={() => { if (navigator.share) void navigator.share({ title: "TikShorts", url: window.location.origin + "/?video=" + shareVideo }); else void copyShare(shareVideo); setShareVideo(null); }}><Share2/> Chia sẻ qua ứng dụng</button></section></div>}

      {toast && <div className="toast"><Check size={17}/>{toast}</div>}
    </main>
  );
}
