import test from 'node:test';
import assert from 'node:assert/strict';
import {imagePdf,pdfFilename} from '../src/recipe-pdf.js';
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
