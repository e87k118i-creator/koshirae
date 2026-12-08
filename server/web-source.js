// Fetch only verified public article hosts. Never follow arbitrary redirects or
// forward authentication headers to an article server.
export function noteArticleUrl(value) {
  const url = new URL(value);
  if (url.protocol !== 'https:' || url.hostname !== 'note.com' || url.port ||
      url.username || url.password || !/^\/[A-Za-z0-9_-]+\/n\/n[a-f0-9]+$/.test(url.pathname)) return null;
  url.search = '';
  url.hash = '';
  return url.href;
}
function decodeEntities(text) {
  return text.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi, (_, code) => {
    if (code[0] === '#') {
      const n = code[1].toLowerCase() === 'x' ? parseInt(code.slice(2),16) : Number(code.slice(1));
      return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : '';
    }
    return ({amp:'&',lt:'<',gt:'>',quot:'"',apos:"'",nbsp:' '})[code.toLowerCase()];
  });
}
export function extractNoteText(html) {
  const clean = html.replace(/<!--[^]*?-->/g,'').replace(/<(script|style|noscript)\b[^>]*>[^]*?<\/\1\s*>/gi,'');
  const start = /<div\b[^>]*\bid=["']note-body["'][^>]*>/i.exec(clean);
  if (!start) throw Error('本文を取得できませんでした。本文の貼り付けか画像取り込みをお使いください');
  const tail = clean.slice(start.index + start[0].length);
  const tags = /<\/?div\b[^>]*>/gi;
  let depth = 1, end = -1;
  for (const tag of tail.matchAll(tags)) {
    depth += /^<\//.test(tag[0]) ? -1 : 1;
    if (!depth) { end = tag.index; break; }
  }
  if (end < 0) throw Error('記事の本文構造を確認できませんでした');
  const text = decodeEntities(tail.slice(0,end)
    .replace(/<(?:br|\/p|\/h[1-6]|\/li|\/blockquote|\/div)\b[^>]*>/gi,'\n')
    .replace(/<[^>]*>/g,''))
    .replace(/[\t \u00a0]+/g,' ').replace(/\n\s*\n/g,'\n').trim();
  if (text.length < 80) throw Error('公開本文が不足しています。本文の貼り付けか画像取り込みをお使いください');
  if (text.length > 26000) throw Error('記事が長すぎます。必要なレシピ部分を本文欄に貼り付けてください');
  return text;
}
export async function fetchNoteText(value, fetcher = fetch) {
  const url = noteArticleUrl(value);
  if (!url) throw Error('対応していない記事URLです');
  const result = await fetcher(url, {
    redirect:'error', credentials:'omit',
    headers:{Accept:'text/html'}, signal:AbortSignal.timeout(10000),
  });
  if (!result.ok || !result.headers.get('content-type')?.includes('text/html'))
    throw Error('記事を取得できませんでした。本文の貼り付けか画像取り込みをお使いください');
  const reader = result.body?.getReader();
  if (!reader) throw Error('記事の本文がありません');
  const chunks = []; let size = 0;
  try {
    for (;;) {
      const {done,value} = await reader.read();
      if (done) break;
      size += value.length;
      if (size > 2 * 1024 * 1024) throw Error('記事の容量が大きすぎます');
      chunks.push(value);
    }
  } finally { await reader.cancel(); }
  const bytes = new Uint8Array(size); let offset = 0;
  for (const chunk of chunks) {bytes.set(chunk,offset);offset += chunk.length;}
  return extractNoteText(new TextDecoder().decode(bytes));
}
