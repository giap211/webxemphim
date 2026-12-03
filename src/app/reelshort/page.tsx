"use client";
import { useCallback, useEffect, useRef, useState } from "react";

type Book = { book_id: string; book_title: string; filtered_title: string; book_pic?: string | null; special_desc?: string | null; chapter_count?: number };
type Episode = { episode: number; chapter_id: string; chapter_name?: string };
declare global { interface Window { Hls?: any } }

const categories = [{ id: "newrelease", label: "Mới ra mắt" }, { id: "recommend", label: "Đề xuất" }, { id: "dramadub", label: "Lồng tiếng" }];
function loadHls() {
  return new Promise<void>((resolve, reject) => {
    if (window.Hls) return resolve();
    const existing = document.querySelector<HTMLScriptElement>('script[data-hlsjs="true"]');
    if (existing) {
      existing.addEventListener("load", () => resolve(), { once: true });
      existing.addEventListener("error", () => reject(new Error("Không tải được bộ giải mã HLS.")), { once: true });
      return;
    }
    const script = document.createElement("script");
    script.src = "https://cdn.jsdelivr.net/npm/hls.js@1.5.18/dist/hls.min.js";
    script.async = true;
    script.dataset.hlsjs = "true";
    script.onload = () => resolve();
    script.onerror = () => reject(new Error("Không tải được bộ giải mã HLS."));
    document.head.appendChild(script);
  });
}

