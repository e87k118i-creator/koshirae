import test from 'node:test';
import assert from 'node:assert/strict';
import {recipePaper} from '../src/recipe-print.js';
test('step photos stay with their step, reject external images and leave no empty figure',()=>{
 const html=recipePaper({title:'Test',steps:['First','Second','Third'],lines:[]},[],{stepPhotoUrls:['data:image/png;base64,AAAA','','https://example.com/private.jpg']});
 assert.equal((html.match(/<figure/g)||[]).length,1);
 assert.match(html, /has-photo/);assert.ok(html.indexOf('<figure')<html.indexOf('First</span>'));
 assert.ok(!html.includes('private.jpg'));
});
test('recipe output preserves stored amounts, unknown quantities and source, excluding unrelated data',()=>{
 const html=recipePaper({title:'料理',yieldAmount:2,yieldUnit:'人分',lines:[{ingredientId:'a',amount:1.5,unit:'g'},{ingredientId:'b',amount:null,original:'適量'}],steps:['混ぜる'],note:'工夫',sourceUrl:'https://example.com/recipe',purchases:[{secret:'SECRET'}]},[{id:'a',name:'塩'},{id:'b',name:'油'}],{citation:'料理帖 p.12'});
 assert.match(html,/1.5g/);assert.match(html,/適量/);assert.match(html,/2人分/);assert.match(html,/料理帖 p.12/);assert.match(html,/https:\/\/example.com\/recipe/);assert.ok(!html.includes('SECRET'));
});
test('print output escapes user markup and rejects external image loads and script URLs',()=>{
 const html=recipePaper({title:'<script>bad()</script>',lines:[],steps:['<img src=x onerror=bad()>'],sourceUrl:'javascript:bad()'},[],{photoUrl:'https://external.example/photo.jpg',citation:'<iframe>'});
 assert.ok(!html.includes('<script>'));assert.ok(!html.includes('<img'));assert.ok(!html.includes('href="javascript:'));assert.match(html,/&lt;iframe&gt;/);
});
