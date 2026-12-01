"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Tv, VolumeX, Volume2, Search, Plus, House, Users, MessageCircle, UserRound, Heart, Bookmark, Share2, Music2, Check, X, Send, Play, Copy } from "lucide-react";

type Comment = { user: string; text: string; time: string };
type Video = { id:string; ytId:string; username:string; avatar:string; description:string; music:string; likes:number; isLiked:boolean; isBookmarked:boolean; isFollowing:boolean; comments:Comment[] };
declare global { interface Window { YT?: any; onYouTubeIframeAPIReady?: () => void } }

const initialVideos: Video[] = [
 {id:"vid-1",ytId:"aqz-KE-bpKQ",username:"@hoathinh_3d",avatar:"https://placehold.co/100x100/fe2c55/ffffff?text=3D",description:"Khoảnh khắc chú thỏ khổng lồ siêu đáng yêu trong khu rừng phép thuật 🐰✨ #animation #3d #shorts #fyp",music:"Âm thanh gốc - Hoạt Hình 3D Studio",likes:124500,isLiked:false,isBookmarked:false,isFollowing:false,comments:[{user:"minh_anh99",text:"Đồ họa mượt thật sự luôn á 😍",time:"2 giờ trước"},{user:"hoang_nam",text:"Tuổi thơ ùa về, xem lại vẫn thấy cuốn!",time:"5 giờ trước"}]},
 {id:"vid-2",ytId:"LXb3EKWsInQ",username:"@khampha_thiennhien",avatar:"https://placehold.co/100x100/10b981/ffffff?text=TN",description:"Vẻ đẹp kỳ vĩ của rừng nhiệt đới Costa Rica qua ống kính 4K sắc nét 🌿🦜 #nature #travel #vietnam #chill",music:"Nhạc nền thư giãn - Nature Sounds Official",likes:89200,isLiked:true,isBookmarked:false,isFollowing:true,comments:[{user:"linh_chi",text:"Màu xanh nhìn mát cả mắt luôn 🍃",time:"1 ngày trước"},{user:"tuan_kiet",text:"Ước gì được đặt chân tới đây một lần!",time:"2 ngày trước"}]},
 {id:"vid-3",ytId:"jNQXAC9IVRw",username:"@lichsu_youtube",avatar:"https://placehold.co/100x100/3b82f6/ffffff?text=YT",description:"Huyền thoại video đầu tiên được đăng tải lên YouTube năm 2005! Bạn đã xem chưa? 🐘🎬 #history #throwback #viral",music:"Original Sound - Jawed Karim (2005)",likes:452000,isLiked:false,isBookmarked:true,isFollowing:false,comments:[{user:"genz_hanoi",text:"Di sản của nhân loại đây rồi haha 😂",time:"3 giờ trước"}]},
 {id:"vid-4",ytId:"ysz5S6PUM-U",username:"@chill_vibes_vn",avatar:"https://placehold.co/100x100/8b5cf6/ffffff?text=CV",description:"Góc nhìn nghệ thuật giúp bạn xả stress sau một ngày dài làm việc mệt mỏi 🌌🎧 #lofi #relax #xuhuong",music:"Lofi Beats to Relax - Chill Vibes VN",likes:34800,isLiked:false,isBookmarked:false,isFollowing:true,comments:[{user:"thao_vy",text:"Nghe nhạc này dễ ngủ cực kỳ!",time:"15 phút trước"}]},
 {id:"vid-5",ytId:"ScMzIvxBSi4",username:"@sangtao_so",avatar:"https://placehold.co/100x100/f59e0b/ffffff?text=ST",description:"Hiệu ứng chuyển động tối giản nhưng cực kỳ hút mắt cho dân thiết kế 🎨🔥 #design #motion #creative",music:"Nhạc nền Trending - Sáng Tạo Số",likes:19600,isLiked:false,isBookmarked:false,isFollowing:false,comments:[]}
];
const fmt=(n:number)=>n>=1e6?(n/1e6).toFixed(1).replace(/\.0$/,"")+"M":n>=1e3?(n/1e3).toFixed(1).replace(/\.0$/,"")+"K":String(n);

