import test from 'node:test';
import assert from 'node:assert/strict';
import {createAIHandler} from '../server/ai-handler.js';
const draft={title:'試験',ingredients:[{name:'米',amount:1,unit:'g',original:'1g',evidence:'1g'}],steps:[{text:'混ぜる',evidence:'混ぜる'}],warnings:[]};
const env=k=>({SUPABASE_URL:'https://db.invalid',SUPABASE_SERVICE_ROLE_KEY:'secret',KOSHIRAE_GEMINI_API_KEY:'secret',KOSHIRAE_AI_ENABLED:'true'})[k];
const input={requestId:'11111111-1111-4111-8111-111111111111',environment:'production',consent:true,text:'米1g。混ぜる。',files:[]};
const req=(body=input)=>new Request('https://db.invalid/function',{method:'POST',headers:{Authorization:'Bearer fixture','Content-Type':'application/json'},body:JSON.stringify(body)});
function setup({admission='accepted',provider=()=>Response.json({status:'completed',output_text:JSON.stringify(draft)}),settlement=()=>Response.json(true),source=()=>{throw Error('source');}}={}){
 const calls=[];
 return {calls,handler:createAIHandler({env,pause:async()=>{},fetcher:async(url,options)=>{
  calls.push({url,body:options.body && JSON.parse(options.body)});
  if(url.endsWith('/user'))return Response.json({id:'owner'});
  if(url.endsWith('/reserve_ai_request_v2'))return Response.json(admission);
  if(url.endsWith('/finish_ai_request'))return settlement();
  if(url.startsWith('https://note.com/'))return source();
  return provider();
 }})};
}
const settled=calls=>calls.filter(c=>c.url.endsWith('/finish_ai_request'));
test('valid extraction settles success once in the same environment',async()=>{
 for(const environment of ['production','preview']){
  const {handler,calls}=setup();assert.equal((await handler(req({...input,environment}))).status,200);
  assert.equal(settled(calls).length,1);
  assert.deepEqual(settled(calls)[0].body,{p_request_id:input.requestId,p_owner_id:'owner',p_environment:environment,p_succeeded:true});
 }
});
test('503, 429, timeout, malformed JSON and invalid extraction settle failure',async()=>{
 for(const provider of [()=>Response.json({}, {status:503}),()=>Response.json({}, {status:429}),()=>{throw Error('timeout');},()=>new Response('not json'),()=>Response.json({status:'completed',output_text:'{}'})]){
  const {handler,calls}=setup({provider});const response=await handler(req());assert.ok(response.status>=400);
  assert.equal(settled(calls).length,1);assert.equal(settled(calls)[0].body.p_succeeded,false);
 }
});
test('failed article retrieval releases reservation before calling AI',async()=>{
 const {handler,calls}=setup();assert.equal((await handler(req({...input,text:'',url:'https://note.com/cook/n/n123abc'}))).status,422);
 assert.equal(settled(calls)[0].body.p_succeeded,false);
 assert.ok(!calls.some(c=>c.url.includes('googleapis')));
});
test('provider retry then success counts only one successful extraction',async()=>{
 let n=0;const {handler,calls}=setup({provider:()=>++n===1?Response.json({}, {status:503}):Response.json({status:'completed',output_text:JSON.stringify(draft)})});
 assert.equal((await handler(req())).status,200);assert.equal(n,2);assert.equal(settled(calls).length,1);assert.equal(settled(calls)[0].body.p_succeeded,true);
});
test('rejected admission never calls provider or finalizer and identifies the correct limit',async()=>{
 for(const admission of ['limited','attempt_limited','busy','rate_limited','duplicate']){
  const {handler,calls}=setup({admission});const response=await handler(req());assert.ok(response.status>=400);
  assert.equal(settled(calls).length,0);assert.ok(!calls.some(c=>c.url.includes('googleapis')));
  const body=await response.text();if(admission==='limited')assert.match(body,/本番.*成功100回/);
  if(admission==='attempt_limited')assert.match(body,/試行上限/);
 }
});
test('settlement outage preserves original result; database lease handles recovery',async()=>{
 for(const bad of [false,true]){
  const {handler}=setup({settlement:()=>{throw Error('offline');},...(bad?{provider:()=>Response.json({}, {status:503})}:{})});
  assert.equal((await handler(req())).status,bad?503:200);
 }
});
