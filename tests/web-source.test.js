import test from 'node:test';
import assert from 'node:assert/strict';
import {noteArticleUrl, extractNoteText, fetchNoteText} from '../server/web-source.js';
const url='https://note.com/cook/n/n123abc';
const article='<div id="note-body"><p>'+ '材料と手順を確認します。'.repeat(10) +'</p><div>塩&amp;油<br>炒める</div></div><footer>OUTSIDE</footer>';
test('only exact public note article URLs may be fetched',()=>{
 for(const x of ['https://note.com.evil.com/cook/n/n123abc','https://localhost/cook/n/n123abc','https://127.0.0.1/cook/n/n123abc','https://user:pass@note.com/cook/n/n123abc','https://note.com/api/x','https://note.com:444/cook/n/n123abc']) assert.equal(noteArticleUrl(x),null);
 assert.equal(noteArticleUrl(url+'?tracking=1#x'),url);
});
test('extracts nested public body and excludes scripts, markup and navigation',()=>{
 const text=extractNoteText(article.replace('<p>','<script>SECRET</script><p>'));
 assert.ok(text.includes('塩&油\n炒める'));
 assert.ok(!text.includes('SECRET') && !text.includes('OUTSIDE'));
 assert.throws(()=>extractNoteText('<main>not an article</main>'));
 assert.throws(()=>extractNoteText('<div id="note-body">short</div>'));
 assert.throws(()=>extractNoteText('<div id="note-body">'+'x'.repeat(26001)+'</div>'));
});
test('article retrieval never forwards keys or follows redirects and caps responses',async()=>{
 const text=await fetchNoteText(url,async(target,options)=>{
 assert.equal(target,url);assert.equal(options.redirect,'error');assert.equal(options.credentials,'omit');
 assert.deepEqual(options.headers,{Accept:'text/html'});
 return new Response(article,{headers:{'content-type':'text/html'}});
 }); assert.ok(text.includes('塩'));
 for(const response of [new Response('',{status:403}), new Response('{}',{headers:{'content-type':'application/json'}}),new Response('x'.repeat(2*1024*1024+1),{headers:{'content-type':'text/html'}})])
 await assert.rejects(fetchNoteText(url,async()=>response));
});