export default function ReelShortPage() {
  const [category, setCategory] = useState("newrelease");
  const [books, setBooks] = useState<Book[]>([]);
  const [cacheNotice, setCacheNotice] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [searched, setSearched] = useState(false);
  const [selected, setSelected] = useState<Book | null>(null);
  const [episodes, setEpisodes] = useState<Episode[]>([]);
  const [episodesLoading, setEpisodesLoading] = useState(false);
  const [streamUrl, setStreamUrl] = useState("");
  const [streamEpisode, setStreamEpisode] = useState(0);
  const [streamLoading, setStreamLoading] = useState(false);
  const [playerError, setPlayerError] = useState("");
  const videoRef = useRef<HTMLVideoElement>(null);

  const loadCatalog = useCallback(async (shelf: string) => {
    setLoading(true); setError(""); setCacheNotice(""); setSearched(false); setSelected(null); setEpisodes([]);
    try {
      const response = await fetch("/api/reelshort?action=catalog&shelf=" + encodeURIComponent(shelf));
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Không tải được danh sách phim.");
      setBooks(Array.isArray(data.books) ? data.books : []);
      if (data.warning) setCacheNotice(data.warning);
      if (!data.books?.length) setError("Danh mục này hiện chưa có phim.");
    } catch (e) { setBooks([]); setError(e instanceof Error ? e.message : "Không thể kết nối ReelShort."); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { void loadCatalog(category); }, [category, loadCatalog]);

  const search = async (event: React.FormEvent) => {
    event.preventDefault();
    if (query.trim().length < 2) { setError("Nhập ít nhất 2 ký tự để tìm phim."); return; }
    setLoading(true); setError(""); setCacheNotice(""); setSelected(null); setEpisodes([]); setSearched(true);
    try {
      const response = await fetch("/api/reelshort?action=search&q=" + encodeURIComponent(query.trim()));
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Tìm kiếm thất bại.");
      setBooks(Array.isArray(data.books) ? data.books : []);
      if (data.warning) setCacheNotice(data.warning);
      if (!data.books?.length) setError("Không tìm thấy phim phù hợp.");
    } catch (e) { setBooks([]); setError(e instanceof Error ? e.message : "Không thể tìm phim."); }
    finally { setLoading(false); }
  };

  const openBook = async (book: Book) => {
    setSelected(book); setEpisodes([]); setStreamUrl(""); setPlayerError(""); setEpisodesLoading(true); setError("");
    try {
      const response = await fetch("/api/reelshort?action=episodes&bookId=" + encodeURIComponent(book.book_id) + "&slug=" + encodeURIComponent(book.filtered_title));
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Không tải được danh sách tập.");
      setEpisodes(Array.isArray(data.episodes) ? data.episodes : []);
      if (!data.episodes?.length) setError("Phim này chưa có danh sách tập.");
    } catch (e) { setError(e instanceof Error ? e.message : "Không tải được danh sách tập."); }
    finally { setEpisodesLoading(false); }
  };

  const playEpisode = async (episode: Episode) => {
    if (!selected) return;
    setStreamLoading(true); setPlayerError(""); setStreamUrl(""); setStreamEpisode(episode.episode);
    try {
      const params = new URLSearchParams({ action: "video", bookId: selected.book_id, slug: selected.filtered_title, episode: String(episode.episode), chapterId: episode.chapter_id });
      const response = await fetch("/api/reelshort?" + params.toString());
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Không lấy được video.");
      setStreamUrl(data.videoUrl);
    } catch (e) { setPlayerError(e instanceof Error ? e.message : "Không lấy được video."); }
    finally { setStreamLoading(false); }
  };

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !streamUrl) return;
    let hls: any; let cancelled = false;
    const play = () => { if (!cancelled) void video.play().catch(() => undefined); };
    const attach = async () => {
      try {
        if (video.canPlayType("application/vnd.apple.mpegurl")) {
          video.src = streamUrl;
          video.addEventListener("loadedmetadata", play, { once: true });
          return;
        }
        await loadHls();
        if (cancelled) return;
        if (!window.Hls?.isSupported()) { setPlayerError("Trình duyệt này không hỗ trợ HLS. Hãy thử Safari hoặc trình duyệt có hỗ trợ HLS."); return; }
        hls = new window.Hls({ enableWorker: true, lowLatencyMode: false });
        hls.loadSource(streamUrl); hls.attachMedia(video);
        hls.on(window.Hls.Events.MANIFEST_PARSED, play);
        hls.on(window.Hls.Events.ERROR, (_: unknown, data: any) => { if (data?.fatal) setPlayerError("Nguồn ReelShort không cho phép phát trong trình duyệt này hoặc liên kết đã hết hạn."); });
      } catch (e) { setPlayerError(e instanceof Error ? e.message : "Không thể khởi tạo trình phát HLS."); }
    };
    void attach();
    return () => { cancelled = true; video.pause(); video.removeAttribute("src"); video.load(); if (hls) hls.destroy(); };
  }, [streamUrl]);

  return <main className="min-h-[100dvh] bg-[#09090d] text-white">
    <header className="sticky top-0 z-30 border-b border-white/10 bg-[#101014]/90 px-4 pb-3 pt-[max(14px,env(safe-area-inset-top))] backdrop-blur-xl">
      <div className="mx-auto flex max-w-5xl items-center gap-3">
        <a href="/" aria-label="Quay lại TikShorts" className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-white/10"><i className="fa-solid fa-arrow-left" /></a>
        <div className="min-w-0 flex-1"><h1 className="text-lg font-bold">ReelShort</h1><p className="text-[11px] text-white/45">Phim ngắn nhiều tập · Phát trực tiếp từ nguồn</p></div>
        <span className="rounded-full border border-[#fe2c55]/40 bg-[#fe2c55]/10 px-2.5 py-1 text-[10px] font-semibold text-[#ff7a92]">HLS</span>
      </div>
      <form onSubmit={search} className="mx-auto mt-3 flex max-w-5xl gap-2">
        <div className="flex min-w-0 flex-1 items-center gap-2 rounded-xl border border-white/10 bg-white/5 px-3"><i className="fa-solid fa-magnifying-glass text-xs text-white/40" /><input value={query} onChange={e => setQuery(e.target.value)} placeholder="Tìm tên phim..." className="h-11 min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-white/35" />{query && <button type="button" onClick={() => { setQuery(""); void loadCatalog(category); }} className="text-xs text-white/45">Xóa</button>}</div>
        <button disabled={loading} className="rounded-xl bg-[#fe2c55] px-4 text-sm font-semibold disabled:opacity-50">Tìm</button>
      </form>
      <div className="mx-auto mt-3 flex max-w-5xl gap-2 overflow-x-auto">{categories.map(item => <button key={item.id} onClick={() => { setCategory(item.id); if (category === item.id) void loadCatalog(item.id); }} className={"shrink-0 rounded-full px-3.5 py-2 text-xs font-semibold " + (category === item.id && !searched ? "bg-white text-black" : "bg-white/10 text-white/65")}>{item.label}</button>)}</div>
    </header>
    <div className="mx-auto max-w-5xl px-4 pb-12 pt-4">
      {cacheNotice && <p className="mb-3 rounded-xl border border-amber-300/20 bg-amber-300/5 p-3 text-xs text-amber-100/80">{cacheNotice}</p>}
      {error && <p className="mb-3 rounded-xl border border-[#fe2c55]/25 bg-[#fe2c55]/10 p-3 text-xs text-white/80">{error}</p>}
      {loading ? <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4">{Array.from({ length: 8 }).map((_, i) => <div key={i} className="aspect-[3/4] animate-pulse rounded-xl bg-white/10" />)}</div> :
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4">{books.map(book => <button key={book.book_id} onClick={() => void openBook(book)} className="group overflow-hidden rounded-xl border border-white/10 bg-white/[0.04] text-left transition hover:border-[#fe2c55]/50">
          <div className="relative aspect-[3/4] overflow-hidden bg-white/5">{book.book_pic ? <img src={book.book_pic} alt={book.book_title} loading="lazy" className="h-full w-full object-cover transition duration-300 group-hover:scale-[1.03]" /> : <div className="flex h-full items-center justify-center text-4xl text-white/20"><i className="fa-solid fa-film" /></div>}<span className="absolute bottom-2 right-2 rounded-md bg-black/75 px-2 py-1 text-[10px]">{book.chapter_count || 0} tập</span></div>
          <div className="p-2.5"><p className="line-clamp-2 text-xs font-semibold leading-snug">{book.book_title}</p>{book.special_desc && <p className="mt-1 line-clamp-2 text-[10px] text-white/45">{book.special_desc}</p>}</div>
        </button>)}</div>}
      {!loading && !books.length && !error && <p className="py-10 text-center text-sm text-white/40">Chưa có dữ liệu phim.</p>}
    </div>
    {selected && <div className="fixed inset-0 z-50 flex flex-col bg-[#09090d]">
      <div className="flex items-center gap-3 border-b border-white/10 px-4 pb-3 pt-[max(14px,env(safe-area-inset-top))]">
        <button onClick={() => { setSelected(null); setStreamUrl(""); }} className="flex h-9 w-9 items-center justify-center rounded-full bg-white/10"><i className="fa-solid fa-arrow-left" /></button>
        <div className="min-w-0 flex-1"><h2 className="truncate text-sm font-bold">{selected.book_title}</h2><p className="text-[10px] text-white/45">{episodes.length} tập</p></div>
        {selected.book_pic && <img src={selected.book_pic} alt="" className="h-10 w-8 rounded object-cover" />}
      </div>
      <div className="flex-1 overflow-y-auto p-4">
        {streamUrl && <div className="mx-auto mb-5 max-w-3xl overflow-hidden rounded-xl bg-black"><div className="flex items-center justify-between px-3 py-2 text-xs"><b>Đang phát · Tập {streamEpisode}</b><button onClick={() => { setStreamUrl(""); setPlayerError(""); }} className="text-white/50">Đóng video</button></div><video ref={videoRef} controls playsInline autoPlay className="aspect-video w-full bg-black" /></div>}
        {streamLoading && <p className="mb-4 text-center text-xs text-white/55">Đang lấy đường dẫn phát tập {streamEpisode}...</p>}
        {playerError && <p className="mb-4 rounded-xl border border-[#fe2c55]/25 bg-[#fe2c55]/10 p-3 text-xs text-white/80">{playerError}</p>}
        <div className="mb-3 flex items-center justify-between"><h3 className="font-bold">Danh sách tập</h3><span className="text-[11px] text-white/40">{episodes.length} tập</span></div>
        {episodesLoading ? <div className="grid grid-cols-4 gap-2">{Array.from({ length: 12 }).map((_, i) => <div key={i} className="h-11 animate-pulse rounded-lg bg-white/10" />)}</div> :
          <div className="grid grid-cols-4 gap-2 sm:grid-cols-6 md:grid-cols-8">{episodes.map(ep => <button key={ep.episode} onClick={() => void playEpisode(ep)} className={"min-h-11 rounded-lg border text-xs font-semibold " + (streamEpisode === ep.episode ? "border-[#fe2c55] bg-[#fe2c55]/20 text-white" : "border-white/10 bg-white/5 text-white/75")}>Tập {ep.episode}</button>)}</div>}
        {!episodesLoading && !episodes.length && !error && <p className="text-xs text-white/40">Không có dữ liệu tập.</p>}
      </div>
    </div>}
  </main>;
}
