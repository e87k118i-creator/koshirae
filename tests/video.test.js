import test from 'node:test';
import assert from 'node:assert/strict';
import {compressionPlan, attachmentBudgets, prepareAttachments, MAX_VIDEO_BYTES} from '../src/video.js';
const MB=1024*1024;
test('large recordings are assigned a bounded shared budget; small files remain unchanged', async()=>{
  const files=[{type:'video/quicktime',name:'a.mov',size:80*MB},{type:'image/jpeg',size:MB}];
  assert.deepEqual(attachmentBudgets(files), [5*MB,MB]);
  assert.deepEqual(attachmentBudgets([{...files[0],size:20*MB},{...files[0],size:30*MB}]),[3*MB,3*MB]);
  const small=[{...files[0],size:MB}]; assert.equal(await prepareAttachments(small),small);
  assert.throws(()=>attachmentBudgets([{...files[0],size:MAX_VIDEO_BYTES+1}]));
  assert.throws(()=>attachmentBudgets([{type:'application/pdf',size:7*MB}]));
  assert.throws(()=>attachmentBudgets(Array(5).fill(small[0])));
});
test('compression preserves aspect ratio, budgets audio and rejects excessive duration or unreadable output',()=>{
  const plan=compressionPlan(120,1080,1920,6*MB);
  assert.equal(plan.width,540);assert.equal(plan.height,960);
  assert.ok((plan.videoBitsPerSecond+plan.audioBitsPerSecond)*120/8<6*MB);
  assert.equal(plan.audioBitsPerSecond,64000);
  for(const duration of [0,NaN,Infinity,181])assert.throws(()=>compressionPlan(duration,1080,1920,6*MB));
  assert.throws(()=>compressionPlan(180,1080,1920,256*1024));
  assert.throws(()=>compressionPlan(30,0,0,6*MB));
});
