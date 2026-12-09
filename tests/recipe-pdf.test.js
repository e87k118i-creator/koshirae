import test from 'node:test';
import assert from 'node:assert/strict';
import {imagePdf,pdfFilename,createRecipePdf} from '../src/recipe-pdf.js';
test('PDF writer emits byte-accurate object offsets and page trees for binary image data',async()=>{
 const data=new Uint8Array([255,216,0,128,255,217]);
 const pdf=imagePdf([{width:100,height:200,bytes:data},{width:100,height:200,bytes:data}]);
 assert.equal(pdf.type,'application/pdf');const bytes=new Uint8Array(await pdf.arrayBuffer());const text=new TextDecoder('latin1').decode(bytes);
 assert.match(text,/\/Count 2/);assert.match(text,/\/Kids \[3 0 R 6 0 R\]/);
 const xref=Number(text.match(/startxref\n(\d+)/)[1]);assert.equal(new TextDecoder().decode(bytes.slice(xref,xref+4)),'xref');
 const entries=text.slice(text.indexOf('xref\n')).split('\n').slice(3,11);
 entries.forEach((entry,i)=>{const offset=Number(entry.slice(0,10));assert.ok(new TextDecoder().decode(bytes.slice(offset,offset+20)).startsWith(`${i+1} 0 obj`));});
 assert.throws(()=>imagePdf([]));
});
test('PDF filenames retain Japanese and remove path/control characters',()=>{
 assert.equal(pdfFilename('鮭/ご飯:2人分'),'鮭_ご飯_2人分.pdf');assert.equal(pdfFilename(''),'こしらえレシピ.pdf');
});
test('two-column pagination preserves all ingredients and steps, including a step longer than a page',async()=>{
 const previous=globalThis.document,previousImage=globalThis.Image,draws=[],images=[];
 globalThis.Image=class {naturalWidth=300;naturalHeight=900;async decode(){}};
 globalThis.document={fonts:{ready:Promise.resolve()},createElement:()=>{
   const context={font:'21px serif',measureText(text){return {width:[...text].length*Number(this.font.match(/(\d+)px/)[1])};},fillText(text,x,y){draws.push({text,x,y});},drawImage(image,x,y,width,height){images.push({x,y,width,height});},save(){},restore(){},roundRect(){},clip(){},fillRect(){},beginPath(){},moveTo(){},lineTo(){},stroke(){}};
   return {width:0,height:0,getContext:()=>context,toBlob:callback=>callback(new Blob([new Uint8Array([255,216,255,217])]))};
 }};
 try {
   const ingredients=Array.from({length:42},(_,i)=>({id:String(i),name:`食材${i}`}));
   const recipe={title:'二列の確認',yieldAmount:2,yieldUnit:'人分',lines:ingredients.map(i=>({ingredientId:i.id,amount:10,unit:'g'})),steps:Array.from({length:26},(_,i)=>`工程${i}を確認する`)};
   recipe.steps.push('長い工程'+ '混ぜる。'.repeat(600)+'最後の工程');
   const pdf=await createRecipePdf(recipe,ingredients,{stepPhotoBlobs:recipe.steps.map((_,i)=>[0,15,26].includes(i)?new Blob(['test']):null)});
   assert.equal(pdf.type,'application/pdf');
   for(const ingredient of ingredients){const rows=draws.filter(d=>d.text===ingredient.name);assert.equal(rows.length,1);assert.ok(rows[0].x<400);}
   for(let i=0;i<26;i++){const rows=draws.filter(d=>d.text.includes(`工程${i}を確認する`));assert.equal(rows.length,1);assert.ok(rows[0].x>450);}
   assert.ok(draws.map(d=>d.text).join('').includes('最後の工程'));
   assert.ok(draws.filter(d=>d.text.startsWith('こしらえ  /')).length>1);
   assert.ok(draws.filter(d=>d.text.includes('工程')).every(d=>d.y<1644));
   assert.equal(images.length,3);
   assert.ok(images.every(image=>image.x>450&&image.y+image.height<1644&&Math.abs(image.width/image.height-1/3)<.001));
 } finally {globalThis.document=previous;globalThis.Image=previousImage;}
});
