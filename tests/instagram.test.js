import test from 'node:test';
import assert from 'node:assert/strict';
import {instagramPostUrl,instagramMediaUrl,extractInstagramMetadata,fetchInstagramSource} from '../server/instagram-source.js';
import {createAIHandler} from '../server/ai-handler.js';
const url='https://www.instagram.com/reel/Recipe_123/';
const caption='材料：トマト2個、塩少々。トマトを切って鍋で煮込みます。'.repeat(4);
const video='https://scontent.cdninstagram.com/clip.mp4?sig=fixture';
const html=(extra='')=>`<meta property="og:url" content="${url}"><meta content="${caption}" property="og:description">${extra}`;
const mp4=()=>new Uint8Array([0,0,0,16,102,116,121,112,105,115,111,109,0,0,0,0]);
test('Instagram URL allowlist strips tracking and refuses unsupported/private routes',()=>{
 assert.equal(instagramPostUrl('https://instagram.com/reel/Recipe_123?igsh=x#y'),url);
 for(const u of ['https://instagram.com.evil.com/reel/x','https://127.0.0.1/reel/x'])assert.equal(instagramPostUrl(u),null);
 for(const u of ['https://www.instagram.com/stories/person/123/','https://user:pass@instagram.com/reel/x/','https://instagram.com:444/reel/x/','https://instagram.com/accounts/login/'])assert.throws(()=>instagramPostUrl(u));
 for(const u of ['http://scontent.cdninstagram.com/clip.mp4','https://evil.com/clip.mp4','https://cdninstagram.com.evil.com/clip.mp4','https://scontent.cdninstagram.com:444/clip.mp4','https://scontent.cdninstagram.com/anything'])assert.equal(instagramMediaUrl(u),null);
 assert.equal(instagramMediaUrl(video),video);
});
test('metadata must identify the requested post; ignores script, comments and missing captions',()=>{
 assert.equal(extractInstagramMetadata(html(),url).text,caption);
 assert.throws(()=>extractInstagramMetadata(html().replace('Recipe_123','Other'),url));
 assert.throws(()=>extractInstagramMetadata('<html>Log in to Instagram</html>',url));
 assert.throws(()=>extractInstagramMetadata('<script>'+html()+'</script>',url));
 assert.throws(()=>extractInstagramMetadata('<!--'+html()+'-->',url));
 assert.equal(extractInstagramMetadata(html().replace(caption,'Instagram'),url).text,'');
});
test('bounded anonymous fetching uses caption only if video is inaccessible',async()=>{
 const calls=[];
 const source=await fetchInstagramSource(url,async(target,options)=>{
  calls.push(target);assert.deepEqual(options.headers,{Accept:target===url?'text/html':'video/mp4'});
  assert.equal(options.redirect,'error');assert.equal(options.credentials,'omit');
  return target===url?new Response(html(`<meta property="og:video" content="${video}">`),{headers:{'content-type':'text/html'}}):new Response('',{status:403});
 });
 assert.equal(source.text,caption);assert.equal(source.video,null);assert.equal(calls.length,2);
 await assert.rejects(fetchInstagramSource(url,async()=>new Response('x'.repeat(2*1024*1024+1),{headers:{'content-type':'text/html'}})));
});
test('video must be MP4 and fit remaining budget; oversized response is not sent to AI',async()=>{
 const get=bytes=>async target=>target===url?new Response(html(`<meta property="og:video" content="${video}">`),{headers:{'content-type':'text/html'}}):new Response(bytes,{headers:{'content-type':'video/mp4'}});
 assert.equal((await fetchInstagramSource(url,get(mp4()),32)).video.type,'video/mp4');
 assert.equal((await fetchInstagramSource(url,get(mp4()),8)).video,null);
 assert.equal((await fetchInstagramSource(url,get(new Uint8Array(32)),32)).video,null);
});
const fixture={title:'トマト煮',ingredients:[{name:'トマト',amount:2,unit:'個',original:'2個',evidence:'トマト2個'}],steps:[{text:'煮込む',evidence:'煮込みます'}],warnings:[]};
const input={requestId:'11111111-1111-4111-8111-111111111111',environment:'preview',consent:true,url,text:'',files:[]};
test('uploaded recording bypasses Instagram retrieval in production and sends video bytes', async()=>{
 let providerCalls=0;
 const handler=createAIHandler({env:k=>({SUPABASE_URL:'https://db.invalid',SUPABASE_SERVICE_ROLE_KEY:'SERVER_SECRET',KOSHIRAE_GEMINI_API_KEY:'AI_SECRET',KOSHIRAE_AI_ENABLED:'true'})[k],fetcher:async(target,options)=>{
  if(target.endsWith('/user'))return Response.json({id:'owner'});
  if(target.endsWith('/reserve_ai_request_v2'))return Response.json('accepted');
  if(target.endsWith('/finish_ai_request')){assert.equal(JSON.parse(options.body).p_succeeded,true);return Response.json(true);}
  assert.match(target,/:generateContent$/);providerCalls++;
  const parts=JSON.parse(options.body).contents[0].parts;
  assert.equal(parts.at(-1).inlineData.mimeType,'video/quicktime');
  return Response.json({status:'completed',output_text:JSON.stringify(fixture)});
 }});
 const response=await handler(new Request('https://db.invalid/function',{method:'POST',headers:{Authorization:'Bearer fixture','Content-Type':'application/json'},body:JSON.stringify({...input,environment:'production',files:[{type:'video/quicktime',name:'recording.mov',data:Buffer.from(mp4()).toString('base64')}]})}));
 assert.equal(response.status,200);assert.equal((await response.json()).sourceMethod,'uploaded-video');assert.equal(providerCalls,1);
});
test('handler sends fetched evidence instead of unresolved Instagram URL and labels limitations',async()=>{
 for(const environment of ['production','preview']) {
 for(const mode of ['caption','video','blocked','fallback']) {
  const calls=[];
  const handler=createAIHandler({env:k=>({SUPABASE_URL:'https://db.invalid',SUPABASE_SERVICE_ROLE_KEY:'SERVER_SECRET',KOSHIRAE_GEMINI_API_KEY:'AI_SECRET',KOSHIRAE_AI_ENABLED:'true'})[k],fetcher:async(target,options)=>{
   calls.push({target,options});
   if(target.endsWith('/user'))return Response.json({id:'owner'});
   if(target.endsWith('/reserve_ai_request_v2'))return Response.json('accepted');
   if(target.endsWith('/finish_ai_request'))return Response.json(true);
   if(target===url){assert.ok(!JSON.stringify(options).includes('SECRET'));return ['blocked','fallback'].includes(mode)?new Response('',{status:403}):new Response(html(mode==='video'?`<meta property="og:video" content="${video}">`:''),{headers:{'content-type':'text/html'}});}
   if(target===video)return new Response(mp4(),{headers:{'content-type':'video/mp4'}});
   assert.match(target,/:generateContent$/);
   return Response.json({status:'completed',output_text:JSON.stringify(fixture)});
  }});
  const response=await handler(new Request('https://db.invalid/function',{method:'POST',headers:{Authorization:'Bearer fixture','Content-Type':'application/json'},body:JSON.stringify({...input,environment,text:mode==='fallback'?caption:''})}));
  const body=await response.json();const provider=calls.find(c=>c.target.includes('googleapis'));
  assert.equal(response.status,mode==='blocked'?422:200);
  assert.equal(JSON.parse(calls.find(c=>c.target.endsWith('/finish_ai_request')).options.body).p_succeeded,mode!=='blocked');
  if(mode==='blocked'){assert.equal(provider,undefined);assert.match(body.message,/AI解析は開始していません/);}
  else {
   assert.match(body.sourceMethod,/^instagram-/);assert.ok(body.draft.warnings[0].includes('Instagram'));
   const parts=JSON.parse(provider.options.body).contents[0].parts;
   assert.equal(parts.some(p=>p.inlineData?.mimeType==='video/mp4'),mode==='video');
   if(mode!=='video')assert.match(body.draft.warnings[0],/映像・音声は解析していません/);
  }
 }
 }
});

