import { NextRequest, NextResponse } from "next/server";
import { ensureDatabase, getPool } from "@/lib/db";
export const runtime="nodejs";
const SITE="https://huangguoai.io";
const WORKER="https://huangguo-parser.13681235735.workers.dev";
function clean(value:unknown){return String(value??"").replace(/<[^>]*>/g," ").replace(/\s+/g," ").trim()}
function unwrap(payload:any){return payload?.data??payload}
export async function GET(request:NextRequest){
  const mode=request.nextUrl.searchParams.get("mode"),bookId=String(request.nextUrl.searchParams.get("id")||"");
  if(mode!=="episodes"||!/^hg-[A-Za-z0-9_-]{1,120}$/.test(bookId))return NextResponse.json({error:"Yêu cầu Huangguo không hợp lệ."},{status:400});
  const sourceId=bookId.slice(3);
  try{
    await ensureDatabase();
    const response=await fetch(SITE+"/api/videos/"+encodeURIComponent(sourceId),{headers:{
      "Accept":"application/json, text/plain, */*",
      "User-Agent":"Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120 Safari/537.36",
      "Referer":SITE+"/"
    },cache:"no-store",signal:AbortSignal.timeout(18000)});
    if(!response.ok)throw new Error("Huangguo detail HTTP "+response.status);
    const item=unwrap(await response.json());
    if(!item||!(item.id||item.video_id))throw new Error("Huangguo không trả về thông tin bộ phim.");
    const title=clean(item.title||item.name||item.vod_name||"Phim Huangguo").slice(0,240);
    const countValue=Number(item.episode_count||item.total_episodes||item.episodes_count||item.episodes?.length||1);
    const count=Math.max(1,Math.min(2000,Number.isFinite(countValue)?Math.floor(countValue):1));
    const rawCover=String(item.cover||item.cover_url||item.poster||"");
    const coverUrl=rawCover.startsWith("//")?"https:"+rawCover:rawCover.startsWith("/")?SITE+rawCover:rawCover;
    const cover=/^https:\/\//i.test(coverUrl)?WORKER+"/media?url="+encodeURIComponent(coverUrl):"";
    const rawEpisodes=Array.isArray(item.episodes)?item.episodes:[];
    const episodes=rawEpisodes.length?rawEpisodes.map((ep:any,index:number)=>{
      const n=Number(ep.ep_num||ep.episode||ep.episode_no||ep.number||index+1);
      return {number:Number.isInteger(n)&&n>0?n:index+1,chapterId:String(ep.id||ep.chapter_id||ep.episode_id||ep.ep_num||index+1),title:clean(ep.title||ep.name||("Tập "+(Number.isInteger(n)&&n>0?n:index+1))).slice(0,160)};
    }):Array.from({length:count},(_,index)=>({number:index+1,chapterId:String(index+1),title:"Tập "+(index+1)}));
    const db=getPool(),creator=await db.query("SELECT id FROM users WHERE username='huangguo_official' LIMIT 1");
    if(!creator.rows[0])throw new Error("Chưa khởi tạo tài khoản nguồn Huangguo.");
    await db.query("INSERT INTO reelshort_books(book_id,filtered_title,book_title,book_pic,special_desc,chapter_count,shelf_name,synced_at) VALUES($1,'huangguo',$2,$3,$4,$5,'huangguo',NOW()) ON CONFLICT(book_id) DO UPDATE SET book_title=EXCLUDED.book_title,book_pic=COALESCE(EXCLUDED.book_pic,reelshort_books.book_pic),special_desc=EXCLUDED.special_desc,chapter_count=GREATEST(EXCLUDED.chapter_count,reelshort_books.chapter_count),synced_at=NOW()",[bookId,title,cover||null,clean(item.description||item.desc).slice(0,1000),episodes.length]);
    for(const ep of episodes){
      await db.query("INSERT INTO reelshort_episodes(book_id,episode,chapter_id,chapter_name) VALUES($1,$2,$3,$4) ON CONFLICT(book_id,episode) DO UPDATE SET chapter_id=EXCLUDED.chapter_id,chapter_name=EXCLUDED.chapter_name",[bookId,ep.number,ep.chapterId,ep.title]);
      await db.query("INSERT INTO videos(creator_id,description,music,reelshort_book_id,reelshort_episode,reelshort_chapter_id,reelshort_filtered_title,reelshort_cover_url,created_at) VALUES($1::uuid,$2,$3,$4,$5,$6,'huangguo',$7,NOW()-(($8::int-$5::int)*INTERVAL '1 second')) ON CONFLICT (reelshort_book_id,reelshort_episode) WHERE reelshort_book_id IS NOT NULL DO UPDATE SET description=EXCLUDED.description,reelshort_chapter_id=EXCLUDED.reelshort_chapter_id,reelshort_cover_url=COALESCE(EXCLUDED.reelshort_cover_url,videos.reelshort_cover_url),music=EXCLUDED.music",[creator.rows[0].id,(title+" · "+ep.title).slice(0,500),"Huangguo · "+episodes.length+" tập",bookId,ep.number,ep.chapterId,cover||null,episodes.length]);
    }
    return NextResponse.json({ok:true,bookId,title,episodeCount:episodes.length});
  }catch(error){
    console.error("huangguo/episodes",error);
    return NextResponse.json({error:error instanceof Error?error.message:"Không thể tải danh sách tập Huangguo."},{status:502});
  }
}
