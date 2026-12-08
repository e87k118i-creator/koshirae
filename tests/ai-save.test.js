import test from 'node:test';
import assert from 'node:assert/strict';
import {emptyData,mergeAIRegistration} from '../src/domain.js';
function fixture(){const base=emptyData();const next=structuredClone(base);next.ingredients.push({id:'i',name:'米'});next.sources.push({id:'s',title:'資料',type:'web'});next.recipes.push({id:'r',title:'料理',yieldAmount:1,lines:[{ingredientId:'i',unit:'g',amount:1}],steps:['混ぜる'],sourceId:'s'});return {base,next};}
test('AI registration preserves concurrent unrelated records and sync metadata',()=>{
 const {base,next}=fixture(),current=structuredClone(base);
 current.shopping.push({id:'other',name:'野菜'});current.mediaManifest={photo:{name:'image'}};
 const result=mergeAIRegistration(base,next,current);
 assert.equal(result.shopping.length,1);assert.deepEqual(result.mediaManifest,current.mediaManifest);assert.equal(result.recipes.length,1);assert.equal(current.recipes.length,0);
});
test('same-source change and reset are never overwritten',()=>{
 const {base,next}=fixture();base.sources.push({id:'s',title:'資料',type:'web'});
 next.sources[0].recipeId='r';
 const current=structuredClone(base);current.sources[0].title='他で修正';
 assert.throws(()=>mergeAIRegistration(base,next,current));
 const b=structuredClone(base);b.ingredients.push({id:'old',name:'古い食材'});
 assert.throws(()=>mergeAIRegistration(b,next,emptyData()));
});
test('new recipe cannot reference ingredient deleted during review',()=>{
 const {base,next}=fixture();base.ingredients=structuredClone(next.ingredients);
 const current=structuredClone(base);current.ingredients[0].deletedAt='today';
 assert.throws(()=>mergeAIRegistration(base,next,current));
});
test('concurrent identical row is not duplicated and property order is irrelevant',()=>{
 const {base,next}=fixture();const current=structuredClone(base);current.ingredients=[{name:'米',id:'i'}];
 const result=mergeAIRegistration(base,next,current);assert.equal(result.ingredients.length,1);
 assert.equal(mergeAIRegistration(base,next,result).recipes.length,1);
});