export default function HomePage(){
 const [videos,setVideos]=useState(initialVideos),[tab,setTab]=useState<"foryou"|"following">("foryou"),[muted,setMuted]=useState(true),[active,setActive]=useState(0),[ready,setReady]=useState(false),[commentId,setCommentId]=useState<string|null>(null),[addOpen,setAddOpen]=useState(false),[ytUrl,setYtUrl]=useState(""),[desc,setDesc]=useState(""),[commentText,setCommentText]=useState(""),[toast,setToast]=useState(""),[nav,setNav]=useState("home");
 const players=useRef<Record<number,any>>({}),feed=useRef<HTMLDivElement>(null),observer=useRef<IntersectionObserver|null>(null),tapTimer=useRef<any>(null),touch=useRef<{time:number,x:number,y:number}|null>(null);
 const list=tab==="following"?(videos.filter(v=>v.isFollowing).length?videos.filter(v=>v.isFollowing):videos):videos;
 const notify=(s:string)=>setToast(s);
 useEffect(()=>{if(!toast)return;const t=setTimeout(()=>setToast(""),2200);return()=>clearTimeout(t)},[toast]);
 const initPlayers=useCallback(()=>{
  if(!window.YT?.Player)return;
  list.forEach((v,i)=>{
   const el=document.getElementById("yt-player-"+i);if(!el||players.current[i])return;
   players.current[i]=new window.YT.Player(el,{videoId:v.ytId,playerVars:{autoplay:i===0?1:0,controls:0,disablekb:1,fs:0,iv_load_policy:3,loop:1,playlist:v.ytId,modestbranding:1,playsinline:1,rel:0,mute:muted?1:0},events:{onReady:(e:any)=>{muted?e.target.mute():e.target.unMute();if(i===active)e.target.playVideo()},onStateChange:(e:any)=>{if(e.data===0)e.target.playVideo()}}});
  });
 },[list,muted,active]);
 useEffect(()=>{const script=document.createElement("script");script.src="https://www.youtube.com/iframe_api";script.async=true;const old=window.onYouTubeIframeAPIReady;window.onYouTubeIframeAPIReady=()=>{setReady(true);old?.()};document.head.appendChild(script);if(window.YT?.Player)setReady(true);return()=>{Object.values(players.current).forEach(p=>{try{p.destroy()}catch{}});players.current={};script.remove()}},[]);
 useEffect(()=>{if(ready){initPlayers();const t=setTimeout(initPlayers,500);return()=>clearTimeout(t)}},[ready,initPlayers]);
 useEffect(()=>{Object.values(players.current).forEach(p=>{try{p.destroy()}catch{}});players.current={};if(ready){const t=setTimeout(initPlayers,250);return()=>clearTimeout(t)}},[tab]);
 useEffect(()=>{if(!feed.current)return;observer.current?.disconnect();observer.current=new IntersectionObserver(entries=>entries.forEach(e=>{const i=Number((e.target as HTMLElement).dataset.index),p=players.current[i];if(e.isIntersecting&&e.intersectionRatio>=.65){setActive(i);if(p){muted?p.mute():p.unMute();p.playVideo()}}else p?.pauseVideo()}),{root:feed.current,threshold:.65});feed.current.querySelectorAll(".video-item").forEach(el=>observer.current?.observe(el));return()=>observer.current?.disconnect()},[list.length,ready,tab]);
 useEffect(()=>{Object.values(players.current).forEach(p=>{try{muted?p.mute():p.unMute()}catch{}})},[muted]);
 const update=(id:string,fn:(v:Video)=>Video)=>setVideos(old=>old.map(v=>v.id===id?fn(v):v));
 const like=(id:string)=>update(id,v=>({...v,isLiked:!v.isLiked,likes:v.likes+(v.isLiked?-1:1)}));
 const follow=(id:string)=>{const v=videos.find(x=>x.id===id);if(!v)return;update(id,x=>({...x,isFollowing:!x.isFollowing}));notify(v.isFollowing?"Đã bỏ follow":"Đã follow "+v.username)};
 const bookmark=(id:string)=>{const v=videos.find(x=>x.id===id);if(!v)return;update(id,x=>({...x,isBookmarked:!x.isBookmarked}));notify(v.isBookmarked?"Đã xóa khỏi mục Yêu thích":"Đã lưu vào mục Yêu thích")};
 const singleTap=(i:number)=>{if(tapTimer.current){clearTimeout(tapTimer.current);tapTimer.current=null;return}tapTimer.current=setTimeout(()=>{tapTimer.current=null;const p=players.current[i];if(!p)return;const state=p.getPlayerState();if(state===1){p.pauseVideo()}else p.playVideo();const el=document.getElementById("playIndicator-"+i);el?.classList.toggle("hidden",state!==1);},220)};
 const doubleTap=(id:string,e:React.MouseEvent<HTMLDivElement>)=>{if(tapTimer.current){clearTimeout(tapTimer.current);tapTimer.current=null}const rect=e.currentTarget.parentElement!.getBoundingClientRect(),heart=document.createElement("i");heart.className="fa-solid fa-heart floating-heart text-7xl";heart.style.left=(e.clientX-rect.left)+"px";heart.style.top=(e.clientY-rect.top)+"px";e.currentTarget.parentElement!.appendChild(heart);setTimeout(()=>heart.remove(),950);if(!videos.find(v=>v.id===id)?.isLiked)like(id)};
 const addVideo=(e:React.FormEvent)=>{e.preventDefault();const m=ytUrl.match(/(?:youtube\.com\/(?:[^/]+\/.+\/|(?:v|e(?:mbed)?|shorts)\/|.*[?&]v=)|youtu\.be\/)([^"&?/\s]{11})/);if(!m){notify("Link YouTube không hợp lệ! Vui lòng kiểm tra lại.");return}const v:Video={id:"vid-"+Date.now(),ytId:m[1],username:"@nguoidung_moi",avatar:"https://placehold.co/100x100/fe2c55/ffffff?text=ME",description:desc||"Video mới được thêm từ YouTube Shorts 🎬✨ #shorts #xuhuong",music:"Âm thanh gốc - Người Dùng Mới",likes:1,isLiked:true,isBookmarked:false,isFollowing:true,comments:[]};setVideos(old=>[v,...old]);setTab("foryou");setYtUrl("");setDesc("");setAddOpen(false);notify("Đã thêm video thành công!");setTimeout(()=>feed.current?.scrollTo({top:0,behavior:"smooth"}),100)};
 const share=async(ytId:string)=>{try{await navigator.clipboard.writeText("https://www.youtube.com/shorts/"+ytId);notify("Đã sao chép liên kết video!")}catch{notify("Không thể sao chép liên kết")}};
 const addComment=(e:React.FormEvent)=>{e.preventDefault();if(!commentId||!commentText.trim())return;update(commentId,v=>({...v,comments:[{user:"ban_than_thien",text:commentText.trim(),time:"Vừa xong"},...v.comments]}));setCommentText("")};
 return <div className="app-container" id="appContainer">
  <header className="top-bar">
   <button className="top-icon" onClick={()=>notify("Tính năng LIVE đang được phát triển!")}><Tv size={16}/></button>
   <div className="top-tabs"><button className={tab==="following"?"chosen":""} onClick={()=>{setTab("following");feed.current?.scrollTo(0,0)}}>Đang Follow<span className="tab-line"/></button><i>|</i><button className={tab==="foryou"?"chosen":""} onClick={()=>{setTab("foryou");feed.current?.scrollTo(0,0)}}>Dành cho bạn<span className="tab-line"/></button></div>
   <div className="top-actions"><button className="top-icon mute-icon" onClick={()=>setMuted(v=>!v)}>{muted?<VolumeX size={16}/>:<Volume2 size={16}/>}</button><button className="top-icon" onClick={()=>setAddOpen(true)}><Search size={16}/></button></div>
  </header>
  {muted&&<button className="unmute-banner" onClick={()=>setMuted(false)}><Volume2 size={14}/>Chạm để bật âm thanh</button>}
  <main id="videoFeed" className="video-feed" ref={feed}>
   {list.map((v,i)=><section className="video-item" key={v.id} data-index={i}>
    <div className="yt-wrapper"><div id={"yt-player-"+i}/></div>
    <div className="touch-layer" onClick={()=>singleTap(i)} onDoubleClick={e=>doubleTap(v.id,e)}/>
    <div id={"playIndicator-"+i} className="play-pause-badge hidden"><Play fill="white" size={25}/></div>
    <div className="gradient-bottom"/>
    <div className="right-tools">
     <div className="avatar-wrap"><img src={v.avatar} onError={e=>{(e.currentTarget as HTMLImageElement).src="https://placehold.co/100x100/333333/ffffff?text=U"}}/><button className={v.isFollowing?"follow-dot followed":"follow-dot"} onClick={()=>follow(v.id)}>{v.isFollowing?<Check size={11}/>:<Plus size={12}/>}</button></div>
     <button className="video-action" onClick={()=>like(v.id)}><Heart className={v.isLiked?"liked":""} fill={v.isLiked?"currentColor":"none"} size={28}/><small>{fmt(v.likes)}</small></button>
     <button className="video-action" onClick={()=>setCommentId(v.id)}><MessageCircle size={27}/><small>{fmt(v.comments.length)}</small></button>
     <button className="video-action" onClick={()=>bookmark(v.id)}><Bookmark className={v.isBookmarked?"saved":""} fill={v.isBookmarked?"currentColor":"none"} size={25}/><small>Lưu</small></button>
     <button className="video-action" onClick={()=>share(v.ytId)}><Share2 size={25}/><small>Chia sẻ</small></button>
     <div className="disc-spin"><img src={v.avatar}/></div>
    </div>
    <div className="video-caption"><b>{v.username} <span>●</span></b><p>{v.description}</p><div className="music-line"><Music2 size={12}/><div className="marquee-container"><span className="marquee-text">{v.music}　•　{v.music}</span></div></div></div>
   </section>)}
  </main>
  <nav className="bottom-nav">
   <button className={nav==="home"?"active":""} onClick={()=>{setNav("home");feed.current?.scrollTo({top:0,behavior:"smooth"})}}><House/><span>Trang chủ</span></button>
   <button className={nav==="friends"?"active":""} onClick={()=>{setNav("friends");notify("Danh sách Bạn bè đang hoạt động")}}><Users/><span>Bạn bè</span></button>
   <button className="create-nav" onClick={()=>setAddOpen(true)}><span><Plus size={19}/></span></button>
   <button className={nav==="inbox"?"active":""} onClick={()=>{setNav("inbox");notify("Bạn có 2 thông báo tương tác mới")}}><MessageCircle/><span>Hộp thư</span><i/></button>
   <button className={nav==="profile"?"active":""} onClick={()=>{setNav("profile");notify("Hồ sơ cá nhân (@ban_than_thien)")}}><UserRound/><span>Hồ sơ</span></button>
  </nav>
  {commentId&&<div className="drawer-overlay"><button className="drawer-backdrop" onClick={()=>setCommentId(null)}/><section className="comment-drawer"><div className="drawer-head"><span/><b>{videos.find(v=>v.id===commentId)?.comments.length??0} bình luận</b><button onClick={()=>setCommentId(null)}><X size={17}/></button></div><div className="comment-list">{(videos.find(v=>v.id===commentId)?.comments??[]).length===0?<div className="no-comments"><MessageCircle size={32}/><p>Chưa có bình luận nào. Hãy là người đầu tiên!</p></div>:(videos.find(v=>v.id===commentId)?.comments??[]).map((c,i)=><div className="comment-row" key={i}><img src={"https://placehold.co/60x60/27272a/ffffff?text="+c.user[0].toUpperCase()}/><div><b>@{c.user}</b><small>{c.time}</small><p>{c.text}</p></div><Heart size={15}/></div>)}</div><form className="comment-form" onSubmit={addComment}><img src="https://placehold.co/40x40/fe2c55/ffffff?text=B"/><input value={commentText} onChange={e=>setCommentText(e.target.value)} placeholder="Thêm bình luận..."/><button><Send size={15}/></button></form></section></div>}
  {addOpen&&<div className="modal-overlay"><button className="modal-backdrop" onClick={()=>setAddOpen(false)}/><section className="add-modal"><div className="modal-head"><h3><i className="fa-brands fa-youtube"/> Thêm YouTube Shorts</h3><button onClick={()=>setAddOpen(false)}><X size={16}/></button></div><p>Dán đường dẫn (URL) video YouTube Shorts hoặc video YouTube bất kỳ để phát ngay trong bảng tin.</p><form onSubmit={addVideo}><label>Link YouTube *</label><input required value={ytUrl} onChange={e=>setYtUrl(e.target.value)} placeholder="Ví dụ: https://youtube.com/shorts/..."/><label>Mô tả ngắn &amp; Hashtag</label><input value={desc} onChange={e=>setDesc(e.target.value)} placeholder="Video cực cuốn! #shorts #trending"/><div className="modal-buttons"><button type="button" onClick={()=>setAddOpen(false)}>Hủy</button><button type="submit">Đăng ngay</button></div></form></section></div>}
  {toast&&<div className="toast">{toast}</div>}
 </div>
}
