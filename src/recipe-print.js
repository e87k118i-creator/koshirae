const escape = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const amount = value => value == null ? '' : Number.isFinite(Number(value)) ? new Intl.NumberFormat('ja-JP',{maximumFractionDigits:3}).format(Number(value)) : '';
export function recipePaper(recipe, ingredients, {photoUrl='', citation='', stepPhotoUrls=[]}={}) {
  let source='';
  try {const u=new URL(recipe.sourceUrl);if(['https:','http:'].includes(u.protocol)&&!u.username&&!u.password)source=u.href;} catch {}
  const photo = /^(blob:|data:image\/(jpeg|png|webp);base64,)/.test(photoUrl) ? photoUrl : '';
  return `<article class="recipe-paper" aria-label="レシピの印刷プレビュー">
    <header class="paper-brand"><span>こしらえ</span><small>暮らしの料理帖 / MY RECIPE BOOK</small></header>
    <p class="paper-category">${escape(recipe.category || 'わたしのレシピ')}</p>
    <h1>${escape(recipe.title)}</h1>
    <p class="paper-meta">${escape(amount(recipe.yieldAmount))}${escape(recipe.yieldUnit)}${recipe.minutes ? `　／　調理時間 ${escape(amount(recipe.minutes))}分` : ''}${recipe.onigiri ? `　／　炊飯後のご飯 ${escape(amount(recipe.riceGrams))}g` : ''}</p>
    ${photo ? `<figure><img src="${escape(photo)}" alt="${escape(recipe.title)}"></figure>` : ''}
    <div class="paper-columns"><section><h2><small>01</small> 材料</h2><table><thead><tr><th>材料</th><th>分量</th></tr></thead><tbody>${(recipe.lines||[]).map(line=>{
      const ingredient=ingredients.find(i=>i.id===line.ingredientId);
      const quantity=line.amount==null ? line.original || '分量未確認' : amount(line.amount)+(line.unit||'');
      return `<tr><td>${escape(ingredient?.name || '名称未確認の材料')}</td><td>${escape(quantity)}</td></tr>`;
    }).join('')}</tbody></table></section>
    <section><h2><small>02</small> 作り方</h2><ol class="paper-method">${(recipe.steps||[]).map((step,index)=>{
      const url=stepPhotoUrls[index]||'';
      const safe=/^(blob:|data:image\/(jpeg|png|webp);base64,)/.test(url);
      return `<li><div class="paper-step-content${safe?' has-photo':''}">${safe?`<figure class="paper-step-photo"><img src="${escape(url)}" alt="${index+1}"></figure>`:''}<span>${index+1}.　${escape(step)}</span></div></li>`;
    }).join('')}</ol></section></div>
    ${recipe.note ? `<section class="paper-note"><h2><small>NOTE</small> 覚書と工夫</h2><p>${escape(recipe.note)}</p></section>` : ''}
    ${source||citation ? `<footer class="paper-source"><strong>出典</strong>${citation?`<p>${escape(citation)}</p>`:''}${source?`<p><a href="${escape(source)}" target="_blank" rel="noopener noreferrer">${escape(source)}</a></p>`:''}</footer>`:''}
    <p class="paper-end">つくる。味わう。書きとめる。</p>
  </article>`;
}
