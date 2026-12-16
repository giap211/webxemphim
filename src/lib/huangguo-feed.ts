import { ensureDatabase, getPool } from "@/lib/db";
type Item = Record<string, any>;
const SITE = "https://huangguoai.io";
const WORKER = "https://huangguo-parser.13681235735.workers.dev";
const CATEGORIES = ["recommend", "ai-duanju", "ai-manju", "ai-huanlian", "ai-mogai"];
const PAGE_SIZE = 40;
const REQUEST_LIMIT = 5;
function unwrapItems(payload:any):Item[] {
  const data=payload?.data??payload;
  if(Array.isArray(data?.items))return data.items;
  if(Array.isArray(data?.list))return data.list;
  return Array.isArray(data)?data:[];
}
function idOf(item:Item){return String(item.id??item.video_id??item.vod_id??"").trim()}
function titleOf(item:Item){return String(item.title??item.name??item.vod_name??"").replace(/<[^>]*>/g," ").replace(/\s+/g," ").trim()}
function coverOf(item:Item){
  const raw=String(item.cover??item.cover_url??item.poster??item.vod_pic??"").trim();
  if(!raw)return "";
  const absolute=raw.startsWith("//")?"https:"+raw:raw.startsWith("/")?SITE+raw:raw;
  return /^https:\/\//i.test(absolute)?WORKER+"/media?url="+encodeURIComponent(absolute):"";
}
function countOf(item:Item){
  const count=Number(item.episode_count??item.total_episodes??item.episodes_count??1);
  return Number.isFinite(count)?Math.max(1,Math.min(2000,Math.floor(count))):1;
}
async function fetchJson(path:string){
  const response=await fetch(SITE+path,{headers:{
    "Accept":"application/json, text/plain, */*",
    "User-Agent":"Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120 Safari/537.36",
    "Referer":SITE+"/"
  },cache:"no-store",signal:AbortSignal.timeout(18000)});
  if(!response.ok)throw new Error("Huangguo HTTP "+response.status+" at "+path);
  return response.json();
}
export async function syncHuangguoFeed(force=false){
  await ensureDatabase();
  const db=getPool(),lockClient=await db.connect();
  const lock=await lockClient.query("SELECT pg_try_advisory_lock(72420261215) AS locked");
  if(!lock.rows[0]?.locked){lockClient.release();return}
  let successfulCategories=0,upserts=0;
  try{
    const state=await db.query("SELECT synced_at FROM source_sync_state WHERE source='huangguo_all_categories_v1'");
    if(!force&&state.rows[0]&&Date.now()-new Date(state.rows[0].synced_at).getTime()<30*60*1000)return;
    const creator=await db.query("INSERT INTO users(username,avatar,bio) VALUES('huangguo_official','https://placehold.co/100x100/25252b/ffffff?text=HG','Phim ngắn từ Huangguo') ON CONFLICT(username) DO UPDATE SET bio=EXCLUDED.bio RETURNING id");
    const creatorId=creator.rows[0].id;
    const page=(Math.floor(Date.now()/(30*60*1000))%12)+1;
    const catalogs:Array<{category:string;items:Item[]}>=[];
    for(const category of CATEGORIES){
      try{
        const payload=await fetchJson("/api/videos/category/"+encodeURIComponent(category)+"?page="+page+"&size="+PAGE_SIZE+"&sort=latest");
        catalogs.push({category,items:unwrapItems(payload)});successfulCategories++;
      }catch(error){console.error("Huangguo category",category,error)}
    }
    const unique=new Map<string,{item:Item;category:string}>();
    for(const catalog of catalogs)for(const item of catalog.items){
      const id=idOf(item),title=titleOf(item);
      if(id&&title&&!unique.has(id))unique.set(id,{item,category:catalog.category});
    }
    for(const {item,category} of unique.values()){
      const id=idOf(item),bookId="hg-"+id,title=titleOf(item).slice(0,240),count=countOf(item),cover=coverOf(item);
      const description=String(item.description??item.desc??item.vod_desc??"").replace(/<[^>]*>/g," ").replace(/\s+/g," ").trim().slice(0,230);
      const remarks=String(item.vod_remarks??"").trim();
      const text=[title,description,remarks,count+" tập"].filter(Boolean).join(" · ").slice(0,500);
      await db.query(
        "INSERT INTO reelshort_books(book_id,filtered_title,book_title,book_pic,special_desc,chapter_count,shelf_name,synced_at) VALUES($1,'huangguo',$2,$3,$4,$5,$6,NOW()) ON CONFLICT(book_id) DO UPDATE SET book_title=EXCLUDED.book_title,book_pic=COALESCE(EXCLUDED.book_pic,reelshort_books.book_pic),special_desc=EXCLUDED.special_desc,chapter_count=GREATEST(EXCLUDED.chapter_count,reelshort_books.chapter_count),shelf_name=EXCLUDED.shelf_name,synced_at=NOW()",
        [bookId,title,cover||null,description,count,category]
      );
      await db.query("INSERT INTO reelshort_episodes(book_id,episode,chapter_id,chapter_name) VALUES($1,1,'1','Tập 1') ON CONFLICT(book_id,episode) DO NOTHING",[bookId]);
      const result=await db.query(
        "INSERT INTO videos(creator_id,description,music,reelshort_book_id,reelshort_episode,reelshort_chapter_id,reelshort_filtered_title,reelshort_cover_url,created_at) VALUES($1::uuid,$2,$3,$4,1,'1','huangguo',$5,NOW()) ON CONFLICT (reelshort_book_id,reelshort_episode) WHERE reelshort_book_id IS NOT NULL DO UPDATE SET description=EXCLUDED.description,reelshort_cover_url=COALESCE(EXCLUDED.reelshort_cover_url,videos.reelshort_cover_url),music=EXCLUDED.music RETURNING id",
        [creatorId,text,"Huangguo · "+count+" tập",bookId,cover||null]
      );
      upserts+=result.rowCount||0;
    }
    await db.query("INSERT INTO source_sync_state(source,synced_at) VALUES('huangguo_all_categories_v1',CASE WHEN $1::int>0 THEN NOW() ELSE NOW()-INTERVAL '29 minutes' END) ON CONFLICT(source) DO UPDATE SET synced_at=EXCLUDED.synced_at",[successfulCategories]);
    console.info("Huangguo sync",{categories:successfulCategories,series:unique.size,upserts,page,requests:successfulCategories,requestLimit:REQUEST_LIMIT});
  }finally{try{await lockClient.query("SELECT pg_advisory_unlock(72420261215)")}finally{lockClient.release()}}
}
