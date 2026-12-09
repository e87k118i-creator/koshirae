import { recipePaper } from './recipe-print.js';
const token = location.hash.slice(1), opener = window.opener;
const status = document.querySelector('#print-status'), button = document.querySelector('#native-print');
let received = false;
const timeout = setTimeout(() => {if(!received)status.textContent='レシピを受け取れませんでした。こしらえに戻り、PDF・印刷画面を開き直してください。';}, 15000);
async function receive(event) {
  if(received || event.source !== opener || event.origin !== location.origin || event.data?.type !== 'koshirae-print-data' || event.data.token !== token) return;
  received = true; clearTimeout(timeout); window.removeEventListener('message', receive);
  const {recipe, ingredients, options} = event.data;
  try {
    document.title = recipe.title + ' — こしらえ';
    document.querySelector('#print-content').innerHTML = recipePaper(recipe, ingredients, options);
    await Promise.all([document.fonts.ready, ...[...document.images].map(image => image.decode())]);
    status.textContent = '準備ができました。「PDF保存・印刷」を押してください。';
    button.disabled = false;
    opener?.postMessage({type:'koshirae-print-received',token}, location.origin);
  } catch {status.textContent='レシピの表示に失敗しました。こしらえから開き直してください。';}
}
window.addEventListener('message', receive);
if (opener && /^[a-f0-9-]{36}$/.test(token)) opener.postMessage({type:'koshirae-print-ready',token}, location.origin);
else {clearTimeout(timeout);status.textContent='こしらえのレシピ詳細にある「PDF・印刷」から開いてください。';}
button.addEventListener('click', () => {
  status.textContent='印刷画面で保存先を選んでください。開かない場合はSafariの共有ボタンから「プリント」を選べます。';
  window.print();
});
