// Only anonymous public post HTML and explicit Meta-hosted MP4 metadata.
// No cookies, login bypass, private APIs, oEmbed or third-party download services.
import { AI_MAX_BYTES } from '../src/ai.js';
export function instagramPostUrl(value) {
  let u; try {u=new URL(value);} catch {return null;}
  if (!['instagram.com','www.instagram.com'].includes(u.hostname)) return null;
  if (u.protocol!=='https:' || u.username || u.password || u.port || !/^\/(reel|p|tv)\/[A-Za-z0-9_-]+\/?$/.test(u.pathname))
    throw Error('Instagramの公開投稿・リールのURLを指定してください。プロフィールやストーリーズには対応していません');
  return 'https://www.instagram.com'+u.pathname.replace(/\/?$/,'/');
}
export function facebookPostUrl(value) {
  let u; try { u=new URL(value); } catch { return null; }
  if(!['facebook.com','www.facebook.com','m.facebook.com'].includes(u.hostname)) return null;
  if(u.protocol!=='https:'||u.username||u.password||u.port) throw Error('Invalid Facebook URL');
  if(/^\/share\/r\/[A-Za-z0-9]+\/?$/.test(u.pathname)) return 'https://www.facebook.com'+u.pathname.replace(/\/?$/,'/');
  const id=/^\/reel\/(\d+)\/?$/.exec(u.pathname)?.[1] || /^\/[^/]+\/videos\/(?:[^/]+\/)?(\d+)\/?$/.exec(u.pathname)?.[1];
  if(!id) throw Error('Facebookの公開リール・動画のURLを指定してください');
  return 'https://www.facebook.com/reel/'+id+'/';
}
export function socialPostUrl(value) { return instagramPostUrl(value)||facebookPostUrl(value); }
function decode(s) {
  return s.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi,(_,c)=>{
    if(c[0]==='#'){const n=c[1].toLowerCase()==='x'?parseInt(c.slice(2),16):Number(c.slice(1));return n>0&&n<=0x10ffff?String.fromCodePoint(n):'';}
    return {amp:'&',lt:'<',gt:'>',quot:'"',apos:"'",nbsp:' '}[c.toLowerCase()];
  });
}
export function instagramMediaUrl(value) {
  let u;try{u=new URL(value);}catch{return null;}
  return u.protocol==='https:' && !u.username && !u.password && !u.port &&
    /^(?:[a-z0-9-]+\.)+(cdninstagram\.com|fbcdn\.net)$/.test(u.hostname) && /\.mp4$/i.test(u.pathname) ? u.href : null;
}
export function extractInstagramMetadata(html, expectedUrl) {
  const metadata=new Map();
  const clean=html.replace(/<!--[^]*?-->/g,'').replace(/<(script|style|noscript)\b[^>]*>[^]*?<\/\1\s*>/gi,'');
  for(const tag of clean.matchAll(/<meta\b[^>]*>/gi)) {
    const attrs={};for(const a of tag[0].matchAll(/([\w:-]+)\s*=\s*("[^"]*"|'[^']*')/g)) attrs[a[1].toLowerCase()]=decode(a[2].slice(1,-1));
    if(attrs.property && attrs.content && !metadata.has(attrs.property.toLowerCase()))metadata.set(attrs.property.toLowerCase(),attrs.content);
  }
  let actual;try{actual=socialPostUrl(metadata.get('og:url'));}catch{}
  if(!actual || actual!==expectedUrl)throw Error('投稿本文を確認できません');
  const descriptions=[metadata.get('og:description')||''];
  if(expectedUrl.startsWith('https://www.facebook.com/')) descriptions.push(metadata.get('og:title')||'');
  const text=descriptions.sort((a,b)=>b.length-a.length)[0].trim();
  if(text.length>26000)throw Error('投稿本文が長すぎます');
  const video=instagramMediaUrl(metadata.get('og:video:secure_url')||metadata.get('og:video')||metadata.get('og:video:url'));
  return {text:text.length>=80?text:'',video};
}
async function boundedFetch(url,accept,limit,fetcher) {
  const r=await fetcher(url,{redirect:'error',credentials:'omit',headers:{Accept:accept},signal:AbortSignal.timeout(12000)});
  if(!r.ok || !r.headers.get('content-type')?.toLowerCase().startsWith(accept) || Number(r.headers.get('content-length')||0)>limit)throw Error('公開資料を取得できません');
  const reader=r.body?.getReader();if(!reader)throw Error('資料がありません');
  const chunks=[];let size=0;
  try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>limit)throw Error('資料の容量上限です');chunks.push(value);}}finally{await reader.cancel();}
  const bytes=new Uint8Array(size);let at=0;for(const chunk of chunks){bytes.set(chunk,at);at+=chunk.length;}return bytes;
}
export async function fetchInstagramSource(value, fetcher=fetch, videoBudget=AI_MAX_BYTES) {
  let url=socialPostUrl(value);if(!url)throw Error('公開投稿URLではありません');
  if(url.startsWith('https://www.facebook.com/share/r/')) {
    const redirect=await fetcher(url,{redirect:'manual',credentials:'omit',headers:{Accept:'text/html'},signal:AbortSignal.timeout(12000)});
    await redirect.body?.cancel();
    if(![301,302,303,307,308].includes(redirect.status))throw Error('共有リンクを解決できません');
    const next=facebookPostUrl(redirect.headers.get('location'));
    if(!next?.startsWith('https://www.facebook.com/reel/'))throw Error('公開リールへの転送ではありません');
    url=next;
  }
  const html=new TextDecoder().decode(await boundedFetch(url,'text/html',2*1024*1024,fetcher));
  const meta=extractInstagramMetadata(html,url);
  let video=null;
  if(meta.video && videoBudget>0) {
    try {
      const bytes=await boundedFetch(meta.video,'video/mp4',videoBudget,fetcher);
      if(bytes.length<12 || String.fromCharCode(...bytes.slice(4,8))!=='ftyp')throw Error('MP4ではありません');
      let binary='';for(let i=0;i<bytes.length;i+=8192)binary+=String.fromCharCode(...bytes.slice(i,i+8192));
      video={type:'video/mp4',name:'公開投稿動画',data:btoa(binary)};
    }catch { /* Use only the actual caption when video is unavailable. */ }
  }
  if(!meta.text && !video)throw Error('解析できる公開本文・動画がありません');
  return {text:meta.text,video,url};
}