test('Facebook share resolution only follows a validated reel on the same site',async()=>{
 const share='https://www.facebook.com/share/r/Example/';
 const reel='https://www.facebook.com/reel/123456789/';
 const calls=[];
 const source=await fetchInstagramSource(share,async(target,options)=>{
  calls.push(target);
  assert.equal(options.credentials,'omit');assert.deepEqual(options.headers,{Accept:'text/html'});
  if(target===share){assert.equal(options.redirect,'manual');return new Response(null,{status:302,headers:{Location:reel+'?tracking=1'}});}
  assert.equal(target,reel);assert.equal(options.redirect,'error');
  return new Response(`<meta property="og:url" content="https://www.facebook.com/cook/videos/recipe/123456789/"><meta property="og:title" content="${caption}"><meta property="og:description" content="short">`,{headers:{'content-type':'text/html'}});
 });
 assert.equal(source.text,caption);assert.equal(source.url,reel);assert.equal(calls.length,2);
 for(const target of ['https://evil.com/reel/123/','https://www.facebook.com/accounts/login/','https://www.facebook.com/share/r/Other/']){
  let n=0;await assert.rejects(fetchInstagramSource(share,async()=>{n++;return new Response(null,{status:302,headers:{Location:target}});}));assert.equal(n,1);
 }
});
